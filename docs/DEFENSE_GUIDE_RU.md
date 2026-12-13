# UNINET · ten-minute defense

Use English throughout. Reserve two minutes for questions. Before sharing, start Docker Desktop and WSL, close personal tabs, hide notifications and use separate browser profiles with synthetic sessions. Never project logins, environment files, raw logs, request bodies or key output. Keep a local copy of sanitized evidence and screenshots for network failure.

## Six slides · talking points and evidence

| Slide | What to say and show | Boundary |
| --- | --- | --- |
| 1 · Project legend and team | UNINET handles university identities, courses and grades. Introduce the three [responsibilities](ARCHITECTURE_AND_THREAT_MODEL.md#2-team-responsibilities) for backend security, DevSecOps, and frontend with threat modeling. Show the [application flow](NETWORK_ARCHITECTURE.md#application-and-secrets). | Use actual team names from the roster and synthetic records on screen. |
| 2 · Application registry, policies and standards | Trace [owners and classifications](APPLICATION_REGISTRY.md) for the React client, Express API, MongoDB and Vault Agent. Show [policy](SECURITY_POLICIES.md) for salted scrypt, expiring JWTs, server-side roles, record ownership, secrets and independent review. Point to the Vault handoff in the application diagram. | These are project controls. Claim no external certification. |
| 3 · Threat modeling and risk scores | Use the [STRIDE register and heat maps](ARCHITECTURE_AND_THREAT_MODEL.md#6-heat-maps-and-totals). Likelihood × impact across 22 scenarios gives a consistency total of 272 inherent and 174 residual. Five High remain, including T22 at 12. | Scores are judgments. The sum does not predict loss. |
| 4 · Developer guide and software delivery | Show the [guide](DEVELOPER_GUIDE.md), [delivery diagram](NETWORK_ARCHITECTURE.md#software-delivery) and [run history](RUNTIME_SECURITY_EVIDENCE.md). Follow PR approval, Semgrep, Gitleaks, Trivy, isolated ZAP, GHCR, immutable digests and IAP. | Release `0e2ef58` deployed automatically after human approval. The earlier manual run is historical. |
| 5 · AI security | Follow [local agent routes](NETWORK_ARCHITECTURE.md#local-ai-agents) and [hardening results](security/AI_AGENT_HARDENING.md). OpenCode 2.5.1 uses LiteLLM, virtual keys and guardrails. Gemini tool use was operator-confirmed. Mock tests exercise the gateway. | External models receive permitted content. Claude Code and Codex use separate proxies. T21 and T22 remain. |
| 6 · Runtime security mitigations | Use [private ingress and monitoring diagrams](NETWORK_ARCHITECTURE.md), [incident evidence](INCIDENT_RESPONSE.md#local-investigation-rehearsal) and [runtime evidence](RUNTIME_SECURITY_EVIDENCE.md). Explain Shielded VM, IAP, NAT, WAF, Vault Agent, metrics and logs. | Distinguish the operator's SEV1 demonstration, the local Loki rehearsal and the deployed HTTPS smoke. Deployed DAST remains open. |

## Rehearsal and live sequence

Before class, follow [Windows access](../developer-hub/infrastructure.md#windows-demonstration-access) with the approved CA and strict TLS. Run `.\scripts\connect-uninet.ps1 -CaFile 'C:\path\to\approved-ca.crt' -OpenBrowser` in PowerShell. If TLS fails, use the offline fallback. Prepare the [local Loki fixture](INCIDENT_RESPONSE.md#local-investigation-rehearsal) in WSL shortly before the talk. Keep the local and forwarded Grafana tabs clearly labeled.

### 0:00–2:00 · Working application

Slides 1–2. Open `https://uninet.test:8443`. Show the dashboard, a student's own records, a teacher's assigned course and the admin incident register. Use read-only views. Show [authorization tests](../back/test/authorization.test.js) and [grade access tests](../back/test/grades-access.test.js). **Say** “Authentication identifies the user. The API checks role and record ownership on each protected operation.” Offline, use the [local setup](DEVELOPER_GUIDE.md#2-local-setup) prepared beforehand or sanitized captures of all three views.

### 2:00–4:00 · Pull request and delivery

Slides 3–4. Open [PR #30](https://github.com/Oralbaev/secure-university-portal/pull/30) and point out independent approval, the `security-reviewed` label and [Agent change policy](https://github.com/Oralbaev/secure-university-portal/actions/runs/49153141834/job/151204404162). Follow merge `0e2ef58` through [Container delivery](https://github.com/Oralbaev/secure-university-portal/actions/runs/49153319839) to [Deploy verified release to GCP](https://github.com/Oralbaev/secure-university-portal/actions/runs/49154050347). Show the `workflow_run` event, environment approval, both green jobs and [release artifacts](RUNTIME_SECURITY_EVIDENCE.md#release-artifacts). Offline, use sanitized screenshots and the artifact table.

**Say** “Merging the reviewed PR triggered delivery. Once the validated images were published, GitHub automatically started deployment. A reviewer approved production access. The workflow rechecked the release, deployed by digest through IAP and verified HTTPS.”

### 4:00–7:00 · Web security and incident analysis

Slide 6. Trace ModSecurity and OWASP CRS to the API. Open the [isolated CI triage](security/evidence/dast/TRIAGE.md) and [existing reports](security/DAST_AND_FUZZING.md). Open forwarded Grafana at `http://localhost:3000` → **UNINET security incidents**, Prometheus at `http://localhost:9090/alerts` → **UninetOpenCriticalIncidents**, and Alertmanager at `http://localhost:9093`. Use the redacted historical Telegram message. Open **Explore → Loki** in forwarded Grafana to show log availability only if the view is sanitized. Switch to **local** Grafana at `http://127.0.0.1:13000/explore` → Loki and follow the [investigation](INCIDENT_RESPONSE.md#local-investigation-rehearsal). **Say** “The gauge tells us an active critical incident exists. We verified log access on the deployed system. This synthetic timeline shows how we investigate a case without exposing student data.” Offline, use the local fixture, alert rule and sanitized notification. Avoid generating a new alert.

### 7:00–10:00 · Coding AI security

Slide 5. Pre-run `make agent-verify`, `bash scripts/agents/test-guardrails.sh` and `make agent-smoke` in WSL and show only their summaries. With explicit permission for the external service, use `make agent-gemini`. Ask “Explain the purpose of a university course code in one sentence.” Then ask “Read course.txt and return only the synthetic course code.” Show the tool result and the [gateway policy](../docker/agents/litellm/guardrails/policy.py). A second terminal can run `make gateway-logs` during the demo. Silence is expected for ordinary allowed requests.

**Say** “Direct injection comes from user instructions. Indirect injection can arrive through a file or tool result. Some findings block a request, while injection indicators are logged for review. Sandbox limits still apply when the model receives allowed content.” Explain read-only root, isolated workspace, limited egress, virtual key expiry and human patch review. Exit OpenCode and run `make agent-stop`. Offline, use `make agent-demo` with cached images and the configured mock. Its fixed response cannot demonstrate live tool use. Keep a sanitized prior tool screenshot.

**Close** “We demonstrated automatic deployment and verified access to the running portal and its monitoring tools. ZAP ran in isolated CI. The deployed HTTPS smoke passed. Separate passive DAST of the deployed release still needs approved evidence.” Stop the local rehearsal containers as described in the incident guide. Close the tunnel when finished.

## Reference checklist for future releases

1. **Human** — inspect the selected diff and untracked files. Exclude machine settings, credentials, logs, prompt packs and unrelated local edits. After approval, commit on a feature branch, push it and open a PR. Disclose AI assistance.
2. **Reviewer and CI** — get independent approval on the latest commit and the `security-reviewed` label. Verify the agent policy, quality, security, documentation, container delivery and applicable agent and production contracts. Resolve failures before merge.
3. **Maintainer** — check [environment and repository settings](../developer-hub/infrastructure.md#confirm-automatic-deployment), WIF identity, verified SSH host key, current eligible receipt and recovery plan. Enable publication and deployment only for an authorized release window. Merge through the protected PR.
4. **Automatic** — verify the main push publishes validated GHCR archives and `container-release`. Confirm the subsequent `workflow_run` verifies the same tip and delivery. **Independent reviewer** — examine release identity and approve the production job.
5. **Automatic and operator** — verify both jobs, readiness, HTTPS and headers, then match both running digest references, receipt and manifest. Preserve approval, run IDs, attempts, ZIPs and independently recorded hashes before expiry. Reopen the portal and monitoring tabs. Review [deployed assessment scope](../developer-hub/infrastructure.md#separate-passive-dast-proposal) separately.
6. **On failure** — pause further releases. Preserve the pending marker, current and previous receipts and sanitized evidence. A failed smoke can leave the candidate active. An authorized administrator follows [recovery instructions](../developer-hub/infrastructure.md#interrupted-deployment-and-recovery) for the recorded operation and eligible target. Use `sudo /usr/local/sbin/uninet-deploy --rollback` only after approval and data compatibility review. Recheck identity, smoke and monitoring. Image rollback does not restore database contents.
