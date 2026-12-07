<script setup>
import PipelineDiagram from './.vitepress/components/PipelineDiagram.vue';
</script>

# Pipeline & Code Analysis

On pull requests to `main` and pushes to `main`, the verification jobs run independently. Open a job to see its checks and common failure causes. Security scans also run on a schedule and by manual dispatch.

<PipelineDiagram />

Sonar indexes the backend and frontend together and imports backend LCOV from the Node tests. The frontend has no automated test suite or coverage report. A trusted PR uses Sonar's new-code Quality Gate and a push to `main` updates the overall code analysis. Setup, remote analysis and Quality Gate verification are pending.

## Run checks locally

From the repository root, using the locked dependencies and Semgrep 1.179.0:

```sh
npm --prefix back ci
npm --prefix back run lint
npm --prefix back test
npm --prefix back run coverage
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
semgrep scan --test --config security/semgrep.yml security/fixtures/semgrep.js
semgrep scan --config security/semgrep.yml --error back/modules
semgrep scan --config auto --error --exclude 'security/fixtures/**'
gitleaks git --redact .
```

Synthetic scanner fixtures are isolated under `security/fixtures/` and tested separately. Gitleaks still checks repository history. See [troubleshooting](./troubleshooting.md) for fixes and the [developer guide](https://github.com/Oralbaev/secure-university-portal/blob/main/docs/DEVELOPER_GUIDE.md) for SonarQube Cloud and Pages setup.
