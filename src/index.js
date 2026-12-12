/**
 * ESM entry point for BaseAjax.
 *
 * The core lives in `src/core/` as ordinary ES modules. The default export is
 * the frozen, ready-to-use client with the named API attached, so both of
 * these work:
 *
 * ```js
 * import BaseAjax from "base-ajax";
 * import BaseAjax, { ApiError, createClient } from "base-ajax";
 * ```
 */
export { default } from "./core/index.js";
export * from "./core/index.js";
