import { CODES, STATUS_HINTS } from "./constants.js";
import { redactURL } from "./redact.js";
import { isObject, isPlainObject, upper } from "./utils.js";

class ApiError extends Error {
  constructor(message, details) {
    super(message);
    const d = details || {};
    this.name = "ApiError";
    this.code = d.code || CODES.HTTP_ERROR;
    this.status = d.status || 0;
    this.statusText = d.statusText || "";
    this.data = d.data === undefined ? null : d.data;
    this.response = this.data; // legacy alias (v1 exposed `response`)
    this.headers = d.headers || {};
    this.url = d.url;
    this.method = d.method;
    this.correlationId = d.correlationId;
    this.attempts = d.attempts || 1;
    if (d.cause !== undefined) this.cause = d.cause;
  }

  get isHttp() {
    return this.code === CODES.HTTP_ERROR;
  }
  get isTimeout() {
    return this.code === CODES.TIMEOUT;
  }
  get isNetwork() {
    return this.code === CODES.NETWORK_ERROR;
  }
  get isAborted() {
    return this.code === CODES.ABORTED;
  }
  get isAuth() {
    return this.code === CODES.AUTH_ERROR;
  }

  toJSON() {
    return {
      name: this.name,
      message: this.message,
      code: this.code,
      status: this.status,
      statusText: this.statusText,
      url: this.url,
      method: this.method,
      correlationId: this.correlationId,
      attempts: this.attempts,
    };
  }
}

const isApiError = (e) => e instanceof ApiError;

function errorContext(job, options) {
  if (job) {
    return {
      url: redactURL(job.url),
      method: job.method,
      correlationId: job.correlationId,
    };
  }
  const o = options || {};
  return {
    url: typeof o.url === "string" ? redactURL(o.url) : undefined,
    method: o.method ? upper(o.method) : undefined,
    correlationId: o.correlationId,
  };
}

function makeError(job, code, message, extra, options) {
  return new ApiError(message, {
    ...errorContext(job, options),
    code,
    ...extra,
  });
}

function extractMessage(data, fallback) {
  if (isPlainObject(data)) {
    if (typeof data.error === "string" && data.error) return data.error;
    if (isObject(data.error) && typeof data.error.message === "string") {
      return data.error.message;
    }
    if (typeof data.message === "string" && data.message)
      return data.message;
  } else if (
    typeof data === "string" &&
    data.length > 0 &&
    data.length <= 200 &&
    data.trim()[0] !== "<"
  ) {
    return data;
  }
  return fallback;
}

export { ApiError, isApiError, errorContext, makeError, extractMessage };
