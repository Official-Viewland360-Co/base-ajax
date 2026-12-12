// Frozen constants shared by the core modules.

const VERSION = "2.0.1";

/* ====================================================================
 * 1. Constants
 * ================================================================== */

const ALLOWED_METHODS = Object.freeze([
  "GET",
  "POST",
  "PUT",
  "DELETE",
  "PATCH",
  "HEAD",
  "OPTIONS",
]);
const SAFE_METHODS = Object.freeze(["GET", "HEAD", "OPTIONS"]);
const QUERY_METHODS = Object.freeze(["GET", "HEAD"]);
const LOG_LEVELS = Object.freeze({
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
  silent: 100,
});
const RESPONSE_TYPES = Object.freeze([
  "auto",
  "json",
  "text",
  "blob",
  "arraybuffer",
]);
const AUTH_MODES = Object.freeze(["none", "cookie", "memory", "storage"]);
const OVERRIDE_MODES = Object.freeze([false, "header", "body"]);
// Only these Fetch API init fields may be forwarded via `fetchOptions`.
const FETCH_OPTION_KEYS = Object.freeze([
  "redirect",
  "mode",
  "keepalive",
  "referrerPolicy",
  "cache",
  "integrity",
]);

const CODES = Object.freeze({
  HTTP_ERROR: "HTTP_ERROR",
  TIMEOUT: "TIMEOUT",
  NETWORK_ERROR: "NETWORK_ERROR",
  ABORTED: "ABORTED",
  PARSE_ERROR: "PARSE_ERROR",
  INVALID_REQUEST: "INVALID_REQUEST",
  UNTRUSTED_ORIGIN: "UNTRUSTED_ORIGIN",
  AUTH_ERROR: "AUTH_ERROR",
});

const SENSITIVE_KEY =
  /(pass(word)?|token|secret|authori[sz]ation|api[-_]?key|session|cookie|csrf|xsrf|signature|credential|(^|[-_])(key|sig)([-_]|$))/i;
// Headers that carry credentials and must not leave a trusted origin unless
// the caller explicitly allowed the destination.
const SENSITIVE_HEADER =
  /^(authorization|proxy-authorization|cookie|x-api-key|x-auth-token|x-access-token|x-csrf-token|x-xsrf-token|api-key|apikey)$/;

const STATUS_HINTS = Object.freeze({
  400: "Bad request",
  401: "Unauthorized - session expired or token invalid",
  403: "Forbidden - access denied",
  404: "Not found - resource does not exist",
  408: "Request timeout",
  409: "Conflict",
  413: "Payload too large",
  422: "Unprocessable entity",
  429: "Too many requests",
  500: "Server error",
  502: "Bad gateway",
  503: "Service unavailable",
  504: "Gateway timeout",
});

// Legacy jQuery-style `dataType` -> modern `responseType`.
const DATA_TYPE_MAP = Object.freeze({
  json: "json",
  text: "text",
  html: "text",
  xml: "text",
  script: "text",
  blob: "blob",
  arraybuffer: "arraybuffer",
});

export {
  VERSION,
  ALLOWED_METHODS,
  SAFE_METHODS,
  QUERY_METHODS,
  LOG_LEVELS,
  RESPONSE_TYPES,
  AUTH_MODES,
  OVERRIDE_MODES,
  FETCH_OPTION_KEYS,
  CODES,
  SENSITIVE_KEY,
  SENSITIVE_HEADER,
  STATUS_HINTS,
  DATA_TYPE_MAP,
};
