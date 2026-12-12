import { wrapClient } from "./_wrap.js";

function defaultNow() {
  const perf = globalThis.performance;
  return perf && typeof perf.now === "function" ? perf.now() : Date.now();
}

/** Resolves the HTTP verb for a middleware invocation (`request()` carries it in cfg). */
function verbOf(method, args) {
  if (method !== "REQUEST") return method;
  const first = args[0];
  const verb = first && typeof first === "object" ? first.method : null;
  return String(verb || "GET").toUpperCase();
}

/**
 * Collects per-method call/error/duration statistics for a client.
 *
 * The returned handle stays live after other plugins are composed on top of
 * the wrapped client, because it is exposed through an accessor whose getters
 * read the current counters.
 *
 * @example
 * const client = metrics(base);
 * await client.get("/users");
 * client.metrics.count;   // 1
 * client.metrics.avgMs;   // average latency in ms
 * client.metrics.byMethod().GET; // { count, errors, totalMs, avgMs }
 * client.metrics.reset();
 */
export function metrics(client, options = {}) {
  const now = typeof options.now === "function" ? options.now : defaultNow;
  let count = 0;
  let errors = 0;
  let totalMs = 0;
  const methods = new Map();

  function statsFor(verb) {
    let stats = methods.get(verb);
    if (!stats) {
      stats = { count: 0, errors: 0, totalMs: 0 };
      methods.set(verb, stats);
    }
    return stats;
  }

  const middleware = (originalFn, method) => (...args) => {
    const verb = verbOf(method, args);
    const startedAt = now();
    const stats = statsFor(verb);
    count += 1;
    stats.count += 1;

    function settle(failed) {
      const elapsed = now() - startedAt;
      totalMs += elapsed;
      stats.totalMs += elapsed;
      if (failed) {
        errors += 1;
        stats.errors += 1;
      }
    }

    let pending;
    try {
      pending = Promise.resolve(originalFn(...args));
    } catch (error) {
      settle(true);
      return Promise.reject(error);
    }

    return pending.then(
      (value) => {
        settle(false);
        return value;
      },
      (error) => {
        settle(true);
        throw error;
      },
    );
  };

  const handle = Object.freeze({
    get count() {
      return count;
    },
    get errors() {
      return errors;
    },
    get totalMs() {
      return totalMs;
    },
    get avgMs() {
      return count ? totalMs / count : 0;
    },
    byMethod: () => {
      const out = {};
      methods.forEach((stats, verb) => {
        out[verb] = {
          count: stats.count,
          errors: stats.errors,
          totalMs: stats.totalMs,
          avgMs: stats.count ? stats.totalMs / stats.count : 0,
        };
      });
      return out;
    },
    reset: () => {
      count = 0;
      errors = 0;
      totalMs = 0;
      methods.clear();
    },
  });

  // Use an accessor rather than a data property: `wrapClient` copies
  // descriptors, so a later composition keeps reading the live handle instead
  // of freezing an early value.
  return wrapClient(client, middleware, {
    get metrics() {
      return handle;
    },
  });
}
