<script setup lang="ts">
import { ref } from 'vue';

const examples = [
  {
    label: 'JWT signing',
    rule: 'uninet-jwt-literal-key',
    insecure: "jwt.sign(payload, 'fixture-only');",
    secure: 'jwt.sign(payload, config.SECRET_KEY);',
    explanation: 'The rule matches a literal string in the signing key argument. Load the key through the shared configuration.',
  },
  {
    label: 'Credential logging',
    rule: 'uninet-sensitive-console-argument',
    insecure: "console.warn('Password', user.password);",
    secure: "console.info('Password change completed', user.id);",
    explanation: 'The rule matches selected direct credential arguments. Log an operation and outcome without credential values.',
  },
  {
    label: 'MongoDB filters',
    rule: 'uninet-raw-request-filter',
    insecure: 'Users.findOne(req.query);',
    secure: 'Users.findOne({ username: validatedUsername });',
    explanation: 'The rule matches selected filter calls that receive a raw request object. Validate fields and construct the filter explicitly.',
  },
  {
    label: 'Environment settings',
    rule: 'ESLint no-restricted-properties',
    insecure: 'const signingKey = process.env.SECRET_KEY;',
    secure: "const config = require('../../config');\nconst signingKey = config.SECRET_KEY;",
    explanation: 'Module code reads configuration through the shared config so environment handling stays centralized.',
  },
];
const selected = ref(examples[0]);
</script>

<template>
  <div class="examples">
    <div class="controls" role="group" aria-label="Select a project rule">
      <button
        v-for="example in examples"
        :key="example.rule"
        type="button"
        :aria-pressed="selected.rule === example.rule"
        @click="selected = example"
      >
        {{ example.label }}
      </button>
    </div>
    <p role="status"><code>{{ selected.rule }}</code> {{ selected.explanation }}</p>
    <div class="snippets">
      <figure>
        <figcaption>Flagged example</figcaption>
        <pre><code>{{ selected.insecure }}</code></pre>
      </figure>
      <figure>
        <figcaption>Safe alternative</figcaption>
        <pre><code>{{ selected.secure }}</code></pre>
      </figure>
    </div>
  </div>
</template>

<style scoped>
.controls {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
}

button {
  padding: 0.4rem 0.65rem;
  border: 1px solid var(--vp-c-divider);
  border-radius: 6px;
  background: var(--vp-c-bg-soft);
}

button[aria-pressed="true"] {
  border-color: var(--vp-c-brand-1);
  color: var(--vp-c-brand-1);
  font-weight: 600;
}

button:focus-visible {
  outline: 2px solid var(--vp-c-brand-1);
  outline-offset: 2px;
}

.snippets {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 16rem), 1fr));
  gap: 0.65rem;
}

figure {
  min-width: 0;
  margin: 0;
  padding: 0.8rem;
  border: 1px solid var(--vp-c-divider);
  border-radius: 8px;
}

figcaption {
  font-weight: 600;
}

pre {
  margin: 0.45rem 0 0;
  overflow-x: auto;
}
</style>
