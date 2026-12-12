/**
 * Public entry point of the BaseAjax plugin layer (`base-ajax/plugins`).
 *
 * Every plugin is a pure function `(client, options) => client'`; the returned
 * client is proxied, so plugins stack in any order. `compose` is sugar for
 * that reduction.
 */
export { wrapClient, buildCfgFromArgs, optionIndex, withOption, stableStringify } from "./_wrap.js";
export { dedupe } from "./dedupe.js";
export { cache } from "./cache.js";
export { circuitBreaker, CircuitOpenError } from "./circuit-breaker.js";
export { queue, QueueOverflowError } from "./queue.js";
export { trace, generateTraceparent } from "./trace.js";
export { mock } from "./mock.js";
export { metrics } from "./metrics.js";

/**
 * Applies plugins left to right, each wrapping the client returned by the
 * previous one. The *last* plugin is therefore the outermost layer and sees
 * the request first.
 *
 * The recommended nesting, outermost to innermost, is
 * `cache → dedupe → queue → breaker → trace`; pass that list in reverse
 * (innermost first) because `compose` folds left to right.
 *
 * @example
 * const client = compose(
 *   BaseAjax.createClient({ baseURL: "https://api.example.com" }),
 *   (c) => trace(c),
 *   (c) => circuitBreaker(c, { failureThreshold: 5 }),
 *   (c) => queue(c, { maxConcurrent: 4 }),
 *   (c) => dedupe(c),
 *   (c) => cache(c, { ttl: 30_000, staleWhileRevalidate: true }),
 * );
 */
export function compose(client, ...plugins) {
  return plugins.reduce((current, apply) => apply(current), client);
}
