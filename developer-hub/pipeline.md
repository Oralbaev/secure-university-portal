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
  ├─ Quality, Semgrep, npm audit, Gitleaks, and Developer Hub
  └─ Build backend and frontend → save each image → Trivy each archive → DAST
                                      ↓                                ↓
                             JSON + severity summary          HTML/JSON + readiness
                                      └──────── delivery reports ─────┘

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

The [Container delivery workflow](https://github.com/Oralbaev/secure-university-portal/blob/main/.github/workflows/container-delivery.yml) checks the current commit on PRs and pushes to main. Existing jobs keep their names. Before publication, the workflow verifies their latest main-push attempt for the exact SHA via the GitHub Actions API. Re-run all jobs for a failed attempt when its successful jobs did not run again.

### Image identity and GHCR

The workflow builds once from tracked component files, with local dotenv files, keys, and generated reports excluded. It records the archive checksum and config digest and reloads that archive for smoke tests and publication. `compose.delivery.yaml` maps the existing `api` and `web` services to those images and disables their builds and pulls. It can be layered after the Vault production override; CI runs the smoke test with synthetic settings. OCI labels identify the source repository and commit.

Release uses private-by-default GHCR packages at `ghcr.io/<owner>/<repository>/backend` and `ghcr.io/<owner>/<repository>/frontend`. A SHA tag identifies the source commit. The registry manifest digest identifies immutable image content. Only the protected `main` push publication job has `packages: write`. A maintainer can set `GHCR_PUBLISH_ENABLED=true` in **Settings → Secrets and variables → Actions → Variables** after approval and a successful integrated run. Verify package visibility and grant only the intended consumers read access. For a private local pull, authenticate with an authorized package-read credential through standard input.

[Infrastructure & Deployment](./infrastructure.md) consumes `release.json` from the `container-release` artifact. It contains the source SHA, successful validation status, and two immutable image references. The container workflow performs no deployment.

### Student 3 integration contract

The production Dockerfiles and local Compose stack are present. DAST and release publication still require the teammate adapter. The Vault demo stays isolated from the main stack.

- The workflow builds `back/Dockerfile` and `front/Dockerfile` from their component directories. Keep private keys, dotenv files and generated reports out of Git, image layers and build contexts. Use the production entry points and compatible internal service ports.
- Provide `infrastructure/dast/ci.sh` with `scan <output-directory>` and idempotent `cleanup` commands. Use `DAST_PROJECT_NAME` to isolate this run and the supplied `DAST_BACKEND_IMAGE` and `DAST_FRONTEND_IMAGE` tags without rebuilding or pulling replacements. Cleanup uses only the current project name.
- Start the temporary application with synthetic accounts and generated test credentials, on an internal Docker network. Wait for both services and confirm the app responds before starting the approved ZAP policy. Report only internal `backend` and `frontend` hostnames. Never target GCP or reference production credentials.
- Write `readiness.json` with `ready: true` and the actual Docker IDs of the running services under `backend` and `frontend`. The pipeline verifies them against the two loaded archives. Provide ZAP `zap.json` and `zap.html` with any credentials, cookies, or sensitive request data removed. Keep the ZAP exit code: 0 passes, 1 (findings) and 2 (warnings) block, other codes indicate execution errors. The pipeline also blocks on high-risk alerts, wrong image IDs, nonlocal targets, or incomplete evidence. Provide the exact pinned scanner and existing policy in the teammate change.
- Inspect **Summary** and download **delivery-security-reports** for Trivy details and available ZAP reports. Reports are retained for 30 days, including reports from failed scans. [Security Reports](./security-reports.md) explains how to interpret them.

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
