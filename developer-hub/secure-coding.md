<script setup>
import SecureExamples from './.vitepress/components/SecureExamples.vue';
</script>

# Secure Coding & Secrets

Keep local secrets in ignored environment files and CI secrets in GitHub Actions. Use synthetic records for seeds, tests, and screenshots. All `VITE_*` settings are browser-visible. If a real credential is exposed, revoke or rotate it promptly and follow the team's incident process.

Validate request fields at the route boundary, check role and record ownership on the server, and keep sensitive values out of logs and error responses.

## Project rules with examples

Select a rule to see what it matches and how to make the change safely. The rules cover the shown syntax. Review wider data flow and authorization in the PR.

<SecureExamples />

See [Pipeline & Code Analysis](./pipeline.md#run-checks-locally) for rule test and scan commands.
