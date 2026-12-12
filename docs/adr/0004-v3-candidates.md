# 0004 - v3 candidates (breaking changes deferred)

- **Status:** Proposed
- **Date:** 2026-12-12
- **Deciders:** BaseAjax maintainers
- **Related:** `src/core/`, `src/index.js`, `src/all.js`, `src/umd.js`,
  `src/all.umd.js`, `src/plugins/index.js`, `src/plugins/_wrap.js`, `rollup.config.mjs`,
  `package.json`, `types/baseAjax.d.ts`, `types/plugins.d.ts`,
  `scripts/check-size.mjs`, `tests/transports.test.js`,
  `tests/types/index.test-d.ts`, `tests/types/all.test-d.ts`

## Context

BaseAjax 2.x is an additive line: public API may grow, but existing calls
must keep working. Several design choices are now awkward, but fixing them
would break documented behavior. This ADR records those candidates so they
are evaluated deliberately in v3 instead of leaking into v2.x as "small
fixes".

Nothing here is approved. Each item lists whether it is breaking and the
specific decision the maintainer must make.

## Decision

The proposed decision is to keep v2.x additive, evaluate each candidate
separately for v3, and approve none of them implicitly. The per-candidate
"Decision needed" questions below are the agenda; an adopted candidate must
be recorded as a new accepted ADR (or by updating this one's status) with a
migration plan. The default if no decision is made is "deferred", which
means the v2.x behavior stays.

The candidates, their breaking status and the earliest target are:

| #   | Candidate                                | Breaking? | Earliest target | Decision needed                                              |
| --- | ---------------------------------------- | --------- | --------------- | ------------------------------------------------------------ |
| 1   | ESM-native core and tree-shaking         | No        | Implemented     | ESM modules + default-only UMD entries (ADR 0005)             |
| 2   | Change `methodOverride` default to false | Yes       | v3              | Flip timing, warning, migration path                          |
| 3   | Redesign `delete(url, options)`          | Yes       | v3              | New signature and legacy disambiguation                       |
| 4   | Deprecate / remove the jQuery transport  | Yes       | v2.3 / v3       | Remove vs optional adapter; type-export removal              |
| 5   | Error-model changes                      | Mixed     | v2.3 / v3       | Which additive parts ship early; which breaking parts in v3   |

## 1. ESM-native core and tree-shaking

> **Status:** Implemented in the v2.x line; see ADR 0005. The text below is the
> original proposal and is kept for context.

### Context

Before ADR 0005, the core was a single UMD IIFE in `src/baseAjax.js`. It
published the API on `globalThis.BaseAjax` as a side effect. `src/index.js`
imported it only for that side effect and re-exported the global; `src/all.js`
added the plugin exports. `rollup.config.mjs` built ESM, CJS and UMD outputs
from those entries, and `package.json` mapped them in `exports` and marked
`./src/baseAjax.js` and the UMD bundles as `sideEffects`.

The plugin modules are already ESM, but the core is one monolithic module.
A consumer importing only `createClient` still pulls the whole core, and
tree-shaking cannot remove unused features because the IIFE runs as a unit.

### Proposal

Author the core as native ESM modules with named exports (constants,
`ApiError`, transports, client factory), make `src/index.js` a pure ESM entry
with no global side effect, and generate the UMD/CJS bundles from that
source with Rollup. A separate UMD entry can still publish
`globalThis.BaseAjax` for `<script>` users.

### Breaking

Yes, if the ESM entry stops registering the global or if internal bundle
paths change. It can be mostly backward compatible at the package boundary
if the `exports` map, default export and the UMD one-file bundle are
preserved. `import "base-ajax"` followed by reading `globalThis.BaseAjax`
would break.

### Consequences

- Positive: consumers who import a subset get less code; tests can import
  individual modules; the build stops treating a global as the module
  boundary; the size budget in `scripts/check-size.mjs` becomes easier to
  reason about per entry.
- Negative: more modules and a more complex Rollup configuration; risk of
  double registration if the UMD entry and an ESM import are mixed; the
  "single source of truth" property is replaced by a build guarantee.
- Neutral: the public `BaseAjax` object and plugin factories can stay
  identical.

### Decision needed

1. ESM-native source with generated UMD/CJS, or keep the UMD IIFE as the
   source and accept no tree-shaking?
2. Keep a global-registering entry for `<script>` users, and what is it
   called?
3. Which package `exports` conditions must remain stable across v2 -> v3?
4. Is a v2.x preparation step (for example, moving constants out of the
   IIFE without changing the public API) worth the churn before v3?

## 2. Change `methodOverride` default to `false`

### Context

`DEFAULTS.methodOverride` is `"header"`. For trusted origins it turns
`PUT`, `PATCH` and `DELETE` into `POST` with either an
`X-HTTP-Method-Override` header or a `_method` body field. The behavior is
configurable with `methodOverrideHeader`, `methodOverrideField` and
`methodOverrideMethods`, and `false` disables it. It is documented in
`README.md` and in the `methodOverride` option types.

This default exists for legacy backends that cannot accept the real verbs.
For modern APIs it is surprising: a `PUT` may leave the browser as a `POST`,
which affects server routing, logs, WAF rules, idempotency assumptions and
cache behavior.

### Proposal

Default `methodOverride` to `false` in v3. Keep `"header"` and `"body"` as
explicit opt-ins for legacy servers. Optionally emit a one-time warning in
v2.3 when the default is implicitly in use.

### Breaking

Yes. Requests that currently rely on the default will arrive as
`PUT`/`PATCH`/`DELETE` and may receive `405`/`501` from legacy servers.
Request bodies change too: with `"body"` overrides, the `_method` field
disappears from the payload.

### Consequences

- Positive: the wire method matches the logical method by default; fewer
  server-side surprises; clearer security and cache reasoning.
- Negative: migration work for legacy users; a behavior change that is
  invisible until it hits an old backend.
- Neutral: `methodOverrideMethods` and the header/field names remain.

### Decision needed

1. Confirm the v3 flip and whether v2.3 should warn when the default is
   implicitly active.
2. Decide whether a migration helper or a documentation-only path is enough.
3. Decide whether `"auto"` (override only after a 405) is worth adding; this
   ADR does not recommend it because it needs a retry and can duplicate
   non-idempotent requests.

## 3. Redesign `delete(url, options)`

### Context

The core builds shortcuts as `shortcut(method, hasBody)` and exposes:

```js
delete: shortcut("DELETE", true)
```

so the second positional argument is the request **body**. The type
declaration is `delete<T>(url: string, data?: unknown, options?: RequestOptions)`.
The shorthand is consistent with `post`/`put`/`patch`, but it means the
common call `api.delete("/users/42", { headers: { ... } })` sends the
headers object as a JSON body and leaves the request options empty. Every
other HTTP client's `delete` takes the config object second, so this is a
recurring trap. `README.md` only shows the one-argument form.

### Proposal

Introduce a v3 signature where the second argument is options:

```ts
delete<T = unknown>(url: string, options?: RequestOptions): Promise<T>;
```

with a body passed inside options (for example `options.data`), or keep a
three-argument form `delete(url, data, options)` and make the two-argument
form options-only. Either way, disambiguate the legacy shape with a
migration error instead of silently treating options as a body.

### Breaking

Yes. Every caller that passes a second-argument body or a second-argument
options object needs review. The type declaration, the runtime shortcut and
the README examples all change together.

### Consequences

- Positive: `delete` matches user expectations and the other clients;
  options like `headers`, `fullResponse`, `signal` become usable in the
  natural position.
- Negative: a major-version migration and a permanent "which argument is the
  body?" documentation note.
- Risk: a runtime "is this options or data?" heuristic is ambiguous for
  plain objects. A hard break with a clear error is safer than guessing.

### Decision needed

1. Choose `delete(url, options?)` with `options.data`, or a three-argument
   form.
2. Decide whether v3 throws a targeted error when it detects the old
   two-argument body/options shape, or silently adopts the new meaning.
3. Update `types/baseAjax.d.ts`, `types/plugins.d.ts` (`QueuedClient`) and
   every example in the same release.

## 4. Deprecate / remove the jQuery transport

### Context

`src/core/` includes `createJqueryTransport`, exposed as
`transport: "jquery"`, `transports.jquery` and a typed entry in
`types/baseAjax.d.ts`. It requires a jQuery instance (option or global),
forces `dataType: "text"` and `processData: false`, cannot return `blob` or
`arraybuffer` (it rejects with an `UNSUPPORTED` marker mapped to
`INVALID_REQUEST`) and maps jQuery failures onto the normal transport
contract. It adds code and Surface to the core even for users who never
select it. Fetch and XHR cover modern browser needs.

### Proposal

Deprecate the transport in v2.3 (JSDoc, README, docs) and remove it in v3,
or keep it as a documented optional adapter that users install/extend
themselves and pass as a `TransportFunction`. Remove `transports.jquery`
from the type surface only in the breaking release.

### Breaking

Removal is breaking: `transport: "jquery"`, `transports.jquery`, the
`jquery` option and any code relying on jQuery's cookie/`withCredentials`
handling stop working. Deprecation itself is not breaking.

### Consequences

- Positive: smaller core, one less global dependency, fewer transport
  edge cases (binary responses, abort mapping), simpler transport tests.
- Negative: legacy jQuery applications must migrate to XHR/fetch or provide
  their own adapter; the "dependency-free with a jQuery bridge" story
  narrows.
- Neutral: the generic `TransportFunction` escape hatch remains, so a
  community adapter is possible.

### Decision needed

1. Remove in v3, or keep indefinitely as an optional adapter?
2. What is the deprecation window and warning text in v2.3?
3. Do `transports.jquery` and the `jquery` option disappear together, or is
   the option kept while the built-in adapter is removed?
4. Update `tests/transports.test.js` (the jQuery cases) and the docs in the
   same release.

## 5. Error-model changes

### Context

`ApiError` is a single class with a stable `code` and helper getters. Some
rough edges have accumulated:

- `retryable` is not exposed, and it cannot be a simple property of the
  code because it depends on the retry policy and method (ADR 0003).
- `CircuitOpenError` (`CIRCUIT_OPEN`) and `QueueOverflowError`
  (`QUEUE_FULL`) live outside the core `CODES` object and are not
  `ApiError` instances.
- A failed refresh is signalled by an ad-hoc `error.refreshFailed = true` on
  the original `401` `HTTP_ERROR`.
- `PARSE_ERROR` carries `cause`, status and headers but not the raw body
  that failed to parse.
- The legacy `response` alias for `data` is still public.
- `toJSON()` deliberately omits `data` and `headers`.

### Proposal

Evaluate, separately:

- an additive `retryable` / `retryAfterMs` field computed when the retry
  decision is made (could ship in v2.3 without breaking anything);
- a typed `refreshFailed` field or a dedicated code for refresh failures;
- attaching a bounded, redacted raw body to `PARSE_ERROR.data`;
- subclasses per code (`TimeoutError`, `NetworkError`, ...) for `instanceof`
  ergonomics;
- folding plugin codes such as `CIRCUIT_OPEN` and `QUEUE_FULL` into
  `CODES` and making the plugin errors `ApiError` instances;
- deprecating and later removing the `response` alias.

### Breaking

Mixed. `retryable`, `retryAfterMs`, a formal `refreshFailed` field and a
redacted parse body can be additive. Subclasses, moving `CIRCUIT_OPEN` into
`CODES`, changing `name`, and removing `response` are breaking (or change
`instanceof` / serialization expectations). Nothing here is approved for
v2.x except the explicitly additive items if the maintainer opts in.

### Consequences

- Positive: consumers get a reliable way to decide whether to retry without
  reimplementing `retryDelay`; plugin and core errors become easier to
  handle uniformly; parse failures become diagnosable.
- Negative: a `retryable` field must match the actual decision for each
  attempt, or it becomes a trap; subclasses multiply the type surface and
  the `Error.name` contract; exposing parse bodies risks logging sensitive
  payloads unless redaction is explicit.
- Neutral: the current `code` values can remain the primary contract even if
  subclasses are added.

### Decision needed

1. Which additive items land in v2.3 (`retryable`, `retryAfterMs`,
   `refreshFailed`, parse body) and which wait for v3?
2. If subclasses are added, are the existing codes and `name: "ApiError"`
   preserved for compatibility?
3. Does `CircuitOpenError` become an `ApiError` with a code in `CODES`, or
   stay a documented plugin-specific error?
4. When is the `response` alias deprecated and removed?
5. What redaction rule applies to any newly exposed response body?

## Consequences

- **If adopted in v3:** a tree-shakable core, a wire method that matches the
  logical method by default, a non-ambiguous `delete`, a smaller transport
  surface and a more usable error model. The cost is a major release, a
  migration guide, coordinated type and test changes, and possible bundle
  budget work.
- **If deferred:** the traps remain (the second argument of `delete` is a
  body, `PUT`/`PATCH`/`DELETE` can leave as `POST`, jQuery stays in the core
  and the core cannot be tree-shaken). Deferral is safe for v2.x but the
  documentation must keep warning about these behaviors.
- **Partial adoption is the risk:** taking only the easy items can leave an
  inconsistent model, and deprecations without a removal date can linger for
  years. Each adopted item needs an owner, a release target and a removal
  checklist.
- **Packaging risk:** changing the ESM entry or removing `transports.jquery`
  affects the `package.json` `exports` matrix and the type surface even when
  runtime behavior looks unchanged.
- **No immediate impact:** this ADR changes no runtime, type, test or
  package metadata. The current working tree behavior is still v2.x.

## Alternatives

- **Keep v2.x additive forever and never ship v3.** Zero migration cost, but
  the accumulated traps and legacy surface stay. This is the default if the
  maintainer does not schedule a major release.
- **One big-bang v3 with all five candidates.** Fewer deprecation cycles,
  but the largest possible migration and the hardest release to test.
  Rejected as a plan; candidates should be individually justified.
- **Publish a parallel `base-ajax/next` entry instead of a major version.**
  Avoids breaking existing imports, but splits the ecosystem and doubles the
  documentation and support surface.
- **Only improve documentation and add runtime warnings.** No breaking
  change, but it does not fix the `delete` signature, the override default or
  the monolithic core; it only reduces surprise.
- **Spread the changes across several majors (3.0, 4.0, ...).** Lower risk
  per release, but slower and more expensive for users who must migrate
  repeatedly.

## Sequencing and guardrails

- v2.3 may contain deprecations and purely additive options (for example the
  `scope` option from ADR 0002 and a `retryable` field if approved).
- v3 is the first release allowed to change defaults, signatures, transport
  surface or error identity.
- Every adopted candidate needs a migration note, updated type declarations,
  updated tests and updated Persian and English docs.
- The bundle-size budget enforced by `scripts/check-size.mjs` is a hard
  constraint for the ESM/core work; call out any budget change in the v3
  plan.
- Removing a public type export (for example `transports.jquery`) is a
  breaking change even if the runtime already stopped using it.

## Status

Proposed. This ADR is a backlog of decisions, not an approval. The maintainer
must decide, per item, whether it is adopted for v3, deferred again, or
rejected, and record the outcome by updating this ADR's status or adding a
superseding ADR.
