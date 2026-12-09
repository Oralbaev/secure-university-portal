# Infrastructure & Deployment

The target is a private Ubuntu 24.04 Compute Engine VM. Deployment stays disabled until a verified container release, production Compose, the proxy/WAF configuration, and an approved GitHub environment are available.

```text
Verified GHCR manifest → manual dispatch + reviewer approval → GitHub OIDC / WIF
                                                                    │
Operator or deployment identity ───── IAP SSH / OS Login ──► private Shielded VM
                                                              ├─ HTTPS proxy on loopback
                                                              ├─ frontend + backend
                                                              ├─ internal MongoDB + disk
                                                              └─ internal Vault + Agent
Cloud NAT: outbound APT and registry access. Public application ingress stays closed.
```

| Layer | Control and source |
| --- | --- |
| Host | `infrastructure/gcp/provision.sh` creates dedicated networking, IAP-only ingress, an unprivileged VM identity and a retained disk. `infrastructure/hardening/harden.sh` sets up SSH, updates, Docker log rotation, UFW and disables swap. |
| Container | `scripts/gcp/deployment.py` checks immutable references, non-root users, capability drops, private networks, volume names and proxy-only ports. `scripts/deploy.sh` checks runtime image IDs and HTTPS readiness. |
| Application | Existing authorization and Vault integration remain in place. The teammate proxy/WAF and monitoring configuration are required. |
| Delivery | `.github/workflows/deploy-gcp.yml` verifies the delivery commit and mandatory jobs, then uses approved keyless access to a fixed root-owned wrapper. |

## Plan and provision

Set approved values from the repository root. The plan runs locally and makes no cloud calls.

```sh
export GCP_PROJECT='<approved-project-id>' GCP_REGION='<region>' GCP_ZONE='<zone>'
export GCP_VM='uninet-portal' GCP_DISK_GB='30'
bash infrastructure/gcp/provision.sh --plan
```

After infrastructure and cost approval, apply as an authorized operator. The VM and Cloud NAT may incur charges. The script refuses ownership or configuration conflicts.

```sh
gcloud services enable compute.googleapis.com iap.googleapis.com iam.googleapis.com \
  iamcredentials.googleapis.com sts.googleapis.com --project="$GCP_PROJECT"
bash infrastructure/gcp/provision.sh --apply
python3 scripts/gcp/verify-security.py cloud
```

The VM has no external IP. Keep the disk on replacement because Docker's named volumes live there. Confirm effective organization and VPC firewall rules before any future exposure.

## Configure deployment identity and approval

Protect `main`. In GitHub create the `gcp-production` environment, require an independent reviewer, disable self-review, and restrict it to `main`. After the full integration is approved, set the Actions repository variable `GCP_DEPLOY_ENABLED` to `true`.

An IAM administrator sets `REPO` to the exact GitHub owner/name, `REPO_ID` to its numeric repository ID, and `PROJECT_NUMBER` to the GCP project number. Use a pool dedicated to this workflow.

```sh
DEPLOY_SA="uninet-deploy@$GCP_PROJECT.iam.gserviceaccount.com"
VM_SA="${GCP_VM:0:20}-runtime@$GCP_PROJECT.iam.gserviceaccount.com"
POOL=uninet-github
PROVIDER=approved-main
MEMBER="serviceAccount:$DEPLOY_SA"

gcloud iam service-accounts create uninet-deploy --project="$GCP_PROJECT"
gcloud iam workload-identity-pools create "$POOL" --project="$GCP_PROJECT" --location=global
gcloud iam workload-identity-pools providers create-oidc "$PROVIDER" \
  --project="$GCP_PROJECT" --location=global --workload-identity-pool="$POOL" \
  --issuer-uri=https://token.actions.githubusercontent.com \
  --attribute-mapping='google.subject=assertion.sub,attribute.repository_id=assertion.repository_id' \
  --attribute-condition="assertion.repository_id == '$REPO_ID' && assertion.repository == '$REPO' && assertion.ref == 'refs/heads/main' && assertion.workflow_ref == '$REPO/.github/workflows/deploy-gcp.yml@refs/heads/main' && assertion.environment == 'gcp-production' && assertion.event_name == 'workflow_dispatch'"
gcloud iam service-accounts add-iam-policy-binding "$DEPLOY_SA" --project="$GCP_PROJECT" \
  --role=roles/iam.workloadIdentityUser \
  --member="principalSet://iam.googleapis.com/projects/$PROJECT_NUMBER/locations/global/workloadIdentityPools/$POOL/attribute.repository_id/$REPO_ID"

gcloud compute instances add-iam-policy-binding "$GCP_VM" --project="$GCP_PROJECT" --zone="$GCP_ZONE" \
  --member="$MEMBER" --role=roles/compute.osLogin
VM_IP=$(gcloud compute instances describe "$GCP_VM" --project="$GCP_PROJECT" --zone="$GCP_ZONE" \
  --format='value(networkInterfaces[0].networkIP)')
gcloud projects add-iam-policy-binding "$GCP_PROJECT" --member="$MEMBER" \
  --role=roles/iap.tunnelResourceAccessor \
  --condition="expression=destination.ip == \"$VM_IP\" && destination.port == 22,title=uninet-ssh"
gcloud iam service-accounts add-iam-policy-binding "$VM_SA" --project="$GCP_PROJECT" \
  --member="$MEMBER" --role=roles/iam.serviceAccountUser
gcloud iam roles create uninetDeploymentProjectRead --project="$GCP_PROJECT" \
  --permissions=compute.projects.get --stage=GA
gcloud projects add-iam-policy-binding "$GCP_PROJECT" --member="$MEMBER" \
  --role="projects/$GCP_PROJECT/roles/uninetDeploymentProjectRead" --condition=None
GCP_DEPLOY_SERVICE_ACCOUNT="$DEPLOY_SA" bash infrastructure/gcp/provision.sh --deployment-iam
```

Run the Guest Attributes step as an IAM administrator with the same project,
region, zone and VM variables used for provisioning. It checks the custom
role `uninetDeploymentGuestRead` and binds its single permission,
`compute.instances.getGuestAttributes`, to the deployment account on this VM
only. The permission's custom-role support is **TESTING**. The workflow checks
access under WIF before sending the deployment command and allows bounded
retries for IAM propagation. Google notes that policy changes usually take
about two minutes and can take seven minutes or longer.
[IAM propagation](https://cloud.google.com/iam/docs/access-change-propagation)

Set the workflow variables `GCP_PROJECT`, `GCP_ZONE`, `GCP_VM`, `GCP_DEPLOY_SERVICE_ACCOUNT` and `GCP_WIF_PROVIDER`. The provider value is `projects/$PROJECT_NUMBER/locations/global/workloadIdentityPools/$POOL/providers/$PROVIDER`. Set `GCP_SSH_KNOWN_HOSTS` to the verified public host key under the alias `compute.<instance-numeric-id>`. Verify it with the VM administrator before authorizing the first run. SSH rejects unrecognized host keys.

## Prepare the host contract

From a trusted administrator checkout of the approved release on the VM, stage the production files and replace the installed wrapper and validator together. The wrapper and host verifier load `compose.yaml`, `docker-compose.vault.yml`, `compose.production.yaml` and `compose.delivery.yaml` in that order under the existing project name `uninet`. The release keeps the registry component names `backend` and `frontend`, mapped to Compose services `api` and `web`. The only published production port is WAF TCP 443 on loopback.

```sh
sudo install -D -m 0750 scripts/deploy.sh /usr/local/sbin/uninet-deploy
sudo install -D -m 0750 scripts/gcp/monitor-addresses.py /usr/local/sbin/uninet-monitor-addresses
sudo install -D -m 0644 scripts/gcp/deployment.py /usr/local/lib/uninet/deployment.py
sudo install -m 0644 scripts/gcp/{cloud.py,verify-security.py} /usr/local/lib/uninet/
sudo install -d -m 0750 /opt/uninet/state
sudo install -m 0644 compose.yaml docker-compose.vault.yml compose.production.yaml compose.delivery.yaml /opt/uninet/
git archive HEAD docker infrastructure/vault | sudo tar --no-same-owner -xf - -C /opt/uninet
sudo /usr/local/sbin/uninet-deploy --plan
```

Verify the root-owned, mode `0640` file `/etc/uninet/deployment.json`. Set `repository` to the exact lowercase owner/name, `hostname` to the hostname in the approved TLS certificate, and `health_path` to `/healthz`. The verifier separately checks API readiness. Preserve existing receipts and volume mappings. For older seeded WAF config volumes, review the [volume migration](https://github.com/Oralbaev/secure-university-portal/blob/main/docker/waf/README.md#runtime-layout) before changing the staged configuration.

Check that `/var/run/docker.sock` and `/run/containerd/containerd.sock` are Unix sockets. The wrapper reads the Docker socket's non-root group from its owner metadata. Retain the existing daemon group and do not loosen socket permissions. Configure private GHCR pull access in root's Docker credential store via the approved read credential. Keep the deployment identity outside the Docker group.

Stage the pinned infrastructure images while leaving the application release images to the wrapper:

```sh
sudo env COMPOSE_DISABLE_ENV_FILE=1 docker compose --env-file /dev/null -p uninet \
  -f /opt/uninet/compose.yaml -f /opt/uninet/docker-compose.vault.yml -f /opt/uninet/compose.production.yaml \
  pull mongo waf vault vault-agent prometheus alertmanager grafana loki alloy cadvisor node-exporter docker-socket-proxy
```

Find the service account's OS Login POSIX username using its approved OS Login profile. Add this rule with `sudo visudo -f /etc/sudoers.d/uninet-deploy`, replacing the placeholder. Run `sudo visudo -c` to validate it.

```text
<deploy-os-login-user> ALL=(root) NOPASSWD: /usr/local/sbin/uninet-deploy ""
```

For the approved human demo operator, add a separate exact sudo rule with
`visudo`. Keep the deployment identity outside this grant. The helper returns
only healthy monitoring container addresses and accepts zero arguments.

```text
<demo-os-login-user> ALL=(root) NOPASSWD: /usr/local/sbin/uninet-monitor-addresses ""
```

Use Node 22 from the approved operator environment. From /opt/uninet, prepare Vault TLS, initialize once and provision the AppRole through the operator steps in [Secrets Management](./secrets-management.md). Use the same Compose project name, `uninet`, for bootstrap and deployment. Keep initialization material with approved operators and manually unseal after restarts. Use the approved secret store for production credentials.

Before enabling deployment, run the **Production contract** workflow on an isolated Ubuntu runner, review the [infrastructure findings](https://github.com/Oralbaev/secure-university-portal/blob/main/docs/security/INFRASTRUCTURE_REVIEW.md), and validate the staged contract against the verified release artifact as an administrator. The check makes no registry pull and starts no services.

```sh
sudo /usr/local/sbin/uninet-deploy --check < /path/to/verified/release.json
```

## Deploy, verify and roll back

After approval, enable deployment and dispatch **Deploy verified release to GCP** on main with a successful [Container delivery](./pipeline.md) run ID for the same SHA. The service account uses GitHub OIDC and must pass the environment approval. The VM wrapper pulls only the approved app digests and verifies certificate hostname, HTTP 2xx and running image IDs before promoting its receipt.

```sh
python3 scripts/gcp/verify-security.py local
# On a configured and deployed host, with authorization:
sudo python3 /usr/local/lib/uninet/verify-security.py host
# Explicit rollback by an administrator:
sudo /usr/local/sbin/uninet-deploy --rollback
```

The `cloud` and `host` modes gather separate read-only evidence. Local mode leaves runtime checks blocked without contacting any service. A failed candidate attempts to restore the current verified receipt. Rollback uses the previous verified digest references and refuses changed volume names. The wrapper never deletes volumes. A database migration may need separate recovery from backups.

When Compose readiness fails, the wrapper reports only approved service names,
state, health and numeric exit code. Use the service identity to guide an
authorized operator investigation.

## Windows demonstration access

In an elevated editor, verify `%SystemRoot%\System32\drivers\etc\hosts` contains
`127.0.0.1 uninet.test`. Install the independently verified
`compute.<instance-id>` host key in `~/.ssh/known_hosts` and retain the existing
`~/.ssh/uninet-iap` key. Import only the approved public CA certificate in
Firefox under **Privacy & Security → Certificates → View Certificates →
Authorities**. Add `uninet.test` to Firefox's DNS-over-HTTPS exceptions and
ensure any browser proxy bypasses `uninet.test` and `localhost`.

```powershell
.\scripts\connect-uninet.ps1 -CaFile 'C:\path\to\approved-ca.crt' -OpenBrowser
```

The script starts IAP on loopback port 2222, uses a short SSH connection for
address discovery, then holds all four loopback forwards in one SSH session.
OpenSSH prompts for the passphrase or uses the Windows SSH agent. An OS Login
key rejection offers explicit consent to register the existing public key for
24 hours. Restart the script if container addresses change. The app is at
`https://uninet.test:8443` and Grafana, Prometheus and Alertmanager at localhost
ports 3000, 9090 and 9093. `-CaFile` supplies trust for the readiness probe
without changing Windows global certificate trust.

## Live deployment and defense evidence

The operator reported that commit `59ae042bdc5f2f4f639b91a955e61457fd89f83a`
was deployed to private VM `uninet-portal` in `us-central1-a`. Container Delivery
run `48409450218` and GCP Deployment run `48416585749` succeeded. The deployed
release had 14 healthy containers, 12 passing production contract checks and
13 passing host checks. HTTPS, MongoDB authentication, Vault AppRole, WIF,
IAP, restricted sudo, monitoring and Telegram passed the operator's checks.

Grafana was OOM-killed twice at 256 MiB. Its cap is now 1 GiB RAM with no extra
swap and one vCPU. Normal service memory caps sum to 5,568 MiB before host
overhead and tmpfs, with the security and ops profiles inactive. The caps
are limits, not reservations. CPU quotas can contend on two vCPUs. Keep the
e2-standard-2 size for the demonstration and observe peak resource usage.
The MongoDB authentication incident was resolved with the authenticated URI
delivered by Vault Agent. The deployment IAM incident was resolved with the
VM-only Guest Attributes role described above.

| Performed check | Observed result |
| --- | --- |
| WAF SQL injection probe | ModSecurity returned HTTP 403. Loki query `{service="waf"} \|= "942"` locates the CRS event. |
| Five failed logins on a synthetic account | The UNINET auth dashboard showed an increase in `sum(increase(uninet_auth_failures_total[5m]))`. |
| Synthetic SEV1 incident | `uninet_incidents_open{severity="sev1"}` increased. `UninetOpenCriticalIncidents` fired, Grafana displayed the incident, Alertmanager received it and Telegram delivered the notification. The incident was closed afterward. |

The 403 is a WAF event. The Telegram delivery came from the Prometheus
incident alert. The deployed demonstration's residual risk applies only to
the private educational environment. Outstanding infrastructure CVEs remain
tracked. Vault requires manual unseal after restart, AppRole Secret IDs expire,
and recovery depends on protecting and backing up recovery material separately
from the single VM and its disk.

Public access stays disabled. Confirm the real domain, certificate, proxy and WAF with their owner, then review an approved HTTPS-only public entry point separately. Keep API, MongoDB, Vault and monitoring off public ports. Docker port publishing can bypass UFW, so the rollout requires loopback-only proxy binding as well as GCP ingress restrictions.

## Defense FAQ

**What do IAP and OS Login do?** IAP authorizes access to TCP 22 on the VM private IP. Recheck that IP condition and the trusted host key if you replace the VM. OS Login authorizes the user on the VM. The fixed sudo wrapper limits what the deployment identity can run.

**What does an image digest prove?** It identifies immutable registry content. GitHub run and job success establish that the required controls passed for that release commit.

**What happens when the VM restarts?** Named volumes retain data. Vault stays sealed until operators unseal it, then Agent can render secrets and the backend can start.

**Where do the security layers end?** VPC and SSH controls protect the host. Container privileges and network separation constrain the runtime. Vault and application authorization control access to secrets and records.
