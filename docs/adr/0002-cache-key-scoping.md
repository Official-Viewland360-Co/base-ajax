# 0002 - Cache and dedupe key scoping

- **Status:** Proposed
- **Date:** 2026-12-12
- **Deciders:** BaseAjax maintainers
- **Related:** `src/plugins/cache.js`, `src/plugins/dedupe.js`,
  `src/plugins/_wrap.js` (`buildCfgFromArgs`, `stableStringify`),
  `types/plugins.d.ts`, `tests/plugins/cache.test.js`,
  `tests/plugins/dedupe.test.js`, `README.md` (Cache and Dedupe sections)

## Context

`cache` and `dedupe` derive their keys from the arguments visible at the
plugin layer, before the core resolves the request. Neither key includes the
identity of the caller.

The current defaults are:

```text
cache:  `${METHOD}:${url}:${stableStringify(params) || ""}`
dedupe: `${METHOD}:${url}:${stableStringify(params) || ""}:${stableStringify(data) || ""}`
```

`stableStringify` (in `src/plugins/_wrap.js`) recursively sorts object keys,
honors `toJSON()`, and falls back to `String(value)` when JSON cannot
represent the value. `buildCfgFromArgs` reconstructs the config from shortcut
arguments: for `get`/`head` the second argument is `params`, for
`post`/`put`/`patch`/`delete` it is `data`, and for `request(options)` it
spreads the options object.

Both plugins accept a custom `keyFn`, which is the current escape hatch. A
`keyFn` receives the reconstructed config and can include `headers`,
`fullResponse`, `token` and any other option that the caller passed
explicitly.

### Inputs the default keys ignore

- **Auth identity.** The token is resolved inside the core
  (`resolveToken` / `buildHeaders` in `src/core/client.js`) after the plugin
  layer, and may come asynchronously from `auth.getToken`,
  `auth.mode: "storage"` or `client.setToken()`. None of that is visible to
  the key functions. A per-request `token` option is visible to a custom
  `keyFn`, but not to the default keys.
- **Headers.** `Authorization`, `Accept`, `Accept-Language`, a correlation
  header, a tenant header and any other header are ignored.
- **`fullResponse`.** The shape returned by the wrapped function depends on
  this option, but it is not part of the key.
- **`priority`.** Intentionally ignored: the queue hint belongs to a single
  caller and the first network-bound request wins.
- **Other per-request options** that do not affect the key: `signal` /
  `abortKey`, `credentials`, `timeout`, `retry`, `validateStatus`, and the
  `headers` option.
- **`data` in the cache key.** Cache hashes only `params`. The core appends
  `data` to the query string for `GET`/`HEAD`
  (`QUERY_METHODS.includes(method)` in `src/core/client.js`), so
  `request({ url, method: "GET", data })` can produce two different URLs
  with the same cache key. `dedupe` does hash `data`, so the two plugins are
  asymmetric here.
- **The effective request.** The key uses `cfg.url` as supplied. `baseURL`,
  query merging and `bustCache`'s `_` timestamp are applied in the core
  afterwards. Method override changes the wire method in the core, but the
  logical method is already part of the key, so different logical methods do
  not collide. Two clients that share a `store` but use different `baseURL`
  values can collide on the same relative URL.

`cache` deliberately bypasses both lookup and storage when `bustCache` or the
legacy `cache: false` is set. That is not a scoping mechanism; it only
protects the caller that passes the flag.

### Risk: multi-tenant and identity leakage

A shared client whose identity changes at runtime is a realistic setup:

```js
const api = cache(createClient({ auth: { mode: "memory" } }), { ttl: 60_000 });

api.setToken(userA.token);
await api.get("/me"); // stored under GET:/me:

api.setToken(userB.token);
await api.get("/me"); // cache hit: returns user A's profile
```

The same problem exists for `dedupe`: if user A's request is still in flight,
user B calling the same URL joins A's promise and receives A's response. A
per-request `token` option or a different `Authorization` header does not
change the key either.

This is a data-leak class bug, not only a cache-hit-rate issue. It is
currently documented only implicitly ("responses are shared by reference");
the plugin docs do not warn that the cache is identity-blind.

### Additional key-correctness risks

- `fullResponse` collisions change the *shape* of the result: the first
  caller determines whether a full response or only `data` is cached, and
  later callers get that shape regardless of their own option.
- `stableStringify` falls back to `String(value)` for cyclic values, so two
  different cyclic objects can produce the same key and collide.
- Arrays are order-sensitive in the key. `{ tags: ["a", "b"] }` and
  `{ tags: ["b", "a"] }` produce different query strings with different
  semantics, so this is a false miss, not a leak.

## Decision

For v2.x, keep the current default keys unchanged. Changing them is an
observable behavior change and would break callers who rely on the existing
key format via `client.cache.key(...)`, `cache.has(...)` or a shared `store`.

The proposal is:

1. **Document the risk now.** Add an explicit warning to the Cache and Dedupe
   sections of `README.md`, `docs/index.html` and the generated English docs
   that the default keys ignore auth identity, headers and `fullResponse`.
   State that a client shared across users or tenants must not use the
   default key.
2. **Add an opt-in `scope` option in v2.3.** Extend `CacheOptions` and
   `DedupeOptions` in `types/plugins.d.ts` with:

   ```ts
   scope?: string | (() => string);
   ```

   The function is evaluated synchronously for each request in the plugin
   middleware. The effective key becomes
   `` `${scope}\u0000${baseKey}` `` (a NUL separator prevents prefix
   collisions). No `scope` means the current behavior, byte for byte, so this
   is additive and backward compatible.
3. **Apply `scope` even when a custom `keyFn` is supplied.** The scope is a
   safety boundary; a custom key function must not be able to drop it by
   accident. Document this composition rule.
4. **Fail closed.** If a `scope` function throws or returns an empty string,
   the request must not silently fall back to the unscoped key. The
   recommended behavior is to reject the request (or skip cache/dedupe, for
   a documented choice) and log a warning. Silently caching under an empty
   scope reintroduces the leak.
5. **Recommend a per-user client until `scope` ships.** The strongest
   isolation today is one client (and therefore one cache/dedupe layer) per
   session or tenant, or a `keyFn` that includes a synchronous user id and
   `fullResponse`.
6. **Fix key correctness separately.** Treat including `fullResponse` (and
   the cache key's missing `data` for query methods) as a correctness bug
   fix, not as part of the scope feature. Add regression tests before
   changing the format. This is still a behavior change for callers who
   mixed shapes, so it should ship with a changelog note.

The scope function is synchronous by design. The plugin layer cannot await
`auth.getToken` without turning key derivation into an async path that would
run before every request even on cache hits. A synchronous identity source
such as `session.userId` is sufficient for the multi-tenant case.

## Consequences

- **Backward compatible.** With no `scope`, keys and hit rates are unchanged.
- **Opt-in security.** Applications that do not adopt `scope` remain
  vulnerable. The documentation warning is therefore part of the decision,
  not an optional extra.
- **Small cost.** One synchronous call and a string concatenation per
  request when configured; no extra bundle weight when unused (no runtime
  dependency).
- **Predictable failure.** Including the scope even with `keyFn` makes the
  boundary hard to bypass, at the cost of slightly less flexibility for
  advanced users.
- **Types and docs must move together.** `CacheOptions` and `DedupeOptions`
  live in `types/plugins.d.ts`; the Cache and Dedupe sections of the README
  and both docs sites must describe `scope` and the default key.
- **Tests.** Add cases for: two scopes do not share an entry; no scope keeps
  the old key; `scope` composes with a custom `keyFn`; a throwing scope
  does not silently cache. Existing tests such as "keeps different params in
  separate entries" and "supports a custom keyFn" must keep passing.

## Alternatives

- **Include `Authorization` or the resolved token in the default key.**
  Rejected for v2.x: the token is resolved asynchronously inside the core
  after the plugin layer, may rotate between requests, and would turn every
  cache lookup into an auth-resolution dependency. It also would not help
  cookie-based sessions.
- **Hash every request option and header.** Rejected: it collapses the hit
  rate (signals, retry policy, `fullResponse`, correlation headers) and
  still cannot see headers added later by the core (CSRF, method override,
  trace if ordered outside).
- **Require one client per user.** The safest behavior, but a large
  documentation and API burden and it prevents sharing a warm cache within
  a tenant. Recommended as guidance until `scope` exists, not enforced.
- **Detect identity automatically.** The plugin cannot know what "identity"
  means (user id, tenant, org, locale). Any heuristic would be wrong and
  would give a false sense of safety.
- **Disable cache by default.** Rejected: removes the feature's value and
  breaks existing opt-out assumptions.

## Status

Proposed. The maintainer must decide:

1. Approve the `scope?: string | (() => string)` API and the NUL-separated
   key format for v2.3.
2. Approve the fail-closed behavior (reject/skip versus fall back) and
   whether a throwing scope is a request error or a logged skip.
3. Approve the immediate documentation warning and the separate
   `fullResponse` / `data` key-correctness fix.

Until then, the current keys and the multi-tenant risk remain as described.
