# Project Structure & Architecture

| Path | Responsibility |
| --- | --- |
| `back/` | Express API, CommonJS modules, validation, role and ownership checks, Mongoose models |
| `back/test/` | Node test runner suites for validation, passwords, authorization, and grades |
| `front/` | React and TypeScript UI built with Vite |
| `developer-hub/` | VitePress developer documentation |
| `.github/workflows/` | Quality, security, Hub publication, image delivery, GCP deployment, production contract and local AI checks |
| `docs/` | Team evidence, architecture, and threat model |

In the [private GCP deployment](./infrastructure.md), an IAP/SSH forward reaches the HTTPS WAF on VM loopback. Web Nginx serves the SPA and proxies `/api/` to Express. Vault Agent renders backend secrets on a shared tmpfs. Express validates requests and uses JWT authentication for protected routes. The API enforces role and record ownership before returning private data. Mongoose models persist user, course and grade data in MongoDB.

## Project references

| Question | Reference |
| --- | --- |
| Which networks and ports connect services? | [Network architecture and local AI diagrams](https://github.com/Oralbaev/secure-university-portal/blob/main/docs/NETWORK_ARCHITECTURE.md) |
| Who owns a component and what does it handle? | [Application registry](https://github.com/Oralbaev/secure-university-portal/blob/main/docs/APPLICATION_REGISTRY.md) |
| Which rules apply and where are they implemented? | [Security policies](https://github.com/Oralbaev/secure-university-portal/blob/main/docs/SECURITY_POLICIES.md) |
| What risks remain after controls? | [STRIDE register and heat maps](https://github.com/Oralbaev/secure-university-portal/blob/main/docs/ARCHITECTURE_AND_THREAT_MODEL.md) |
| Which release reached GCP? | [Runtime security evidence](https://github.com/Oralbaev/secure-university-portal/blob/main/docs/RUNTIME_SECURITY_EVIDENCE.md) |
| How can I demonstrate record access locally? | [Academic records demonstration](https://github.com/Oralbaev/secure-university-portal/blob/main/docs/ACADEMIC_RECORDS_DEMO.md) |
