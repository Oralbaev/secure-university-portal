<script setup>
import PipelineDiagram from './.vitepress/components/PipelineDiagram.vue';
</script>

# Pipeline & Code Analysis

## Software delivery

```text
PR to main or push to main
  ├─ Quality + Security + Developer Hub build
  │    └─ On main only → github-pages → published Developer Hub
  ├─ Backend and frontend archives → Trivy + CycloneDX
  │    └─ Smoke + isolated WAF DAST → delivery reports
  └─ Separate checks by event and path
       PR change policy · Production contract · AI agent gateway

Protected main push + GHCR publication enabled
  → verify mandatory jobs for the same SHA and delivery results
  → publish scanned archives to GHCR → container-release / release.json
  → GCP_DEPLOY_ENABLED → workflow_run or workflow_dispatch with delivery run ID
  → verify protected main and release → gcp-production approval rules
  → validate manifest → OIDC / WIF → recheck release → SSH through IAP
  → VM pulls digests → readiness and image checks → HTTPS smoke → evidence

Separate offline review (no workflow trigger)
  deployment evidence + approved aggregate (pending) → consistency check → human review
```

[PR #30](https://github.com/Oralbaev/secure-university-portal/pull/30) passed [Agent change policy](https://github.com/Oralbaev/secure-university-portal/actions/runs/49153141834/job/151204404162) and independent review. On merge `0e2ef58`, [delivery 49153319839](https://github.com/Oralbaev/secure-university-portal/actions/runs/49153319839) published the images and triggered [GCP deployment 49154050347](https://github.com/Oralbaev/secure-university-portal/actions/runs/49154050347) via `workflow_run`. Deployment passed after environment approval. The [release record](https://github.com/Oralbaev/secure-university-portal/blob/main/docs/RUNTIME_SECURITY_EVIDENCE.md#release-artifacts) links both archives and their hashes. The [network diagrams](https://github.com/Oralbaev/secure-university-portal/blob/main/docs/NETWORK_ARCHITECTURE.md) show the VM boundary and model-provider paths.

See [automatic deployment confirmation](./infrastructure.md#confirm-automatic-deployment) for the required event and approval evidence.

## Quality, security and documentation jobs

Open a job for local commands and common failure causes. Both lint jobs run ESLint with SonarJS. Security scans also support scheduled and manual runs. Pages publication is a separate branch of the diagram. Of the two Hub jobs, only the build gates GHCR publication. See [Security Reports](./security-reports.md) for downloadable results.

<PipelineDiagram />

## Secure container delivery

| Check | What it checks |
| --- | --- |
| Semgrep (SAST) | Checks source code for risky patterns. |
| npm audit (SCA) | Checks application dependencies from each npm lockfile. A high or critical finding blocks its job. |
| Trivy | Checks OS and installed packages in both archives, plus the frontend production lockfile from the same build context. Scanner errors and every high or critical finding block delivery. JSON, status evidence and CycloneDX SBOMs are retained, including when vulnerability scanning fails. |
| ZAP (DAST) | Exercises the isolated WAF stack with baseline and authenticated passive checks plus HTTP fuzzing. Failed phases, missing evidence, high-risk alerts and unapproved medium findings block delivery. |
| Release gates | [Mandatory main jobs](https://github.com/Oralbaev/secure-university-portal/blob/main/scripts/delivery/required-checks.cjs) include both quality jobs, Secret scan, Agent policy tests, Semgrep, three npm audits, Security reports and Developer Hub build. Container delivery also requires both builds/scans, smoke, DAST and container reports. Missing, cancelled or skipped mandatory jobs block release. |
| Agent change policy | Runs trusted default-branch code on `pull_request_target`. Changes to CI, CODEOWNERS, secret-scanning rules, the AI gateway, the sandbox or agent/MCP configuration require the `security-reviewed` label and a human approval on the latest commit. |

The [Container delivery workflow](https://github.com/Oralbaev/secure-university-portal/blob/main/.github/workflows/container-delivery.yml) checks the current commit on PRs and pushes to main. Before publication, the workflow verifies their latest main-push attempt for the exact SHA via the GitHub Actions API. Re-run all jobs for a failed attempt when its successful jobs did not run again.

### Image identity and GHCR

The workflow builds once from tracked component files, with local dotenv files, keys, and generated reports excluded. It records the archive checksum and config digest and reloads that archive for smoke tests and publication. `compose.delivery.yaml` maps the existing `api` and `web` services to those images and disables their builds and pulls. It can be layered after the Vault production override; CI runs the smoke test with synthetic settings. OCI labels identify the source repository and commit.

Release publishes GHCR packages at `ghcr.io/<owner>/<repository>/backend` and `ghcr.io/<owner>/<repository>/frontend`. A SHA tag identifies the source commit. The registry manifest digest identifies immutable image content. Only the protected `main` push publication job has `packages: write`. A maintainer can set `GHCR_PUBLISH_ENABLED=true` in **Settings → Secrets and variables → Actions → Variables** after approval and a successful integrated run. Verify package visibility and grant only the intended consumers read access. For a private local pull, authenticate with an authorized package-read credential through standard input.

[Infrastructure & Deployment](./infrastructure.md) consumes `release.json` from the `container-release` artifact. It contains the source SHA, successful validation status, and two immutable image references. With `GCP_DEPLOY_ENABLED=true` a successful protected-main delivery can proceed automatically. Manual dispatch supplies the current delivery run ID. Both paths use `gcp-production`. Require independent reviewer approval in the environment settings. The workflow declaration alone cannot verify those settings. The VM checks running images and HTTPS responses, and the deployment run retains release-linked evidence.

The [Production contract workflow](https://github.com/Oralbaev/secure-university-portal/blob/main/.github/workflows/production-contract.yml) runs for matching PR paths or manual dispatch. Its runner-side tests are separate from production deployment.

### Protected AI, sandbox and delivery changes

`scripts/security/agent-policy.cjs` runs from the trusted default branch on
`pull_request_target`. It never checks out or executes PR code; it reads the
changed-file list, current labels and reviews through the GitHub API.

When a pull request changes a protected path, the **Agent change policy** check fails
until both conditions hold:

1. The `security-reviewed` label is present.
2. A human reviewer approved the **latest commit**; stale approvals and later
   `CHANGES_REQUESTED` reviews do not count.

Protected paths include `.github/workflows/**`, CODEOWNERS, the policy and
release-gate scripts, `.gitleaks.toml`, `.gitleaksignore`, `compose.agents*.yaml`,
`docker/agents/**`, `scripts/agents/**`, the root `Makefile`, `AGENTS.md`,
agent/MCP configuration and the security/incident docs.
`.github/CODEOWNERS` requests review for the same paths.

Repository settings must require the **Agent change policy** check and CODEOWNERS review,
and dismiss stale approvals when new commits are pushed. Without those settings
the workflow is advisory only. The script fails closed on API errors, malformed
events, incomplete pagination and cross-origin pagination links.

Add the `security-reviewed` label after the latest commit is approved (or
remove and re-add it) so the `labeled` event re-runs the gate. Review dismissal
is enforced by branch protection's required-review and dismiss-stale-approvals
settings; the policy job deliberately does not run on `pull_request_review`,
because that event would execute workflow code from the pull request instead of
the trusted default branch.

Run the policy tests locally:

```sh
node --test scripts/security/agent-policy.test.cjs
bash scripts/security/gitleaks-selftest.sh
```

Gateway, sandbox and guardrail changes also run the **AI agent gateway**
workflow (`agents.yml`):

- Compose validation, including the `sandbox` profile;
- Python detector tests and a Docker integration test covering blocked
  credentials/exfiltration, log-only injection, fail-closed behavior,
  deterministic spend and key revocation;
- the sandbox contract (`verify-sandbox.sh`), including network isolation,
  mounts, capabilities and patch-export safety;
- the Claude Code and Codex sandbox contract (`verify-cli-sandbox.sh`),
  including native-login configuration, per-tool egress and credential mounts;
- offline backend tests through `mongo-test` and the frontend lint/build;
- an OpenCode → LiteLLM end-to-end smoke test against the mock provider.

The workflow uses no provider key and never calls DeepSeek. It is
local-tooling evidence and does **not** gate portal releases or GHCR
publication. The full local commands are in the
[AI agent sandbox guide](./ai-agents.md).

### Offline review

I/O in the review command is limited to files. Provide the extracted SAST/SCA
artifact or input bundle, a delivery artifact, the historical evidence directory, and the
infrastructure summary. The combined report records historical ZAP and fuzzing
results without request data, site URLs, response bodies, or scanner HTML.
Infrastructure counts are shown independently. Historical and independently
collected reports cannot establish same-commit or same-image release eligibility.

```text
node scripts/delivery/report.cjs review <security-input> <delivery-artifact> <historical-evidence> <infra-summary.json> <output-dir>
```

Open `index.html` in the output directory. It also contains JSON and Markdown summaries.
The delivery report uploads available sanitized evidence for 30 days after gate
failures. The [post-deployment security smoke test](./infrastructure.md#post-deployment-security-smoke-test) records two anonymous HTTPS checks in the deployment run. The [separate passive DAST proposal](./infrastructure.md#separate-passive-dast-proposal) requires independent authorization and release-specific triage.

## Run checks locally

From the repository root, using the locked dependencies and Semgrep 1.179.0:

```sh
npm --prefix back ci
npm --prefix back run lint
npm --prefix back test
npm --prefix front ci
npm --prefix front run lint
npm --prefix front run build
npm --prefix developer-hub ci
npm --prefix developer-hub run docs:build
```

```sh
npm --prefix back audit --audit-level=high
npm --prefix front audit --audit-level=high
npm --prefix developer-hub audit --audit-level=high
semgrep scan --config auto --error
gitleaks git --redact .
```

See [troubleshooting](./troubleshooting.md) for fixes and the [developer guide](https://github.com/Oralbaev/secure-university-portal/blob/main/docs/DEVELOPER_GUIDE.md) for the GitHub Pages publication flow.
