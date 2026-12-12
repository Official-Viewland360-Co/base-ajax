import { wrapClient, buildCfgFromArgs, stableStringify } from "./_wrap.js";

function defaultKey(cfg) {
  const method = String(cfg.method || "GET").toUpperCase();
  const params = cfg.params === undefined ? "" : stableStringify(cfg.params);
  return `${method}:${cfg.url}:${params}`;
}

/**
 * In-memory response cache for safe methods, with TTL, optional
 * stale-while-revalidate (SWR), LRU eviction and stale-if-error fallback.
 *
 * Responses are shared *by reference*; clone them yourself if callers mutate
 * the payload.
 *
 * @example
 * const client = cache(base, { ttl: 30_000, staleWhileRevalidate: true, maxEntries: 500 });
 * await client.get("/users"); // network
 * await client.get("/users"); // memory
 * client.cache.clear();
 */
export function cache(client, options = {}) {
  const store = options.store || new Map();
  const ttl = typeof options.ttl === "number" && options.ttl >= 0 ? options.ttl : 60_000;
  const swr = options.staleWhileRevalidate === true;
  const maxEntries =
    typeof options.maxEntries === "number" && options.maxEntries > 0
      ? Math.floor(options.maxEntries)
      : 0;
  const staleIfError =
    options.staleIfError === true || typeof options.staleIfError === "function"
      ? options.staleIfError
      : false;
  const methods = new Set(
    (options.methods || ["GET"]).map((method) => String(method).toUpperCase()),
  );
  const keyFn = options.keyFn || defaultKey;

  // `Map` preserves insertion order, so re-inserting a key makes it the most
  // recently used entry. With an unlimited store there is no recency to track,
  // and touching would needlessly change the order exposed by `keys()`.
  function touch(key) {
    const entry = store.get(key);
    if (entry === undefined || maxEntries === 0) return entry;
    store.delete(key);
    store.set(key, entry);
    return entry;
  }

  // Only transient failures may be masked by stale data. Aborts, auth errors
  // and client mistakes must surface so logout/revocation/cancellation works.
  function canServeStale(error) {
    if (!error) return false;
    if (error.isAborted || error.isAuth) return false;
    if (
      error.code === "UNTRUSTED_ORIGIN" ||
      error.code === "INVALID_REQUEST" ||
      error.code === "PARSE_ERROR"
    ) {
      return false;
    }
    if (error.isHttp) {
      return error.status >= 500 || error.status === 429 || error.status === 408;
    }
    return Boolean(error.isTimeout || error.isNetwork);
  }

  function remember(key, data) {
    if (store.has(key)) store.delete(key);
    store.set(key, { data, expiresAt: Date.now() + ttl });
    if (maxEntries === 0) return;
    while (store.size > maxEntries) {
      const oldest = store.keys().next().value;
      store.delete(oldest);
    }
  }

  const middleware = (originalFn, method) => (...args) => {
    const cfg = buildCfgFromArgs(method, args);
    if (!methods.has(String(cfg.method || "GET").toUpperCase())) return originalFn(...args);

    // `bustCache` (and the legacy `cache: false`) must bypass this in-memory
    // cache too, and must not replace the stored entry. A client-level
    // `configure({ bustCache: true })` must be honoured as well.
    const configBust =
      typeof client.getConfig === "function" && client.getConfig().bustCache;
    if (cfg.bustCache || cfg.cache === false || configBust) {
      try {
        return Promise.resolve(originalFn(...args));
      } catch (error) {
        return Promise.reject(error);
      }
    }

    const key = keyFn(cfg);
    const now = Date.now();
    const hit = store.get(key);

    if (hit && hit.expiresAt > now) {
      touch(key);
      return Promise.resolve(hit.data);
    }

    let pending;
    try {
      pending = Promise.resolve(originalFn(...args));
    } catch (error) {
      pending = Promise.reject(error);
    }

    if (hit && swr && hit.data !== undefined) {
      // Serve the stale value immediately and refresh in the background.
      touch(key);
      pending
        .then((fresh) => {
          remember(key, fresh);
        })
        .catch(() => {
          /* keep the stale entry; a later request retries */
        });
      return Promise.resolve(hit.data);
    }

    return pending.then(
      (data) => {
        remember(key, data);
        return data;
      },
      (error) => {
        // `staleIfError` turns a transient failed revalidation into a graceful
        // fallback; the stale entry is kept for the next attempt.
        const staleAllowed =
          staleIfError &&
          hit &&
          (typeof staleIfError === "function"
            ? staleIfError(error)
            : canServeStale(error));
        if (staleAllowed) {
          touch(key);
          return hit.data;
        }
        throw error;
      },
    );
  };

  return wrapClient(client, middleware, {
    cache: Object.freeze({
      /** The key derivation function, so callers can target entries. */
      key: keyFn,
      clear: () => store.clear(),
      delete: (key) => store.delete(key),
      has: (key) => store.has(key),
      get: (key) => store.get(key),
      size: () => store.size,
      keys: () => Array.from(store.keys()),
    }),
  });
}
