# UNINET security policies and standards

**Implemented** describes repository controls, with links to their implementation. **Required** states the project's operating rules, including human decisions and GitHub settings that code alone cannot verify. **Recommended** identifies further work. Only implemented measures count in the [risk register](ARCHITECTURE_AND_THREAT_MODEL.md). See [release evidence](RUNTIME_SECURITY_EVIDENCE.md) for results on a specific commit.

## 1. Authentication and authorization

- **Implemented.** [Salted scrypt](../back/helpers/utils/password.js), [two login rate limits](../back/modules/users/users.routes.js) and [generic login failures, expiring JWTs and token version changes](../back/modules/users/users.controller.js) protect authentication. [Passport](../back/config/passport.js) loads the current active user and checks the version. [Administrator checks](../back/helpers/auth/requireAdmin.js), [role middleware](../back/helpers/auth/requireRole.js), [record access](../back/helpers/auth/access.js) and [grade routes](../back/modules/grades/grades.routes.js) constrain operations.
- **Required.** Authenticate private reads and writes on the server. Check ownership or assigned courses even when the client supplies an ID. Test permitted and denied paths before merging.
- **Recommended.** Prioritize MFA for privileged roles and a shared limiter before scaling beyond one API process.

## 2. Secure coding

- **Implemented.** [Request validation](../back/helpers/validate/validate.js) and [shared schemas](../back/helpers/validate/schemas.js) constrain inputs. [Express](../back/app.js) applies body limits and [security middleware](../back/helpers/middlewares/security.js). [Upload routes](../back/modules/files/files.routes.js) limit count and size. [File checks](../back/modules/files/file-types.js) compare extensions and content signatures.
- **Required.** Use validated values, bound collection queries and uploads, and keep internal errors out of client responses. Treat browser controls as presentation only.
- **Recommended.** Extend [property tests](../back/test/validators.property.test.js) and negative authorization cases with each new record type.

## 3. Data protection

- **Implemented.** [File handlers](../back/modules/files/files.controller.js) mediate access to [private storage](../back/config/index.js). [Production Compose](../compose.production.yaml) enables MongoDB authentication. [Audit routes](../back/modules/audit/audit.routes.js) require an administrator and the [audit service](../back/modules/audit/audit.service.js) filters event details. The [browser client](../front/src/api/client.ts) uses bearer tokens in web storage, which remain accessible to page scripts.
- **Required.** Use synthetic fixtures. Keep student records, tokens, uploads and unfiltered logs out of commits, prompts, notifications and public evidence. Keep database and upload volumes private.
- **Recommended.** Review product visibility, token storage, retention and recovery of the database and upload volumes together.

## 4. Secrets management

- **Implemented.** [Vault configuration](../infrastructure/vault/vault.hcl), [setup](../infrastructure/vault/setup.cjs), [policy](../infrastructure/vault/backend-policy.hcl) and [Agent](../infrastructure/vault/agent.hcl) provide TLS, Raft, auditing, scoped AppRole access and file rendering. [Vault volumes](../docker-compose.vault.yml) and [production overrides](../compose.production.yaml) deliver backend secrets via read-only tmpfs and separate host files for WAF, Grafana and Alertmanager. The [loader](../back/config/vault-secrets.js) checks signing key length and database credentials. The [watcher](../infrastructure/vault/watch-agent.sh) and [API readiness check](../back/helpers/observability/vault-readiness.js) handle stale signals.
- **Required.** Keep bootstrap and recovery material outside the checkout. Unseal after restart, renew AppRole credentials before expiry, rotate exposed values and restart the API after replacing rendered secrets. Follow [Secrets Management](../developer-hub/secrets-management.md).
- **Recommended.** Rehearse restore and rotation with independent custodians and monitor credential expiry.

## 5. Network security

- **Implemented.** [Provisioning](../infrastructure/gcp/provision.sh) configures private networking, IAP-only SSH ingress and Cloud NAT. [Host hardening](../infrastructure/hardening/harden.sh) configures SSH and UFW. [Base networks and WAF](../compose.yaml), [CRS exclusions](../docker/waf/crs-exclusions.conf), [web proxy](../docker/web/nginx.conf) and [production port overrides](../compose.production.yaml) restrict the published edge to loopback HTTPS.
- **Required.** Use authenticated tunnels, trusted host keys and approved TLS material. Keep MongoDB, Vault, the API and monitoring off public ports. Require separate review before widening access.
- **Recommended.** Recheck effective firewall rules after infrastructure changes and verify strict Schannel revocation checking on the operator workstation.

## 6. Dependency and container security

- **Implemented.** [Dependabot](../.github/dependabot.yml) and [npm audits](../.github/workflows/security.yml) cover dependency maintenance. [Backend](../back/Dockerfile) and [frontend](../front/Dockerfile) builds pin base digests. [Container delivery](../.github/workflows/container-delivery.yml) generates Trivy reports and CycloneDX inventories. [Report validation](../scripts/delivery/report.cjs) blocks HIGH and CRITICAL findings in gate scope. [Compose](../compose.yaml) drops capabilities, restricts writes and limits resources. cAdvisor runs as root with a containerd socket mount.
- **Required.** Use committed lockfiles and `npm ci`. Resolve blocked scans before publication. Track [infrastructure image findings](security/INFRASTRUCTURE_REVIEW.md) separately from the two application images.
- **Recommended.** Add verified build provenance and recurring infrastructure image checks. Reassess host mounts when upgrading collectors.

## 7. Code review and CI/CD

- **Implemented.** [Quality](../.github/workflows/quality.yml), [security](../.github/workflows/security.yml), [Hub](../.github/workflows/developer-hub.yml) and [container delivery](../.github/workflows/container-delivery.yml) run PR checks. The [trusted change policy](../scripts/security/agent-policy.cjs) checks protected paths, labels and current reviews. [CODEOWNERS](../.github/CODEOWNERS) assigns review. The [release check list](../scripts/delivery/required-checks.cjs) verifies mandatory jobs for the same main SHA.
- **Required.** Use a focused PR, disclose AI help in the [template](../.github/pull_request_template.md), obtain independent review and require passing checks. Protected changes need `security-reviewed` and human approval on the latest commit. Keep branch protection and stale-review dismissal enabled.
- **Recommended.** Reconcile GitHub rules with actual check names after any workflow change.

## 8. Release and deployment

- **Implemented.** [Image handling](../scripts/delivery/images.cjs) and [delivery](../.github/workflows/container-delivery.yml) publish validated archives to GHCR. The [GCP workflow](../.github/workflows/deploy-gcp.yml) uses `gcp-production`, OIDC/WIF and IAP. [Release verification](../scripts/gcp/release-run.cjs) binds the artifact to protected main. The [locked wrapper](../scripts/deploy.sh), [contract](../scripts/gcp/deployment.py) and [assessor](../scripts/gcp/post_deploy.py) check deployment identity, readiness, receipts and HTTPS responses.
- **Required.** Require independent environment approval with self-review and bypass disabled for both triggers. Deploy by digest. Preserve the last eligible receipt. Investigate a failed smoke assessment even if the candidate remains active. Use isolated CI for ZAP and fuzzing.
- **Recommended.** Retain sanitized approval and receipt evidence alongside the release, and rehearse interrupted-deployment recovery.

## 9. Logging and monitoring

- **Implemented.** [API logging](../back/helpers/observability/logger.js), [WAF filtering](../docker/waf/log-filter.awk) and [Alloy](../docker/observability/alloy/config.alloy) limit collected fields. [Prometheus](../docker/observability/prometheus/prometheus.yml) evaluates [rules](../docker/observability/prometheus/alerts.yml). [Grafana sources](../docker/observability/grafana/provisioning/datasources/datasources.yaml) connect metrics and logs. [Alertmanager](../docker/observability/alertmanager/alertmanager.yml) sends grouped notifications using [file credentials](../docker/observability/alertmanager/start-production.sh).
- **Required.** Restrict dashboard and chat access. Keep identifying data out of alert annotations. Verify delivery after routing changes and preserve evidence before cleanup.
- **Recommended.** Test redaction regressions and retain an independently protected audit copy.

## 10. Incident response

- **Implemented.** The [incident plan](INCIDENT_RESPONSE.md) assigns roles and severity-based actions. [Admin-only routes](../back/modules/incidents/incidents.routes.js), [incident service](../back/modules/incidents/incidents.service.js), [admin UI](../front/src/pages/Incidents.tsx), [metrics](../back/helpers/observability/metrics.js) and [open SEV1 rule](../docker/observability/prometheus/alerts.yml) support tracking and escalation.
- **Required.** Assign an owner, preserve restricted evidence, contain the incident, verify recovery and record follow-up. Use the relevant T1–T22 runbook. Preserve volumes during investigation.
- **Recommended.** Exercise a missed alert and a recovery from offline backups in a disposable environment.

## 11. AI agent security

- **Implemented.** [Agent Compose](../compose.agents.yaml) isolates local sandboxes. [LiteLLM](../docker/agents/litellm/config.yaml), [key issuance](../scripts/agents/new-key.sh) and [guardrails](../docker/agents/litellm/guardrails/policy.py) govern OpenCode. [Native CLI startup](../scripts/agents/run-cli.sh) uses separate credential mounts and [Claude](../docker/agents/egress/claude.squid.conf) and [Codex](../docker/agents/egress/codex.squid.conf) allowlists. [Patch export](../scripts/agents/export-patch.sh) and [mock CI](../.github/workflows/agents.yml) support review.
- **Required.** Keep agents outside production. Use disposable workspaces and review exported changes. Never supply real records, deployment access or host credentials to the model. Treat generated commands and patches as untrusted.
- **Recommended.** Rehearse key and subscription revocation separately. Use stronger VM isolation for higher-risk work. Subscription clients have no LiteLLM budget, prompt guardrail or spend log.
