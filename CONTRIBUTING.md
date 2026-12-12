# Contributing to BaseAjax

Thanks for helping improve BaseAjax. Please read this short guide before opening
a pull request.

## Requirements

- Node.js 20 or newer (CI runs 20, 22 and 24).
- npm (the project uses `package-lock.json`; no other package manager).

## Setup

```bash
git clone https://github.com/Official-Viewland360-Co/base-ajax.git
cd base-ajax
npm ci
npm run build
```

`npm ci` installs the exact locked dependencies. Do not run `npm install` for a
normal change; it rewrites the lockfile.

## Scripts

| Command | Purpose |
| ------- | ------- |
| `npm test` | Run the unit test-suite. |
| `npm run test:watch` | Run Vitest in watch mode. |
| `npm run test:coverage` | Run tests with coverage and thresholds. |
| `npm run test:types` | Type-test `types/*.d.ts` against `tests/types`. |
| `npm run typecheck` | `tsc --noEmit` over sources and declarations. |
| `npm run lint` / `npm run check:syntax` | Syntax-check every `.js` file with `node --check`. |
| `npm run build` | Build every Rollup bundle into `dist/`. |
| `npm run check:size` | Fail if the gzip bundle budget is exceeded. |
| `npm run check:version` | Ensure `VERSION`, banner and types match `package.json`. |
| `npm run check:docs` / `check:docs-en` | Validate the generated docs pages. |
| `npm run verify` | The full gate CI runs (version, syntax, types, tests, build, size, exports). |

Run `npm run verify` before opening a pull request.

## Style

- 2-space indentation, semicolons, double quotes in JavaScript.
- Keep `src/` dependency-free and browser-safe: no Node built-ins, no new
  runtime dependencies.
- Keep the public API backward compatible. This is an additive `2.x` line;
  breaking changes need a major release and a dedicated discussion.
- Prefer small, focused diffs. Avoid unrelated refactors and do not reformat
  files you are not changing.
- Add JSDoc comments where the surrounding file already uses them.
- Treat `src/baseAjax.js` as the single source of truth for runtime behavior;
  `src/index.js`, `src/plugins/index.js` and `src/all.js` are entry points.

## Tests and types

Every behavior change needs:

1. Implementation in `src/`.
2. A unit test in `tests/**/*.test.js` (Vitest + happy-dom).
3. A TypeScript declaration update in `types/*.d.ts` (and a type test in
   `tests/types/` when the public surface changes).
4. No regression in the existing suite.

Do not weaken assertions or skip tests to make a build pass. Timed behavior
(retry, queue) should use fake timers or generous tolerances to avoid flaky CI.

## Documentation

- `docs/index.html` is the hand-maintained Persian documentation.
- `docs/en/content.html` is the hand-maintained English prose. `docs/en.html`
  is generated from both by `npm run build:docs-en`. Edit the sources, then
  regenerate; never hand-edit the generated page.
- Update `README.md` for user-facing API changes.

## Changesets

User-facing changes need a changeset so the next release has a changelog:

```bash
npx changeset
```

Choose the affected package (`base-ajax`), pick `patch` / `minor` / `major`, and
commit the generated Markdown file under `.changeset/` with your change. Purely
internal changes (tests, comments) do not need one.

## Submitting

- Open the pull request against `main`.
- Describe the problem, the approach and any compatibility impact.
- Make sure `npm run verify` is green locally. CI runs it on Node 20, 22 and 24,
  plus `npm pack --dry-run` and `npm audit --omit=dev`.
