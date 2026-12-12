# 0001 - Plugin ordering and composition

- **Status:** Accepted
- **Date:** 2026-12-12
- **Deciders:** BaseAjax maintainers
- **Related:** `src/plugins/index.js`, `src/plugins/_wrap.js`,
  `docs/index.html#plugins-order`, `README.md#ترکیب-پلاگینها`,
  `tests/plugins/compose.test.js`, `tests/types/all.test-d.ts`

## Context

Every BaseAjax plugin is a pure function `(client, options) => client'`.
`wrapClient` in `src/plugins/_wrap.js` builds a new frozen object, copies the
existing client's property descriptors (so accessor handles such as
`inflightSize` stay live) and replaces the request methods with middleware
wrappers. The core client is frozen and is never mutated, so plugins can be
applied to a client that already has other plugins.

`compose` in `src/plugins/index.js` applies plugins with a left-to-right
`Array.prototype.reduce`:

```js
export function compose(client, ...plugins) {
  return plugins.reduce((current, apply) => apply(current), client);
}
```

Because each plugin wraps the client returned by the previous one, the
**last** argument is the outermost layer and is the first code to see a
request. Passed no plugins, `compose` returns the same client object
(identity), which `tests/plugins/compose.test.js` asserts.

The documented recommended nesting, outermost to innermost, is:

```text
cache -> dedupe -> queue -> circuitBreaker -> trace
```

which means the call must be written in reverse (innermost first):

```js
const client = compose(
  base,
  (c) => trace(c),          // innermost
  (c) => circuitBreaker(c),
  (c) => queue(c),
  (c) => dedupe(c),
  (c) => cache(c),          // outermost
);
```

The same rule is stated in the `compose` JSDoc example, in
`docs/index.html#plugins-order` and in `README.md#ترکیب-پلاگینها`.

## Decision

1. `compose` stays a left-to-right reduce. The last plugin is outermost and
   sees the request first. This public behavior is accepted for the whole
   v2.x line and must not be flipped; a right-to-left fold would silently
   change every existing composition.
2. The recommended nesting, outside in, is
   `cache -> dedupe -> queue -> circuitBreaker -> trace`.
3. The ordering exists to keep cache hits and collapsed requests on the
   cheap side of expensive layers:
   - `cache` outermost: a hit returns without taking a queue slot, without
     receiving a trace header and without being counted by the breaker.
   - `dedupe` next: simultaneous cache misses collapse into one promise
     before any queue slot is acquired.
   - `queue` next: only requests that really need the network take a slot.
   - `circuitBreaker` close to the core: it observes real network attempts,
     not cache hits or dedupe joins.
   - `trace` innermost: the `traceparent` header is attached to the request
     that is actually dispatched, and no trace is generated for cache hits.
4. Documentation must present the table outside in and state explicitly that
   `compose` arguments are written in reverse. Any example that changes the
   order must explain the consequence.
5. A new plugin must document its intended position relative to these five
   layers in its JSDoc and in the user docs.

## Consequences

**Positive**

- Plugins stay independent and dependency-free; each one can be used alone.
- No central registry or priority metadata is needed.
- `compose` is tiny, tree-shakable and trivially typed; `compose(base)`
  preserves object identity.
- The frozen-client design makes ordering composable without defensive
  copies or mutation.

**Negative**

- The call order is the opposite of the mental model "outside in", which is
  easy to get wrong. For example, putting the breaker outside the cache
  makes cached GETs fail with `CircuitOpenError` while the circuit is open,
  and putting `queue` outside `dedupe` gives every duplicate its own slot
  before the requests are collapsed.
- No static enforcement exists. A custom plugin can be inserted anywhere;
  only review and documentation catch a bad position.
- Observability semantics depend on the order: with the recommended order,
  cache hits and dedupe joins are invisible to the breaker and to `trace`.
  That is intended, but it must be documented because it explains missing
  spans and missing breaker counts.
- Queue latency happens after the trace header is generated (trace is
  inner), so the timestamp in a generated trace does not include queue wait.
  This is acceptable today and is listed as a v3 observability consideration.

**Docs consequences**

- `src/plugins/index.js` JSDoc, `README.md` and `docs/index.html` all carry a
  copy of the recommended order. They must stay in sync; there is no
  generator for the plugin-order table.
- The generated English docs (`docs/en/content.html` / `docs/en.html`) must
  be updated through `scripts/build-docs-en.mjs` whenever the Persian table
  changes.

**Test consequences**

- `tests/plugins/compose.test.js` currently proves that composition works,
  that every handle stays reachable and that accessor handles stay live
  after another plugin is applied. It does not assert order-specific
  behavior; its own composition uses `queue, dedupe, cache, circuitBreaker,
  trace`, which is not the recommended nesting.
- When order-sensitive behavior changes, add regression tests for at least:
  a cache hit while the breaker is open, dedupe collapsing before queue
  slots are acquired, and `trace` not adding a header on a cache hit.
- `tests/types/all.test-d.ts` checks that `compose` preserves plugin handles
  in the type system. Order is runtime behavior; TypeScript cannot enforce
  the position of each plugin.

## Alternatives

- **Fold right-to-left so the first argument is outermost.** More intuitive
  at the call site, but it reverses the meaning of every existing `compose`
  call, JSDoc example, README snippet and docs table. Rejected as a breaking
  change with no functional gain.
- **Give each plugin a numeric priority and sort before applying.** Rejected:
  ordering here is a data-flow decision (what sees the request first), not a
  global priority. A number hides the interactions documented above and
  makes custom plugins harder to reason about.
- **One fixed pipeline with named stages (`cache`, `dedupe`, ...).** Rejected:
  it couples every plugin to the core, prevents using a single plugin alone,
  and grows the core bundle. The composable-function model is the reason
  `base-ajax/plugins` can expose small, independent modules.
- **Declare plugin dependencies (`after` / `before`) and topologically sort.**
  Rejected for v2.x: more API surface, more failure modes (cycles, missing
  plugins) and no current demand. It remains a possible additive helper in a
  future release.

## Status

Accepted. The composition semantics are frozen for v2.x. Any proposal to
change the fold direction or the recommended order requires a new ADR that
supersedes this one.
