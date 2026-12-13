<script setup>
import PipelineDiagram from './.vitepress/components/PipelineDiagram.vue';
</script>

# Pipeline & Code Analysis

On pull requests to `main` and pushes to `main`, the verification jobs run independently. Open a job to see its checks and common failure causes. Security scans also run on a schedule and by manual dispatch.

<PipelineDiagram />

The backend and frontend lint jobs run the recommended SonarJS rules through ESLint. Run the same lint commands locally. SonarJS uses frontend TypeScript project information where rules need it.

See [Security Reports](./security-reports.md) for the workflow summary and downloadable offline dashboard.

## Secure container delivery

```text
PR to main / push to main
  |-- Quality, Semgrep, npm audit, Gitleaks, and Developer Hub
  |-- Build once -> Trivy JSON and CycloneDX -> reload archives -> smoke test
  |-- Isolated WAF stack -> ZAP baseline, authenticated passive scan and HTTP fuzzing
  |-- Delivery evidence -> summary and 30-day report artifact

Protected main push + explicit GHCR opt-in
  → Verify all mandatory jobs for the same commit
  → Load the validated archives → GHCR tags + immutable release.json
```

| Check | What it checks |
| --- | --- |
| Semgrep (SAST) | Checks source code for risky patterns. |
| npm audit (SCA) | Checks application dependencies from each npm lockfile. A high or critical finding blocks its job. |
| Trivy | Checks OS and installed packages in both archives, plus the frontend production lockfile from the same build context. Scanner errors and every high or critical finding block delivery. JSON, status evidence and CycloneDX SBOMs are retained, including when vulnerability scanning fails. |
| ZAP (DAST) | Checks an isolated running application with Student 3's policy. ZAP exit codes 1 and 2, execution errors, missing evidence, and high-risk alerts block delivery. |
| Security gates | Backend tests and ESLint/SonarJS, frontend lint/build, Semgrep, all three npm audits, Gitleaks, Hub build, both container builds and scans, the scanned-image smoke test, and DAST must succeed. A cancelled, skipped or missing mandatory check blocks release. |
| Agent change policy | Runs trusted default-branch code on `pull_request_target`. Changes to CI, CODEOWNERS, secret-scanning rules, the AI gateway, the sandbox or agent/MCP configuration require the `security-reviewed` label and a human approval on the latest commit. |

The [Container delivery workflow](https://github.com/Oralbaev/secure-university-portal/blob/main/.github/workflows/container-delivery.yml) checks the current commit on PRs and pushes to main. Existing jobs keep their names. Before publication, the workflow verifies their latest main-push attempt for the exact SHA via the GitHub Actions API. Re-run all jobs for a failed attempt when its successful jobs did not run again.

### Image identity and GHCR

The workflow builds once from tracked component files, with local dotenv files, keys, and generated reports excluded. It records the archive checksum and config digest and reloads that archive for smoke tests and publication. `compose.delivery.yaml` maps the existing `api` and `web` services to those images and disables their builds and pulls. It can be layered after the Vault production override; CI runs the smoke test with synthetic settings. OCI labels identify the source repository and commit.

Release uses private-by-default GHCR packages at `ghcr.io/<owner>/<repository>/backend` and `ghcr.io/<owner>/<repository>/frontend`. A SHA tag identifies the source commit. The registry manifest digest identifies immutable image content. Only the protected `main` push publication job has `packages: write`. A maintainer can set `GHCR_PUBLISH_ENABLED=true` in **Settings → Secrets and variables → Actions → Variables** after approval and a successful integrated run. Verify package visibility and grant only the intended consumers read access. For a private local pull, authenticate with an authorized package-read credential through standard input.

[Infrastructure & Deployment](./infrastructure.md) consumes `release.json` from the `container-release` artifact. It contains the source SHA, successful validation status, and two immutable image references. Successful protected-main delivery triggers a separate deployment workflow. Both automatic and manual runs require production environment approval. The VM verifies the running images and performs the deployed HTTPS security smoke test, and the deployment run retains release-linked evidence.

### Protected AI, sandbox and delivery changes

`scripts/security/agent-policy.cjs` runs from the trusted default branch on
`pull_request_target`. It never checks out or executes PR code; it reads the
changed-file list, current labels and reviews through the GitHub API.

When a pull request changes a protected path, the `agent-policy` check fails
until both conditions hold:

1. The `security-reviewed` label is present.
2. A human reviewer approved the **latest commit**; stale approvals and later
   `CHANGES_REQUESTED` reviews do not count.

Protected paths include `.github/workflows/**`, CODEOWNERS, the policy and
release-gate scripts, `.gitleaks.toml`, `.gitleaksignore`, `compose.agents*.yaml`,
`docker/agents/**`, `scripts/agents/**`, the root `Makefile`, `AGENTS.md`,
agent/MCP configuration and the security/incident docs.
`.github/CODEOWNERS` requests review for the same paths.

Repository settings must require the `agent-policy` check and CODEOWNERS review,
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

See [troubleshooting](./troubleshooting.md) for fixes and the [developer guide](https://github.com/Oralbaev/secure-university-portal/blob/main/docs/DEVELOPER_GUIDE.md) for GitHub Pages setup.
