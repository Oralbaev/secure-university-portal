# Architecture and Threat Model

**Status:** inherent and residual numeric threat model complete; production deployment absent
**Scope:** current repository snapshot on branch `main`, assessed against the deployed target
**Method:** asset and trust-boundary review with STRIDE-style threat identification, plus an inherent likelihood × impact register
**Important limitation:** the backend now has APIs for enrollments, timetables, attendance, requests, inbox, student files, and an audit log. All dashboard pages use these APIs. No production deployment exists yet.

## 1. Project concept

The project is a web-based university portal prototype. It is intended to let university users access academic and administrative services through role-protected accounts. The current implementation demonstrates login, a student dashboard, transcript data from the grades API, password changes, administrator user management, academic-record management, timetables, attendance, student requests, a private inbox, and student file storage.

## 2. Team responsibilities

- **Student 1 - Backend and application security:** database and API, identity management, roles, password handling, and server-side authorization.
- **Student 2 - DevSecOps:** GitHub workflow, CI and security checks, safe local setup, and developer/review guide.
- **Student 3 - Frontend and threat modeling:** user-facing pages, architecture diagram, threat model, and authorization scenarios.

The roster uses the role labels supplied by the team; member names can be added when confirmed.

## 3. Current architecture

### Components

- **Browser client:** React 19, TypeScript, Ant Design, and React Router. Vite serves the development UI. The client calls the API using `VITE_API_URL`, defaulting to `http://localhost:5001/api`.
- **API server:** Node.js and Express. It validates selected request bodies and query parameters with Zod, applies Passport JWT authentication to protected routes, and uses role middleware for administrator and teacher routes.
- **Database:** MongoDB accessed through Mongoose. Current models are users, generic products, courses, grades, enrollments, schedule slots, attendance records, student requests, messages, student-file metadata, and audit logs.
- **Local file storage:** uploaded student files are written to a private directory (`UPLOAD_DIR`) under random names and streamed only through an authorized download route.
- **Optional object storage:** S3-compatible storage helper configured by environment variables. No current user-facing route was found that demonstrates its use.
- **Optional error notification:** the API can send production error details to a configured Telegram chat. This is a sensitive external data flow and must be limited and reviewed.

### Data-flow diagram

```mermaid
flowchart LR
    U[Student, teacher or administrator] -->|HTTPS in a deployed setup; HTTP on local dev| B[React browser client]
    B -->|JSON API requests; Bearer JWT for protected routes| A[Express API]
    A -->|Mongoose queries| DB[(MongoDB)]
    A -. optional configured error notification .-> TG[Telegram Bot API]
    A -. optional configured file storage .-> S3[S3-compatible storage]
```

### Authentication flow

1. The browser sends username and password to `POST /api/users/login`.
2. The API validates the request, loads the user from MongoDB, and verifies the stored scrypt password hash.
3. On success, the API returns a signed JWT and public user fields.
4. The browser stores the JWT in `sessionStorage` or `localStorage`, depending on Remember me.
5. Protected API requests send the JWT as a Bearer token. Passport validates the token and checks the user's token version and active record.
6. Administrator routes additionally check the user's role. Logout increments token version, invalidating previously issued tokens.

### Academic records flow

1. An administrator creates courses and assigns an optional teacher account.
2. An administrator assigns a grade to a student, course, and semester.
3. A student calls `GET /api/grades/me`; the API derives the student identity from the JWT and returns only that student's records.
4. A teacher calls `GET /api/grades/teacher`; the API returns only grades for courses where the course's `teacher` field matches the authenticated teacher.
5. `GET /api/grades/:id` permits an administrator, the owning student, or the assigned teacher. Other callers receive `404` so the API does not reveal whether the record exists.
6. Course and grade creation, updates, and deletion remain administrator-only. Teacher grade submission is not implemented.

## 4. Data assets and trust boundaries

| Asset | Current location | Security need |
|---|---|---|
| Password hashes and account records | MongoDB | Confidentiality, integrity, and restricted administrator access |
| JWT signing secret | Backend environment | Confidentiality and integrity |
| JWT access token | Browser storage and API requests | Confidentiality and integrity; protect against theft and replay |
| Student profile and academic records | User, Course, and Grade models are implemented | Confidentiality, integrity, and record-level authorization; students must never read another student's grades |
| Temporary administrator/student passwords | Seed command output or one-time API response | Confidentiality and short-lived use |
| S3 credentials and stored files | Environment and optional S3-compatible service | Confidentiality, integrity, and access control |
| Operational error details | Server logs and optional Telegram notification | Minimize sensitive content and restrict access |

Trust boundaries exist between the user's browser and API, the API and MongoDB, and the API and optional third-party services (Telegram and S3). Production transport security, network restrictions, and deployment configuration are not present in this repository.

## 5. Threats and current mitigations

| ID | Threat / STRIDE category | Risk | Existing mitigation | Gap and required action |
|---|---|---|---|---|
| T1 | Stolen or guessed credentials (Spoofing) | High | Passwords are stored as salted scrypt hashes; login returns a generic invalid-credentials message. Login is rate-limited per IP and username (10 per 15 minutes) and per IP (50 per 15 minutes). Failed and successful logins are written to the audit log. | The limiter is in process memory and resets on restart; a multi-instance deployment needs a shared store. No alerting on repeated failures yet. |
| T2 | Theft or replay of a valid JWT (Spoofing / Information disclosure) | High | JWT has an expiry; token version supports revocation on logout and password change. | Browser storage is accessible to injected JavaScript. Reduce XSS exposure, consider an HttpOnly secure cookie design, and use HTTPS in deployment. |
| T3 | Student accesses another student's grades (Information disclosure / Elevation of privilege) | High | `/api/grades/me` derives the student from the authenticated JWT; `/api/grades/:id` verifies ownership; teacher access is limited to assigned courses. Negative authorization tests cover student-to-student and teacher-to-other-course access. | Do not treat UI hiding as protection. Add equivalent ownership checks to attendance, requests, and file APIs before those records exist. |
| T4 | Student or teacher performs administrator actions (Elevation of privilege) | High | User-management and grade-management routes use `requireAdmin`. The teacher grade endpoint is read-only and filtered to courses assigned to the authenticated teacher. | The role enum includes Student, Teacher, Admin, Staff, and User. Teacher grade submission is not implemented; keep it read-only until an audit trail and least-privilege policy are added. Audit admin role/status and grade changes. |
| T5 | Unauthorized access to products or private academic data (Information disclosure) | Medium | Create, update, and delete product routes require an administrator; course listing requires authentication; grade routes enforce role and record ownership. | Product listing route is currently public. Confirm whether products are intended to be public; protect it if data is private. |
| T6 | Malformed input causes data corruption or unexpected behavior (Tampering) | Medium | Zod validators cover every route with input; ids must be 24-character hex ObjectIds. `validate()` passes on only parsed values, so unknown fields and query operators such as `role[$ne]` are rejected or dropped. Uploads are checked by extension and magic bytes. | Keep adding boundary tests as routes change. |
| T7 | Secret committed to Git or exposed to frontend (Information disclosure) | High | Root ignore rules exclude `.env`; `.env.example` is present; production checks require a 32-byte JWT secret. | Gitleaks passed on the first GitHub run. The development sample key is intentionally weak and must never be used in production. Rotate any credential found in history. |
| T8 | Sensitive information leaked in logs or error responses (Information disclosure / Repudiation) | Medium | Production error responses hide generic internal errors; optional Telegram alerts are disabled unless configured. | Telegram receives error stack details when configured; review redaction and access. A structured audit log (`/api/audit`, admin only) now records authentication, admin, and academic-record changes, and strips password, token, hash, grade, and score fields. Audit entries are not yet exported to tamper-resistant storage. |
| T9 | Denial of service through repeated requests or large payloads (Denial of service) | Medium | JSON bodies are capped at 100 KB. Student uploads are limited to one file of 10 MB, held in memory, with 30 uploads per hour and 100 stored files per account. Login, messaging, and uploads are rate-limited, and open requests are capped at 10 per student. | General per-route rate limits for read endpoints are not implemented. In-memory limits apply per process. |
| T10 | API traffic intercepted or modified in deployment (Tampering / Information disclosure) | High in production | CORS has an origin allowlist configurable through `CORS_ORIGIN`. The API sends `nosniff`, `X-Frame-Options: DENY`, a deny-all CSP, `Cache-Control: no-store`, and HSTS in production, and it hides `X-Powered-By`. | CORS is not transport encryption. No HTTPS termination or deployment configuration is in this repository. Require HTTPS at the deployment edge. |
| T11 | Dependency compromise or known vulnerable package (Tampering / Elevation of privilege) | Medium | Dependencies are pinned through committed npm lockfiles. | The first remote audit found fixable frontend dependency advisories; the frontend lockfile has been refreshed and the latest local audit reports zero vulnerabilities. On PR head `d9d5e17`, the push audit passed but the pull_request frontend audit failed; inspect/rerun that job before claiming the remote gate is clean. Dependabot checks weekly and waits seven days before proposing new package versions. |

> **Reading the two ratings:** the `Risk` column above is the earlier
> checkpoint's qualitative assessment (High/Medium). It is **not** the
> inherent likelihood × impact score. The authoritative numeric register is in
> section 6; use it for any numeric comparison or heat map. The qualitative
> descriptions and T1–T11 mapping remain here for continuity.

### SAST finding triage

- Route and model modules are loaded through explicit `require` paths. Runtime filesystem entries can no longer select backend code.
- The API currently authenticates requests with an explicit `Authorization: Bearer` JWT and does not use browser cookies. Cross-site requests do not automatically attach this token, so cookie-based CSRF middleware is not applicable to the current flow. If authentication moves to cookies, add CSRF protection and cookie `SameSite`/`Secure` settings before release.
- Dependabot uses a seven-day cooldown to reduce exposure to newly published or unstable package versions.

The qualitative `Risk` values above are initial priorities for this project and should be revisited after implementation and review. They are separate from the numeric inherent scores in section 6.

## 6. Numeric threat model — inherent pass

This section scores the identified threats with an **inherent** likelihood ×
impact model. Residual scoring and the residual heat map are intentionally not
produced yet; they are deferred until incident management and response controls
are in place.

### 6.1 Scoring method and assumptions

**Likelihood (1–5)** — how plausible the threat path is for the deployed target
before counting the controls listed later:

| Score | Label | Meaning |
|---|---|---|
| 1 | Rare | Needs highly privileged access or multiple compounding failures. |
| 2 | Unlikely | Plausible, but needs a specific precondition or motivated insider. |
| 3 | Possible | Could occur during normal operation or with commodity tooling. |
| 4 | Likely | Common attack pattern or likely misconfiguration for a small prototype. |
| 5 | Almost certain | Already reachable or exposed by design, or observed in testing. |

**Impact (1–5)** — the consequence of the specific threat path, not necessarily
the maximum impact of the asset it touches:

| Score | Label | Meaning |
|---|---|---|
| 1 | Negligible | No sensitive data and no meaningful service effect. |
| 2 | Minor | Limited non-sensitive data or short local disruption. |
| 3 | Moderate | Limited sensitive-record exposure or partial service degradation. |
| 4 | Major | Significant student/credential exposure or sustained outage. |
| 5 | Severe | Full credential/secret compromise, mass records, or host compromise. |

**Score** = likelihood × impact. **Bands:** Low 1–4, Medium 5–9, High 10–15,
Critical 16–25.

Assumptions:

- **Production target, not the local demo.** Scores describe the system as it is
  meant to be deployed. The local self-signed demo is not the subject.
- **Inherent means gross.** Scores assume application and host controls are
  absent or have failed. The controls column is recorded for traceability only
  and does not reduce the inherent score.
- **Impact is per-threat.** It reflects the consequence of that path. For
  example, T9 (denial of service) uses impact 3 for an availability disruption
  even though the host/container runtime asset is rated 5 overall.
- **Residual scoring is separate.** This pass records inherent scores only; the
  post-control register is section 7.

### 6.2 Per-asset impact

| Asset | Inherent impact | Rationale |
|---|---|---|
| Credentials and password hashes | 5 | Offline cracking or password reuse enables account takeover; an administrator account reaches all data and admin actions. |
| JWT signing secret | 5 | Allows forging arbitrary identities and roles, which is a total authentication bypass. |
| JWT access tokens | 5 | A replayed bearer token gives the holder the user's session and role until expiry or revocation. |
| Student academic records | 4 | Confidential grades and student data; disclosure or tampering causes privacy, fairness and regulatory harm, but not full system compromise. |
| Uploaded files | 4 | Student documents may contain personal data; disclosure or tampering affects confidentiality and integrity. |
| Audit logs | 4 | Loss of integrity undermines repudiation and forensics; entries can contain identifying metadata. |
| Monitoring data | 3 | Metrics and logs leak topology, routes and failure patterns; useful for reconnaissance but rarely direct records or secrets. |
| Host/container runtime | 5 | Host control gives access to every container, volume, secret and record at once. |

Supporting assets are temporary administrator/student passwords (4), S3
credentials (4) and operational error details (2).

### 6.3 Inherent risk register

Controls are listed as **existing** (already in the repository) and **planned**
(later work). They are context for the eventual residual pass and do not lower
the inherent score.

| ID | STRIDE | Primary asset | L | I | Score | Band | Rationale | Existing and planned controls | Residual at inherent pass |
|---|---|---|---|---|---|---|---|---|---|
| T1 | Spoofing | Credentials and password hashes | 4 | 5 | 20 | Critical | Password-only login is exposed to the internet; reuse, phishing and credential stuffing make compromise likely, and a cracked hash or taken account grants that user's data and actions. | Existing: salted scrypt hashes, generic invalid-credentials message, per-IP/username and per-IP rate limits, auth audit events. Planned: shared limiter store, MFA, lockout and failure alerting. | See §7 |
| T2 | Spoofing / Information disclosure | JWT access tokens | 3 | 4 | 12 | High | A stolen bearer token is replayable until expiry or a token-version bump, and browser storage exposes it to any successful script injection. | Existing: token expiry, token-version revocation on logout/password change, HTTPS at the edge, CSP and related headers. Planned: shorter-lived access tokens, HttpOnly cookie option, refresh rotation. | See §7 |
| T3 | Information disclosure / Elevation of privilege | Student academic records | 3 | 4 | 12 | High | A broken ownership check exposes another student's grades, and one logical error affects many records at once. | Existing: identity derived from the JWT, per-record ownership checks, teacher course scoping, negative authorization tests. Planned: apply the same checks to attendance, requests and files. | See §7 |
| T4 | Elevation of privilege | Academic records and accounts | 3 | 4 | 12 | High | Missing or bypassed role checks let a student or teacher modify grades or users, which is a high-integrity impact. | Existing: `requireAdmin` on administrator routes, read-only and course-scoped teacher grade endpoint, explicit role enum. Planned: audit administrator role/status and grade changes, least-privilege review. | See §7 |
| T5 | Information disclosure | Academic records and products | 3 | 3 | 9 | Medium | A public product listing or overly broad reads could expose private catalogue or academic data, but the scope is narrower than grades. | Existing: authenticated course listing, administrator-only product writes, grade role/ownership checks. Planned: confirm whether products are public and protect them if private. | See §7 |
| T6 | Tampering | Academic records | 3 | 3 | 9 | Medium | Unvalidated input could corrupt records or inject query operators, bounded by strict schemas and a limited set of write routes. | Existing: Zod validation on every route, ObjectId checks, only parsed values passed on, upload extension/magic-byte checks. Planned: keep adding boundary tests as routes change. | See §7 |
| T7 | Information disclosure | JWT signing secret | 4 | 5 | 20 | Critical | Secret material committed to source control/history or bundled into the frontend lets an attacker forge tokens for any role, so a leak is catastrophic. This is the **source-control and build-artifact** path. | Existing: `.env` ignored, only `.env.example` is committed, 32-byte production secret check, Gitleaks in CI, dev-only defaults marked. Planned: full history scan, rotation runbook, required secret-scanning gate. | See §7 |
| T8 | Information disclosure / Repudiation | Audit and monitoring data | 4 | 3 | 12 | High | Verbose logs, stack traces or Telegram error payloads can expose tokens, internals or record values, and metadata still aids reconnaissance. | Existing: structured pino logs with redaction, generic production errors, `AHZ` WAF audit parts, optional Telegram, admin-only audit API with field stripping. Planned: tamper-resistant export, routine log review. | See §7 |
| T9 | Denial of service | Host/container runtime (availability) | 4 | 3 | 12 | High | Unbounded request or payload volume can exhaust the API or host. Impact is 3 because it disrupts availability rather than exposing data, even though the host/container runtime asset itself is 5. | Existing: 100 KB JSON cap, 10 MB single upload, login/message/upload rate limits, per-service CPU/memory/pid limits. Planned: read-endpoint rate limits and a shared limiter store. | See §7 |
| T10 | Tampering / Information disclosure | JWT access tokens and credentials | 4 | 4 | 16 | Critical | Without enforced transport security, credentials and bearer tokens cross the network in clear text and can be intercepted or altered. | Existing: HTTPS termination at the WAF, HTTP-to-HTTPS redirect, HSTS on non-local hosts, CORS allowlist, `nosniff`/`X-Frame-Options`/CSP. Planned: production certificate and a reviewed TLS policy. | See §7 |
| T11 | Tampering / Elevation of privilege | Host/container runtime | 3 | 4 | 12 | High | A vulnerable or malicious dependency runs with API privileges and can read secrets or reach the database. | Existing: pinned lockfiles, Dependabot with a seven-day cooldown, `npm audit`, Semgrep. Planned: Trivy image scanning, SBOM and provenance. | See §7 |
| T12 | Elevation of privilege / Tampering | Host/container runtime | 2 | 5 | 10 | High | A kernel or runtime flaw, or a misconfigured container, can break isolation and yield host control, exposing every asset at once. | Existing: non-root users, `cap_drop: ALL`, `no-new-privileges`, read-only root filesystems, default seccomp, internal networks, documented cAdvisor exception. Planned: runtime detection and tighter seccomp profiles. | See §7 |
| T13 | Tampering | Host/container runtime | 3 | 4 | 12 | High | A compromised base image or npm package executes inside the API or edge and can read secrets or pivot to the database. | Existing: pinned image tags (socket proxy by digest), lockfiles, Dependabot, minimal multi-stage images. Planned: Trivy/hadolint gates, digest pinning for all images, SBOM. | See §7 |
| T14 | Elevation of privilege | Host/container runtime | 2 | 5 | 10 | High | A writable Docker socket is host-root-equivalent, and even read-only inspection can reveal container environment variables. | Existing: read-only socket mounted only in `docker-socket-proxy`, `GET`/`HEAD` only, no exec/secrets/volumes/images, internal `monitoring-docker` network, non-root. Planned: rotate secrets if monitoring is compromised and avoid socket access where possible. | See §7 |
| T15 | Tampering / Information disclosure | Academic records | 3 | 4 | 12 | High | Encoding tricks, path normalisation or narrow CRS exclusions can let an attack reach the API and expose application-level authorization or validation gaps. | Existing: only the WAF publishes ports, CRS paranoia level 1 with anomaly scoring, targeted `ctl` exclusions, web/API internal-only. Planned: tune from DAST/fuzzing evidence and add WAF regression tests. | See §7 |
| T16 | Information disclosure | Monitoring data | 3 | 3 | 9 | Medium | Metrics and logs reveal routes, error patterns, auth failures and topology; redaction failures could add tokens or secrets, but direct record exposure is limited. | Existing: loopback-only UIs, no public monitoring ports, pino redaction, `AHZ` audit parts, retention caps. Planned: access-control review and alerting. | See §7 |
| T17 | Tampering / Repudiation | Audit logs | 3 | 3 | 9 | Medium | Attacker-controlled fields can forge or corrupt JSON log entries, weakening audit integrity and Loki queries without directly exposing records. | Existing: structured pino JSON logging, JSON-file log driver, audit field stripping. Planned: canonical field allowlist and log-injection tests. | See §7 |
| T18 | Elevation of privilege / Information disclosure | Monitoring data and JWT | 3 | 4 | 12 | High | Default Grafana credentials or a compromised monitoring container expose operational data and can pivot toward application secrets. | Existing: loopback binding, admin password from the environment, anonymous access and sign-up disabled, read-only monitoring containers, `GET`-only socket proxy. Planned: unique production password, alerting and least privilege. | See §7 |
| T19 | Information disclosure / Tampering | Credentials and JWT | 3 | 4 | 12 | High | Self-signed, weak or wrongly scoped TLS at the edge permits interception of credentials and bearer tokens. | Existing: TLS termination at the WAF, HTTP-to-HTTPS redirect, HSTS on non-local hosts, documented real-certificate path. Planned: managed certificate and a TLS/cipher review. | See §7 |
| T20 | Information disclosure | JWT signing secret | 4 | 5 | 20 | Critical | Runtime secret handling is weak: compose defaults, environment variables and inspection or socket paths can reveal the JWT key and administrator passwords, enabling token forgery. This is the **runtime configuration/environment** path, distinct from the T7 source-control leak. | Existing: secrets supplied through the environment, weak defaults marked dev-only, `.env` excluded, Grafana password from the environment. Planned: secret manager, rotation, removal of long-lived defaults, restricted `docker inspect`. | See §7 |

> Residual likelihood, impact, score, band and the residual heat map were
> intentionally deferred during this inherent pass. Section 7 is the
> authoritative post-control register; the inherent scores above are not changed
> by it.

### 6.4 Inherent heat map

Cells contain threat IDs at each likelihood × impact position. Multiple IDs are
comma-separated. The bands match section 6.1: 1–4 Low, 5–9 Medium, 10–15 High,
16–25 Critical.

| Impact ↓ / Likelihood → | 1 Rare | 2 Unlikely | 3 Possible | 4 Likely | 5 Almost certain |
|---|---|---|---|---|---|
| **5 Severe** | — | T12, T14 | — | T1, T7, T20 | — |
| **4 Major** | — | — | T2, T3, T4, T11, T13, T15, T18, T19 | T10 | — |
| **3 Moderate** | — | — | T5, T6, T16, T17 | T8, T9 | — |
| **2 Minor** | — | — | — | — | — |
| **1 Negligible** | — | — | — | — | — |

### 6.5 Inherent summary

- **Total threats scored:** 20 (T1–T20), with T1–T11 preserving the original IDs
  and STRIDE categories.
- **Band distribution:** 4 Critical (T1, T7, T10, T20), 12 High (T2, T3, T4, T8,
  T9, T11, T12, T13, T14, T15, T18, T19), 4 Medium (T5, T6, T16, T17), 0 Low.
- **Highest inherent exposure:** credential compromise (T1), signing-secret
  exposure through source control (T7) and runtime handling (T20), and transport
  interception (T10).
- **Residual pass:** completed in section 7 after the incident-management and
  alerting controls were in place. The inherent rows point to that section so
  the two passes are not confused. Detection, triage and response controls are
  documented in [INCIDENT_RESPONSE.md](INCIDENT_RESPONSE.md).

### 6.6 AI developer-tooling addendum

The local AI agent gateway and sandbox are developer tooling, not part of the
deployed portal. Their threats are tracked separately so the application totals,
bands and heat maps above stay stable. Incident steps are T21–T22 in
[INCIDENT_RESPONSE.md](INCIDENT_RESPONSE.md).

| ID | STRIDE | Primary asset | L | I | Score | Band | Rationale | Implemented controls |
|---|---|---|---|---|---|---|---|---|
| T21 | Information disclosure / Tampering | AI gateway virtual key, provider key, subscription token and spend | 2 | 4 | 8 | Medium | A leaked gateway key can be replayed from outside the sandbox, a stolen provider or master key can spend money and reach model data, and a copied Claude/Codex subscription token can burn a developer's quota. Keys can leak through prompts, logs or a compromised agent. | Local LiteLLM/Postgres gateway on loopback, scoped virtual keys with budgets/limits/lifetime, spend logs without prompt content, redacted key info, guardrail, protected gateway paths, isolated `ai-internal` sandbox network, native Claude/Codex login with a mode-700 host bind mount (no host credential copy), per-tool egress allowlist, and end-to-end spend/revocation checks. |
| T22 | Tampering / Elevation of privilege | Agent workspace, host/container boundary and provider egress | 3 | 4 | 12 | High | Prompt injection or model-generated commands can modify the workspace, attempt credential access, try to escape the container, or send data to an unexpected host. The workspace is untrusted and the host Docker daemon is root-equivalent. | Guardrail for OpenCode, protected sandbox paths, non-root read-only sandboxes with dropped capabilities, tmpfs home, no host credentials or Docker socket, internal-only networks, per-tool egress proxies for Claude/Codex with no direct internet, a credential bind mount as the only persistent writable path, trusted-config patch export and negative tests (`verify-sandbox.sh`, `verify-cli-sandbox.sh`). |

## 7. Numeric threat model — residual pass

This section re-scores the same T1–T20 threats after the existing controls and
the incident-management layer operate as designed. It is the authoritative
post-control view; the inherent pass in section 6 is preserved unchanged.

### 7.1 Method and assumptions

The likelihood and impact scales and the bands are the same as section 6.1:
likelihood 1–5, impact 1–5, Low 1–4, Medium 5–9, High 10–15, Critical 16–25.

- **Post-control, production target.** Residual scores assume the documented
  controls are deployed and working, but not perfect.
- **Only implemented controls are credited.** Planned work is recorded as a gap,
  not as risk reduction.
- **Impact is unchanged for every row.** Detection and response can shorten an
  incident, but they cannot undo disclosure or tampering that already happened.
  All residual reduction is therefore in likelihood.
- **No residual score is treated as zero.** Accepted residual risk is explicit
  in section 7.5.

Residual likelihood anchors:

| Score | Meaning after controls |
|---|---|
| 1 | The control prevents or detects the path reliably; exploitation needs a new flaw. |
| 2 | The control makes the path unlikely; a specific bypass or misconfiguration is needed. |
| 3 | The control is partial or has a known structural gap. |
| 4 | The control is weak or easily bypassed. |
| 5 | No effective control remains. |

### 7.2 Controls credited

| Control family | What exists | Threats affected |
|---|---|---|
| Authentication and session security | scrypt hashes, login rate limits, JWT expiry and token-version revocation, HTTPS at the edge, CSP and security headers | T1, T2, T10, T19 |
| Authorization and validation | `requireAdmin`, per-record ownership checks, strict Zod schemas, ObjectId validation, upload checks, allowed/denied tests | T3, T4, T5, T6, T15 |
| Secret and dependency hygiene | `.env` ignored, Gitleaks, 32-byte production secret check, lockfiles, Dependabot, `npm audit`, Semgrep | T7, T11, T13, T20 |
| Logging and monitoring | pino redaction, audit log with field stripping, WAF `AHZ` audit parts, loopback monitoring, retention caps, alerts, Telegram delivery | T8, T9, T16, T17, T18 |
| Runtime hardening | non-root users, `cap_drop: ALL`, read-only root filesystems, `no-new-privileges`, default seccomp, internal networks, read-only Docker socket proxy | T9, T12, T14 |
| Incident response | severity matrix, roles, lifecycle, evidence handling, T1–T22 runbooks (20 application plus the AI-tooling addendum), incident register, Prometheus alerts and Telegram delivery | All, especially T1, T7, T8, T12, T13, T18, T20, T21, T22 |

### 7.3 Residual risk register

| ID | STRIDE | Primary asset | Inherent | Res. L | Res. I | Res. score | Res. band | Controls credited | Residual rationale and accepted gap |
|---|---|---|---|---|---|---|---|---|---|
| T1 | Spoofing | Credentials and password hashes | 20 Critical | 3 | 5 | 15 | High | scrypt hashes; per-IP/username rate limits; generic errors; auth audit; incident alerts and runbook. | Guessing is slower and detectable, but there is no MFA and the limiter is in memory. Accepted High; add MFA and a shared limiter store. |
| T2 | Spoofing / Information disclosure | JWT access tokens | 12 High | 2 | 4 | 8 | Medium | HTTPS at the edge; CSP and headers; token expiry; token-version revocation; audit. | Theft still needs XSS or storage access, and replay is bounded by expiry and revocation. Accepted Medium; consider shorter tokens and HttpOnly cookies. |
| T3 | Information disclosure / Elevation of privilege | Student academic records | 12 High | 2 | 4 | 8 | Medium | JWT-derived identity; per-record ownership; teacher course scoping; negative tests. | A logic regression could still expose records. Accepted Medium; extend the same checks to attendance, requests and files. |
| T4 | Elevation of privilege | Academic records and accounts | 12 High | 2 | 4 | 8 | Medium | `requireAdmin`; role enum; read-only teacher endpoint; audit; incident review. | Role checks are strong, but one missing guard on a new route would be high impact. Accepted Medium; audit role/status changes and review new admin routes. |
| T5 | Information disclosure | Academic records and products | 9 Medium | 2 | 3 | 6 | Medium | Authenticated course listing; admin-only product writes; grade authorization. | Product visibility is still unconfirmed; exposure is narrower than grades. Accepted Medium; confirm whether products are public. |
| T6 | Tampering | Academic records | 9 Medium | 1 | 3 | 3 | Low | Zod on every route; strict ObjectId; parsed values only; upload extension and magic-byte checks; fuzzing. | Validation is applied consistently and tested. Keep adding boundary tests as routes change. |
| T7 | Information disclosure | JWT signing secret | 20 Critical | 2 | 5 | 10 | High | `.env` ignored; only `.env.example` committed; 32-byte production check; Gitleaks; rotation runbook. | Source-control exposure is much less likely, but history has not been fully scanned and rotation is manual. Accepted High; run a history scan and test rotation. |
| T8 | Information disclosure / Repudiation | Audit and monitoring data | 12 High | 2 | 3 | 6 | Medium | pino redaction; generic production errors; WAF `AHZ` logs; audit field stripping; alerting. | Redaction and bounded audit parts limit leakage. Telegram error notifications remain a sensitive optional flow. Accepted Medium; review Telegram payloads and log access. |
| T9 | Denial of service | Host/container runtime (availability) | 12 High | 3 | 3 | 9 | Medium | 100 KB JSON cap; 10 MB upload; rate limits; per-service CPU/memory/pid limits; alerts. | Limits raise the cost of abuse, but read endpoints and the limiter store are still per-process. Accepted Medium; add read limits and a shared store. |
| T10 | Tampering / Information disclosure | JWT access tokens and credentials | 16 Critical | 2 | 4 | 8 | Medium | TLS termination at the WAF; HTTP-to-HTTPS redirect; HSTS on non-local hosts; security headers. | Production still needs a real certificate and a reviewed TLS policy; the local edge is self-signed. Accepted Medium until the deployment certificate exists. |
| T11 | Tampering / Elevation of privilege | Host/container runtime | 12 High | 3 | 4 | 12 | High | Lockfiles; Dependabot cooldown; `npm audit`; Semgrep; incident runbook. | Dependency review exists, but there is no image scanning, SBOM or provenance attestation. Accepted High; add Trivy/SBOM to CI. |
| T12 | Elevation of privilege / Tampering | Host/container runtime | 10 High | 1 | 5 | 5 | Medium | Non-root; `cap_drop: ALL`; `no-new-privileges`; read-only root; default seccomp; internal networks. | Escape now needs a kernel/runtime flaw or a configuration mistake. Accepted Medium; add runtime detection. |
| T13 | Tampering | Host/container runtime | 12 High | 3 | 4 | 12 | High | Pinned image tags (socket proxy by digest); lockfiles; Dependabot; minimal multi-stage images. | Images are pinned but not all digests are immutable and no scanner gates them. Accepted High; pin all digests and scan images. |
| T14 | Elevation of privilege | Host/container runtime | 10 High | 1 | 5 | 5 | Medium | Read-only socket; GET/HEAD only; no exec/secrets/volumes/images; internal `monitoring-docker` network; non-root. | A read-only proxy still exposes container environment variables if the monitoring tier is compromised. Accepted Medium; rotate secrets on monitoring compromise. |
| T15 | Tampering / Information disclosure | Academic records | 12 High | 2 | 4 | 8 | Medium | Only the WAF publishes ports; CRS paranoia level 1; narrow exclusions; application authorization and validation; DAST/fuzzing. | The application controls are the real defense; WAF tuning can still miss encoded payloads. Accepted Medium; keep DAST/fuzz regression evidence current. |
| T16 | Information disclosure | Monitoring data | 9 Medium | 2 | 3 | 6 | Medium | Loopback-only UIs; redaction; WAF `AHZ` audit parts; retention caps. | Metrics and logs remain useful for reconnaissance if the host is accessed. Accepted Medium; review access and alerting. |
| T17 | Tampering / Repudiation | Audit logs | 9 Medium | 1 | 3 | 3 | Low | Structured pino JSON; JSON-file driver; audit field stripping; Loki ingestion. | Structured output makes injected fields less likely to forge entries. Add explicit log-injection regression tests. |
| T18 | Elevation of privilege / Information disclosure | Monitoring data and JWT | 12 High | 2 | 4 | 8 | Medium | Loopback binding; admin password from the environment; anonymous access and sign-up disabled; read-only containers; GET-only proxy; alerts. | The default local Grafana password is a known risk if it is not overridden. Accepted Medium; set a unique production password. |
| T19 | Information disclosure / Tampering | Credentials and JWT | 12 High | 2 | 4 | 8 | Medium | TLS at the WAF; HTTP-to-HTTPS redirect; HSTS on non-local hosts; documented real-certificate path. | A weak or wrong certificate can still enable interception in deployment. Accepted Medium; use a managed certificate and review ciphers. |
| T20 | Information disclosure | JWT signing secret | 20 Critical | 3 | 5 | 15 | High | Environment-supplied secrets; `.env` excluded; weak defaults marked dev-only; Grafana password from the environment; rotation runbook. | Runtime handling still relies on environment variables and defaults, with no secret manager or rotation. Accepted High; add a secret manager and rotation. |

### 7.4 Residual heat map

| Impact ↓ / Likelihood → | 1 Rare | 2 Unlikely | 3 Possible | 4 Likely | 5 Almost certain |
|---|---|---|---|---|---|
| **5 Severe** | T12, T14 | T7 | T1, T20 | — | — |
| **4 Major** | — | T2, T3, T4, T10, T15, T18, T19 | T11, T13 | — | — |
| **3 Moderate** | T6, T17 | T5, T8, T16 | T9 | — | — |
| **2 Minor** | — | — | — | — | — |
| **1 Negligible** | — | — | — | — | — |

### 7.5 Residual summary and accepted risks

- **Total threats scored:** 20 (T1–T20).
- **Residual distribution:** 0 Critical, 5 High (T1, T7, T11, T13, T20), 13
  Medium, 2 Low (T6, T17).
- **Highest residual exposure:** credential compromise (T1), runtime secret
  handling (T20), dependency and image supply chain (T11, T13), and
  source-control secret exposure (T7).
- **No Critical residual risk remains**, but the five High risks are explicitly
  accepted for the local prototype and require the follow-up work below.

| ID | Residual | Why accepted now | Required follow-up |
|---|---|---|---|
| T1 | High 15 | No MFA and the login limiter is per-process. | Add MFA and a shared rate-limit store. |
| T7 | High 10 | Source history has not been fully scanned and rotation is manual. | Run a full history scan and rehearse key rotation. |
| T11 | High 12 | No image scanning, SBOM or provenance gate. | Add Trivy/SBOM/provenance to CI. |
| T13 | High 12 | Not every image is digest-pinned and no scanner gates images. | Pin all image digests and enforce scanning. |
| T20 | High 15 | Secrets rely on environment variables and defaults; no secret manager. | Add a secret manager, rotation and restricted inspection. |

### 7.6 Prioritized follow-up actions

1. **Secrets:** introduce a secret manager/rotation flow, remove long-lived
   defaults, and restrict `docker inspect` access (T7, T20).
2. **Authentication:** add MFA and a shared rate-limit store (T1).
3. **Supply chain:** add image scanning, SBOM, provenance and digest pinning
   (T11, T13).
4. **Transport:** provision a real deployment certificate and review the TLS
   policy (T10, T19).
5. **Monitoring:** set a unique Grafana password, add runtime detection and
   explicit log-injection tests (T12, T17, T18).
6. **Data tier:** add MongoDB authentication and review the remaining read-path
   limits (T3, T5, T9).

### 7.7 AI developer-tooling residual risk

These are the residual ratings for the implemented local AI tooling. They are
not claims about any deployment outside the local gateway and sandbox.

| ID | Residual | Why accepted now | Required follow-up |
|---|---|---|---|
| T21 | Medium 8 | The gateway is local and loopback-only, and keys are scoped and budgeted; a leaked key still needs the sandbox network or a local operator to be useful. Claude/Codex subscription tokens stay in a mode-700 bind mount and can only be sent to the allowlisted provider hosts. | Monitor spend, rotate provider/master keys on suspected exposure, and rehearse revocation using the T21 runbook. For Claude/Codex, sign out at the provider and remove the credential bind mount. |
| T22 | High 12 | The sandbox reduces host impact but rootful Docker and the host `docker` group remain root-equivalent; prompt injection is inherent to the tool. Claude/Codex have no gateway guardrail or budget, so the sandbox and per-tool egress allowlist are the accepted controls; the credential bind mount is the documented persistent-writable exception. | Add rootless Docker/gVisor or VM isolation for high-assurance runs and keep the negative tests current. |

## 8. Security requirements derived from the model

1. Authentication must be enforced by the API for every private resource.
2. Authorization must be enforced on the server for both role and record ownership. A client-supplied student ID must not grant access to that student's data.
3. The API must reject invalid inputs and return generic client errors for internal failures.
4. Passwords, access tokens, signing keys, and real student data must never enter source control or logs.
5. Production traffic must use HTTPS, and production secrets must be unique and strong.
6. CI must block pull requests on required build, test, and security checks.
7. Authentication and administrator actions should be auditable without recording passwords, tokens, or sensitive academic values.
8. Academic records now have backend models/routes, per-record authorization, and allowed/denied tests. Apply the same pattern to attendance, requests, and files before those records are added.
9. Changes to CI workflows, CODEOWNERS, secret-scanning rules, the AI gateway, the sandbox, or agent/MCP configuration require the `security-reviewed` label and a human approval on the latest commit, enforced by trusted default-branch code.

## 9. Known scope gaps

- The backend defines Student, Teacher, Admin, Staff, and User roles. Teachers read grades and rosters and mark attendance only for their assigned courses; teacher grade submission is not implemented. Staff manage enrollments, timetables, and student requests but cannot change grades.
- Courses, grades, enrollments, timetables, attendance, requests, inbox, student files, and the audit log have backend APIs with server-side role and record-ownership checks. Integration tests cover allowed and denied access against a real MongoDB.
- The transcript page reads `/api/grades/me`, which demonstrates server-side grade privacy. The profile page reads `/api/users/me`.
- All dashboard screens (timetable, transcript, requests, attendance, inbox, student files) read live data from the API. The browser keeps the JWT in web storage (see T2).
- CI runs backend unit tests, frontend lint/build, dependency audits, Semgrep SAST, and Gitleaks secret scanning. After feature-branch pushes were removed as a separate trigger, all six PR checks passed on `469746e`. GitHub's review API showed approval by `eskendir2006` on that head. `main` requires a pull request, one approval, an up-to-date branch, and all six checks, and dismisses stale approvals. The team chose local demonstration for now; production deployment and runtime controls are absent.
