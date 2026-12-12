import { root } from "./runtime.js";

function deepFreeze(obj) {
  Object.getOwnPropertyNames(obj).forEach((key) => {
    const value = obj[key];
    if (
      value !== null &&
      typeof value === "object" &&
      !Object.isFrozen(value)
    ) {
      deepFreeze(value);
    }
  });
  return Object.freeze(obj);
}

/* ====================================================================
 * 2. Small utilities
 * ================================================================== */

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const isObject = (v) => v !== null && typeof v === "object";
const upper = (v) => String(v).toUpperCase();

function isPlainObject(v) {
  if (!isObject(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

function isInstance(name, value) {
  return typeof root[name] === "function" && value instanceof root[name];
}

function isBinary(v) {
  return (
    isInstance("Blob", v) ||
    isInstance("ArrayBuffer", v) ||
    (typeof ArrayBuffer !== "undefined" && ArrayBuffer.isView(v)) ||
    isInstance("ReadableStream", v)
  );
}

function uid() {
  const c = root.crypto;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  if (c && typeof c.getRandomValues === "function") {
    return Array.from(c.getRandomValues(new Uint8Array(16)), (b) =>
      b.toString(16).padStart(2, "0"),
    ).join("");
  }
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}

function compact(obj) {
  // Null prototype: an own `__proto__` key must stay a plain property and
  // must not change the prototype of the compacted config.
  const out = Object.create(null);
  Object.keys(obj || {}).forEach((key) => {
    if (obj[key] !== undefined) out[key] = obj[key];
  });
  return out;
}

function normalizeHeaders(input) {
  const out = Object.create(null);
  if (!input) return out;
  if (typeof input.forEach === "function" && !isPlainObject(input)) {
    input.forEach((value, key) => {
      out[String(key).toLowerCase()] = String(value);
    });
    return out;
  }
  Object.keys(input).forEach((key) => {
    const value = input[key];
    out[key.toLowerCase()] =
      value === null || value === undefined ? null : String(value);
  });
  return out;
}

/** Case-insensitive merge. A `null` / `undefined` value removes a header. */
function mergeHeaders(...sets) {
  const out = Object.create(null);
  sets.forEach((set) => {
    const normalized = normalizeHeaders(set);
    Object.keys(normalized).forEach((key) => {
      if (normalized[key] === null) delete out[key];
      else out[key] = normalized[key];
    });
  });
  return out;
}

function toTimeout(value, fallback) {
  if (value === null || value === Infinity || value === 0) return 0;
  if (typeof value === "number" && Number.isFinite(value) && value > 0)
    return value;
  return fallback;
}

function toNumber(value, fallback, min) {
  return typeof value === "number" && Number.isFinite(value) && value >= min
    ? value
    : fallback;
}

function abortedError() {
  const error = new Error("Aborted");
  error.name = "AbortError";
  return error;
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) {
      reject(abortedError());
      return;
    }
    let timer = null;
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortedError());
    };
    timer = setTimeout(() => {
      if (signal) signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    if (signal) signal.addEventListener("abort", onAbort, { once: true });
  });
}

function linkSignals(signals) {
  const active = signals.filter(Boolean);
  const Signal = root.AbortSignal;
  if (typeof Signal === "function" && typeof Signal.any === "function") {
    try {
      return { signal: Signal.any(active), dispose: () => {} };
    } catch (e) {
      /* cross-realm signal: fall back to manual linking */
    }
  }
  const controller = new AbortController();
  const cleanups = [];
  const abort = () => controller.abort();
  active.forEach((signal) => {
    if (signal.aborted) {
      abort();
    } else {
      signal.addEventListener("abort", abort, { once: true });
      cleanups.push(() => signal.removeEventListener("abort", abort));
    }
  });
  return {
    signal: controller.signal,
    dispose: () => cleanups.forEach((fn) => fn()),
  };
}

function parseRawHeaders(raw) {
  const out = {};
  String(raw || "")
    .split(/\r?\n/)
    .forEach((line) => {
      const index = line.indexOf(":");
      if (index <= 0) return;
      const key = line.slice(0, index).trim().toLowerCase();
      const value = line.slice(index + 1).trim();
      out[key] = key in out ? `${out[key]}, ${value}` : value;
    });
  return out;
}

function parseRetryAfter(value) {
  if (value === undefined || value === null || value === "") return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = Date.parse(value);
  return Number.isNaN(date) ? null : Math.max(0, date - Date.now());
}

function readCookie(cookieString, name) {
  if (typeof cookieString !== "string") return null;
  const parts = cookieString.split(";");
  for (let i = 0; i < parts.length; i += 1) {
    const index = parts[i].indexOf("=");
    if (index < 0) continue;
    if (parts[i].slice(0, index).trim() === name) {
      const raw = parts[i].slice(index + 1).trim();
      try {
        return decodeURIComponent(raw);
      } catch (e) {
        return raw;
      }
    }
  }
  return null;
}

export {
  deepFreeze,
  hasOwn,
  isObject,
  upper,
  isPlainObject,
  isInstance,
  isBinary,
  uid,
  compact,
  normalizeHeaders,
  mergeHeaders,
  toTimeout,
  toNumber,
  abortedError,
  sleep,
  linkSignals,
  parseRawHeaders,
  parseRetryAfter,
  readCookie,
};
