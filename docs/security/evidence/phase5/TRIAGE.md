# Phase 5 DAST triage — ZAP baseline + authenticated scan

- Scan date: 2026-12-09
- Target: `https://waf:8443` (through the WAF edge; not the API container)
- Tool: OWASP ZAP 2.17.1, passive scans
- Raw reports: gitignored `security-reports/dast/`
- Sanitized evidence: `zap-baseline.html`, `zap-baseline.json`,
  `zap-auth.html`, `zap-auth.json`

## Alert summary

### Baseline

| Risk | Count | Notes |
|---|---|---|
| High | 0 | — |
| Medium | 1 | Accepted after review |
| Low | 1 | False positive |
| Informational | 3 | No action |

### Authenticated passive scan

| Risk | Count | Notes |
|---|---|---|
| High | 0 | — |
| Medium | 1 | Same accepted CSP finding |
| Low | 1 | Same false positive |
| Informational | 4 | Auth/session detection and SPA notes |

The authenticated scan used JSON login against `/api/users/login`, a
`Authorization: Bearer {%json:token%}` header session replacer, and requestor
jobs for `/api/users/me`, `/api/courses`, `/api/grades/me`, `/api/files/me`,
`/api/messages/inbox` and `/api/schedule/me`. No active scanning was performed.
A recent `auth.login` audit record from the ZAP container confirmed the demo
session was established.

## Medium

### 10055 — CSP: style-src unsafe-inline

**Decision: accepted.**

The SPA uses Ant Design, which uses CSS-in-JS and injects inline `<style>`
elements and `style` attributes at runtime. Removing `'unsafe-inline'` from
`style-src` breaks the UI. The CSP still restricts scripts to `'self'`, sets
`object-src 'none'`, `base-uri 'self'`, `frame-ancestors 'none'` and
`form-action 'self'`, and the API returns JSON only. Revisit if the frontend
moves to static extracted CSS.

## Fixed during this phase

The first baseline run found the following Medium/Low header findings. They
were fixed in `docker/web/nginx.conf` (web tier; the Phase 3 WAF/TLS/CRS setup
was not changed):

- **10020 Missing Anti-clickjacking Header** — added `X-Frame-Options: DENY`
  and `frame-ancestors 'none'`.
- **10038 Content Security Policy Header Not Set** — added a restrictive CSP
  for the SPA and static assets.
- **10021 X-Content-Type-Options Header Missing** — added `nosniff`.
- **10035 Strict-Transport-Security Header Not Set** — added HSTS for non-local
  hosts. `localhost` is deliberately exempt so the documented Vite dev server
  on `http://localhost:5173` keeps working.
- **10063 Permissions Policy Header Not Set** — added a camera/microphone/
  geolocation deny policy.
- **90004 Cross-Origin-Embedder-Policy / Cross-Origin-Opener-Policy** — added
  `require-corp`, `same-origin` opener policy and a same-origin resource policy.
- **10015 / 10049 cache findings** — the SPA and static responses now send
  `Cache-Control: no-store`; the remaining informational messages confirm that
  content is non-storable.
- **`/api` directory redirect** — the SPA fallback turned `https://host/api`
  into an internal `http://host:8080/api/` redirect. An exact `/api` location
  now returns a relative `308 /api/` and keeps HSTS/cache headers, so the client
  stays on the WAF TLS edge.

## Low / informational

- **10096 Timestamp Disclosure - Unix** — Low, false positive. The reported
  value `1540483477` is a minified JavaScript constant/hash in the built
  bundle, not a timestamp or secret.
- **10015 Re-examine Cache-control Directives** — Informational. `no-store` is
  intentional for the SPA shell and API responses; no sensitive content should
  be cached by shared proxies.
- **10049 Non-Storable Content** — Informational. Confirms the `no-store`
  policy is active.
- **10109 Modern Web Application** — Informational. Standard ZAP note that a
  client-side spider may discover more routes than the traditional spider.
- **10111 Authentication Request Identified** — Informational, authenticated
  scan. ZAP recognized the JSON login request; the report stores only the
  parameter name `username`/`password`, not credentials.
- **10112 Session Management Response Identified** — Informational,
  authenticated scan. ZAP recognized the `token` response field used by the
  Bearer session replacer; the report stores the field name, not the token.

## Re-scan

The committed reports are from the final clean re-scans after the header and
`/api` redirect fixes. The triage gate
(`scripts/dast/check-zap-triage.mjs`) reports no un-triaged High/Medium alerts
for either scan.
