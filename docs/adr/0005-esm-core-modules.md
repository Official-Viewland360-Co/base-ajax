# 0005 - ESM core modules

- **Status:** Accepted
- **Date:** 2026-12-12
- **Deciders:** BaseAjax maintainers
- **Related:** `src/core/**`, `src/index.js`, `src/umd.js`, `src/all.js`,
  `src/all.umd.js`, `rollup.config.mjs`, `package.json`,
  `types/baseAjax.d.ts`, `tests/setup.js`, `tests/singleton.test.js`,
  `scripts/check-version.mjs`, ADR 0004

## Context

The v2.x core shipped as a single UMD IIFE in `src/baseAjax.js`. It published
the API on `globalThis.BaseAjax` as a side effect, and `src/index.js` imported
it only to read that global. The plugin layer was already ESM, but the core was
one monolithic module: every import pulled the whole runtime, tree-shaking
could not remove unused features, and the UMD wrapper made the module boundary
depend on a global.

The public API was already stable and fully covered by tests, so the refactor
could be done without changing consumer-facing behavior.

## Decision

Author the core as native ES modules under `src/core/`:

- `runtime.js` - the single `root` environment lookup.
- `constants.js` - frozen constants, error codes and the version string.
- `utils.js` - shared helpers (headers, config merge, signals, parsing).
- `config.js` - `DEFAULTS`, key registries, `mergeConfig`,
  `normalizeLegacy`, `checkEnums`.
- `redact.js` - structured logging and redaction.
- `errors.js` - `ApiError` and error helpers.
- `body.js` - query/body helpers.
- `transports.js` - fetch, XHR and jQuery transports.
- `interceptors.js` - request/response/error interceptor stacks.
- `client.js` - `createClient` and the request pipeline.
- `index.js` - the frozen default client and the named API.

`src/index.js` becomes a pure ESM entry (no global side effect). The UMD
bundles use separate default-only entries: `src/umd.js` for the core and
`src/all.umd.js` for the combined client. `src/all.js` keeps the named ESM/CJS
combined entry. `package.json` only marks the built UMD files as
`sideEffects`.

## Consequences

- The public package API is unchanged: default export, named exports, CJS
  interop, `base-ajax/all`, and the one-file UMD bundles still work.
- `import "base-ajax"` no longer creates `globalThis.BaseAjax`; only the UMD
  builds do. This is intentional and matches how modern ESM libraries behave.
- Tests import the ESM core from `src/index.js`; `tests/setup.js` publishes the
  same frozen object as `globalThis.BaseAjax` for the existing suite.
- `scripts/check-version.mjs` now checks `src/core/constants.js`.
- Tree-shaking is possible for consumers of the ESM source. The UMD/CJS
  bundles still include the full client by design.
- More files and a slightly more complex Rollup configuration (separate
  default-only UMD entries); the build and export tests cover that risk.

## Alternatives

- Keep the UMD IIFE as the source of truth and accept that tree-shaking is
  impossible (the v2.0.x status quo).
- Keep a single ESM module instead of splitting by responsibility; this would
  remove the global side effect but not improve navigation or testability.
- Publish ESM only; rejected because `<script>` users and the single-file
  browser bundle are part of the documented package surface.

## Migration

No consumer migration is required. Maintainers should update imports from the
old `src/baseAjax.js` to the relevant `src/core/` module, and keep the UMD
entries free of named exports so Rollup can emit a single default global.
