# Secrets Management

Vault centralizes application secrets and records requests to them. An environment file is convenient for isolated development. For a shared deployment, Vault provides access policies, audit events and versioned storage, while the backend receives only its rendered configuration.

## Request flow

```text
Operator ── TLS ──► Vault server ── encrypted barrier ──► Raft volume
                       │  ▲
                       │  └── TLS + AppRole (Role ID and Secret ID)
                       │                        │
                       │                     Vault Agent
                       │                        │
                       ▼                        ▼
                 private audit log       JSON on shared tmpfs
                                                │ read-only mount
                                                ▼
                                          Express backend ──► MongoDB
```

Vault and Agent use an internal network. The backend reads only the rendered file and has no direct Vault network access in the demo or private GCP stack. Neither Vault nor MongoDB publishes a host port.

| Mechanism | Implementation |
| --- | --- |
| Server mode, TLS, encryption barrier and Raft | `infrastructure/vault/vault.hcl` configures Vault. `tls.sh` creates a local CA and a server certificate for `vault`. `docker-compose.vault.yml` separates TLS, Raft, audit, operator and application volumes. |
| Initialization, Shamir and auditing | `setup.cjs` initializes the storage once with three shares and a threshold of two. It configures a file audit device and persists the log on a dedicated volume. |
| Authentication and authorization | `setup.cjs` provisions one AppRole. `backend-policy.hcl` allows reads at `secret/data/university-portal/backend` and lookup and renewal of the Agent’s own token. |
| Secret delivery | `agent.hcl` authenticates, polls KV v2 and renders `backend.ctmpl` as JSON, mode `0440`, with backups disabled. The backend mounts the rendered tmpfs read-only. |
| Configuration and verification | `back/config/vault-secrets.js` validates the file. `verify.cjs` tests Vault and the demo backend using real requests. `compose.demo.yml` is isolated test infrastructure. |

## Credentials and keys

| Material | Storage and access |
| --- | --- |
| CA signing key and Vault leaf key | The CA key stays on the operator volume. Only Vault mounts the leaf key. Vault and Agent trust the public CA certificate. TLS protects data in transit. |
| Barrier keys and Raft state | Vault encrypts persisted secret data through its encryption barrier. The Raft volume contains the encrypted state. An unsealed Vault holds the key material needed to use that state in memory. |
| Initialization token and unseal shares | For this isolated lab, `init.json` is mode `0600` on the operator-only volume. It holds synthetic setup credentials together for repeatable demonstrations. In a real deployment, distribute distinct shares to separate custodians, move bootstrap credentials to approved storage and revoke the root token after setup. |
| Role ID and Secret ID | Agent-only volume. The Role ID identifies the workload and the Secret ID proves possession. The Secret ID lasts 24 hours and supports reauthentication during that period. |
| Application Vault token | Agent memory. It starts with a 15-minute TTL, can renew itself and has a hard one-hour limit. A valid Secret ID lets Agent sign in again. |
| Backend application secrets | KV v2 at `secret/university-portal/backend`. `SECRET_KEY` and `MONGO_DB_URL` are required. Optional fields are `ADMIN_PASSWORD`, `TELEGRAM_BOT_TOKEN`, `PS_CLOUD_ACCESS_KEY` and `PS_CLOUD_SECRET_KEY`. Agent renders only this path. |
| Ordinary settings | Set `PORT`, `NODE_ENV`, `JWT_EXPIRES_IN`, `CORS_ORIGIN`, service URLs, identifiers and paths through normal application configuration. |
| Demo MongoDB credentials | The demo-only volume contains synthetic bootstrap and restricted database passwords. The backend uses the restricted account from the URI in Vault. |

## Run with the hardened stack

Use Docker Compose v2.24.4 or newer on Linux. Keep the existing Compose project
name so the override reuses its MongoDB, upload and monitoring volumes.
The single-node Vault requires manual unseal after a restart. Mount the
observability credentials and approved WAF certificate outside the checkout.

```bash
export COMPOSE_PROJECT_NAME=uninet VAULT_STACK=production COMPOSE_DISABLE_ENV_FILE=1
export UNINET_SECRET_DIR=/etc/uninet/secrets
c() { docker compose -f compose.yaml -f docker-compose.vault.yml -f compose.production.yaml "$@"; }
c config --quiet
c --profile ops build vault-files
node infrastructure/vault/setup.cjs tls
c up -d vault
```

- **Initialize or recover Vault.** Initialize new Raft storage once from the
  `vault-admin` ops container. Use `vault operator init -key-shares=3
  -key-threshold=2` with `-pgp-keys` for the three custodians and
  `-root-token-pgp-key` for the bootstrap operator. Save encrypted initialization
  output in approved operator storage. On each restart, two custodians run
  `c exec vault vault operator unseal` and enter their shares at the hidden prompt.
  Keep the Raft volume and audit data. Use an approved CA and Vault certificate
  for DNS name `vault`; the `tls` command creates local TLS material for bootstrap
  and refuses to overwrite an existing identity.
- **Migrate MongoDB before starting the API.** Back up the existing data and
  confirm the project name. Stop the API, then run `c up -d mongo` to enable
  `--auth` on the same volume. Run `c exec mongo mongosh --host 127.0.0.1`.
  If the database has no users, the localhost exception permits creating the
  first administrator. In `admin`, run
  `db.createUser({user:"portal-admin",pwd:passwordPrompt(),roles:["userAdminAnyDatabase"]})`
  and authenticate with `db.auth("portal-admin", passwordPrompt())`. If users
  already exist, authenticate with the existing administrator. In `uninet`,
  create the dedicated account with
  `db.createUser({user:"portal-api",pwd:passwordPrompt(),roles:["readWrite"]})`.
  Use its URI with explicitly encoded credentials and `authSource=uninet`.
  Keep both MongoDB volumes. The override performs no database migration or deletion.
- **Load Vault secrets.** Set `VAULT_OPERATOR_TOKEN_FILE` to a protected file
  containing a short-lived authorized token. Run `node infrastructure/vault/setup.cjs configure`,
  `node infrastructure/vault/setup.cjs put < /protected/backend.json`, then
  `node infrastructure/vault/setup.cjs issue-approle`. Preserve the existing
  signing key if active sessions must survive. Revoke the bootstrap token
  after provisioning and rotate the AppRole Secret ID before its 24-hour TTL.
- **Start and check.** Install `grafana-admin` readable by GID 472,
  `telegram-token` and `telegram-chat` readable by GID 65534, and `waf.crt`
  and `waf.key` readable by GID 101 under `UNINET_SECRET_DIR`. Protect the
  private files with root ownership and mode `0440`. Alertmanager reads the
  bot token from a file and uses the chat ID from its mounted configuration input.
  Grafana consumes its file on first initialization. Rotate the admin password
  separately on an existing Grafana volume. For a disposable local rehearsal, use `c up -d --build --wait`
  and check `c ps` and API readiness. The production overlay removes
  dashboard port bindings. Use the [operator forwards](./infrastructure.md#windows-demonstration-access)
  for GCP access and verify the WAF hostname and CA.
- **Recover.** A sealed or unreachable Vault makes readiness and API requests
  fail closed once the Agent removes its signal or the 10-second signal expires.
  Restore Vault TLS and unseal. Check the Agent and renew AppRole credentials
  if needed. Restart the API after replacing its rendered secrets because the
  API loads them at startup. Leave persistent volumes in place.

The default `compose.yaml` remains the loopback-only development and DAST
configuration. The [GCP wrapper](./infrastructure.md#prepare-the-host-contract) adds the delivery overlay and uses validated GHCR digests.

## Run the isolated demo

Use Node 22, Docker Compose v2 and a Linux container runtime. For real secrets, disable swap on the Linux host or Docker VM before starting Vault. Integrated Raft uses memory-mapped files, so the server sets `disable_mlock = true` as [HashiCorp recommends](https://developer.hashicorp.com/vault/docs/configuration/storage/raft). The Vault services also set equal container memory and swap limits. The demo uses synthetic values only.

From the repository root in PowerShell. Use a fresh demo project name when demonstrating first-time initialization.

```powershell
$env:COMPOSE_PROJECT_NAME = 'uninet-vault-demo-local'
$env:VAULT_DEMO = '1'
$env:COMPOSE_DISABLE_ENV_FILE = '1'
$compose = @('compose', '-f', 'docker-compose.vault.yml', '-f', 'infrastructure/vault/compose.demo.yml')

docker @compose --profile ops build vault-files backend
node infrastructure/vault/setup.cjs tls
docker @compose up -d vault
# Wait for TLS status to respond with "Sealed: true".
docker @compose exec vault vault status
node infrastructure/vault/setup.cjs init
node infrastructure/vault/setup.cjs unseal 1
node infrastructure/vault/setup.cjs unseal 2
node infrastructure/vault/setup.cjs configure
node infrastructure/vault/setup.cjs issue-approle
node infrastructure/vault/setup.cjs seed-demo
node infrastructure/vault/setup.cjs version-demo
docker @compose up -d --wait backend
node infrastructure/vault/verify.cjs --restart-demo
```

`init` refuses initialized storage. The unseal commands submit one stored demo share at a time and print status only. Outside the demo, custodians can enter shares separately with `docker compose -f docker-compose.vault.yml exec vault vault operator unseal`. Keep the Compose project name consistent for subsequent starts. The restart check explicitly stops and restarts the isolated demo services, verifies the sealed state and checks that the same KV data survived. Stop the lab with `docker @compose stop` and keep its volumes.

For a backend integration without the synthetic MongoDB overlay, omit `VAULT_DEMO` and use only `docker-compose.vault.yml`. Prepare the correct authenticated MongoDB URI and signing key via approved secret storage. On a shell that supports input redirection, use `node infrastructure/vault/setup.cjs put < /protected/backend-secrets.json` to send JSON over stdin. Keep that file outside the repository and restrict its permissions. Mount the rendered volume read-only at `/run/vault`, grant only the backend runtime group (`1000`) access and set `SECRETS_PROVIDER=vault` in the process environment. `VAULT_SECRETS_FILE` overrides the filename when needed. The standard environment-based development configuration still works without setting a provider.

## Restart, refresh and recovery

- Vault starts sealed after a server restart. Submit two distinct shares. Agent waits for unseal on initial Compose startup and reauthenticates with its retained Secret ID after a restart.
- Before the Secret ID expires, run `node infrastructure/vault/setup.cjs issue-approle` and restart Agent. The command replaces the credential files and destroys the previous Secret ID by accessor. Revocation of a Secret ID stops future logins. Previously issued tokens need separate Vault token revocation or expire at their TTL.
- Agent polls KV v2 every minute. The backend loads configuration once at startup. After the Agent renders changed values, restart the backend to use them. KV versions preserve historical values. They do not change the database account or rotate active JWT keys.
- A fresh backend process fails with a generic error if its required file is missing or invalid. An already running backend keeps using its in-memory configuration while Vault is sealed or unavailable. Stop the backend and Agent before a deliberate full restart if you require a fresh render.
- Vault listens internally with a CA-verified TLS certificate. Renew the local server certificate before expiry through a controlled TLS maintenance operation. Keep the CA private key in separate custody outside the lab.
- The persistent Vault file audit device records requests and responses with sensitive fields HMAC-protected by default. Restrict operator access and arrange retention and protected backups for Raft and audit data. A full audit volume can block requests.
- This is a single-node setup with manual unseal and local trust. It has no failover, automatic unseal, dynamic MongoDB credentials, automatic JWT rotation, centralized log shipping or production backup automation.

## Defense FAQ

**How are authentication and authorization different?** AppRole proves which workload is requesting access. Its ACL policy decides which paths and actions the resulting token permits.

**Why use an application token instead of root?** Root can change policies and secrets across Vault. The Agent token can read one application path and manage its own short-lived session.

**What is the encryption barrier?** It encrypts data before Vault sends it to storage. Raft persists and, in a multi-node cluster, replicates that encrypted data. TLS separately protects requests on the network.

**Why are two shares needed?** Shamir splits the unseal material so that any two of the three shares reconstruct it. A single share cannot unseal Vault.

**How do we prove least privilege without exposing values?** Verification logs in with the actual AppRole, reads its path, confirms unrelated reads, writes and deletes are denied, and reports version metadata and pass/fail outcomes without printing secret payloads.
