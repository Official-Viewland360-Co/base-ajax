import {
  ALLOWED_METHODS,
  CODES,
  QUERY_METHODS,
  SAFE_METHODS,
  SENSITIVE_HEADER,
  STATUS_HINTS,
  VERSION,
} from "./constants.js";
import {
  DEFAULTS,
  KNOWN_KEYS,
  checkEnums,
  mergeConfig,
  normalizeLegacy,
} from "./config.js";
import {
  ApiError,
  extractMessage,
  makeError,
} from "./errors.js";
import {
  appendParams,
  applyBodyOverride,
  canOverrideBody,
  parseBody,
  parseBodyLenient,
  prepareBody,
} from "./body.js";
import {
  createLogger,
  redactText,
  redactURL,
} from "./redact.js";
import { root } from "./runtime.js";
import {
  createJqueryTransport,
  fetchTransport,
  xhrTransport,
} from "./transports.js";
import {
  isInstance,
  isObject,
  isPlainObject,
  linkSignals,
  mergeHeaders,
  parseRetryAfter,
  readCookie,
  sleep,
  toNumber,
  toTimeout,
  uid,
  upper,
} from "./utils.js";
import { createInterceptorStack } from "./interceptors.js";

function createClient(initialOptions) {
  let config = mergeConfig(DEFAULTS, normalizeLegacy(initialOptions));
  checkEnums(config, (message) => {
    throw new RangeError(message);
  });

  let memoryToken = null;
  let refreshPromise = null;
  let warnedStorage = false;
  let trustedCache = { key: null, origins: null };
  const warnedUnknown = new Set();
  const inflight = new Map();
  const requestInterceptors = createInterceptorStack();
  const responseInterceptors = createInterceptorStack();
  const errorInterceptors = createInterceptorStack();
  const log = createLogger(() => config);

  function warnUnknown(options) {
    Object.keys(options).forEach((key) => {
      if (!KNOWN_KEYS.has(key) && !warnedUnknown.has(key)) {
        warnedUnknown.add(key);
        log.warn(`Unknown option "${key}" was ignored`, { option: key });
      }
    });
  }

  function warnStorageMode() {
    if (config.auth.mode === "storage" && !warnedStorage) {
      warnedStorage = true;
      log.warn(
        'auth.mode "storage" keeps the token readable by any script on the page (XSS risk). ' +
          'Prefer "cookie" (HttpOnly) or "memory".',
      );
    }
  }
  warnStorageMode();

  /* ---------------- token handling ---------------- */

  function storageArea(auth) {
    if (auth.storageArea) return auth.storageArea;
    try {
      return auth.storage === "session"
        ? root.sessionStorage
        : root.localStorage;
    } catch (e) {
      return null;
    }
  }

  function readToken(auth) {
    if (typeof auth.getToken === "function") return auth.getToken();
    if (auth.mode === "memory") return memoryToken;
    if (auth.mode === "storage") {
      const area = storageArea(auth);
      try {
        return area ? area.getItem(auth.storageKey) : null;
      } catch (e) {
        return null;
      }
    }
    return null;
  }

  function storeToken(token) {
    const auth = config.auth;
    if (typeof auth.setToken === "function") {
      auth.setToken(token || null);
      return;
    }
    if (auth.mode === "storage") {
      const area = storageArea(auth);
      if (!area) {
        log.warn("Token storage is not available");
        return;
      }
      try {
        if (token) area.setItem(auth.storageKey, token);
        else area.removeItem(auth.storageKey);
      } catch (e) {
        log.warn("Could not persist token", {
          errorMessage: redactText(e && e.message),
        });
      }
      return;
    }
    if (auth.mode === "memory") {
      memoryToken = token || null;
      return;
    }
    log.warn(`setToken() has no effect when auth.mode is "${auth.mode}"`);
  }

  async function resolveToken(job) {
    if (job.token) return job.token;
    if (job.withAuth === false) return null;
    const token = await readToken(job.settings.auth);
    if (!token && job.withAuth === true) {
      log.warn("withAuth was requested but no token is available", {
        correlationId: job.correlationId,
      });
    }
    return token || null;
  }

  function canRefresh() {
    const auth = config.auth;
    return typeof auth.refresh === "function" || Boolean(auth.refreshUrl);
  }

  function refreshAccess() {
    if (!refreshPromise) {
      refreshPromise = (async () => {
        const auth = config.auth;
        let token;
        if (typeof auth.refresh === "function") {
          token = await auth.refresh(client);
        } else {
          const res = await client.request({
            url: auth.refreshUrl,
            method: auth.refreshMethod,
            withAuth: false,
            skipRefresh: true,
            retry: { count: 0 },
            responseType: "json",
          });
          token =
            typeof res === "string"
              ? res
              : isObject(res)
                ? res[auth.tokenField]
                : undefined;
        }
        if (typeof token === "string" && token) storeToken(token);
      })().finally(() => {
        refreshPromise = null;
      });
    }
    return refreshPromise;
  }

  async function notifyUnauthorized(error) {
    const callback = config.auth.onUnauthorized;
    if (typeof callback !== "function") return;
    try {
      await callback(error, client);
    } catch (e) {
      log.error("auth:onUnauthorized failed", {
        errorMessage: redactText(e && e.message),
      });
    }
  }

  function readCsrfToken(settings) {
    const csrf = settings.csrf;
    if (!csrf) return null;
    const doc = settings.document || root.document;
    if (!doc) return null;
    if (csrf.cookieName) {
      let cookies = null;
      try {
        cookies = doc.cookie;
      } catch (e) {
        cookies = null;
      }
      const value = readCookie(cookies, csrf.cookieName);
      if (value) return value;
    }
    if (
      csrf.metaName &&
      /^[\w.:-]+$/.test(csrf.metaName) &&
      typeof doc.querySelector === "function"
    ) {
      const meta = doc.querySelector(`meta[name="${csrf.metaName}"]`);
      const value = meta && meta.getAttribute("content");
      if (value) return value;
    }
    return null;
  }

  /* ---------------- URL & trust ---------------- */

  function detectOrigin(settings) {
    const explicit = settings.origin;
    if (explicit) {
      // Normalise to URL.origin so a trailing slash, path, default port or
      // different casing cannot make the trusted-origin comparison fail.
      try {
        return new URL(explicit).origin;
      } catch (e) {
        return null;
      }
    }
    try {
      const origin = root.location && root.location.origin;
      return origin && origin !== "null" ? origin : null;
    } catch (e) {
      return null;
    }
  }

  function resolveURL(input, settings, fail) {
    let target = input;
    if (settings.baseURL && !/^([a-z][a-z\d+\-.]*:|\/\/)/i.test(input)) {
      target = `${String(settings.baseURL).replace(/\/+$/, "")}/${input.replace(/^\/+/, "")}`;
    }
    let url;
    try {
      url = new URL(target, detectOrigin(settings) || undefined);
    } catch (e) {
      fail(`Cannot resolve URL "${redactURL(input)}"`, e);
    }
    if (!/^https?:$/.test(url.protocol)) {
      fail(`Unsupported URL protocol "${url.protocol}"`);
    }
    url.hash = "";
    return url;
  }

  function trustedOrigins(settings) {
    const page = detectOrigin(settings);
    const baseURL = settings.baseURL || "";
    const allowed = Array.isArray(settings.allowedOrigins)
      ? settings.allowedOrigins
      : [];
    // Rebuild the Set only when the inputs that define trust change.
    // JSON.stringify escapes separators, so two different allowedOrigins
    // arrays can never collapse to the same key (a raw control character
    // in an entry used to allow a stale trust set to be reused).
    const key = JSON.stringify([page || "", baseURL, allowed.map(String)]);
    if (trustedCache.key === key) return trustedCache.origins;

    const origins = new Set();
    if (page) origins.add(page);
    if (baseURL) {
      try {
        origins.add(new URL(baseURL, page || undefined).origin);
      } catch (e) {
        /* invalid baseURL is reported when resolving */
      }
    }
    allowed.forEach((entry) => {
      try {
        origins.add(new URL(entry).origin);
      } catch (e) {
        log.warn("Ignoring invalid allowedOrigins entry", {
          entry: String(entry),
        });
      }
    });
    trustedCache = { key, origins };
    return origins;
  }

  /* ---------------- building a job ---------------- */

  async function buildJob(rawOptions) {
    const options = normalizeLegacy(rawOptions);
    warnUnknown(options);
    let settings = mergeConfig(config, options);

    for (const fn of requestInterceptors.list()) {
      const out = await fn(settings);
      if (out !== undefined) settings = out;
      if (!isObject(settings)) {
        throw new TypeError(
          "A request interceptor must return the request config",
        );
      }
    }

    const fail = (message, cause) => {
      throw makeError(
        null,
        CODES.INVALID_REQUEST,
        message,
        { cause },
        settings,
      );
    };
    checkEnums(settings, fail);

    const urlInput = isInstance("URL", settings.url)
      ? settings.url.href
      : settings.url;
    if (typeof urlInput !== "string" || !urlInput.trim())
      fail("URL is required");
    const method = upper(settings.method || "GET");
    if (!ALLOWED_METHODS.includes(method))
      fail(`HTTP method "${settings.method}" is not allowed`);

    const target = resolveURL(urlInput.trim(), settings, fail);
    const trusted = trustedOrigins(settings).has(target.origin);
    if (!trusted && (settings.token || settings.withAuth === true)) {
      throw makeError(
        null,
        CODES.UNTRUSTED_ORIGIN,
        `Refusing to send credentials to untrusted origin ${target.origin}. ` +
          "Add it to allowedOrigins if this is intended.",
        {},
        settings,
      );
    }

    const headers = mergeHeaders(settings.headers);
    if (!trusted) {
      // A caller-supplied credential header (for example a raw
      // Authorization value) must follow the same allowlist as `token`.
      const leaked = Object.keys(headers).filter(
        (name) => SENSITIVE_HEADER.test(name) && headers[name],
      );
      if (leaked.length) {
        throw makeError(
          null,
          CODES.UNTRUSTED_ORIGIN,
          `Refusing to send credential header(s) ${leaked.join(", ")} to untrusted origin ${target.origin}. ` +
            "Add it to allowedOrigins if this is intended.",
          {},
          settings,
        );
      }
    }
    if (!headers.accept)
      headers.accept = "application/json, text/plain, */*";

    // method override (only towards our own, trusted servers)
    let data = settings.data;
    let wireMethod = method;
    let overrideHeader = null;
    const overridable = (settings.methodOverrideMethods || []).map(upper);
    if (
      trusted &&
      settings.methodOverride &&
      overridable.includes(method)
    ) {
      wireMethod = "POST";
      if (settings.methodOverride === "body" && canOverrideBody(data)) {
        data = applyBodyOverride(
          data,
          method,
          settings.methodOverrideField,
        );
      } else {
        overrideHeader = settings.methodOverrideHeader;
      }
    }

    // query string & body
    let body = null;
    let autoContentType = null;
    try {
      appendParams(target.searchParams, settings.params);
      if (QUERY_METHODS.includes(method)) {
        appendParams(target.searchParams, data);
      } else {
        const prepared = prepareBody(data);
        body = prepared.body;
        autoContentType = prepared.contentType;
      }
    } catch (e) {
      fail(e.message, e);
    }
    if (settings.bustCache && QUERY_METHODS.includes(method)) {
      target.searchParams.set("_", String(Date.now()));
    }

    if (settings.contentType)
      headers["content-type"] = settings.contentType;
    else if (body !== null && autoContentType && !headers["content-type"]) {
      headers["content-type"] = autoContentType;
    }
    if (isInstance("FormData", body)) delete headers["content-type"]; // browser sets the boundary

    let idempotencyKey = settings.idempotencyKey;
    if (idempotencyKey === true) idempotencyKey = uid();
    if (typeof idempotencyKey === "string" && idempotencyKey) {
      headers["idempotency-key"] = idempotencyKey;
    }

    const correlationId = settings.correlationId || uid();
    if (settings.correlationHeader && trusted) {
      headers[String(settings.correlationHeader).toLowerCase()] =
        correlationId;
    }

    const policy = {
      ...DEFAULTS.retry,
      ...(isPlainObject(settings.retry) ? settings.retry : {}),
    };
    policy.count = Math.floor(toNumber(policy.count, 0, 0));
    policy.delay = toNumber(policy.delay, DEFAULTS.retry.delay, 0);
    policy.maxDelay = toNumber(policy.maxDelay, DEFAULTS.retry.maxDelay, 0);
    policy.maxRetryAfter = toNumber(
      policy.maxRetryAfter,
      DEFAULTS.retry.maxRetryAfter,
      0,
    );
    policy.factor = toNumber(policy.factor, DEFAULTS.retry.factor, 1);
    policy.methods = (
      Array.isArray(policy.methods) ? policy.methods : []
    ).map(upper);
    policy.statuses = Array.isArray(policy.statuses) ? policy.statuses : [];

    return {
      settings,
      correlationId,
      url: target.toString(),
      method,
      wireMethod,
      overrideHeader,
      headers,
      body,
      trusted,
      timeout: toTimeout(settings.timeout, DEFAULTS.timeout),
      retry: policy,
      hasIdempotencyKey: Boolean(headers["idempotency-key"]),
      responseType: settings.responseType,
      signal: settings.signal || null,
      abortKey: settings.abortKey || null,
      withAuth: settings.withAuth,
      token: settings.token || null,
      credentials: settings.credentials || (trusted ? "include" : "omit"),
      fullResponse: Boolean(settings.fullResponse),
      skipRefresh: Boolean(settings.skipRefresh),
      validateStatus:
        typeof settings.validateStatus === "function"
          ? settings.validateStatus
          : (status) => status >= 200 && status < 300,
      onUploadProgress: settings.onUploadProgress,
      onDownloadProgress: settings.onDownloadProgress,
    };
  }

  /* ---------------- dispatching ---------------- */

  function resolveTransport(job) {
    const choice = job.settings.transport;
    if (typeof choice === "function") return choice;
    if (choice === "fetch") return fetchTransport;
    if (choice === "xhr") return xhrTransport;
    if (choice === "jquery") {
      const $ = job.settings.jquery || root.jQuery;
      if (!$ || typeof $.ajax !== "function") {
        throw makeError(
          job,
          CODES.INVALID_REQUEST,
          'jQuery was not found for transport "jquery"',
        );
      }
      return createJqueryTransport($);
    }
    const wantsProgress = job.onUploadProgress || job.onDownloadProgress;
    if (wantsProgress && typeof root.XMLHttpRequest === "function")
      return xhrTransport;
    if (typeof (job.settings.fetch || root.fetch) === "function")
      return fetchTransport;
    if (typeof root.XMLHttpRequest === "function") return xhrTransport;
    throw makeError(
      job,
      CODES.INVALID_REQUEST,
      "No HTTP transport is available",
    );
  }

  async function buildHeaders(job) {
    const headers = { ...job.headers };
    const settings = job.settings;
    if (job.trusted) {
      if (settings.xRequestedWith && !headers["x-requested-with"]) {
        headers["x-requested-with"] = "XMLHttpRequest";
      }
      let token;
      try {
        token = await resolveToken(job);
      } catch (cause) {
        // A broken token provider is not a network failure: do not wrap it
        // as NETWORK_ERROR (which would be retried) or lose the cause.
        throw makeError(
          job,
          CODES.AUTH_ERROR,
          "Could not resolve the authentication token",
          { cause },
        );
      }
      if (token) {
        const auth = settings.auth;
        headers[String(auth.header).toLowerCase()] = auth.scheme
          ? `${auth.scheme} ${token}`
          : token;
      }
      if (settings.csrf && !SAFE_METHODS.includes(job.method)) {
        const csrfName = String(
          settings.csrf.headerName || "",
        ).toLowerCase();
        if (csrfName && !headers[csrfName]) {
          const csrfToken = readCsrfToken(settings);
          if (csrfToken) headers[csrfName] = csrfToken;
        }
      }
    }
    if (job.overrideHeader)
      headers[String(job.overrideHeader).toLowerCase()] = job.method;
    return headers;
  }

  async function dispatchOnce(job) {
    const state = { timedOut: false, aborted: false };
    const controller = new AbortController();
    let timer = null;
    const onUserAbort = () => {
      state.aborted = true;
      controller.abort();
    };

    if (job.signal) {
      if (job.signal.aborted) {
        throw makeError(job, CODES.ABORTED, "Request aborted");
      }
      job.signal.addEventListener("abort", onUserAbort, { once: true });
    }
    if (job.timeout > 0) {
      timer = setTimeout(() => {
        state.timedOut = true;
        controller.abort();
      }, job.timeout);
    }

    try {
      const headers = await buildHeaders(job);
      const transport = resolveTransport(job);
      return await transport({
        url: job.url,
        method: job.wireMethod,
        headers,
        body:
          job.method === job.wireMethod &&
          QUERY_METHODS.includes(job.method)
            ? null
            : job.body,
        credentials: job.credentials,
        signal: controller.signal,
        responseType: job.responseType,
        fetch: job.settings.fetch,
        fetchOptions: job.settings.fetchOptions || null,
        onUploadProgress: job.onUploadProgress,
        onDownloadProgress: job.onDownloadProgress,
      });
    } catch (err) {
      if (err instanceof ApiError) throw err;
      if (state.timedOut) {
        throw makeError(
          job,
          CODES.TIMEOUT,
          `Request timed out after ${job.timeout}ms`,
          { cause: err },
        );
      }
      if (state.aborted || (err && err.name === "AbortError")) {
        throw makeError(job, CODES.ABORTED, "Request aborted", {
          cause: err,
        });
      }
      if (err && err.baseAjaxCode === "UNSUPPORTED") {
        throw makeError(job, CODES.INVALID_REQUEST, err.message, {
          cause: err,
        });
      }
      throw makeError(job, CODES.NETWORK_ERROR, "Network error", {
        cause: err,
      });
    } finally {
      clearTimeout(timer);
      if (job.signal) job.signal.removeEventListener("abort", onUserAbort);
    }
  }

  function buildResponse(job, raw, attempt) {
    const headers = raw.headers || {};
    const contentType = headers["content-type"] || "";
    const noBody = raw.status === 204 || raw.status === 205;
    const rawBody = noBody ? null : raw.body;

    if (!job.validateStatus(raw.status)) {
      const data = parseBodyLenient(rawBody, job.responseType, contentType);
      throw makeError(
        job,
        CODES.HTTP_ERROR,
        extractMessage(
          data,
          STATUS_HINTS[raw.status] || `HTTP error ${raw.status}`,
        ),
        {
          status: raw.status,
          statusText: raw.statusText,
          data,
          headers,
          attempts: attempt,
        },
      );
    }

    let data;
    try {
      data = parseBody(rawBody, job.responseType, contentType);
    } catch (cause) {
      throw makeError(
        job,
        CODES.PARSE_ERROR,
        "Response body is not valid JSON",
        {
          status: raw.status,
          statusText: raw.statusText,
          headers,
          attempts: attempt,
          cause,
        },
      );
    }
    return {
      data,
      status: raw.status,
      statusText: raw.statusText,
      headers,
      url: job.url,
      method: job.method,
      correlationId: job.correlationId,
      attempts: attempt,
    };
  }

  function retryDelay(job, error, attempt) {
    const policy = job.retry;
    if (attempt > policy.count) return null;
    if (!(error.isTimeout || error.isNetwork || error.isHttp)) return null;
    if (!policy.methods.includes(job.method) && !job.hasIdempotencyKey)
      return null;
    if (error.isTimeout && !policy.onTimeout) return null;
    if (error.isNetwork && !policy.onNetworkError) return null;
    if (error.isHttp && !policy.statuses.includes(error.status))
      return null;

    let wait = Math.min(
      policy.maxDelay,
      policy.delay * Math.pow(policy.factor, attempt - 1),
    );
    if (policy.jitter) wait = wait / 2 + (Math.random() * wait) / 2;
    if (policy.respectRetryAfter && error.isHttp) {
      const retryAfter = parseRetryAfter(error.headers["retry-after"]);
      if (retryAfter !== null) {
        if (retryAfter > policy.maxRetryAfter) return null;
        wait = Math.max(wait, retryAfter);
      }
    }
    return Math.round(wait);
  }

  async function sendWithRetry(job) {
    for (let attempt = 1; ; attempt += 1) {
      let failure;
      try {
        const raw = await dispatchOnce(job);
        return buildResponse(job, raw, attempt);
      } catch (e) {
        failure =
          e instanceof ApiError
            ? e
            : makeError(
                job,
                CODES.NETWORK_ERROR,
                (e && e.message) || "Request failed",
                { cause: e },
              );
      }
      failure.attempts = attempt;
      const wait = retryDelay(job, failure, attempt);
      if (wait === null) throw failure;
      log.warn("request:retry", {
        correlationId: job.correlationId,
        attempt,
        maxRetries: job.retry.count,
        code: failure.code,
        status: failure.status,
        delayMs: wait,
      });
      if (typeof job.retry.onRetry === "function") {
        try {
          const observer = job.retry.onRetry({
            attempt,
            maxRetries: job.retry.count,
            delayMs: wait,
            code: failure.code,
            status: failure.status,
            error: failure,
          });
          // A rejected async observer must not become an unhandled
          // rejection or prevent the retry itself.
          if (observer && typeof observer.catch === "function") {
            observer.catch(() => {});
          }
        } catch (e) {
          // A throwing observer must not prevent the retry itself.
        }
      }
      try {
        await sleep(wait, job.signal);
      } catch (e) {
        throw makeError(job, CODES.ABORTED, "Request aborted", {
          cause: e,
          attempts: attempt,
        });
      }
    }
  }

  async function run(job) {
    let refreshed = false;
    for (;;) {
      try {
        return await sendWithRetry(job);
      } catch (error) {
        const unauthorized =
          error instanceof ApiError &&
          error.status === 401 &&
          !job.skipRefresh;
        if (unauthorized && !refreshed && canRefresh()) {
          refreshed = true;
          try {
            await refreshAccess();
          } catch (refreshError) {
            log.warn("auth:refresh failed", {
              correlationId: job.correlationId,
              errorMessage: redactText(refreshError && refreshError.message),
            });
            error.refreshFailed = true;
            await notifyUnauthorized(error);
            throw error;
          }
          continue;
        }
        if (unauthorized) await notifyUnauthorized(error);
        throw error;
      }
    }
  }

  function registerAbortKey(job) {
    const key = job.abortKey;
    const previous = inflight.get(key);
    if (previous) previous.abort();
    const controller = new AbortController();
    inflight.set(key, controller);
    const link = linkSignals([job.signal, controller.signal]);
    job.signal = link.signal;
    return {
      dispose() {
        link.dispose();
        if (inflight.get(key) === controller) inflight.delete(key);
      },
    };
  }

  async function applyErrorInterceptors(error, job) {
    let current = error;
    const list = errorInterceptors.list();
    for (let i = 0; i < list.length; i += 1) {
      try {
        const out = await list[i](current, job);
        if (out === undefined) continue;
        if (out instanceof Error) current = out;
        else return { recovered: true, value: out };
      } catch (thrown) {
        if (thrown instanceof Error) current = thrown;
      }
    }
    return { recovered: false, error: current };
  }

  async function execute(input) {
    const options =
      typeof input === "string" ? { url: input } : input || {};
    const startedAt = Date.now();
    let job = null;
    let linked = null;
    try {
      job = await buildJob(options);
      if (job.abortKey) linked = registerAbortKey(job);
      // Only build the redacted URL and metadata when the line would be
      // emitted; `enabled()` mirrors exactly what `info()` would do.
      if (log.enabled("info")) {
        log.info("request:start", {
          correlationId: job.correlationId,
          method: job.method,
          url: redactURL(job.url),
        });
      }
      let response = await run(job);
      const list = responseInterceptors.list();
      for (let i = 0; i < list.length; i += 1) {
        const out = await list[i](response, job);
        if (out !== undefined) response = out;
      }
      if (log.enabled("info")) {
        log.info("request:success", {
          correlationId: job.correlationId,
          method: job.method,
          url: redactURL(job.url),
          status: response.status,
          attempts: response.attempts,
          durationMs: Date.now() - startedAt,
        });
      }
      return job.fullResponse ? response : response.data;
    } catch (e) {
      const error =
        e instanceof ApiError
          ? e
          : makeError(
              job,
              CODES.INVALID_REQUEST,
              (e && e.message) || "Request failed",
              { cause: e },
              options,
            );
      const handled = await applyErrorInterceptors(error, job);
      if (handled.recovered) return handled.value;
      const failed = handled.error;
      log[failed.isAborted ? "debug" : "error"]("request:error", {
        correlationId: failed.correlationId,
        method: failed.method,
        url: failed.url,
        code: failed.code,
        status: failed.status,
        attempts: failed.attempts,
        errorMessage: redactText(failed.message),
        durationMs: Date.now() - startedAt,
      });
      throw failed;
    } finally {
      if (linked) linked.dispose();
    }
  }

  /* ---------------- public API ---------------- */

  const request = (options) => execute(options);
  const shortcut = (method, hasBody) => (url, payload, options) =>
    execute({
      ...options,
      url,
      method,
      [hasBody ? "data" : "params"]: payload,
    });

  function callAPI(url, method, data, options, token) {
    const opts = options || {};
    const withAuth = opts.withAuth === true;
    return execute({
      dataType: "json",
      ...opts,
      url,
      method: method === undefined ? "GET" : method,
      data: data === undefined ? null : data,
      withAuth,
      token: withAuth && token ? token : undefined,
    });
  }

  function configure(options) {
    const next = mergeConfig(config, normalizeLegacy(options));
    checkEnums(next, (message) => {
      throw new RangeError(message);
    });
    warnUnknown(options || {});
    config = next;
    warnStorageMode();
    return client;
  }

  function currentConfig() {
    // Return a defensive copy: mutating `getConfig()` must never change the
    // live configuration behind the caller's back.
    return {
      ...config,
      headers: { ...config.headers },
      allowedOrigins: [...(config.allowedOrigins || [])],
      methodOverrideMethods: [...(config.methodOverrideMethods || [])],
      auth: { ...config.auth },
      retry: {
        ...config.retry,
        methods: [...(config.retry.methods || [])],
        statuses: [...(config.retry.statuses || [])],
      },
      csrf: { ...config.csrf },
      fetchOptions: config.fetchOptions
        ? { ...config.fetchOptions }
        : config.fetchOptions,
    };
  }

  const client = Object.freeze({
    request,
    get: shortcut("GET", false),
    head: shortcut("HEAD", false),
    post: shortcut("POST", true),
    put: shortcut("PUT", true),
    patch: shortcut("PATCH", true),
    delete: shortcut("DELETE", true),
    options: (url, options) =>
      execute({ ...options, url, method: "OPTIONS" }),
    callAPI,
    configure,
    getConfig: currentConfig,
    setToken: (token) => storeToken(token),
    getToken: () => readToken(config.auth),
    clearToken: () => storeToken(null),
    interceptors: Object.freeze({
      request: requestInterceptors,
      response: responseInterceptors,
      error: errorInterceptors,
    }),
    create: (options) =>
      createClient(mergeConfig(config, normalizeLegacy(options))),
    version: VERSION,
  });
  return client;
}

export { createClient };
