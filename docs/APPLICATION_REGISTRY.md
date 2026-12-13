# UNINET application registry

This inventory follows the [network architecture](NETWORK_ARCHITECTURE.md). The environment column distinguishes the private GCP release from developer, CI and operator tools. Component names in backticks match Compose services.

The ratings below are assessments for this project. **Restricted** covers credentials, identifiable records and access to privileged interfaces. **Confidential** covers internal logs, private code and operational metadata. **Internal** covers routine engineering material. **Public** applies to publishable content. The highest expected sensitivity governs a mixed component.

**Critical** indicates direct control over portal access, records, secrets or releases. **High** indicates major operational, privacy or developer impact. **Moderate** indicates a supporting service with a practical fallback. Owner roles map to the [team split](DEVELOPER_GUIDE.md#10-ownership). Backend, DevSecOps and Frontend denote Students 1, 2 and 3 respectively. They indicate maintenance responsibility, without implying individual IAM grants or external service ownership.

## Portal and private infrastructure

| Application / Component | Purpose | Technology | Environment | Data Classification | Criticality | Owner | Security Controls | Dependencies |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Private host and network | Run the stack and retain state | GCE, Ubuntu, Docker Compose, VPC, Cloud NAT | GCP | Restricted | Critical | DevSecOps | No external IP, IAP firewall, OS Login, host hardening | IAM, subnet, router, disk |
| Operator access | Forward application and monitoring traffic | PowerShell, gcloud IAP, OpenSSH | Windows to GCP | Restricted | Critical | DevSecOps | Host key checks, loopback forwards, CA trust | OS Login, SSH, VM |
| `waf` | Terminate TLS and inspect requests | Nginx, ModSecurity, OWASP CRS | GCP, local, CI | Restricted | Critical | DevSecOps | Loopback, anomaly scoring, filtered logs, mounted production TLS files | `web`, certificate |
| `web` and browser SPA | Serve portal and proxy API calls | React, TypeScript, Vite, Nginx | GCP, local, CI, browser | Restricted | Critical | Frontend | CSP and browser headers, internal API proxy | `waf`, `api` |
| `api` | Identity, academic services, requests, inbox, files, audit and incidents | Node.js, Express, Passport, Mongoose | GCP, local, CI | Restricted | Critical | Backend | scrypt, JWT revocation, roles, record checks, Zod, rate limits | MongoDB, uploads, production Agent output |
| `mongo` | Persist users, records and events | MongoDB 7 | GCP, local, CI | Restricted | Critical | Backend | Internal data network, production authentication, UID 999 | Persistent data and config volumes |
| Student file store | Keep upload bytes outside the SPA | Docker `uploads` volume | GCP, local, CI | Restricted | High | Backend | API-only mount, file checks, authenticated download | API, MongoDB metadata |
| `vault` | Hold backend secrets | HashiCorp Vault, KV v2, Raft | GCP, Vault lab | Restricted | Critical | DevSecOps | TLS, internal network, AppRole policy, audit storage | CA, unseal material, disk |
| `vault-agent` | Deliver API configuration and readiness | Vault Agent and watcher | GCP, Vault lab | Restricted | Critical | DevSecOps | Scoped login, rendered tmpfs, API read-only mount | Vault, AppRole files |
| `vault-files` and `vault-admin` | Prepare files and administer Vault | Shell, OpenSSL, Vault CLI | Ops profile | Restricted | Critical | DevSecOps | Explicit profile, offline file helper, separate operator volume | Vault volumes, operator access |

## Telemetry and response

| Application / Component | Purpose | Technology | Environment | Data Classification | Criticality | Owner | Security Controls | Dependencies |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `prometheus` | Scrape metrics and evaluate alerts | Prometheus, PromQL | GCP, local | Confidential | High | DevSecOps | Private production network, retention limits | API, exporters, Alloy, Loki, Alertmanager |
| `grafana` | Display dashboards and query logs | Grafana | GCP, local | Confidential | High | DevSecOps | Anonymous access and sign-up disabled, production password file | Prometheus, Loki |
| `loki` | Store and query container logs | Grafana Loki | GCP, local | Confidential | High | DevSecOps | Private production network, retention limits | Alloy, disk |
| `alloy` | Collect project container logs | Grafana Alloy | GCP, local | Confidential | High | DevSecOps | Project filter, API and edge schema filters, socket proxy | Docker proxy, Loki |
| `docker-socket-proxy` | Restrict Docker API requests | Tecnativa socket proxy | GCP, local | Restricted | Critical | DevSecOps | Internal network, POST disabled, read-only mount | Docker daemon |
| `cadvisor` | Report container resource use | cAdvisor | GCP, local | Restricted | High | DevSecOps | Dropped capabilities, read-only host mounts, root exception | Proxy, sysfs, containerd |
| `node-exporter` | Report host metrics | Prometheus Node Exporter | GCP, local | Confidential | High | DevSecOps | Non-root, read-only host mounts | Host procfs and sysfs |
| `alertmanager` | Route and group alerts | Prometheus Alertmanager | GCP, local | Restricted | High | DevSecOps | Private production endpoint, file secrets and token filtering | Prometheus, Telegram |
| Telegram | Deliver incident notifications | Telegram Bot API | External | Confidential | High | DevSecOps | HTTPS, configured chat, generic alert template | Alertmanager, bot credential, egress |
| Incident register | Track severity, owner, status and timeline | React, Express, MongoDB | GCP, local | Restricted | High | Backend | Admin routes, audit events and incident metrics | API, MongoDB, admin UI |

## Delivery and developer tooling

| Application / Component | Purpose | Technology | Environment | Data Classification | Criticality | Owner | Security Controls | Dependencies |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Source and checks | Review changes and run CI | GitHub Actions, Dependabot, ESLint/SonarJS, Semgrep, Gitleaks, npm audit | GitHub | Confidential | Critical | DevSecOps | Trusted-base PR policy, scoped permissions, lockfiles | Git repository, runners |
| Image validation | Scan archives and generate inventories | Docker, Trivy, CycloneDX | CI | Confidential | Critical | DevSecOps | Severity gate, checksums, smoke tests | Backend and frontend builds |
| Dynamic checks | Exercise the isolated stack | ZAP, HTTP fuzz harness | CI, local | Internal | High | Frontend | Synthetic data, WAF path, triage and report sanitization | Disposable stack, validated images in CI |
| Registry and manifest | Distribute validated images | GHCR, Actions artifacts | GitHub | Confidential | Critical | DevSecOps | Protected main publication, registry digests, artifact validation | Delivery checks, registry access |
| Release deployment | Apply approved releases | Actions, OIDC, Google WIF, IAP, host wrapper | GitHub to GCP | Restricted | Critical | DevSecOps | Same-SHA checks, environment boundary, fixed sudo command, host lock | Manifest, GHCR, IAM, VM |
| Developer Hub | Publish onboarding and runbooks | VitePress, Vue, GitHub Pages | Local, CI, Pages | Public | Moderate | DevSecOps | Build checks, main-only deployment job | Hub sources, Pages artifact |
| `opencode` | Edit a disposable source export | OpenCode CLI | Local, mock CI | Confidential | High | DevSecOps | Internal network, virtual key, sandbox and patch review | LiteLLM, workspace |
| `litellm` and providers | Mediate OpenCode calls | LiteLLM, Gemini demo, DeepSeek alternative, deterministic mock | Local gateway, optional external provider | Restricted | High | DevSecOps | Loopback binding, scoped keys, budgets, guardrails, spend metadata | PostgreSQL, provider key and egress for live models |
| `litellm-db` | Store gateway state | PostgreSQL | Local, CI | Restricted | High | DevSecOps | Internal `ai-data` network, separate volume | Gateway database credential |
| `claude` and `codex` | Run subscription clients | Claude Code, Codex CLI | Local, CI contract tests | Restricted | High | DevSecOps | Separate credential directories, sandbox, no direct internet | Native login, matching proxy |
| `claude-egress` and `codex-egress` | Restrict provider destinations | Squid | Local, CI | Confidential | High | DevSecOps | Separate network and allowlist per tool | Provider endpoints, `ai-egress` |
| Agent test helpers | Prepare dependencies and test offline | `deps`, `mongo-test`, Python mock | Local, CI | Internal | Moderate | DevSecOps | Separate preparation network, synthetic tests, mock provider | Archived workspace, agent Compose overlay |

See [security policies](SECURITY_POLICIES.md) for file-level controls and [release evidence](RUNTIME_SECURITY_EVIDENCE.md) for observed results.
