<script setup>
import SecureExamples from './.vitepress/components/SecureExamples.vue';
</script>

# Secure Coding & Secrets

Keep local secrets in ignored environment files and CI secrets in GitHub Actions. Use synthetic records for seeds, tests, and screenshots. All `VITE_*` settings are browser-visible. If a real credential is exposed, revoke or rotate it promptly and follow the team's incident process.

Validate request fields at the route boundary, check role and record ownership on the server, and keep sensitive values out of logs and error responses.

See the [security policies and control references](https://github.com/Oralbaev/secure-university-portal/blob/main/docs/SECURITY_POLICIES.md) and [Vault delivery guide](./secrets-management.md) before changing configuration or handling production secrets.

## Secure coding examples

Select a topic to compare the examples. Backend ESLint enforces use of shared configuration in application modules.

<SecureExamples />

See [Pipeline & Code Analysis](./pipeline.md#run-checks-locally) for lint and scan commands.
