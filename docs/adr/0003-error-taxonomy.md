# 0003 - Error taxonomy and retryability

- **Status:** Accepted
- **Date:** 2026-12-12
- **Deciders:** BaseAjax maintainers
- **Related:** `src/baseAjax.js` (`CODES`, `ApiError`, `buildHeaders`,
  `dispatchOnce`, `retryDelay`, `sendWithRetry`, `run`),
  `types/baseAjax.d.ts` (`ErrorCode`, `ApiError`, `CODES`),
  `tests/auth.test.js`, `tests/retry.test.js`, `tests/transports.test.js`,
  `README.md` (error-codes table)

## Context

All core failures are `ApiError` instances from `src/baseAjax.js`, except
for plugin-specific errors: `CircuitOpenError` (code `CIRCUIT_OPEN`, thrown
by `src/plugins/circuit-breaker.js` while the circuit is open) and
`QueueOverflowError` (code `QUEUE_FULL`, thrown by `src/plugins/queue.js`
when `maxQueue` is reached). `ApiError` carries `code`,
`status`, `statusText`, `data`, `headers`, `url`, `method`,
`correlationId`, `attempts` and `cause`, plus the helper getters `isHttp`,
`isTimeout`, `isNetwork`, `isAborted` and `isAuth`. The legacy `response`
alias for `data` is kept for v1 compatibility.

The core exposes eight codes in the frozen `CODES` object:

```text
HTTP_ERROR, TIMEOUT, NETWORK_ERROR, ABORTED,
PARSE_ERROR, INVALID_REQUEST, UNTRUSTED_ORIGIN, AUTH_ERROR
```

`types/baseAjax.d.ts` mirrors the list in the `ErrorCode` union and in the
`BaseAjaxGlobal["CODES"]` shape.

The built-in retry decision lives in `retryDelay`:

```js
if (!(error.isTimeout || error.isNetwork || error.isHttp)) return null;
if (!policy.methods.includes(job.method) && !job.hasIdempotencyKey)
  return null;
if (error.isTimeout && !policy.onTimeout) return null;
if (error.isNetwork && !policy.onNetworkError) return null;
if (error.isHttp && !policy.statuses.includes(error.status)) return null;
```

So retryability is never a property of the code alone. It is a function of
the code, the retry policy, the method and whether the request carries an
idempotency key. The default policy retries `GET`, `HEAD` and `OPTIONS` and
the statuses `408`, `425`, `429`, `500`, `502`, `503`, `504`, with
`onTimeout` and `onNetworkError` both enabled and `Retry-After` respected up
to `maxRetryAfter`.

### Why `AUTH_ERROR` exists

`resolveToken` is awaited from `buildHeaders`, which runs inside the
`dispatchOnce` `try` block. Before `AUTH_ERROR` was introduced, a throwing
or rejecting token provider fell into the generic catch and was wrapped as
`NETWORK_ERROR`:

```js
throw makeError(job, CODES.NETWORK_ERROR, "Network error", { cause: err });
```

`NETWORK_ERROR` is retryable by default, so a broken provider could be
called again on every retry, a transient failure was reported as a network
problem, and the real cause risked being buried. The explicit catch now
throws:

```js
throw makeError(
  job,
  CODES.AUTH_ERROR,
  "Could not resolve the authentication token",
  { cause },
);
```

This is not the same event as a `401` response. A `401` is `HTTP_ERROR` and
goes through the refresh flow in `run()`: if `auth.refresh` succeeds the
request is sent again, and if refresh fails the original `401` is rethrown
with `error.refreshFailed = true` after `onUnauthorized` runs. `AUTH_ERROR`
means the client could not obtain credentials at all, so no request was
sent. `tests/auth.test.js` pins this: `code === "AUTH_ERROR"`,
`isAuth === true`, `attempts === 1`, the provider's `cause` is preserved and
the fetch implementation is never called, even with `retry.count: 2`.

## Decision

1. Keep the eight core codes stable for v2.x. They are public API, mirrored
   in the `ErrorCode` union and the `CODES` export. Additions are additive;
   renames or removals require a v3 ADR.
2. Document retryability per code as follows. "Retryable" here means the
   built-in policy can retry it, never that it always retries.

| Code                | Meaning                                                       | Built-in retry? | Conditions                                                                                                         |
| ------------------- | ------------------------------------------------------------- | --------------- | ------------------------------------------------------------------------------------------------------------------ |
| `HTTP_ERROR`        | Response status rejected by `validateStatus`                  | Conditional     | Status is in `retry.statuses` and the method is in `retry.methods` or the request has an idempotency key. `Retry-After` can extend the delay or, above `maxRetryAfter`, stop the retry. |
| `TIMEOUT`           | The per-attempt timeout elapsed                               | Conditional     | `retry.onTimeout` is `true` and the method/idempotency rule passes.                                                 |
| `NETWORK_ERROR`     | The transport failed before producing a response              | Conditional     | `retry.onNetworkError` is `true` and the method/idempotency rule passes.                                            |
| `ABORTED`           | Caller abort (`signal` or `abortKey`) or abort during backoff | No              | Never retried. An abort during backoff sleep is converted to `ABORTED` by `sendWithRetry`.                          |
| `PARSE_ERROR`       | A successful response body could not be parsed as requested   | No              | Not part of `retryDelay`; the response arrived, only decoding failed.                                               |
| `INVALID_REQUEST`   | Invalid config, URL, enum, body, transport or missing jQuery  | No              | Local or setup error; retrying repeats the same mistake.                                                           |
| `UNTRUSTED_ORIGIN`  | Credentials would be sent to an origin outside the trust set  | No              | Security guard. Retrying would resend credentials and cannot fix trust.                                             |
| `AUTH_ERROR`        | `auth.getToken` / token resolution failed                     | No              | Not in `retryDelay`; retrying as a network error would re-invoke a broken provider and hide the cause.              |

3. Preserve the following invariants:
   - A token-provider failure must never be reported as `NETWORK_ERROR` or
     retried as one.
   - `UNTRUSTED_ORIGIN` must never be downgraded to a warning or retried.
   - `ABORTED` must not be counted as a breaker failure by the default
     `shouldCount` (`!error.isAborted` in `src/plugins/circuit-breaker.js`).
   - `cause` is preserved whenever the runtime wraps an underlying error.
4. Any new throw site must choose one of the existing codes, document
   whether the built-in retry can reach it, and update
   `types/baseAjax.d.ts`, the README error table and tests together.
5. Keep `toJSON()` free of `data` and `headers`. It is a support/logging
   summary, not a serialization of a possibly sensitive response body.

## Consequences

**Positive**

- Consumers get one stable field (`code`) and five readable getters for
  branching, logging and metrics.
- A broken token provider fails fast with its original cause instead of
  producing a misleading retry storm.
- Security decisions (`UNTRUSTED_ORIGIN`, `ABORTED`) are visibly distinct
  from transport noise.
- The retry policy is orthogonal to the taxonomy: callers can change
  `methods`/`statuses` without redefining error codes.

**Negative**

- `code` does not answer "will this be retried?". `HTTP_ERROR 400` and
  `HTTP_ERROR 503` share a code but have opposite retry outcomes, and
  `attempts` is the only built-in signal of what actually happened.
- `AUTH_ERROR` is not retried even when `retry.count > 0`; recovery is the
  `auth.refresh` / `onUnauthorized` path, not the retry policy. This must be
  documented or users will file it as a bug.
- `PARSE_ERROR` is never retried, so an intermittently malformed body is
  surfaced immediately. That is intentional, but it is a policy choice that
  ADR 0004 lists for reconsideration.
- Plugin errors are outside the core taxonomy: `CircuitOpenError`
  (`CIRCUIT_OPEN`) and `QueueOverflowError` (`QUEUE_FULL`) are plain `Error`
  subclasses, not `ApiError`, so `isApiError(error)` is false for them.
  Consumers must check those codes separately. The breaker does not count
  its own `CircuitOpenError` (it rejects before the wrapped function), and
  the queue rejects before acquiring a slot.
- Adding a new code is a type change across `types/baseAjax.d.ts` and the
  `CODES` shape, even though it is backward compatible at runtime.

**Test consequences**

- `tests/auth.test.js` pins `AUTH_ERROR` and no-retry.
- `tests/retry.test.js` covers the policy gates, backoff and `onRetry`.
- `tests/transports.test.js` pins `NETWORK_ERROR` and `ABORTED` mapping.
- `tests/parseBody.test.js`, `tests/resolveURL.test.js` and
  `tests/security.test.js` pin `PARSE_ERROR`, `INVALID_REQUEST` and
  `UNTRUSTED_ORIGIN`.
- Any change to retryability must keep these assertions; do not loosen them
  to make a new path pass.

## Alternatives

- **Keep folding token failures into `NETWORK_ERROR`.** Rejected: it is a
  different failure domain, it is retryable by default and it hides the
  provider's `cause`. The existing test proves the current behavior is
  intentional.
- **Add an `isRetryable` / `retryable` property to `ApiError` now.** Rejected
  for v2.x: retryability depends on the policy and method, not only the
  error, so a boolean fixed at construction would be wrong or require
  threading the policy into `makeError`. Kept as a v3 candidate in ADR 0004.
- **One subclass per code (`TimeoutError`, `NetworkError`, ...).** Rejected
  for the additive line: it changes `instanceof` expectations and adds
  bundle weight without improving the `code` contract. Also deferred to ADR
  0004.
- **Automatically retry `AUTH_ERROR` after refreshing.** Rejected: when no
  token could be obtained, refresh may also depend on the same broken
  provider. The explicit `auth.refresh` and `onUnauthorized` hooks give the
  application control.
- **Retry `PARSE_ERROR`.** Rejected by default: a malformed payload usually
  repeats, and retrying delays a deterministic failure. Applications can
  wrap the call if their backend is known to be flaky here.

## Status

Accepted. The eight codes, their meanings and the retry gates above are the
v2.x contract.
