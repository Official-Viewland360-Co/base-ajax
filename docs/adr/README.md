# Architecture Decision Records

This directory is the decision log for BaseAjax. An ADR records a
significant architecture or public-behavior decision, the forces behind it,
and the consequences the project accepts. ADRs explain **why**; the source,
type declarations and tests remain the source of truth for **what** the code
does.

ADRs are design documents, not user documentation. User-facing behavior is
documented in `README.md`, `docs/index.html` (Persian) and `docs/en.html`
(generated from `docs/en/content.html`).

## Status vocabulary

| Status     | Meaning                                                                 |
| ---------- | ----------------------------------------------------------------------- |
| Proposed   | Under discussion. Not binding; runtime behavior may not reflect it yet. |
| Accepted   | Current project decision. Do not change the behavior without a new ADR. |
| Rejected   | Considered and not adopted; kept so the reasoning is not repeated.      |
| Superseded | Replaced by a later ADR. The superseding ADR is linked in the entry.    |

The v2.x line is additive and backward compatible. An accepted ADR describes
behavior that already ships or a direction the maintainers have committed to;
a proposed ADR may describe work for a future release.

## Index

| ID                                       | Title                                       | Status   | Date       |
| ---------------------------------------- | ------------------------------------------- | -------- | ---------- |
| [0001](./0001-plugin-ordering.md)        | Plugin ordering and composition             | Accepted | 2026-12-12 |
| [0002](./0002-cache-key-scoping.md)      | Cache and dedupe key scoping                | Proposed | 2026-12-12 |
| [0003](./0003-error-taxonomy.md)         | Error taxonomy and retryability             | Accepted | 2026-12-12 |
| [0004](./0004-v3-candidates.md)          | v3 candidates (breaking changes deferred)   | Proposed | 2026-12-12 |
| [0005](./0005-esm-core-modules.md)       | ESM core modules                            | Accepted | 2026-12-12 |

## Accepted decisions at a glance

- **0001** - `compose` folds left to right, so the last plugin is the
  outermost layer. The recommended nesting, outside in, is
  `cache -> dedupe -> queue -> circuitBreaker -> trace`; pass it to
  `compose` in reverse.
- **0003** - `ApiError.code` is one of `HTTP_ERROR`, `TIMEOUT`,
  `NETWORK_ERROR`, `ABORTED`, `PARSE_ERROR`, `INVALID_REQUEST`,
  `UNTRUSTED_ORIGIN` or `AUTH_ERROR`. Built-in retry only applies to the
  first three, and only when the method is retryable (or the request has an
  idempotency key).
- **0005** - The core is authored as ES modules under `src/core/`; the UMD
  bundles use separate default-only entries. `import "base-ajax"` no longer
  creates a global; only the UMD builds do.

## Open decisions

- **0002** - Default cache/dedupe keys do not include auth identity, headers
  or `fullResponse`. Decide whether to add an opt-in `scope` option in v2.3
  and document the multi-tenant risk now.
- **0004** - Breaking changes reserved for v3: flipping `methodOverride` to
  `false`, redesigning `delete(url, options)`, removing the jQuery transport,
  and error-model changes. Its ESM-core item is implemented by ADR 0005.

## Adding an ADR

1. Use the next free four-digit number (for example `0006-short-title.md`).
2. Include the sections **Context**, **Decision**, **Consequences**,
   **Alternatives** and **Status**.
3. Add a row to the index above in the same change.
4. If the ADR changes behavior, update the implementation, tests, type
   declarations and user docs together. An accepted ADR that disagrees with
   the code is a bug.
5. Do not rewrite an accepted ADR to reverse its decision. Add a new ADR
   with status `Superseded` on the old one and link both ways.
