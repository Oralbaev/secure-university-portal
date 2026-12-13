# Architecture and threat model

**Assessment baseline** — [private GCP release c322381](RUNTIME_SECURITY_EVIDENCE.md#historical-releases), 13 December 2026. T1–T20 cover the portal, its delivery and its host. T21–T22 cover local developer tools. Their scores appear in both maps, with separate subtotals to keep the deployment scope clear. The [defense release `0e2ef58`](RUNTIME_SECURITY_EVIDENCE.md#release-artifacts) has separate deployment evidence. This update does not rescore the original assessment.

## 1. Project concept

The project is a web-based university portal prototype. It is intended to let university users access academic and administrative services through role-protected accounts. The current implementation demonstrates login, a student dashboard, transcript data from the grades API, password changes, administrator user management, academic-record management, timetables, attendance, student requests, a private inbox, and student file storage.

## 2. Team responsibilities

- **Student 1 - Backend and application security:** database and API, identity management, roles, password handling, and server-side authorization.
- **Student 2 - DevSecOps:** GitHub workflow, CI and security checks, safe local setup, and developer/review guide.
- **Student 3 - Frontend and threat modeling:** user-facing pages, architecture diagram, threat model, and authorization scenarios.

## 3. Architecture, assets and trust boundaries

See the [network diagrams](NETWORK_ARCHITECTURE.md) for connection directions and the [application registry](APPLICATION_REGISTRY.md) for data classification, owners and dependencies.

- **Operator to portal.** IAP and OS Login admit SSH access to a private VM. The browser reaches loopback HTTPS through a forward. The WAF inspects requests, web Nginx serves the SPA and proxies `/api/` to Express. The base local stack has a separate HTTP redirect.
- **Identity to record.** Login verifies a password and issues a bearer JWT with user ID and token version. Passport reloads the active account. Logout and password changes invalidate previous versions. The [SPA](../front/src/api/client.ts) stores the token in local or session storage. The server scopes `/api/grades/me` to the current user. Teachers read assigned grades and mark assigned attendance. Admins manage grades. Staff can manage enrollments, schedules and requests.
- **API to storage.** MongoDB holds users, grades, courses, attendance, requests, messages, incident records and audit entries. The API mediates access to upload bytes on a private volume. Vault Agent delivers the signing key and authenticated MongoDB URI as a file. The API does not join the Vault network.
- **Runtime to observers.** Monitoring peers share a bridge with the API. Alloy collects filtered container logs. Alertmanager sends incident summaries outside the VM to Telegram. Keep identity data and credentials out of annotations.
- **Source to runtime.** The release boundary spans reviewed source, CI archives, GHCR digests, deployment identity and host receipts. AI tools receive disposable source exports. Exported patches require human review before entering this path.

### Asset impact

| Asset | Inherent impact | Rationale |
|---|---|---|
| Credentials and password hashes | 5 | Offline cracking or password reuse enables account takeover; an administrator account reaches all data and admin actions. |
| JWT signing secret | 5 | Can enable impersonation of active users, including administrators. The API loads roles from the database. |
| JWT access tokens | 5 | A replayed bearer token gives the holder the user's session and role until expiry or revocation. |
| Student academic records | 4 | Confidential grades and student data; disclosure or tampering causes privacy, fairness and regulatory harm, but not full system compromise. |
| Uploaded files | 4 | Student documents may contain personal data; disclosure or tampering affects confidentiality and integrity. |
| Audit logs | 4 | Loss of integrity undermines repudiation and forensics; entries can contain identifying metadata. |
| Monitoring data | 3 | Metrics and logs leak topology, routes and failure patterns; useful for reconnaissance but rarely direct records or secrets. |
| Host/container runtime | 5 | Host control gives access to every container, volume, secret and record at once. |
| Release manifest, images and deployment identity | 5 | A trusted malicious release can access the application’s records and runtime secrets. |
| Agent credentials and workspaces | 4 | Disclosure can expose source, subscription access or provider spend. |

## 4. STRIDE and scoring

Each ID retains its STRIDE categories and original inherent likelihood and impact. **Likelihood × Impact** gives a score from 1 to 25. Inherent scoring excludes controls. Residual scoring assumes the referenced implementation is effective within its documented scope. Each path keeps its original impact, since detection and containment cannot reverse a disclosure.

| Likelihood | Label | Meaning |
|---|---|---|
| 1 | Rare | Needs highly privileged access or multiple compounding failures. |
| 2 | Unlikely | Plausible, but needs a specific precondition or motivated insider. |
| 3 | Possible | Could occur during normal operation or with commodity tooling. |
| 4 | Likely | Common attack pattern or likely misconfiguration for a small prototype. |
| 5 | Almost certain | Already reachable or exposed by design, or observed in testing. |

Impact reflects the specific consequence. An outage in T9 scores 3 even though full host compromise scores 5.

| Impact | Label | Meaning |
|---|---|---|
| 1 | Negligible | No sensitive data and no meaningful service effect. |
| 2 | Minor | Limited non-sensitive data or short local disruption. |
| 3 | Moderate | Limited sensitive-record exposure or partial service degradation. |
| 4 | Major | Significant student/credential exposure or sustained outage. |
| 5 | Severe | Full credential/secret compromise, mass records, or host compromise. |

**Bands** are Low 1–4, Medium 5–9, High 10–15 and Critical 16–25.

Residual likelihood 1 requires a new failure or multiple failures, 2 requires a specific precondition, and 3 indicates a structural gap. Scores 4 and 5 indicate weak protection and near-certain exposure respectively. Recommendations and unverified GitHub settings receive no credit.

## 5. Risk register

Section numbers in the last column refer to [security policies and implementation files](SECURITY_POLICIES.md). Use the same IDs in the [incident runbooks](INCIDENT_RESPONSE.md#7-runbooks-by-threat).

### Portal, delivery and host

| ID | Threat | STRIDE | Impact | Inherent L × I | Residual L × I | Controls credited and remaining exposure |
| --- | --- | --- | ---: | --- | --- | --- |
| T1 | Account takeover through stolen or guessed passwords | Spoofing | 5 | 4 × 5 = 20 Critical | 3 × 5 = 15 High | Salted scrypt, generic errors, per-IP and per-account/IP login limits, audit and failure alerts ([1](SECURITY_POLICIES.md#1-authentication-and-authorization), [9](SECURITY_POLICIES.md#9-logging-and-monitoring)). Reused credentials remain effective without MFA. Limiters reset on restart. |
| T2 | Bearer token theft or replay | Spoofing / Information disclosure | 4 | 3 × 4 = 12 High | 2 × 4 = 8 Medium | Expiry, active-account and version checks, revocation, CSP and edge HTTPS ([1](SECURITY_POLICIES.md#1-authentication-and-authorization), [3](SECURITY_POLICIES.md#3-data-protection), [5](SECURITY_POLICIES.md#5-network-security)). Browser storage remains readable by injected scripts until the token expires or is revoked. |
| T3 | Another student’s grades or private records disclosed | Information disclosure / Elevation of privilege | 4 | 3 × 4 = 12 High | 2 × 4 = 8 Medium | JWT-derived identity, ownership and assigned-course checks ([1](SECURITY_POLICIES.md#1-authentication-and-authorization), [3](SECURITY_POLICIES.md#3-data-protection)). A new query or route could omit a scope check. Retain cross-account regression tests. |
| T4 | Unauthorized administrative or grade changes | Elevation of privilege | 4 | 3 × 4 = 12 High | 2 × 4 = 8 Medium | Admin guards, role checks and audit events ([1](SECURITY_POLICIES.md#1-authentication-and-authorization), [3](SECURITY_POLICIES.md#3-data-protection)). A missing guard or incorrect role assignment could still authorize a write. |
| T5 | Overbroad catalogue or academic reads | Information disclosure | 3 | 3 × 3 = 9 Medium | 2 × 3 = 6 Medium | [Product writes](../back/modules/products/products.routes.js) require an admin and [course reads](../back/modules/courses/courses.routes.js) require login. Product listing remains public. Confirm its data classification before adding fields. |
| T6 | Malformed input corrupts stored data | Tampering | 3 | 3 × 3 = 9 Medium | 1 × 3 = 3 Low | Parsed schemas, ID checks, upload signatures and boundary tests ([2](SECURITY_POLICIES.md#2-secure-coding)). Test new business rules independently of type validation. |
| T7 | Signing key disclosed in source or browser build | Information disclosure | 5 | 4 × 5 = 20 Critical | 2 × 5 = 10 High | Ignore rules, Gitleaks and same-commit release checks ([4](SECURITY_POLICIES.md#4-secrets-management), [7](SECURITY_POLICIES.md#7-code-review-and-cicd)). A passing scan cannot exclude prior leaks or every secret format. Review suspected history and rotate exposed keys. |
| T8 | Sensitive log or notification disclosure | Information disclosure / Repudiation | 3 | 4 × 3 = 12 High | 2 × 3 = 6 Medium | API redaction, WAF metadata filtering, Alloy schema checks and restricted audit access ([3](SECURITY_POLICIES.md#3-data-protection), [9](SECURITY_POLICIES.md#9-logging-and-monitoring)). Old logs and future alert annotations still require review. |
| T9 | Requests exhaust API or VM resources | Denial of service | 3 | 4 × 3 = 12 High | 3 × 3 = 9 Medium | Body limits, one upload per request, route limits, container quotas and capacity alerts ([2](SECURITY_POLICIES.md#2-secure-coding), [6](SECURITY_POLICIES.md#6-dependency-and-container-security), [9](SECURITY_POLICIES.md#9-logging-and-monitoring)). Reads share a single VM and there is no distributed limiter. |
| T10 | Credentials intercepted or traffic modified in transit | Tampering / Information disclosure | 4 | 4 × 4 = 16 Critical | 2 × 4 = 8 Medium | IAP, SSH, HTTPS termination and verified hostname/header smoke checks ([5](SECURITY_POLICIES.md#5-network-security), [8](SECURITY_POLICIES.md#8-release-and-deployment)). Internal WAF-to-web and web-to-API HTTP still relies on host and bridge isolation. |
| T11 | Vulnerable or malicious package enters the application | Tampering / Elevation of privilege | 4 | 3 × 4 = 12 High | 3 × 4 = 12 High | Lockfiles, Dependabot, npm audit, Trivy and CycloneDX ([6](SECURITY_POLICIES.md#6-dependency-and-container-security)). Known advisories are gated. An intentionally malicious package or compromised build dependency may have no advisory. |
| T12 | Container isolation fails and exposes the host | Elevation of privilege / Tampering | 5 | 2 × 5 = 10 High | 1 × 5 = 5 Medium | Capability drops, read-only roots and restricted networking ([5](SECURITY_POLICIES.md#5-network-security), [6](SECURITY_POLICIES.md#6-dependency-and-container-security)). A runtime failure can still affect all volumes. Review the cAdvisor root exception and host mounts. |
| T13 | Compromised or substituted base or release image | Tampering | 4 | 3 × 4 = 12 High | 2 × 4 = 8 Medium | Pinned base digests, archive checks, Trivy, registry config comparison and running image checks ([6](SECURITY_POLICIES.md#6-dependency-and-container-security), [8](SECURITY_POLICIES.md#8-release-and-deployment)). A compromised trusted build or selected upstream digest remains possible. |
| T14 | Docker socket access exposes host controls | Elevation of privilege | 5 | 2 × 5 = 10 High | 1 × 5 = 5 Medium | The [socket proxy](../compose.yaml) restricts Docker API operations on an internal bridge with POST disabled. Host takeover still requires further failure. Permitted metadata remains sensitive, and cAdvisor also mounts containerd. |
| T15 | WAF policy misses harmful input | Tampering / Information disclosure | 4 | 3 × 4 = 12 High | 2 × 4 = 8 Medium | CRS, narrow exclusions, server checks and isolated DAST ([1](SECURITY_POLICIES.md#1-authentication-and-authorization), [2](SECURITY_POLICIES.md#2-secure-coding), [5](SECURITY_POLICIES.md#5-network-security), [8](SECURITY_POLICIES.md#8-release-and-deployment)). Coverage is limited to exercised cases. Review exclusions as routes change. |
| T16 | Telemetry exposes topology or sensitive metadata | Information disclosure | 3 | 3 × 3 = 9 Medium | 2 × 3 = 6 Medium | Unpublished monitoring ports, tunneled access and log filtering ([5](SECURITY_POLICIES.md#5-network-security), [9](SECURITY_POLICIES.md#9-logging-and-monitoring)). Monitoring peers and authorized operators can still query sensitive operational data. |
| T17 | Injected log fields undermine attribution | Tampering / Repudiation | 3 | 3 × 3 = 9 Medium | 1 × 3 = 3 Low | Structured API output, WAF field selection and schema filtering ([9](SECURITY_POLICIES.md#9-logging-and-monitoring)). A privileged writer could still alter local evidence. Test rendering and preserve independent copies. |
| T18 | Monitoring compromise exposes data or enables further access | Elevation of privilege / Information disclosure | 4 | 3 × 4 = 12 High | 2 × 4 = 8 Medium | File-based Grafana bootstrap, private endpoints and restricted proxy ([4](SECURITY_POLICIES.md#4-secrets-management), [5](SECURITY_POLICIES.md#5-network-security), [9](SECURITY_POLICIES.md#9-logging-and-monitoring)). An existing Grafana volume retains its own credentials. Review password rotation and collector privileges. |
| T19 | Misconfigured certificate or trust chain | Information disclosure / Tampering | 4 | 3 × 4 = 12 High | 2 × 4 = 8 Medium | Mounted TLS material and verified HTTPS smoke requests ([5](SECURITY_POLICIES.md#5-network-security), [8](SECURITY_POLICIES.md#8-release-and-deployment)). Operator trust stores differ. Windows Schannel required temporary best-effort revocation checking. Confirm strict verification separately. |
| T20 | Runtime exposure of signing or database secrets | Information disclosure | 5 | 4 × 5 = 20 Critical | 2 × 5 = 10 High | AppRole, scoped KV reads, read-only rendered tmpfs and readiness checks ([4](SECURITY_POLICIES.md#4-secrets-management)). The API process, privileged host access and recovery material remain sensitive. Rotation requires operator action. |

### Local AI developer tooling

| ID | Threat | STRIDE | Impact | Inherent L × I | Residual L × I | Controls credited and remaining exposure |
| --- | --- | --- | ---: | --- | --- | --- |
| T21 | Gateway key, provider key or subscription token misuse | Information disclosure / Tampering | 4 | 2 × 4 = 8 Medium | 2 × 4 = 8 Medium | Virtual key budgets, expiry, spend metadata and separate CLI credential directories ([11](SECURITY_POLICIES.md#11-ai-agent-security)). A stolen provider or native login credential can still be used outside gateway controls. Rehearse revocation for each path. |
| T22 | Prompt injection drives unsafe changes or unauthorized disclosure | Tampering / Elevation of privilege | 4 | 3 × 4 = 12 High | 3 × 4 = 12 High | Archive workspaces, restricted egress, guardrails for OpenCode, patch review and sandbox tests ([11](SECURITY_POLICIES.md#11-ai-agent-security)). Allowed providers still receive content. Native clients have writable credentials and the Docker host remains privileged. |

## 6. Heat maps and totals

### Inherent heat map

| Impact ↓ / Likelihood → | 1 Rare | 2 Unlikely | 3 Possible | 4 Likely | 5 Almost certain |
| --- | --- | --- | --- | --- | --- |
| **5 Severe** | — | T12, T14 | — | T1, T7, T20 | — |
| **4 Major** | — | T21 | T2, T3, T4, T11, T13, T15, T18, T19, T22 | T10 | — |
| **3 Moderate** | — | — | T5, T6, T16, T17 | T8, T9 | — |
| **2 Minor** | — | — | — | — | — |
| **1 Negligible** | — | — | — | — | — |

### Residual heat map

| Impact ↓ / Likelihood → | 1 Rare | 2 Unlikely | 3 Possible | 4 Likely | 5 Almost certain |
| --- | --- | --- | --- | --- | --- |
| **5 Severe** | T12, T14 | T7, T20 | T1 | — | — |
| **4 Major** | — | T2, T3, T4, T10, T13, T15, T18, T19, T21 | T11, T22 | — | — |
| **3 Moderate** | T6, T17 | T5, T8, T16 | T9 | — | — |
| **2 Minor** | — | — | — | — | — |
| **1 Negligible** | — | — | — | — | — |

### Risk distribution

| Scope and assessment | Threats | Critical | High | Medium | Low | Score sum |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Portal · inherent | 20 | 4 | 12 | 4 | 0 | 252 |
| Local AI · inherent | 2 | 0 | 1 | 1 | 0 | 20 |
| All · inherent | 22 | 4 | 13 | 5 | 0 | 272 |
| Portal · residual | 20 | 0 | 4 | 14 | 2 | 154 |
| Local AI · residual | 2 | 0 | 1 | 1 | 0 | 20 |
| All · residual | 22 | 0 | 5 | 15 | 2 | 174 |

The sum is a consistency check across IDs. Several paths share assets and consequences, so it cannot estimate aggregate loss.

## 7. Score changes since the earlier assessment

| ID | Previous residual | Current residual | Reason for the likelihood change |
| --- | --- | --- | --- |
| T13 | 3 × 4 = 12 High | 2 × 4 = 8 Medium | [Pinned bases](../back/Dockerfile) and [frontend stages](../front/Dockerfile) narrow input drift. [Publication](../scripts/delivery/images.cjs) compares registry configuration with the scanned archive. [Host checks](../scripts/deploy.sh) verify the running digest reference and local image identity. Substitution now requires failure of a trusted stage or its checks. |
| T20 | 3 × 5 = 15 High | 2 × 5 = 10 High | [Production overrides](../compose.production.yaml) remove backend signing and database values from Compose environment variables. [Scoped Agent access](../infrastructure/vault/backend-policy.hcl) and [tmpfs delivery](../docker-compose.vault.yml) reduce routine inspection exposure. A compromised API or host can still disclose secrets. |

The other 20 residual scores are unchanged. T10 and T19 already credited edge TLS. Passing a smoke test adds evidence without eliminating internal HTTP or client trust issues. T11 covers code inside an approved package, while T13 covers image identity. Trivy and a CycloneDX inventory do not establish package trust or signed provenance. Mock AI tests verify sandbox contracts without establishing safe model behavior.

## Residual risk priorities

| High risk | Owner role | Next action |
| --- | --- | --- |
| T1 · 15 | Backend | Prioritize MFA for privileged accounts and persistent shared rate limiting. |
| T11 · 12 | DevSecOps | Review dependency changes and build inputs, add provenance verification and track [infrastructure findings](security/INFRASTRUCTURE_REVIEW.md) separately. |
| T22 · 12, local only | DevSecOps | Review patches outside the sandbox, maintain negative tests and consider VM isolation for sensitive work. |
| T7 · 10 | DevSecOps | Verify historical scanning coverage and rehearse key revocation and replacement. |
| T20 · 10 | DevSecOps | Exercise Vault unseal, AppRole renewal, secret rotation and restore with separately protected recovery material. |

These priorities record outstanding exposure. Formal risk acceptance is outside this assessment. The single VM and persistent disk remain a shared failure domain. The [evidence limits](RUNTIME_SECURITY_EVIDENCE.md#release-identity-and-scope) also apply to this assessment.
