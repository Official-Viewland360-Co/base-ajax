# Changelog

## 2.1.0

### Minor Changes

- Add `retry.onRetry`, an allowlisted `fetchOptions` passthrough, lazy structured logging, the `metrics` plugin, cache `maxEntries` (LRU) and `staleIfError`, queue `maxQueue` with `QueueOverflowError`, and circuit-breaker `onStateChange`.
- Split the core into ES modules under `src/core/` and add default-only UMD entries (`src/umd.js`, `src/all.umd.js`). The public API, CommonJS interop, `base-ajax/all` entry and the single-file UMD bundles are unchanged (ADR 0005).

### Patch Changes

- Reject caller-supplied credential headers (`Authorization`, `Cookie`, `X-Api-Key`, ...) for untrusted origins with `UNTRUSTED_ORIGIN`.
- Keep the log envelope authoritative, redact free-form error messages, and cover `key`/`sig` query parameters in redaction.
- Classify token-provider failures as `AUTH_ERROR`; they are no longer retried as network errors.
- Copy `fetchOptions` in `getConfig()` and make `__proto__` option keys inert.
- Guard async observers and `shouldCount`, and limit cache `staleIfError` to transient failures so aborts and auth errors are not masked.
- Fix a `trustedOrigins` memo key collision and honour client-level `bustCache` in the cache plugin.

### Known Limitations

- Default cache/dedupe keys are identity-blind. Pass a custom `keyFn` when one client serves multiple users; see `docs/adr/0002-cache-key-scoping.md`.
