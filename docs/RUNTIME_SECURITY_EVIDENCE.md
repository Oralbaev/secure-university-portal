# Release and runtime security evidence

## Final requirements

The defense release is [`0e2ef5891b2bdc4bfb0803d7950d9abff5a576fc`](https://github.com/Oralbaev/secure-university-portal/commit/0e2ef5891b2bdc4bfb0803d7950d9abff5a576fc) on protected `main`. GitHub recorded the merge on 13 December 2026 at 19:27 UTC and deployment completion at 19:37 UTC. The PR checks ran on the feature branch. Delivery and deployment ran on the merge commit.

| Final requirement | Status | Evidence and limits |
| --- | --- | --- |
| Automatic deployment | **Verified** | [Reviewed PR #30](https://github.com/Oralbaev/secure-university-portal/pull/30), `security-reviewed` and [Agent change policy](https://github.com/Oralbaev/secure-university-portal/actions/runs/49153141834/job/151204404162) passed before merge. [Delivery](https://github.com/Oralbaev/secure-university-portal/actions/runs/49153319839) triggered [deployment](https://github.com/Oralbaev/secure-university-portal/actions/runs/49154050347) via `workflow_run`. The `gcp-production` approval was recorded. |
| DAST on the deployed release | **OPEN** | [Isolated CI DAST](https://github.com/Oralbaev/secure-university-portal/actions/runs/49153319839/job/151205295119) and the deployed HTTPS smoke passed. Neither supplies [deployed passive evidence](#passive-dast-evidence-required). |
| Networking architecture | **Documented and exercised** | [Private ingress and segmentation](NETWORK_ARCHITECTURE.md) and [IAP deployment](https://github.com/Oralbaev/secure-university-portal/actions/runs/49154050347/job/151207370979). No fresh inventory of live firewall or IAM settings was taken. |
| Manual incident alerting | **Operator verified** | Prior synthetic SEV1 notification via [Prometheus, Alertmanager and Telegram](INCIDENT_RESPONSE.md#local-investigation-rehearsal). No repeat alert is claimed for this SHA. |
| Incident analysis from logs | **Operator access and local investigation verified** | Operator viewed Loki logs in Grafana. The [local investigation](INCIDENT_RESPONSE.md#local-investigation-rehearsal) verified queries and lifecycle transitions. End-to-end correlation of a specific production incident remains undocumented. |
| AI agent security | **Verified locally** | [PR sandbox, mock and guardrail checks](https://github.com/Oralbaev/secure-university-portal/actions/runs/49150717605) passed. The operator confirmed [OpenCode, LiteLLM and Gemini](../developer-hub/ai-agents.md#laptop-demonstration) interactively. Agents run outside the production portal. |

## Release artifacts

[Delivery 49153319839](https://github.com/Oralbaev/secure-university-portal/actions/runs/49153319839) ran on a push to `main`, attempt 1. All seven jobs passed, including [publication](https://github.com/Oralbaev/secure-university-portal/actions/runs/49153319839/job/151207090925). [Deployment 49154050347](https://github.com/Oralbaev/secure-university-portal/actions/runs/49154050347), attempt 1, passed [release verification](https://github.com/Oralbaev/secure-university-portal/actions/runs/49154050347/job/151207325528) and [deployment through IAP](https://github.com/Oralbaev/secure-university-portal/actions/runs/49154050347/job/151207370979). The deployment log references delivery 49153319839 and release artifact 16693375497. It reports deployment `verified` and anonymous HTTPS assessment `pass`.

| GitHub artifact | SHA-256 of ZIP |
| --- | --- |
| [container-release · 16693375497](https://github.com/Oralbaev/secure-university-portal/actions/runs/49153319839/artifacts/16693375497) | `f218a20779106c7e611f2db9cb9c0e2659421eadb45fd1a4f8b879228a15ab33` |
| [deployment-evidence-49154050347-1 · 16692499795](https://github.com/Oralbaev/secure-university-portal/actions/runs/49154050347/artifacts/16692499795) | `c7a6ac47990f02354c8bb6cb5ff59f59658ea276b4dc95d574c4b93d77f1bd25` |

GitHub lists both artifacts under the same SHA with expiry on 12 January 2027 UTC. Preserve approved copies before expiry. Archive hashes identify the downloads. To check running images independently, compare both registry digest references in `release.json` and `deployment-evidence.json` with the active host receipt and running containers. This review checked GitHub metadata and job logs only.

### Operator observations for the defense

The operator confirmed access to the production portal, Grafana, Prometheus and Alertmanager and viewed logs in Loki. Gemini worked through the local OpenCode gateway with guardrails enabled. No production changes or fresh cloud tests were needed for this documentation review.

## Historical releases

### Manual deployment of `c322381`

On 13 December 2026, UNINET was deployed to the private GCP VM from [main at `c322381bf74d6a8594b6e22d389e93ecc9e588eb`](https://github.com/Oralbaev/secure-university-portal/commit/c322381bf74d6a8594b6e22d389e93ecc9e588eb). This revision includes [PR #28](https://github.com/Oralbaev/secure-university-portal/pull/28) for post-deployment verification and [PR #27](https://github.com/Oralbaev/secure-university-portal/pull/27) for AI agent hardening. The links below identify the assessed revision even after `main` advances.

#### GitHub Actions

GitHub reported `completed / success` for each of the following six runs. The job list gives the scope of each result.

| Workflow and run | Event | Successful jobs or outcomes |
| --- | --- | --- |
| [Quality checks 49120491567](https://github.com/Oralbaev/secure-university-portal/actions/runs/49120491567) | push | Backend tests and frontend lint/build |
| [Security scans 49120491563](https://github.com/Oralbaev/secure-university-portal/actions/runs/49120491563) | push | Secret scan, agent policy tests, Semgrep, three npm audits and security reports. The PR-only Agent change policy was skipped on push. |
| [Developer Hub 49120491631](https://github.com/Oralbaev/secure-university-portal/actions/runs/49120491631) | push | VitePress build and [GitHub Pages deployment](https://oralbaev.github.io/secure-university-portal/) |
| [AI agent gateway 49120491603](https://github.com/Oralbaev/secure-university-portal/actions/runs/49120491603) | push | Compose, guardrail unit and integration tests, offline sandbox tests, Claude/Codex contract and mock OpenCode smoke test |
| [Container delivery 49120491622](https://github.com/Oralbaev/secure-university-portal/actions/runs/49120491622) | push | Both application builds and Trivy scans, smoke test, isolated DAST gate, reports, mandatory checks and GHCR publication |
| [Deploy verified release to GCP 49121326094](https://github.com/Oralbaev/secure-university-portal/actions/runs/49121326094) | workflow_dispatch | [Verify protected main delivery](https://github.com/Oralbaev/secure-university-portal/actions/runs/49121326094/job/151103081449) and [Deploy immutable images through IAP](https://github.com/Oralbaev/secure-university-portal/actions/runs/49121326094/job/151103128016) |

The [automatic deployment run 49120991670](https://github.com/Oralbaev/secure-university-portal/actions/runs/49120991670) was **skipped**. The successful deployment used manual dispatch. Both paths reference `gcp-production`. Independent approval is required by project policy. The run status alone does not establish the environment's reviewer settings, self-review restrictions or approver identity. [Production contract](../.github/workflows/production-contract.yml) has separate path-filtered PR and manual triggers. It is outside these six results.

### Delivery of `ae924f6`

[PR #29](https://github.com/Oralbaev/secure-university-portal/pull/29) merged as `ae924f6cbac55f49310952e101f022a499f4795d`. GitHub returned seven successful jobs for [delivery 49130961561](https://github.com/Oralbaev/secure-university-portal/actions/runs/49130961561), including the isolated DAST gate and GHCR publication. Both jobs in [workflow_run 49131454288](https://github.com/Oralbaev/secure-university-portal/actions/runs/49131454288) were skipped. This does not establish a deployment of that SHA. The skip reason remains unconfirmed.

At that review the public repository reported protected default branch `main`, active ruleset `protect-main`, an active deployment workflow and a main-only `gcp-production` branch policy. Two eligible reviewers were configured with self-review and administrator bypass disabled. These settings do not prove two approvals or establish any historical approver. The variables API denied access. The [later automatic deployment](#release-artifacts) establishes success for `0e2ef58`.

### Release identity and scope

The following artifacts belong to `c322381`. Use the [defense release downloads](#release-artifacts) for `0e2ef58`.

The [deployment job](https://github.com/Oralbaev/secure-university-portal/actions/runs/49121326094/job/151103128016) references delivery run `49120491622`, attempt `1` and release artifact `16678019981`. GitHub listed both artifacts for the same main SHA. Times are UTC on 13 December 2026. GitHub listed expiry on 12 January 2027.

| Artifact | Created | SHA-256 of archive |
| --- | --- | --- |
| [container-release · 16678019981](https://github.com/Oralbaev/secure-university-portal/actions/runs/49120491622/artifacts/16678019981) | 14:22:23 | `8f688420a6a6c6f3095e76d057b1aefc2a65308d7e5355e09ba8b8647ef00ea3` |
| [deployment-evidence-49121326094-1 · 16679054891](https://github.com/Oralbaev/secure-university-portal/actions/runs/49121326094/artifacts/16679054891) | 14:35:02 | `cc7dd567a2b6e0ee4a512829984d56c782ee2f30f0d031d2092b61c66fbfcd7d` |

For an image-level review, compare `release.json` with `deployment-evidence.json` and the host receipt. Match the commit, delivery run and attempt, release artifact ID and digest, and both registry references. The hashes above identify the ZIP archives. This record uses GitHub job and artifact metadata and supplies no independent readback of running image digests or host receipts.

The [deployment workflow](../.github/workflows/deploy-gcp.yml) requires the [host wrapper](../scripts/deploy.sh) and [assessor](../scripts/gcp/post_deploy.py) to succeed. They cover readiness, image identity and anonymous HTTPS responses through the WAF, including hostname verification, `/` returning 200, `/api/users/me` returning 401, content types, CSP and security headers. A successful job supports this bounded smoke test. ZAP and fuzzing ran in isolated CI. [Separate deployed passive DAST](../developer-hub/infrastructure.md#separate-passive-dast-proposal) remains unconfirmed.

## Passive DAST evidence required

**Open.** The [proposal](../developer-hub/infrastructure.md#separate-passive-dast-proposal) defines scope and stop conditions. The offline importer has synthetic tests. No deployed ZAP run, approved coverage record or reviewed findings package is attached.

- Retain written authorization identifying the responsible operator, independent reviewer, private target, approved synthetic read-only views, time window, limits and exclusions.
- Retain independent before/after identity records for the active release, both running image digests, commit, workflow runs and attempts, and release artifact ID and digest. Reconfirm identity if the release changes.
- Require a sanitized report from the approved assessment with tool and policy versions, UTC interval, completion status, anonymous and synthetic authenticated coverage against the agreed views, gaps, and explicit counts for all severity levels. Keep reviewed finding IDs, dispositions, owners and dates in restricted evidence. Exclude real records, credentials, headers, bodies and raw logs.
- Import only the aggregate fields below. Keep authorization, independent observations, coverage reconciliation and human sign-off separately. A successful import alone cannot close this requirement. Missing evidence, release drift or partial coverage leaves it open.

## Offline evidence review

After confirming both deployment jobs succeeded, download the original `deployment-evidence-<run>-<attempt>` and `container-release` ZIPs from the corresponding runs. Independently obtain the **deployment ZIP** digest from GitHub's [artifact metadata](https://docs.github.com/en/rest/actions/artifacts#get-an-artifact) for that run and attempt. Do not compute the trust anchor from the downloaded copy. With a separately approved anonymized summary, run locally using the actual paths and digest.

```text
python -B scripts/gcp/review_evidence.py --artifacts deployment.zip sha256:<64-hex> container-release.zip summary.json
```

This mode checks both archive hashes and the manifest against deployment evidence before processing the summary. Each ZIP must contain only its expected JSON file and be at most 64 KiB. The report separates `deployment` from `security_assessment` and retains `result` for compatibility. A review failure does not change GitHub deployment status. No workflow contacts the VM for this step.

The [automatic deployment checklist](../developer-hub/infrastructure.md#confirm-automatic-deployment) can be reused for subsequent authorized releases. The local checker below does not change the historical results above.

From the repository root, use `python -B scripts/gcp/review_evidence.py deployment-evidence.json summary.json` with independently trusted inputs. Only synthetic fixtures in [the tests](../scripts/gcp/test_review_evidence.py) have been exercised. The checker uses local files and stdout. It neither generates a ZAP summary nor authenticates the supplied observations.

The first file is the verified deployment artifact with all smoke checks passing. The second is a strict UTF-8 JSON object. Each file is limited to 16 KiB. Never provide raw traffic, personal data, headers, credentials, cookies, tokens, bodies or raw tool output.

| Summary field | Required value |
| --- | --- |
| `before`, `after` | Independently confirmed release records bracketing the review. Each contains exactly `commit`, `images` (backend and frontend GHCR references by digest), `deployment_run_id`, `deployment_attempt`, `delivery_run_id`, `delivery_attempt`, `release_artifact_id`, `release_artifact_digest`. Both must match the deployment artifact. |
| `started_at`, `finished_at` | Ordered ISO timestamps with offsets after deployment |
| `profile`, `zap_version`, `completed` | `passive-synthetic-read-only-v1`, numeric version x.y.z, boolean |
| `coverage` | Observed counts for `anonymous` and `synthetic_authenticated` |
| `severity` | Explicit counts for `high`, `medium`, `low`, `informational` |

The output records the common release identity, UTC interval and report time, tool version, declared scope, limitations, coverage, severity and result. Invalid inputs or drift yield exit 2 and no report. Interrupted or missing coverage yields `incomplete`. Otherwise High or Medium yields `blocked` pending triage. Both return 1. Exit 0 means `review-required` only. Counts cannot establish full approved coverage, continuity between observations or authenticity. Keep independent approval and source evidence under restricted access. No outcome certifies DAST success.

## Operator confirmation

These notes concern the earlier `c322381` release. See [current operator observations](#operator-observations-for-the-defense) for the defense release.

The operator manually confirmed access to **UNINET, Grafana, Prometheus and Alertmanager**, and receipt of a **test incident notification in Telegram**. These observations are separate from the automated jobs. No additional alert timing, rule ID, resolution notification or live service count is asserted for this release.

**Windows Schannel limitation.** The operator temporarily used best-effort TLS certificate revocation checking to connect from Windows. This leaves uncertainty about revocation status during that connection. The [connection script](../scripts/connect-uninet.ps1) and production TLS configuration were unchanged. Strict revocation verification on that workstation remains to be confirmed.

See the [network diagrams](NETWORK_ARCHITECTURE.md), [residual risks](ARCHITECTURE_AND_THREAT_MODEL.md#residual-risk-priorities) and [historical infrastructure review](security/INFRASTRUCTURE_REVIEW.md) for boundaries and open issues. Earlier demonstration results belong to their original revisions.
