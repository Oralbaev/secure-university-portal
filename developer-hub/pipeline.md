<script setup>
import PipelineDiagram from './.vitepress/components/PipelineDiagram.vue';
</script>

# Pipeline & Code Analysis

On pull requests to `main` and pushes to `main`, the verification jobs run independently. Open a job to see its checks and common failure causes. Security scans also run on a schedule and by manual dispatch.

<PipelineDiagram />

The backend and frontend lint jobs run the recommended SonarJS rules through ESLint. Run the same lint commands locally. SonarJS uses frontend TypeScript project information where rules need it.

See [Security Reports](./security-reports.md) for the workflow summary and downloadable offline dashboard.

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
