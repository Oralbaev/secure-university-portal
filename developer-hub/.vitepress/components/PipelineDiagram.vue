<script setup lang="ts">
const checks = [
  {
    name: 'Backend tests',
    description: 'ESLint checks the CommonJS code. Node tests cover password handling, access rules, and validation.',
    failure: 'Fix the reported lint error or failing assertion.',
    command: 'npm --prefix back run lint\nnpm --prefix back test',
  },
  {
    name: 'Frontend lint and build',
    description: 'ESLint checks React and TypeScript. The build runs TypeScript and bundles with Vite.',
    failure: 'Fix the reported lint, type or bundling error.',
    command: 'npm --prefix front run lint\nnpm --prefix front run build',
  },
  {
    name: 'Semgrep Community Edition',
    description: 'Semgrep runs registry rules, tests local rule fixtures and scans backend modules with the project rules.',
    failure: 'Review the matched rule or correct a failed fixture expectation.',
    command: 'semgrep scan --config security/semgrep.yml --error back/modules',
  },
  {
    name: 'npm audit',
    description: 'Separate audit jobs check the backend, frontend, and Hub dependency trees at high severity and above.',
    failure: 'Update the affected dependency and commit the lockfile.',
    command: 'npm --prefix back audit --audit-level=high\nnpm --prefix front audit --audit-level=high\nnpm --prefix developer-hub audit --audit-level=high',
  },
  {
    name: 'Secret scan',
    description: 'Gitleaks checks Git changes and history for exposed credentials.',
    failure: 'Review matches privately and rotate any real exposed credentials.',
    command: 'gitleaks git --redact .',
  },
  {
    name: 'SonarQube Cloud analysis and Quality Gate',
    description: 'The scanner covers both applications and imports backend LCOV. The hosted gate blocks on failure.',
    failure: 'Check trusted-branch configuration or investigate the failed conditions in SonarQube Cloud.',
    command: 'npm --prefix back run coverage',
  },
  {
    name: 'Developer Hub build',
    description: 'VitePress checks links and renders the documentation and its Vue components.',
    failure: 'Fix broken links or Vue build errors before deployment.',
    command: 'npm --prefix developer-hub run docs:build',
  },
];
</script>

<template>
  <div class="pipeline" aria-label="CI workflow">
    <div class="stage">PR to main or push to main</div>
    <div aria-hidden="true" class="arrow">↓</div>
    <div class="stage">Parallel verification jobs</div>
    <div class="checks">
      <details v-for="check in checks" :key="check.name">
        <summary>{{ check.name }}</summary>
        <p>{{ check.description }} {{ check.failure }}</p>
        <pre><code>{{ check.command }}</code></pre>
      </details>
    </div>
    <details class="deploy">
      <summary>Deploy Developer Hub</summary>
      <p>
        A successful Developer Hub build on main uploads the site for the GitHub Pages deployment.
        Check the Pages source and main-branch deployment environment if deployment fails.
      </p>
    </details>
  </div>
</template>

<style scoped>
.pipeline {
  display: grid;
  gap: 0.55rem;
}

.stage,
.arrow {
  text-align: center;
  font-weight: 600;
}

.stage,
details {
  border: 1px solid var(--vp-c-divider);
  border-radius: 8px;
  background: var(--vp-c-bg-soft);
}

.stage,
summary {
  padding: 0.65rem 0.8rem;
}

summary {
  cursor: pointer;
  font-weight: 600;
}

.checks {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 15rem), 1fr));
  align-items: start;
  gap: 0.6rem;
}

details {
  min-width: 0;
}

details p,
details pre {
  margin: 0 0.8rem 0.6rem;
}

pre {
  padding: 0.55rem;
  border-radius: 6px;
  overflow-x: auto;
  background: var(--vp-c-bg);
}

.deploy {
  margin-top: 0.6rem;
}
</style>
