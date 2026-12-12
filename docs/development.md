# Development guide

This guide covers everything you need to work on BaseAjax itself: local setup,
the scripts, the repository layout, the plugin contract, adding options and
plugins, testing, documentation and the release flow.

For the short version, read [CONTRIBUTING.md](../CONTRIBUTING.md). This document
adds the implementation details.

## Requirements

- Node.js 20 or newer. CI runs the suite on Node 20, 22 and 24. The published
  package still declares `engines.node >= 18`.
- npm. The repository uses `package-lock.json`; do not switch package managers.
- A browser-like test environment is not required: Vitest uses `happy-dom`.

## Setup

```bash
git clone https://github.com/Official-Viewland360-Co/base-ajax.git
cd base-ajax
npm ci
npm run build
```

`npm ci` installs the exact locked dependency tree. Do not run `npm install` for
a normal change; it rewrites the lockfile.

`npm run build` is not needed for unit tests, but it is needed for
`npm run test:browser`, `npm run check:size`, `npm run verify:exports` and the
examples page, because all of them read `dist/`.

## Repository layout

```text
src/
  core/
    runtime.js       environment lookup shared by the core modules
    constants.js     frozen constants and the version string
    utils.js         shared helpers (headers, config merge, signals)
    config.js        DEFAULTS, key registries, normalize/validate
    redact.js        structured logging and redaction
    errors.js        ApiError and error helpers
    body.js          query string and request/response body helpers
    transports.js    fetch, XHR and jQuery transports
    interceptors.js  request/response/error interceptor stacks
    client.js        createClient and the request pipeline
    index.js         the frozen core singleton and named API
  index.js           ESM entry
  all.js             combined entry: core + every official plugin
  umd.js             UMD-only core entry (default export)
  all.umd.js         UMD-only combined entry (default export)
  plugins/
    index.js         plugin entry point and compose()
    _wrap.js         shared plugin plumbing (wrapClient, option helpers)
    cache.js         cache plugin
    dedupe.js        in-flight dedupe plugin
    queue.js         concurrency limiter and queue plugin
    circuit-breaker.js
    trace.js
    mock.js
    metrics.js
types/
  baseAjax.d.ts      hand-written declarations for the core
  plugins.d.ts       hand-written declarations for the plugin layer
  all.d.ts           declarations for base-ajax/all
tests/
  setup.js           loads the ESM core and sets globalThis.BaseAjax
  **/*.test.js       Vitest unit tests (happy-dom)
  types/*.test-d.ts  type tests compiled by tsc
  browser/           bundle test against dist (build required)
  property/          fast-check property tests
docs/
  index.html         hand-maintained Persian documentation
  en/content.html    hand-maintained English prose
  en.html            generated English page (do not edit)
scripts/             build, docs, size, syntax, version and export checks
examples/            offline demo page and its README
benchmarks/          tinybench benchmark for the core
dist/                Rollup output (gitignored)
```

Keep `src/` dependency-free and browser-safe. Do not import Node built-ins into
runtime files, and do not add runtime dependencies.

## Scripts

| Command | Purpose |
| ------- | ------- |
| `npm test` | Run every Vitest unit and plugin test. |
| `npm run test:watch` | Run Vitest in watch mode. |
| `npm run test:coverage` | Run tests with the V8 coverage provider and thresholds. |
| `npm run test:types` | Type-test the declarations with `vitest run --typecheck tests/types`. |
| `npm run typecheck` | `tsc --noEmit` over `types/`, `tests/types/` and `src/`. |
| `npm run lint` / `npm run check:syntax` | `node --check` every JavaScript file. |
| `npm run build` | Build all Rollup bundles into `dist/`. |
| `npm run build:watch` | Rebuild on change. |
| `npm run check:size` | Fail when a minified UMD bundle exceeds its gzip budget. |
| `npm run check:version` | Keep `VERSION`, the banner and the type header in sync with `package.json`. |
| `npm run check:docs` | Structural and interaction checks for `docs/index.html`. |
| `npm run check:docs-en` | Structural and interaction checks for `docs/en.html`. |
| `npm run verify:exports` | Verify `base-ajax/all` through both ESM and CommonJS. |
| `npm run verify` | The CI gate: version, syntax, typecheck, type tests, coverage, build, size and exports. |
| `npm run test:browser` | Build, then run the real minified bundle in happy-dom. |
| `npm run test:property` | Run the property tests in `tests/property`. |
| `npm run bench` | Build and run `benchmarks/core.bench.js`. |
| `npm run serve:examples` | Serve `examples/` on port 5173. |
| `npm run serve:docs` | Serve `docs/` on port 5174. |

Run `npm run verify` before opening a pull request. CI also runs
`node scripts/check-docs.mjs`, `node scripts/check-docs-en.mjs` and
`npm pack --dry-run`, and it runs `npm audit --omit=dev` in a separate job.

### Coverage thresholds

`vitest.config.js` enforces:

| Metric | Threshold |
| ------ | --------- |
| statements | 73 |
| branches | 63 |
| functions | 78 |
| lines | 76 |

Do not lower these thresholds to make a change pass; add tests instead.

## Plugin middleware contract

A plugin is a pure function:

```js
export function myPlugin(client, options = {}) {
  const middleware = (originalFn, method) => (...args) => {
    // `method` is "REQUEST" for client.request(), otherwise the HTTP verb.
    // Do any pre-work, then call the next layer:
    return originalFn(...args);
  };

  return wrapClient(client, middleware, {
    // Optional extra handles exposed on the wrapped client.
  });
}
```

Key points:

- `wrapClient` never mutates the base client. It builds a new frozen object,
  copies property descriptors (so getters stay live), and wraps `request` plus
  every shortcut with the middleware.
- The middleware signature is `(originalFn, methodKey) => (...args) => Promise`.
  `methodKey` is `"REQUEST"` for `client.request(opts)` or one of `"GET"`,
  `"HEAD"`, `"POST"`, `"PUT"`, `"PATCH"`, `"DELETE"`, `"OPTIONS"` for shortcuts.
- `originalFn` is already bound to the inner client. Return its promise, or a
  promise that settles when it does. Always release resources in both resolve and
  reject paths.
- Plugin-only options (such as `queue`'s `priority`) must be stripped before the
  request reaches the core, or the core emits an "Unknown option was ignored"
  warning. Use `withoutPriority` as a template.
- Use the helpers in `_wrap.js`:
  - `optionIndex(method)` gives the position of the per-request options object.
  - `buildCfgFromArgs(method, args)` reconstructs the config for key derivation.
  - `withOption(args, index, value)` returns a copy with one argument replaced.
  - `stableStringify(value)` builds deterministic cache/dedupe keys.
- Expose live counters through getters (or an accessor descriptor), not as
  snapshotted data properties. `wrapClient` copies descriptors; a plain value
  would freeze at composition time. See `metrics` and `dedupe` for examples.

`compose(client, ...plugins)` folds left to right, so the **last** plugin is the
outermost layer and sees the request first. The recommended nesting, outermost to
innermost, is `cache → dedupe → queue → circuitBreaker → trace`; pass it in
reverse to `compose`.

## Adding an option

1. Add the key and its default to `DEFAULTS` in `src/core/config.js`. The key is
   automatically registered in `KNOWN_KEYS`, so the unknown-option warning stays
   quiet. Use `REQUEST_KEYS` for per-request-only options and `LEGACY_KEYS` for
   deprecated aliases.
2. Implement the behavior where the request is built or dispatched:
   - `buildJob` for URL, headers, body, method and retry policy.
   - `buildHeaders` for auth, CSRF and correlation headers.
   - `dispatchOnce` / `resolveTransport` for transport-level behavior.
   - `execute`, `sendWithRetry` or `run` for logging, retry and refresh behavior.
3. Validate enums or ranges early (`checkEnums`, `toNumber`, `toTimeout`) and
   throw `INVALID_REQUEST` with a useful message.
4. Update `types/baseAjax.d.ts` (`RequestOptions` and any related interfaces) and
   add a type test in `tests/types/` when the public surface changes.
5. Add unit tests for the new behavior, including an edge case and a regression
   case. If the option is per-request, test both client-level and request-level
   usage.
6. Update `README.md`, `README.en.md` and the relevant docs page.
7. Add a changeset (see below). This is an additive `2.x` line; do not break the
   public API without a major release discussion.

For a transport-only option, prefer an allowlist over passing arbitrary keys
through. `fetchOptions` is the model: only `redirect`, `mode`, `keepalive`,
`referrerPolicy`, `cache` and `integrity` are forwarded, while `method`,
`headers`, `body`, `credentials` and `signal` stay owned by the core.

## Adding a plugin

1. Create `src/plugins/my-plugin.js` and export a function
   `myPlugin(client, options = {})`.
2. Build middleware and return `wrapClient(client, middleware, { myPlugin: handle })`.
3. Export it from `src/plugins/index.js`. The combined entry (`src/all.js`)
   re-exports the plugin index, so the UMD bundle and `base-ajax/all` pick it up
   automatically.
4. Add the option and handle types to `types/plugins.d.ts`, including the handle
   on `WrappedClient`.
5. Add tests under `tests/plugins/`. Cover the success path, the failure path,
   option defaults and composition with another plugin.
6. Add the plugin to the README import lists and to the plugin section of
   `README.md` / `README.en.md`; update `examples/README.md` if the demo uses it.
7. Add a changeset.

Plugin modules may import from `_wrap.js` and from other plugin modules, but must
not import Node built-ins, the core's private internals, or runtime dependencies.

## Tests and type tests

Unit tests use Vitest with `globals: true` and the `happy-dom` environment.
`tests/setup.js` imports the ESM core from `src/index.js` and exposes
`globalThis.BaseAjax`, so tests can call `BaseAjax.createClient(...)` and import
plugins directly from `src/plugins/*.js`.

Useful helpers in `tests/helpers.js`:

- `makeClient(fetchImpl, options)` — a silent client bound to a fake fetch.
- `jsonResponse(data, status)` / `textResponse(body, status, type)`.
- `deferredFetch()` — promises you resolve manually, for observing in-flight
  state without racing timers.
- `sleep(ms)` and `waitFor(predicate)`.

Prefer fake timers or `deferredFetch` for retry and queue timing. The suite
timeout is 10 seconds, so avoid long real sleeps.

Type tests live in `tests/types/*.test-d.ts` and use `expectTypeOf`. They are not
part of the default `npm test` run. Run them with:

```bash
npm run test:types
npx tsc --noEmit
```

The TypeScript config targets `ES2022`, uses `strict` and includes `types/`,
`tests/types/` and `src/`.

## Documentation

- `docs/index.html` is the hand-maintained Persian documentation. It is the
  source of truth for the docs pages.
- `docs/en/content.html` is the hand-maintained English prose.
- `docs/en.html` is generated from the Persian layout, the shared stylesheet and
  script, and `docs/en/content.html`. Never hand-edit it.

Regenerate the English page after editing either source:

```bash
node scripts/build-docs-en.mjs
# or
npm run build:docs-en
```

Validate both pages:

```bash
node scripts/check-docs.mjs
node scripts/check-docs-en.mjs
```

The checks use `happy-dom` and verify structure, anchor/nav integrity, tag
balance, inline-script execution, the theme toggle, the docs search, and (for the
English page) the language toggle and absence of Persian body text. If you change
element ids or the inline script, update the check scripts in the same change.

When adding a user-facing option or plugin, update `README.md`, `README.en.md`
and the HTML docs. Keep the Persian and English editions consistent.

## Changesets and release flow

User-facing changes need a changeset so the next release has a changelog. The
Changesets configuration lives in `.changeset/config.json`.

```bash
npx changeset
```

Choose the affected package (`base-ajax`), select `patch` / `minor` / `major`, and
commit the generated Markdown file under `.changeset/`. Purely internal changes
(tests, comments, refactors with no public effect) do not need one.

The Changesets CLI is not currently a devDependency, so `npx changeset` fetches
it on demand. If the registry is unreachable, write the changeset file manually
in the same format:

```md
---
"base-ajax": minor
---

Describe the user-facing change in one or two sentences.
```

Release flow:

1. Land changes with their changesets on `main`.
2. Run `npx changeset version` to apply the version bump and generate/update
   `CHANGELOG.md`.
3. Review the diff and make sure `VERSION` in `src/core/constants.js` and the
   type-definition header match `package.json` (`npm run check:version`
   enforces this; the Rollup banner reads `package.json` directly).
4. Run `npm run verify`.
5. Commit the release commit, then `npm publish`. `prepublishOnly` runs
   `npm run verify` again, and `publishConfig.access` is already `public`.

There is no automated publish workflow in the repository; publishing is a manual
step after CI is green.

## Common troubleshooting

**Vitest collects nothing and throws `Cannot read properties of undefined
(reading 'config')` on Node 24.** Keep `pool: "vmThreads"` in
`vitest.config.js`. The default forks/threads pool loads test modules in a
separate realm on Node 24 and loses Vitest's collector state.

**The browser bundle test is skipped.** `tests/browser/bundle.test.js` needs
built artifacts. Run `npm run test:browser` (it builds first) or `npm run build`
before `npm test`.

**Type errors are not caught by `npm test`.** Run `npm run test:types` and
`npm run typecheck`. The default suite does not compile `.test-d.ts` files.

**`npm run check:docs-en` fails after a docs edit.** Do not hand-edit
`docs/en.html`; edit `docs/index.html` and/or `docs/en/content.html`, then run
`node scripts/build-docs-en.mjs`. Keep `#themeToggle`, `#navSearch` and
`#langToggle` in place, and keep one copy button per code block.

**`npm run check:size` fails.** The core budget is 10,240 bytes gzip and the
combined budget is 13,312 bytes. Build first, inspect
`dist/baseAjax.umd.min.js` and `dist/baseAjax.all.umd.min.js`, and prefer
removing code over raising the budget. Do not add runtime dependencies.

**A new option logs "Unknown option was ignored".** Register the key in
`DEFAULTS` or `REQUEST_KEYS` in `src/core/config.js`, or strip plugin-only hints
before calling the core (see `withoutPriority`).

**`base-ajax/all` exports are missing or the ESM/CommonJS entries disagree.**
Run `npm run build && npm run verify:exports`. The ESM and CJS builds share the
same frozen singleton from `src/core/index.js`; the UMD builds use the
default-only entries `src/umd.js` and `src/all.umd.js`. Avoid changing those
entries without running the singleton and export tests.

**A commit changes `package.json#files`.** Remember that the published package
currently ships `dist`, `types`, `src`, `README.md` and `CHANGELOG.md`. New
top-level documentation files must be added to `files` in a release change.
