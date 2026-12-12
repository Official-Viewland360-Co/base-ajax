import {
  AUTH_MODES,
  DATA_TYPE_MAP,
  LOG_LEVELS,
  OVERRIDE_MODES,
  RESPONSE_TYPES,
} from "./constants.js";
import {
  compact,
  deepFreeze,
  hasOwn,
  isPlainObject,
  mergeHeaders,
} from "./utils.js";

const DEFAULTS = deepFreeze({
  baseURL: "",
  timeout: 12000, // ms per attempt; 0 / null / Infinity disables
  headers: {},
  responseType: "auto",
  transport: "auto", // "auto" | "fetch" | "xhr" | "jquery" | function
  allowedOrigins: [],
  origin: null, // auto-detected from location.origin
  methodOverride: "header", // false | "header" | "body"
  methodOverrideHeader: "X-HTTP-Method-Override",
  methodOverrideField: "_method",
  methodOverrideMethods: ["PUT", "PATCH", "DELETE"],
  xRequestedWith: true,
  correlationHeader: null, // e.g. "X-Request-Id"
  bustCache: false,
  fullResponse: false,
  logLevel: "warn",
  logger: null, // console-like sink: { debug, info, warn, error }
  fetch: null, // custom fetch (advanced / tests)
  fetchOptions: null, // allowlisted Fetch API init fields (never method/headers/body)
  document: null, // custom document (advanced / tests)
  jquery: null, // jQuery instance for transport "jquery"
  retry: {
    count: 0,
    delay: 1000,
    maxDelay: 30000,
    factor: 2,
    jitter: true,
    methods: ["GET", "HEAD", "OPTIONS"],
    statuses: [408, 425, 429, 500, 502, 503, 504],
    onTimeout: true,
    onNetworkError: true,
    respectRetryAfter: true,
    maxRetryAfter: 60000,
    onRetry: null, // (info) => void, called before each backoff sleep
  },
  auth: {
    mode: "cookie", // "none" | "cookie" | "memory" | "storage"
    header: "Authorization",
    scheme: "Bearer",
    storage: "local", // "local" | "session" (mode "storage")
    storageKey: "token",
    storageArea: null, // custom Storage-like object (advanced / tests)
    getToken: null, // () => token | Promise<token>
    setToken: null, // (token) => void
    refresh: null, // async (client) => newToken | undefined
    refreshUrl: null,
    refreshMethod: "POST",
    tokenField: "accessToken",
    onUnauthorized: null, // (error, client) => void
  },
  csrf: {
    cookieName: "XSRF-TOKEN",
    headerName: "X-XSRF-TOKEN",
    metaName: "csrf-token",
  },
});

const REQUEST_KEYS = Object.freeze([
  "url",
  "method",
  "data",
  "params",
  "signal",
  "abortKey",
  "idempotencyKey",
  "contentType",
  "withAuth",
  "token",
  "credentials",
  "skipRefresh",
  "validateStatus",
  "onUploadProgress",
  "onDownloadProgress",
  "correlationId",
]);
const LEGACY_KEYS = Object.freeze([
  "dataType",
  "retryCount",
  "retryDelay",
  "cache",
]);
const KNOWN_KEYS = new Set([
  ...Object.keys(DEFAULTS),
  ...REQUEST_KEYS,
  ...LEGACY_KEYS,
]);
const NESTED_KEYS = Object.freeze(["retry", "auth", "csrf"]);

function mergeConfig(base, override) {
  const o = compact(override);
  const out = { ...base, ...o };
  NESTED_KEYS.forEach((key) => {
    if (isPlainObject(o[key]))
      out[key] = { ...base[key], ...compact(o[key]) };
  });
  out.headers = mergeHeaders(base.headers, o.headers);
  return out;
}

function normalizeLegacy(options) {
  const o = { ...(options || {}) };
  if (o.dataType !== undefined && o.responseType === undefined) {
    o.responseType =
      DATA_TYPE_MAP[String(o.dataType).toLowerCase()] || "auto";
  }
  delete o.dataType;

  if (typeof o.retry === "number") o.retry = { count: o.retry };
  else if (o.retry === false) o.retry = { count: 0 };
  if (o.retryCount !== undefined)
    o.retry = {
      ...(isPlainObject(o.retry) ? o.retry : {}),
      count: o.retryCount,
    };
  if (o.retryDelay !== undefined)
    o.retry = {
      ...(isPlainObject(o.retry) ? o.retry : {}),
      delay: o.retryDelay,
    };
  delete o.retryCount;
  delete o.retryDelay;

  if (o.cache === false && o.bustCache === undefined) o.bustCache = true;
  delete o.cache;
  return o;
}

function checkEnums(settings, fail) {
  if (!RESPONSE_TYPES.includes(settings.responseType)) {
    fail(`Unsupported responseType "${settings.responseType}"`);
  }
  if (!OVERRIDE_MODES.includes(settings.methodOverride)) {
    fail(`Unsupported methodOverride "${settings.methodOverride}"`);
  }
  if (!hasOwn(LOG_LEVELS, settings.logLevel)) {
    fail(`Unsupported logLevel "${settings.logLevel}"`);
  }
  if (
    !isPlainObject(settings.auth) ||
    !AUTH_MODES.includes(settings.auth.mode)
  ) {
    fail(`Unsupported auth.mode "${settings.auth && settings.auth.mode}"`);
  }
}

export {
  DEFAULTS,
  REQUEST_KEYS,
  LEGACY_KEYS,
  KNOWN_KEYS,
  NESTED_KEYS,
  mergeConfig,
  normalizeLegacy,
  checkEnums,
};
