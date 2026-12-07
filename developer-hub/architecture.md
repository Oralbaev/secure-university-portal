# Project Structure & Architecture

| Path | Responsibility |
| --- | --- |
| `back/` | Express API, CommonJS modules, validation, role and ownership checks, Mongoose models |
| `back/test/` | Node test runner suites for validation, passwords, authorization, and grades |
| `front/` | React and TypeScript UI built with Vite |
| `developer-hub/` | VitePress developer documentation |
| `security/` | Project Semgrep rules and synthetic scanner fixtures |
| `.github/workflows/` | Quality, security, SonarQube Cloud, and documentation checks |
| `docs/` | Team evidence, architecture, and threat model |

The browser sends API requests under `/api`. Express validates requests and uses JWT authentication for protected routes. The API enforces role and record ownership before returning private data. Mongoose models persist user, course and grade data in MongoDB.

[Architecture and threat model](https://github.com/Oralbaev/secure-university-portal/blob/main/docs/ARCHITECTURE_AND_THREAT_MODEL.md) · [Academic records demonstration](https://github.com/Oralbaev/secure-university-portal/blob/main/docs/ACADEMIC_RECORDS_DEMO.md)
