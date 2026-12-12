# Security Policy

## Supported versions

BaseAjax is maintained on the `2.x` line. Security fixes are released for the
latest published minor version and backported when practical.

| Version | Supported |
| ------- | --------- |
| 2.x (latest) | Yes |
| 2.0.x | Yes |
| < 2.0 | No |

## Reporting a vulnerability

Please do **not** open a public issue for security problems.

Use GitHub's private vulnerability reporting:

1. Open <https://github.com/Official-Viewland360-Co/base-ajax/security/advisories/new>
2. Describe the issue, the affected version and a minimal reproduction.
3. Include the impact you observed (for example token leakage, bypassed origin
   check, prototype pollution) if you can.

If private reporting is unavailable, contact the maintainer privately through
the address listed on the repository profile. Do not include exploit details in
a public issue or pull request.

## What to expect

- Acknowledgement within 7 days.
- An assessment and remediation plan within 30 days.
- Credit in the release notes once a fix is published, unless you ask to remain
  anonymous.

## Scope

In scope:

- Credential handling (`auth`, CSRF, tokens) and the trusted-origin check.
- Cache keys, deduplication keys and anything that could cross tenant
  boundaries in a multi-tenant deployment.
- Request/response parsing, header handling and prototype-pollution issues.
- Retry, timeout and abort behavior that could leak data or hang a request.
- The published artifacts in `dist/` and the TypeScript declarations.

Out of scope:

- Vulnerabilities caused by a custom `fetch`, `logger`, storage area or jQuery
  instance supplied by the host application.
- Misconfiguration such as disabling the origin allow-list on purpose.
- Denial of service through unbounded application input to `params`/`data`.
- Reports that only affect outdated versions (< 2.0).
