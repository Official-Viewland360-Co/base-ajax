# BaseAjax

BaseAjax is a lightweight, dependency-free HTTP client for JavaScript. It runs in
the browser and in ESM / CommonJS environments, and is designed for making HTTP
requests, handling errors consistently, and composing optional middleware.

> **Full documentation:** open [`docs/en.html`](docs/en.html) or serve it with
> `npm run serve:docs` at `http://localhost:5174/en.html`. The Persian edition is
> [`docs/index.html`](docs/index.html).

## Table of contents

- [Installation and quick start](#installation-and-quick-start)
- [Package entries and bundles](#package-entries-and-bundles)
- [Sending requests](#sending-requests)
- [Configuration](#configuration)
- [Authentication and CSRF](#authentication-and-csrf)
- [Retry and aborting](#retry-and-aborting)
- [Responses and errors](#responses-and-errors)
- [Interceptors and logging](#interceptors-and-logging)
- [Custom transports](#custom-transports)
- [Plugins](#plugins)
- [Build and checks](#build-and-checks)

## Installation and quick start

```bash
npm install base-ajax
```

```js
import { createClient } from "base-ajax";

const api = createClient({
  baseURL: "https://api.example.com",
  responseType: "json",
});

const users = await api.get("/users", { page: 1 });
```

For `GET` and `HEAD`, the second argument is the query parameters. For `POST`,
`PUT`, `PATCH` and `DELETE` it is the request body.

## Package entries and bundles

```js
// ESM
import BaseAjax, { ApiError, createClient } from "base-ajax";

// CommonJS
const BaseAjax = require("base-ajax");
```

To load the core and every official plugin with a single `<script>` tag, use
`dist/baseAjax.all.umd.min.js`. It exposes the core and the plugin functions on
`window.BaseAjax`, and includes `dedupe`, `cache`, `circuitBreaker`, `queue`,
`trace`, `mock`, `metrics` and `compose`.

The package also exposes a combined entry point:

```js
import BaseAjax, { cache, compose, createClient, metrics } from "base-ajax/all";
```

Plugins alone, for ESM and CommonJS:

```js
import { cache, compose, dedupe, metrics } from "base-ajax/plugins";
```

| Entry               | Contents                                     |
| ------------------- | -------------------------------------------- |
| `base-ajax`         | Core client, `ApiError`, transports, helpers |
| `base-ajax/plugins` | Official plugins and the plugin plumbing     |
| `base-ajax/all`     | Core and every official plugin in one import |

## Sending requests

### Shortcuts

```js
const profile = await api.get("/users/42");
const page = await api.get("/users", { page: 2, active: true });
const created = await api.post("/users", { name: "Ada" });
const updated = await api.patch("/users/42", { name: "Grace" });
await api.delete("/users/42");
```

Available shortcuts are `get`, `head`, `post`, `put`, `patch`, `delete` and
`options`. `get` and `head` turn the second argument into a query string. Arrays
become repeated parameters; `null` and `undefined` values are skipped.

For compatibility with the legacy API, `callAPI(url, method, data, options, token)`
is also available. It requests JSON by default and only sends the trailing
`token` when `options.withAuth === true`.

### The generic `request` method

Use `request` for full control:

```js
const data = await api.request({
  url: "/reports",
  method: "POST",
  data: { from: "2026-01-01", to: "2026-01-31" },
  headers: { "X-Report-Mode": "monthly" },
});
```

`request` accepts a URL string or an options object. Use `params` for `GET`/`HEAD`
and `data` for the other methods.

### Body formats

- Plain objects and arrays are serialized to JSON with the matching
  `Content-Type`.
- `FormData`, `URLSearchParams`, `Blob`, `ArrayBuffer`, typed arrays and strings
  are sent as-is.
- For `FormData`, the browser sets the multipart boundary in `Content-Type`.
- Query values may come from `URLSearchParams`, a query string, an object, arrays,
  dates and primitive values.

### Progress and method override

`onUploadProgress` and `onDownloadProgress` callbacks receive
`{ loaded, total, lengthComputable }`. Progress requires the XHR transport; in
`auto` mode the presence of these callbacks selects XHR. Fetch does not report
progress.

For servers that do not accept `PUT`, `PATCH` or `DELETE` directly,
`methodOverride` defaults to `"header"`: trusted requests are sent as `POST` with
the `X-HTTP-Method-Override` header. `false` disables the behavior. `"body"` adds
the original method to the `_method` field of an editable body and falls back to
the header for bodies it cannot edit. The header name, field name and affected
methods are configurable through `methodOverrideHeader`, `methodOverrideField`
and `methodOverrideMethods`.

## Configuration

Settings can be supplied when creating a client or per request. Request settings
override client settings. `configure(options)` updates the current client in
place; `create(options)` returns a separate client with merged settings.

```js
const api = createClient({
  baseURL: "https://api.example.com",
  timeout: 8000,
  headers: { Accept: "application/json" },
});

api.configure({ timeout: 5000 });
const isolatedApi = api.create({ baseURL: "https://other.example.com" });
```

Header names are merged case-insensitively. A `null` value in `headers` removes a
previously defined header.

### Main options

| Option              | Default  | Description                                                             |
| ------------------- | -------- | ----------------------------------------------------------------------- |
| `baseURL`           | `""`     | Prefix for relative URLs                                                |
| `timeout`           | `12000`  | Maximum time per attempt in ms; `0`, `null` and `Infinity` disable it   |
| `headers`           | `{}`     | Default headers                                                         |
| `responseType`      | `"auto"` | `auto`, `json`, `text`, `blob` or `arraybuffer`                         |
| `transport`         | `"auto"` | `auto`, `fetch`, `xhr`, `jquery` or a custom function                   |
| `fetchOptions`      | `null`   | Allowlisted Fetch API init fields; only used by the `fetch` transport   |
| `allowedOrigins`    | `[]`     | Origins allowed to receive credentials                                  |
| `origin`            | `null`   | Page origin; detected from `location.origin` when empty                 |
| `fullResponse`      | `false`  | Resolve with the full response object instead of `data`                 |
| `bustCache`         | `false`  | Adds a timestamped `_` parameter to `GET`/`HEAD` URLs                   |
| `logLevel`          | `"warn"` | `debug`, `info`, `warn`, `error` or `silent`                            |
| `logger`            | `null`   | Custom sink with `debug` / `info` / `warn` / `error` (or `log`) methods |
| `xRequestedWith`    | `true`   | Adds `X-Requested-With` to trusted requests                             |
| `correlationHeader` | `null`   | Optional header used to send `correlationId`                            |
| `idempotencyKey`    | not set  | A string, or `true` to generate an idempotency key automatically        |

In `transport: "auto"` mode, XHR is chosen when progress is requested; otherwise
Fetch is preferred, with XHR as fallback. jQuery must be selected explicitly with
`transport: "jquery"`. `methodOverride` defaults to `"header"`, applies only to
trusted origins, and covers `PUT`, `PATCH` and `DELETE` by default.

`fetchOptions` is forwarded only to the `fetch` transport and accepts just the
allowlisted `redirect`, `mode`, `keepalive`, `referrerPolicy`, `cache` and
`integrity` fields. Request-critical fields (`method`, `headers`, `body`,
`credentials` and `signal`) always remain owned by BaseAjax and cannot be
overridden this way. The XHR and jQuery transports ignore this option. It can be
set on the client or per request.

The legacy `dataType`, `retryCount`, `retryDelay` and `cache` options are still
accepted; in new code use `responseType`, `retry.count`, `retry.delay` and
`bustCache`.

### Per-request options

To change the behavior of one request without reconfiguring the client:

| Option                                    | Purpose                                                              |
| ----------------------------------------- | -------------------------------------------------------------------- |
| `signal`                                  | Cancel with an `AbortController`                                     |
| `abortKey`                                | Abort the previous request that used the same key                    |
| `headers`                                 | Add headers; `null` removes a default header                         |
| `contentType`                             | Set the body `Content-Type` explicitly                               |
| `withAuth` and `token`                    | Enable/disable auth or set a token for this request                  |
| `credentials`                             | Set the Fetch/XHR credential policy                                  |
| `skipRefresh`                             | Skip the token refresh attempt for this request                      |
| `validateStatus(status)`                  | Decide which statuses count as success                               |
| `onUploadProgress` / `onDownloadProgress` | Receive progress events from XHR                                     |
| `fetchOptions`                            | Override allowlisted Fetch init fields for this request (fetch only) |
| `correlationId`                           | Set this request's id; can be sent with `correlationHeader`          |

### Response types

`responseType: "auto"` parses the body as JSON when the response `Content-Type`
says so, otherwise returns text. `json`, `text`, `blob` and `arraybuffer` make the
type explicit. `204` and `205` responses have a `null` body.

## Authentication and CSRF

Authentication lives under `auth`:

| Option                | Default           | Description                                          |
| --------------------- | ----------------- | ---------------------------------------------------- |
| `auth.mode`           | `"cookie"`        | Token mode: `none`, `cookie`, `memory` or `storage`  |
| `auth.header`         | `"Authorization"` | Header that carries the token                        |
| `auth.scheme`         | `"Bearer"`        | Token prefix; an empty string sends the token bare   |
| `auth.storage`        | `"local"`         | In `storage` mode, `local` or `session`              |
| `auth.storageKey`     | `"token"`         | Storage key                                          |
| `auth.storageArea`    | `null`            | Custom Storage-compatible object                     |
| `auth.getToken`       | `null`            | Token provider; may return a promise                 |
| `auth.setToken`       | `null`            | Custom token writer/remover                          |
| `auth.refresh`        | `null`            | Async function that returns a fresh token            |
| `auth.refreshUrl`     | `null`            | Alternative URL for the refresh request              |
| `auth.refreshMethod`  | `"POST"`          | Refresh request method                               |
| `auth.tokenField`     | `"accessToken"`   | Token field in the refresh response                  |
| `auth.onUnauthorized` | `null`            | Called after a `401` and the end of the refresh flow |

In `memory` mode, use `setToken`, `getToken` and `clearToken`:

```js
const api = createClient({
  baseURL: "https://api.example.com",
  auth: { mode: "memory" },
});

api.setToken("ACCESS_TOKEN");
const profile = await api.get("/profile");
api.clearToken();
```

Pass `withAuth: false` to disable the token for one request, `withAuth: true` to
request one (a warning is logged when no token is available), or `token` to
supply a token for that request.

When a `401` arrives and `auth.refresh` or `auth.refreshUrl` is configured,
BaseAjax refreshes at most once for that request and retries it. Concurrent
refreshes are shared. The internal refresh request has no auth or retry. If the
refresh fails, the original `401` is rethrown and `onUnauthorized` runs.

In `storage` mode the token is readable by JavaScript and is not protected from
XSS; only use it when you accept that risk. Prefer `cookie` (HttpOnly) or
`memory` for sensitive tokens.

CSRF uses the `csrf` settings. Defaults are cookie `XSRF-TOKEN`, header
`X-XSRF-TOKEN` and meta tag `csrf-token`. For unsafe methods the token is read
from the cookie first, then from the meta tag. This feature requires a `document`
in the environment.

### Origin and credentials

BaseAjax only accepts `http` and `https` URLs. The page origin and the `baseURL`
origin are trusted by default; add any other destination to `allowedOrigins`. If
the destination is not trusted, an explicit `token` or `withAuth: true` is
rejected with `UNTRUSTED_ORIGIN`. The default credential policy is `include` for
trusted destinations and `omit` otherwise; override it with `credentials`.

## Retry and aborting

`retry` can be a policy object or a number of retries. `false` disables it.

| Option              | Default                                         | Description                                  |
| ------------------- | ----------------------------------------------- | -------------------------------------------- |
| `count`             | `0`                                             | Retries after the initial request            |
| `delay`             | `1000`                                          | Initial delay in ms                          |
| `maxDelay`          | `30000`                                         | Maximum backoff delay                        |
| `factor`            | `2`                                             | Backoff multiplier                           |
| `jitter`            | `true`                                          | Randomize the delay                          |
| `methods`           | `GET`, `HEAD`, `OPTIONS`                        | Retryable methods without an idempotency key |
| `statuses`          | `408`, `425`, `429`, `500`, `502`, `503`, `504` | Retryable HTTP statuses                      |
| `onTimeout`         | `true`                                          | Retry on timeout                             |
| `onNetworkError`    | `true`                                          | Retry on network errors                      |
| `respectRetryAfter` | `true`                                          | Honor the `Retry-After` response header      |
| `maxRetryAfter`     | `60000`                                         | Maximum accepted `Retry-After` delay         |
| `onRetry`           | `null`                                          | Observer called before each backoff sleep    |

A request is retried only when the error type and method match the policy. For
other methods, set an `idempotencyKey`. `timeout` applies to each attempt
separately.

`onRetry(info)` runs before each backoff sleep, and only when the request will
actually be retried. `info` contains `attempt` (the failed attempt number,
1-based), `maxRetries`, `delayMs`, `code`, `status` and `error`. A throwing
callback is ignored and does not stop the retry:

```js
const api = createClient({
  retry: {
    count: 3,
    onRetry: ({ attempt, maxRetries, delayMs, code, status }) => {
      console.warn(`retry ${attempt}/${maxRetries} in ${delayMs}ms (${code} ${status})`);
    },
  },
});
```

To cancel, pass an `AbortController` signal. `abortKey` aborts the previous
request with the same key:

```js
const controller = new AbortController();
const pending = api.get("/large-report", undefined, {
  signal: controller.signal,
});
controller.abort();

// The next request with the same abortKey aborts the previous one.
api.get("/search", { q: "first" }, { abortKey: "search" });
api.get("/search", { q: "second" }, { abortKey: "search" });
```

## Responses and errors

By default the shortcuts resolve with `response.data`. Set `fullResponse: true`
to receive status and headers:

```js
const response = await api.get("/users", undefined, { fullResponse: true });
console.log(response.data, response.status, response.headers, response.attempts);
```

The full response contains `data`, `status`, `statusText`, `headers`, `url`,
`method`, `correlationId` and `attempts`.

Errors thrown by the library are `ApiError` instances. Its main fields are
`code`, `status`, `statusText`, `data`, `headers`, `url`, `method`,
`correlationId`, `attempts` and `cause`. `response` is a legacy alias for `data`.

Use `isApiError(error)` or `error instanceof ApiError` to detect it. The helpers
`isHttp`, `isTimeout`, `isNetwork`, `isAborted` and `isAuth` identify the error
type. `toJSON()` returns a summary without the response body.

| Code               | Meaning                                                      |
| ------------------ | ------------------------------------------------------------ |
| `HTTP_ERROR`       | The response status was rejected by `validateStatus`         |
| `TIMEOUT`          | The request timed out                                        |
| `NETWORK_ERROR`    | The transport failed                                         |
| `ABORTED`          | The request was cancelled by the caller or by `abortKey`     |
| `PARSE_ERROR`      | The JSON response body is invalid                            |
| `INVALID_REQUEST`  | The options, URL, transport or body are invalid              |
| `UNTRUSTED_ORIGIN` | Credentials were requested for an origin that is not trusted |
| `AUTH_ERROR`       | `auth.getToken` failed; the token could not be resolved      |

`AUTH_ERROR` is raised when the configured token provider throws. It preserves
the original error as `cause` and is not treated as a retryable network failure.

Override the success criteria with `validateStatus(status)`; the default accepts
`200`–`299`.

```js
try {
  await api.get("/users/404");
} catch (error) {
  if (error instanceof ApiError) {
    console.error(error.code, error.status, error.data);
  }
}
```

## Interceptors and logging

Each interceptor stack exposes `use(fn)`, `eject(id)`, `clear()` and `list()`:

```js
api.interceptors.request.use((config) => ({
  ...config,
  headers: { ...config.headers, "X-App-Version": "2" },
}));

api.interceptors.response.use((response) => {
  response.data.receivedAt = Date.now();
  return response;
});

api.interceptors.error.use((error) => {
  if (error.status === 404) return null; // recover with any value
});
```

A request interceptor receives the request config and may return a modified one.
A response interceptor receives the full response object and may return a
replacement. An error interceptor may return a new `Error` or recover by
returning any other value; returning `undefined` continues error processing.

Events are logged as structured JSON. The default level is `warn`. Keys such as
password, token, secret, authorization, API key, cookie and credential are
redacted from metadata, and sensitive URL parameters are masked. Redaction is not
a replacement for keeping secrets out of your own application data.

## Custom transports

A transport function must return a promise of a raw response object. HTTP
statuses resolve; only network errors and cancellations reject.

```js
const api = createClient({
  baseURL: "https://api.example.com",
  transport: async (request) => {
    // request has url, method, headers, body, credentials, signal, responseType,
    // and optionally fetchOptions / progress callbacks.
    return {
      status: 200,
      statusText: "OK",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ok: true }),
    };
  },
});
```

The jQuery transport does not support `blob` or `arraybuffer` responses. Use XHR
for upload/download progress; in `auto` mode the progress callbacks select XHR.

## Plugins

Plugins are imported from `base-ajax/plugins`. Every plugin returns a new client
and never mutates the original one.

### cache

`cache(client, options)` keeps responses for the configured methods in memory.
It caches `GET` only by default with a 60-second TTL.
`staleWhileRevalidate: true` serves stale data immediately and refreshes in the
background. `maxEntries` bounds the store (`0`, the default, means unlimited) and
evicts the least recently used entry on overflow. `staleIfError: true` returns
stale data when a revalidation request fails and keeps the entry.

```js
const cachedApi = cache(api, {
  ttl: 30_000,
  staleWhileRevalidate: true,
  maxEntries: 500,
  staleIfError: true,
});
await cachedApi.get("/users");
cachedApi.cache.clear();
```

Other options are `methods`, `keyFn(config)` and `store` (a `Map`). The `cache`
handle exposes `clear`, `delete`, `has`, `get`, `size`, `keys` and `key`.
Responses are shared by reference; mutating the payload mutates the cached value.
Cache does not coalesce concurrent misses on its own; compose `dedupe` for that.

### dedupe

`dedupe(client, options)` collapses concurrent identical requests into a single
shared promise. It checks `GET` and `HEAD` by default. Later requests after the
first one settles go to the network again.

```js
const dedupedApi = dedupe(api);
const [a, b] = await Promise.all([
  dedupedApi.get("/users"),
  dedupedApi.get("/users"),
]);
```

Options: `methods` and `keyFn(config)`. `inflightSize` reports the number of
in-flight keys.

### queue

`queue(client, options)` limits concurrency. `maxConcurrent` defaults to `6`.
Requests with a higher `priority` run first; the default priority is `0`.
`maxQueue` bounds the number of waiting requests (`0`, the default, means
unlimited); when the queue is full, a new request is rejected with
`QueueOverflowError` and code `QUEUE_FULL`.

```js
const queuedApi = queue(api, { maxConcurrent: 4, maxQueue: 100 });
queuedApi.get("/urgent", undefined, { priority: 10 });
console.log(queuedApi.queue.active, queuedApi.queue.pending);
```

`priority` is a plugin-only hint and is stripped before the request reaches the
core. The `queue` handle exposes `active`, `pending`, `maxConcurrent` and
`maxQueue`.

### circuitBreaker

`circuitBreaker(client, options)` temporarily rejects requests after a threshold
of consecutive failures. States are `closed`, `open` and `half-open`. Defaults:
`failureThreshold: 5`, `successThreshold: 2`, `cooldownMs: 30000`.

```js
const resilientApi = circuitBreaker(api, {
  failureThreshold: 5,
  cooldownMs: 15_000,
});
console.log(resilientApi.circuitBreaker.getState());
```

`shouldCount(error)` decides which errors count; by default aborted errors are
ignored. `onOpen`, `onHalfOpen` and `onClose` observe state changes, and
`onStateChange({ from, to })` reports every transition. The handle exposes
`getState`, `getStats` and `reset`. While the circuit is open, requests reject
with `CircuitOpenError`.

### metrics

`metrics(client, options)` collects call, error and duration statistics by HTTP
method. The `metrics` handle exposes `count`, `errors`, `totalMs` and `avgMs`, and
`byMethod()` returns an object keyed by method (for example `GET`) with
`{ count, errors, totalMs, avgMs }` values. `reset()` clears every counter.
`now()` is only a clock override, mainly for tests; it defaults to
`performance.now` or `Date.now`.

```js
const measuredApi = metrics(api);
await measuredApi.get("/users");
console.log(measuredApi.metrics.count, measuredApi.metrics.avgMs);
console.log(measuredApi.metrics.byMethod().GET);
measuredApi.metrics.reset();
```

The plugin counts the calls that reach its layer. If it is the outermost layer
(the last plugin in `compose`), cache hits are included too.

### trace

`trace(client, options)` adds a W3C Trace Context header to each request. The
header name defaults to `traceparent`. If the caller already supplied that header,
the plugin does not override it.

```js
const tracedApi = trace(api, {
  onTrace: (value) => console.debug(value),
});
```

Options: `headerName`, `getTraceparent()` to supply an upstream value,
`onTrace(value)`, `validate` and `onInvalid(value)`. `generateTraceparent()`
produces a fresh W3C value. Validation only calls the optional `onInvalid`
callback; it never blocks the request.

### mock

`mock(handlers)` builds a test transport. Each handler has `match` and `response`.
`match` may be an exact URL string, a `"METHOD URL"` string, a RegExp or a
`(request) => boolean` predicate. `response` may be a response object or a
sync/async function.

```js
const testApi = createClient({
  origin: "https://test.example",
  transport: mock([
    {
      match: "GET https://test.example/users",
      response: { body: [{ id: 1 }] },
    },
    {
      match: /\/users\/\d+$/,
      response: (request) => ({ body: { url: request.url } }),
    },
  ]),
});
```

The default status is `200`, and the default `Content-Type` is
`application/json`. An unmatched route resolves a raw `404`, which the default
`validateStatus` turns into an `HTTP_ERROR`.

### Composing plugins

`compose(client, ...plugins)` applies plugins left to right, each wrapping the
client returned by the previous one. The **last** plugin is therefore the
outermost layer and is the first to see a request. The recommended nesting,
outermost to innermost, is `cache → dedupe → queue → circuitBreaker → trace`, so
`compose` receives that list in reverse (innermost first):

```js
const enhancedApi = compose(
  api,
  (client) => trace(client),
  (client) => circuitBreaker(client, { failureThreshold: 5 }),
  (client) => queue(client, { maxConcurrent: 4 }),
  (client) => dedupe(client),
  (client) => cache(client, { ttl: 30_000 }),
);
```

`metrics` is not part of the recommended chain; place it at whichever layer you
want to measure.

## Build and checks

```bash
npm run build
```

Rollup builds the core and the plugins separately, plus the combined ESM,
CommonJS and UMD bundles. `dist/baseAjax.all.umd.min.js` is the standalone,
minified file for one-tag browser use. Source maps are emitted as well.

| Command                  | Purpose                                                          |
| ------------------------ | ---------------------------------------------------------------- |
| `npm test`               | Run the Vitest suite                                             |
| `npm run test:watch`     | Run Vitest in watch mode                                         |
| `npm run test:coverage`  | Run tests with coverage                                          |
| `npm run test:property`  | Run the property tests in `tests/property`                       |
| `npm run test:types`     | Type-check the declaration tests                                 |
| `npm run typecheck`      | Run `tsc --noEmit` over the project                              |
| `npm run lint`           | Syntax-check every `.js` file (dependency-free)                  |
| `npm run check:version`  | Keep `package.json`, the banner and the types in sync            |
| `npm run check:size`     | Enforce the gzip bundle budget                                   |
| `npm run check:docs`     | Validate the Persian docs page                                   |
| `npm run check:docs-en`  | Validate the English docs page                                   |
| `npm run verify:exports` | Verify the `base-ajax/all` ESM and CommonJS entries              |
| `npm run verify`         | The full gate: version, lint, types, tests, build, size, exports |
| `npm run bench`          | Build and run the core benchmark                                 |
| `npm run serve:examples` | Serve the examples on port 5173                                  |

For API details, see the [core type definitions](types/baseAjax.d.ts) and the
[plugin type definitions](types/plugins.d.ts). Contributor instructions live in
[CONTRIBUTING.md](CONTRIBUTING.md) and [docs/development.md](docs/development.md).
