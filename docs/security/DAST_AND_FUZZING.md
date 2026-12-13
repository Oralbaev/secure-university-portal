# DAST and fuzzing

This document describes the dynamic testing layer for the local UNINET stack.
All DAST traffic goes through the WAF edge (`waf:8443` inside the compose
network, `https://localhost` from the host). The scanner never talks to the
`api` container directly, and the only data used is the synthetic demo seed.

## Safety boundaries

- Scans target only the local stack. The scripts reject any target whose host
  is not `waf`, `localhost`, or loopback.
- ZAP is a compose service behind the `security` profile, so a normal
  `docker compose up` does not start it.
- The baseline scan is passive: spider + passive rules, no active attack.
- The authenticated scan (when enabled) is also passive: JSON login, Bearer
  header session management, requestor and spider jobs, then passive scan.
- Raw reports stay in the gitignored `security-reports/` directory. Only
  sanitized copies are committed under `docs/security/evidence/dast/`.
- Demo accounts only. Do not point the scripts at a database containing real
  student records.

## Profile isolation

```bash
docker compose config --services                  # zap must not be listed
docker compose --profile security config --services  # zap must be listed
```

The ZAP image is pinned by tag and multi-arch digest
(`zaproxy/zap-stable:2.17.1@sha256:d0fa...`). It runs non-root, read-only, with
all capabilities dropped, `no-new-privileges`, bounded tmpfs and resource
limits, and joins only the `edge` network.

## Baseline scan

```bash
docker compose up -d --wait
docker compose run --rm \
  -e NODE_ENV=development -e SEED_ALLOW_REMOTE=1 \
  api node scripts/seed-demo.js

scripts/dast/zap-baseline.sh
```

The script:

1. checks the stack is reachable at `https://localhost/healthz`;
2. runs `zap-baseline.py` against `https://waf:8443` (TLS validation is disabled
   only because the local edge uses a self-signed certificate);
3. writes raw HTML/JSON to `security-reports/dast/`;
4. sanitizes both reports into `docs/security/evidence/dast/`;
5. fails if any High/Medium alert is not listed in
   `scripts/dast/zap-triage.json` with a decision and reason.

ZAP exit code `2` means warnings were found; the script accepts it only after
the High/Medium triage gate passes. Exit codes `1` (FAIL) and `3` (scan error)
fail the script.

## Authenticated passive scan

```bash
scripts/dast/zap-auth-scan.sh
```

`scripts/dast/zap-auth-plan.yaml` uses the ZAP Automation Framework with:

- JSON authentication against `/api/users/login` (`loginRequestUrl`,
  `loginRequestBody` with `{%username%}` / `{%password%}`);
- response verification against `"status":"success"`;
- header-based session management:
  `Authorization: Bearer {%json:token%}`;
- a `requestor` job for `/api/users/me`, `/api/courses`, `/api/grades/me`,
  `/api/files/me`, `/api/messages/inbox` and `/api/schedule/me`;
- spider + passive scan + HTML/JSON reports. There is no active scan, so demo
  records are not mutated.

The demo credentials are supplied through `ZAP_AUTH_USERNAME` /
`ZAP_AUTH_PASSWORD` (compose defaults are the documented demo student). A
recent `auth.login` audit record from the ZAP container confirmed that the JSON
login and Bearer session replacer worked.

## Sanitization

`scripts/dast/sanitize-report.mjs` redacts JWTs, bearer tokens, cookie header
values, password/token JSON fields, form password fields and the documented
demo password. It refuses to write an output file if a likely secret remains.
The committed evidence also passes a manual grep check before commit.

## Triage

Every High/Medium alert must be either fixed or recorded in
`scripts/dast/zap-triage.json`. The gate does not support blanket suppression;
each accepted finding needs a reason and a compensating-control note where
relevant. See `docs/security/evidence/dast/TRIAGE.md` for the current scan.

## Results

- Baseline scan: 0 High, 1 accepted Medium, 1 Low, 3 Informational.
- Authenticated passive scan: 0 High, 1 accepted Medium, 1 Low, 4
  Informational.
- No un-triaged High/Medium alerts in either scan.
- The one Medium (`10055 CSP: style-src unsafe-inline`) is accepted because Ant
  Design injects inline styles at runtime. Script execution remains restricted
  to `'self'`; see the triage file for the full rationale.
- Fuzzer: 47 scenarios, 0 `5xx`, 0 transport failures.

## Property-based tests

`fast-check` drives four backend test files:

- `back/test/validators.property.test.js` — ObjectId strictness (including the
  12-character mongoose edge case), ISO dates, `HH:MM`, pagination bounds,
  login/change-password lengths, and grade creation fields.
- `back/test/file-checks.property.test.js` — extension + magic-byte matching,
  filename sanitization invariants, lone-surrogate handling and safe
  Content-Disposition values.
- `back/test/password-policy.property.test.js` — exact 10–128 policy bounds,
  generated-password length/alphabet, and hash/verify round-trips.
- `back/test/grade-scale.property.test.js` — score-to-letter mapping,
  boundary behavior, monotonic points, GPA/credit consistency.

`npm test` runs them with the rest of the backend suite. The file-check
properties exposed an unpaired UTF-16 surrogate case that made
`contentDisposition` throw; `sanitizeFileName` now replaces lone surrogates
before the header is built.

## HTTP fuzzer

```bash
node scripts/fuzz/fuzz-api.mjs \
  --base-url https://localhost \
  --require-auth \
  --report security-reports/fuzz/fuzz-report.json \
  --evidence docs/security/evidence/dast/fuzz-summary.json
```

The fuzzer logs in with the synthetic demo student, then sends malformed,
oversized and injection-shaped requests through the WAF edge. It covers:

- malformed/empty/null/array/deep JSON and wrong content types;
- NoSQL, SQLi and XSS payloads in login, query and path positions;
- prototype-pollution keys, null bytes, malformed percent encoding, emoji and
  invalid ObjectIds;
- oversized JSON and a 10.5 MB multipart upload;
- invalid, oversized and tampered Bearer tokens;
- invalid methods, unknown routes and long query strings.

A WAF `403`, or an application `400/413/415`, is an expected rejection. Any
`5xx` or transport failure fails the run. The full report contains only
scenario names, methods, paths, status codes and timings; it never stores
request headers, cookies, passwords, tokens or response bodies.

Current result: **47 scenarios, 47 pass, 0 server errors, 0 transport
failures**. Status distribution:
`200×7, 204×1, 400×17, 401×6, 403×11, 404×2, 405×1, 413×1, 415×1`.

## Separate deployed evidence

[Delivery 49153319839](https://github.com/Oralbaev/secure-university-portal/actions/runs/49153319839/job/151205295119) passed the isolated DAST gate for `0e2ef58`. [Deployment 49154050347](https://github.com/Oralbaev/secure-university-portal/actions/runs/49154050347/job/151207370979) passed the anonymous HTTPS smoke test. The acceptance summary below applies only to isolated testing. **Deployed passive DAST remains open.** The [proposal](../../developer-hub/infrastructure.md#separate-passive-dast-proposal) and [evidence requirements](../RUNTIME_SECURITY_EVIDENCE.md#passive-dast-evidence-required) describe what is missing. Only synthetic inputs have been used for the offline importer.

## Acceptance summary

- ZAP baseline and authenticated scans: no un-triaged High/Medium alerts.
- Fuzzer: zero `5xx` and zero transport failures.
- Sanitized HTML/JSON evidence is committed under
  `docs/security/evidence/dast/`; raw reports stay gitignored.
- Demo data only; no real student records or secrets are used.
- `docker compose config --services` does not include `zap`; only the
  `security` profile does.
