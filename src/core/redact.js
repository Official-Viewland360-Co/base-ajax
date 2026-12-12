import { LOG_LEVELS, SENSITIVE_KEY } from "./constants.js";
import { root } from "./runtime.js";
import { hasOwn } from "./utils.js";

function redact(value, depth) {
  const level = depth || 0;
  if (value === null || typeof value !== "object") return value;
  if (level > 4) return "[Truncated]";
  if (value instanceof Error)
    return { name: value.name, message: value.message };
  if (Array.isArray(value))
    return value.slice(0, 20).map((v) => redact(v, level + 1));
  const out = {};
  Object.keys(value).forEach((key) => {
    out[key] = SENSITIVE_KEY.test(key)
      ? "[REDACTED]"
      : redact(value[key], level + 1);
  });
  return out;
}

function redactURL(input) {
  try {
    const url = new URL(input);
    Array.from(url.searchParams.keys()).forEach((key) => {
      if (SENSITIVE_KEY.test(key)) url.searchParams.set(key, "[REDACTED]");
    });
    url.username = "";
    url.password = "";
    url.hash = "";
    return url.toString().replace(/%5BREDACTED%5D/g, "[REDACTED]");
  } catch (e) {
    return String(input).split("?")[0];
  }
}

/** Best-effort redaction for free-form text such as a server error message. */
function redactText(value) {
  return String(value)
    .replace(/\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]+/gi, "$1 [REDACTED]")
    .replace(
      /([?&](?:token|key|sig|signature|secret|password|api[-_]?key)=)[^&\s]+/gi,
      "$1[REDACTED]",
    );
}

function createLogger(getConfig) {
  // Resolves the sink and method for a level, or null when the message
  // would be suppressed. `enabled()` and `emit()` share this so callers
  // can skip building expensive metadata without changing what is logged.
  const target = (level) => {
    const cfg = getConfig();
    const threshold = hasOwn(LOG_LEVELS, cfg.logLevel)
      ? LOG_LEVELS[cfg.logLevel]
      : LOG_LEVELS.warn;
    const weight = hasOwn(LOG_LEVELS, level) ? LOG_LEVELS[level] : threshold;
    if (weight < threshold) return null;
    const sink = cfg.logger || root.console;
    if (!sink) return null;
    const fn = typeof sink[level] === "function" ? sink[level] : sink.log;
    if (typeof fn !== "function") return null;
    return { sink, fn };
  };
  const emit = (level, message, meta) => {
    const resolved = target(level);
    if (!resolved) return;
    let line;
    try {
      // The envelope wins over metadata: a meta key such as `message`
      // must never replace the event name or the level.
      line = JSON.stringify({
        ...redact(meta || {}),
        level: level.toUpperCase(),
        message,
      });
    } catch (e) {
      line = JSON.stringify({ level: level.toUpperCase(), message });
    }
    try {
      resolved.fn.call(resolved.sink, line);
    } catch (e) {
      // A broken logger sink must not break the request.
    }
  };
  return {
    enabled: (level) => Boolean(target(level)),
    debug: (m, meta) => emit("debug", m, meta),
    info: (m, meta) => emit("info", m, meta),
    warn: (m, meta) => emit("warn", m, meta),
    error: (m, meta) => emit("error", m, meta),
  };
}

export { redact, redactURL, redactText, createLogger };
