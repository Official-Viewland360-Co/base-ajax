import { FETCH_OPTION_KEYS } from "./constants.js";
import { root } from "./runtime.js";
import {
  abortedError,
  isInstance,
  isObject,
  parseRawHeaders,
} from "./utils.js";

/*
 * Transport contract: (req) => Promise<{ status, statusText, headers, body }>.
 * Resolve for ANY HTTP status; reject only for network / abort.
 */

async function fetchTransport(req) {
  const fetchImpl = req.fetch || root.fetch;
  if (typeof fetchImpl !== "function") {
    const error = new TypeError(
      "fetch is not available in this environment",
    );
    error.baseAjaxCode = "UNSUPPORTED";
    throw error;
  }
  const init = {
    method: req.method,
    headers: req.headers,
    body: req.body === null ? undefined : req.body,
    credentials: req.credentials,
    signal: req.signal,
    redirect: "follow",
  };
  // Copy only the allowlisted fields; request-controlled fields such as
  // method, headers, body, credentials and signal must never be replaced.
  if (isObject(req.fetchOptions)) {
    FETCH_OPTION_KEYS.forEach((key) => {
      if (req.fetchOptions[key] !== undefined) {
        init[key] = req.fetchOptions[key];
      }
    });
  }
  const res = await fetchImpl.call(root, req.url, init);
  let body = null;
  if (req.method !== "HEAD") {
    if (req.responseType === "blob") body = await res.blob();
    else if (req.responseType === "arraybuffer")
      body = await res.arrayBuffer();
    else body = await res.text();
  }
  const headers = {};
  res.headers.forEach((value, key) => {
    headers[key.toLowerCase()] = value;
  });
  return { status: res.status, statusText: res.statusText, headers, body };
}

function xhrTransport(req) {
  return new Promise((resolve, reject) => {
    const XHR = root.XMLHttpRequest;
    if (typeof XHR !== "function") {
      const error = new TypeError("XMLHttpRequest is not available");
      error.baseAjaxCode = "UNSUPPORTED";
      reject(error);
      return;
    }
    const xhr = new XHR();
    let settled = false;
    const binary =
      req.responseType === "blob" || req.responseType === "arraybuffer";

    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      if (req.signal) req.signal.removeEventListener("abort", onAbort);
      fn(value);
    };
    const onAbort = () => {
      try {
        xhr.abort();
      } catch (e) {
        /* ignore */
      }
      finish(reject, abortedError());
    };
    const emitProgress = (callback, event) => {
      if (typeof callback !== "function") return;
      try {
        callback({
          loaded: event.loaded,
          total: event.lengthComputable ? event.total : null,
          lengthComputable: Boolean(event.lengthComputable),
        });
      } catch (e) {
        /* never let a progress callback break the request */
      }
    };

    xhr.open(req.method, req.url, true);
    xhr.withCredentials = req.credentials === "include";
    if (binary) xhr.responseType = req.responseType;
    Object.keys(req.headers).forEach((key) =>
      xhr.setRequestHeader(key, req.headers[key]),
    );

    xhr.onload = () =>
      finish(resolve, {
        status: xhr.status,
        statusText: xhr.statusText,
        headers: parseRawHeaders(xhr.getAllResponseHeaders()),
        body:
          req.method === "HEAD"
            ? null
            : binary
              ? xhr.response
              : xhr.responseText,
      });
    xhr.onerror = () =>
      finish(reject, new TypeError("Network request failed"));
    xhr.onabort = () => finish(reject, abortedError());
    if (xhr.upload && req.onUploadProgress) {
      xhr.upload.onprogress = (e) => emitProgress(req.onUploadProgress, e);
    }
    if (req.onDownloadProgress) {
      xhr.onprogress = (e) => emitProgress(req.onDownloadProgress, e);
    }

    if (req.signal) {
      if (req.signal.aborted) {
        onAbort();
        return;
      }
      req.signal.addEventListener("abort", onAbort, { once: true });
    }
    xhr.send(req.body === null ? null : req.body);
  });
}

/** Adapter for legacy projects: routes requests through an existing jQuery. */
function createJqueryTransport($) {
  return function jqueryTransport(req) {
    return new Promise((resolve, reject) => {
      if (
        req.responseType === "blob" ||
        req.responseType === "arraybuffer"
      ) {
        const error = new TypeError(
          'The jQuery transport does not support binary responses; use transport "fetch"',
        );
        error.baseAjaxCode = "UNSUPPORTED";
        reject(error);
        return;
      }
      const jq = $.ajax({
        url: req.url,
        type: req.method,
        data: req.body === null ? undefined : req.body,
        processData: false,
        contentType: false,
        dataType: "text",
        headers: req.headers,
        cache: true,
        global: false,
        timeout: 0,
        xhrFields: { withCredentials: req.credentials === "include" },
      });
      const onAbort = () => jq.abort();
      const cleanup = () => {
        if (req.signal) req.signal.removeEventListener("abort", onAbort);
      };
      const toRaw = (xhr) => ({
        status: xhr.status,
        statusText: xhr.statusText,
        headers: parseRawHeaders(xhr.getAllResponseHeaders()),
        body: req.method === "HEAD" ? null : xhr.responseText,
      });
      jq.done((data, textStatus, xhr) => {
        cleanup();
        resolve(toRaw(xhr));
      }).fail((xhr, textStatus) => {
        cleanup();
        if (textStatus === "abort") reject(abortedError());
        else if (!xhr.status)
          reject(new TypeError("Network request failed"));
        else resolve(toRaw(xhr));
      });
      if (req.signal) {
        if (req.signal.aborted) onAbort();
        else req.signal.addEventListener("abort", onAbort, { once: true });
      }
    });
  };
}

const transports = Object.freeze({
  fetch: fetchTransport,
  xhr: xhrTransport,
  jquery: createJqueryTransport,
});

export { fetchTransport, xhrTransport, createJqueryTransport, transports };
