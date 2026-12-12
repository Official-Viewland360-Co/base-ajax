import { isBinary, isInstance, isObject, isPlainObject } from "./utils.js";

function appendParams(searchParams, source) {
  if (source === null || source === undefined) return;
  if (isInstance("URLSearchParams", source)) {
    source.forEach((value, key) => searchParams.append(key, value));
    return;
  }
  if (typeof source === "string") {
    new URLSearchParams(source.replace(/^\?/, "")).forEach((value, key) =>
      searchParams.append(key, value),
    );
    return;
  }
  if (!isObject(source)) {
    throw new TypeError(
      "Query parameters must be an object, string or URLSearchParams",
    );
  }
  Object.keys(source).forEach((key) => {
    const value = source[key];
    const values = Array.isArray(value) ? value : [value];
    values.forEach((item) => {
      if (item === null || item === undefined) return;
      if (item instanceof Date)
        searchParams.append(key, item.toISOString());
      else if (isObject(item))
        searchParams.append(key, JSON.stringify(item));
      else searchParams.append(key, String(item));
    });
  });
}

/** Returns { body, contentType } - never mangles binary / form payloads. */
function prepareBody(data) {
  if (data === null || data === undefined)
    return { body: null, contentType: null };
  if (
    isInstance("FormData", data) ||
    isInstance("URLSearchParams", data) ||
    isInstance("Blob", data) ||
    isBinary(data) ||
    typeof data === "string"
  ) {
    return { body: data, contentType: null };
  }
  if (typeof data === "function" || typeof data === "symbol") {
    throw new TypeError("Request data cannot be a function or symbol");
  }
  const json = JSON.stringify(data);
  return {
    body: json === undefined ? null : json,
    contentType: "application/json; charset=utf-8",
  };
}

function canOverrideBody(data) {
  return (
    data === null ||
    data === undefined ||
    isPlainObject(data) ||
    isInstance("FormData", data) ||
    isInstance("URLSearchParams", data)
  );
}

/** Copies the payload (never mutates the caller's object) and adds the override field. */
function applyBodyOverride(data, method, field) {
  if (isInstance("FormData", data)) {
    const copy = new FormData();
    data.forEach((value, key) => copy.append(key, value));
    copy.set(field, method);
    return copy;
  }
  if (isInstance("URLSearchParams", data)) {
    const copy = new URLSearchParams(data);
    copy.set(field, method);
    return copy;
  }
  return { ...(data || {}), [field]: method };
}

function parseBody(raw, responseType, contentType) {
  if (raw === null || raw === undefined) return null;
  if (responseType === "blob" || responseType === "arraybuffer") return raw;
  const text = String(raw).replace(/^\uFEFF/, "");
  if (text === "") return null;
  const wantsJson =
    responseType === "json" ||
    (responseType === "auto" && /json/i.test(contentType || ""));
  return wantsJson ? JSON.parse(text) : text;
}

function parseBodyLenient(raw, responseType, contentType) {
  try {
    return parseBody(raw, responseType, contentType);
  } catch (e) {
    return typeof raw === "string" ? raw : null;
  }
}

export {
  appendParams,
  prepareBody,
  canOverrideBody,
  applyBodyOverride,
  parseBody,
  parseBodyLenient,
};
