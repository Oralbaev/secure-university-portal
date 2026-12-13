# Infrastructure & Deployment

UNINET runs on a private Ubuntu 24.04 Compute Engine VM. The [release record](https://github.com/Oralbaev/secure-university-portal/blob/main/docs/RUNTIME_SECURITY_EVIDENCE.md) records the [automatic GCP deployment](https://github.com/Oralbaev/secure-university-portal/actions/runs/49154050347) of `0e2ef58` after production approval, along with operator checks. See the [network diagrams](https://github.com/Oralbaev/secure-university-portal/blob/main/docs/NETWORK_ARCHITECTURE.md) and [software delivery flow](./pipeline.md#software-delivery). The provisioning steps below describe initial setup and controlled replacement.

| Layer | Control and source |
| --- | --- |
| Host | `infrastructure/gcp/provision.sh` creates dedicated networking, IAP-only ingress, an unprivileged VM identity and a retained disk. `infrastructure/hardening/harden.sh` sets up SSH, updates, Docker log rotation, UFW and disables swap. |
| Container | `scripts/gcp/deployment.py` checks immutable references, non-root users, capability drops, private networks, volume names and proxy-only ports. `scripts/deploy.sh` checks runtime image IDs and HTTPS readiness. |
| Application | The WAF terminates TLS, web Nginx proxies API calls and Vault Agent renders backend secrets. Monitoring stays on private Docker networks. |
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

Protect `main`. In GitHub create the `gcp-production` environment, require an independent reviewer, disable self-review and administrator bypass, and restrict it to `main`. Both triggers use this environment. Keep `GCP_DEPLOY_ENABLED` disabled while preparing the host and identity. Enable it after approval and after confirming `GHCR_PUBLISH_ENABLED` is set for the intended release.

An IAM administrator sets `REPO` to the exact GitHub owner/name, `REPO_ID` to its numeric repository ID, and `PROJECT_NUMBER` to the GCP project number. Use a pool dedicated to this workflow.

```sh
DEPLOY_SA="uninet-deploy@$GCP_PROJECT.iam.gserviceaccount.com"
VM_SA="${GCP_VM:0:20}-runtime@$GCP_PROJECT.iam.gserviceaccount.com"
POOL=uninet-github
PROVIDER=approved-main
MEMBER="serviceAccount:$DEPLOY_SA"
WIF_CONDITION="assertion.repository_id == '$REPO_ID' && assertion.repository == '$REPO' && assertion.ref == 'refs/heads/main' && assertion.workflow_ref == '$REPO/.github/workflows/deploy-gcp.yml@refs/heads/main' && assertion.environment == 'gcp-production' && assertion.event_name in ['workflow_dispatch', 'workflow_run']"

gcloud iam service-accounts create uninet-deploy --project="$GCP_PROJECT"
gcloud iam workload-identity-pools create "$POOL" --project="$GCP_PROJECT" --location=global
gcloud iam workload-identity-pools providers create-oidc "$PROVIDER" \
  --project="$GCP_PROJECT" --location=global --workload-identity-pool="$POOL" \
  --issuer-uri=https://token.actions.githubusercontent.com \
  --attribute-mapping='google.subject=assertion.sub,attribute.repository_id=assertion.repository_id' \
  --attribute-condition="$WIF_CONDITION"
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

For an existing dedicated provider, set the same variables and update only the
condition. Keep its repository-ID mapping and existing IAM roles. The automatic
event is the downstream deployment workflow's GitHub event. The workflow
separately checks that the source run was a successful push to protected main.

```sh
gcloud iam workload-identity-pools providers update-oidc "$PROVIDER" \
  --project="$GCP_PROJECT" --location=global --workload-identity-pool="$POOL" \
  --attribute-condition="$WIF_CONDITION"
```

## Prepare the host contract

From a trusted administrator checkout of the approved release on the VM, stage the production files and install the wrapper, validator and assessor together. The wrapper and host verifier load `compose.yaml`, `docker-compose.vault.yml`, `compose.production.yaml` and `compose.delivery.yaml` in that order under the existing project name `uninet`. The release keeps the registry component names `backend` and `frontend`, mapped to Compose services `api` and `web`. The only published production port is WAF TCP 443 on loopback.

```sh
sudo install -D -m 0750 scripts/deploy.sh /usr/local/sbin/uninet-deploy
sudo install -D -m 0750 scripts/gcp/monitor-addresses.py /usr/local/sbin/uninet-monitor-addresses
sudo install -D -m 0644 scripts/gcp/deployment.py /usr/local/lib/uninet/deployment.py
sudo install -m 0644 scripts/gcp/{cloud.py,verify-security.py,post_deploy.py} /usr/local/lib/uninet/
sudo install -d -m 0750 /opt/uninet/state
sudo install -m 0644 compose.yaml docker-compose.vault.yml compose.production.yaml compose.delivery.yaml /opt/uninet/
git archive HEAD docker infrastructure/vault | sudo tar --no-same-owner -xf - -C /opt/uninet
sudo /usr/local/sbin/uninet-deploy --plan
```

Verify the root-owned, mode `0640` file `/etc/uninet/deployment.json`. Set `repository` to the exact lowercase owner/name, `hostname` to the hostname in the approved TLS certificate, and `health_path` to `/healthz`. Use the VM's system trust store for the independently verified CA if needed. The verifier separately checks API readiness. Preserve existing receipts and volume mappings. For older seeded WAF config volumes, review the [volume migration](https://github.com/Oralbaev/secure-university-portal/blob/main/docker/waf/README.md#runtime-layout) before changing the staged configuration.

Check that `/var/run/docker.sock` and `/run/containerd/containerd.sock` are Unix sockets. The wrapper reads the Docker socket's non-root group from its owner metadata. Retain the existing daemon group and do not loosen socket permissions. Configure private GHCR pull access in root's Docker credential store via the approved read credential. Keep the deployment identity outside the Docker group.

Stage the pinned infrastructure images while leaving the application release images to the wrapper:

```sh
sudo env COMPOSE_DISABLE_ENV_FILE=1 docker compose --env-file /dev/null -p uninet \
  -f /opt/uninet/compose.yaml -f /opt/uninet/docker-compose.vault.yml -f /opt/uninet/compose.production.yaml \
  pull mongo waf vault vault-agent prometheus alertmanager grafana loki alloy cadvisor node-exporter docker-socket-proxy
```

Find the service account's OS Login POSIX username using its approved OS Login profile. Replace the old no-argument grant with this exact command using `sudo visudo -f /etc/sudoers.d/uninet-deploy`. Run `sudo visudo -c` to validate it. The old wrapper rejects `--release`.

```text
<deploy-os-login-user> ALL=(root) NOPASSWD: /usr/local/sbin/uninet-deploy --release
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

After [Container delivery](./pipeline.md) completes on main, the automatic workflow evaluates the release conditions. Manual dispatch on main takes a successful delivery run ID for the current SHA. Both require protected main, a non-fork repository and `GCP_DEPLOY_ENABLED=true`. The privileged job uses `gcp-production`. Configure independent approval as described [above](#configure-deployment-identity-and-approval) and check the environment review record for each release. The job verifies the delivery attempt, gates, artifact ID and current protected main again immediately before IAP SSH.

Both triggers share the `uninet-gcp-production` job concurrency group. With `queue: max` up to 100 jobs can wait behind the running job. Additional arrivals can be cancelled at capacity. Queue order follows admission time and can differ from commit or approval order. Recheck the latest main delivery if a run is cancelled. A queued candidate must still match protected main, the original delivery attempt, artifact ID and SHA-256 metadata immediately before IAP SSH. A new push can arrive after that check. The VM also holds an exclusive lock through receipt recording. See [GitHub concurrency](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#jobsjob_idconcurrency).

Every deployment, retry and rollback runs Compose with `--wait`, checks the API's internal `/readyz`, verifies local HTTPS and compares each running reference and container image ID to the immutable registry reference resolved by the host daemon. The publisher separately checks the registry manifest's config digest against the scanned archive. The publisher's Docker ID is specific to the build daemon.

### Confirm automatic deployment

**Confirmed for [PR #30](https://github.com/Oralbaev/secure-university-portal/pull/30).** [Container delivery 49153319839](https://github.com/Oralbaev/secure-university-portal/actions/runs/49153319839) succeeded on `main`. GitHub recorded `workflow_run` for [deployment 49154050347](https://github.com/Oralbaev/secure-university-portal/actions/runs/49154050347), approval for `gcp-production`, and success for both jobs. The [release artifacts](https://github.com/Oralbaev/secure-university-portal/blob/main/docs/RUNTIME_SECURITY_EVIDENCE.md#release-artifacts) identify the exact revision. Use the checklist below for subsequent releases.

In **Settings** check the following before enabling the release flags.

- **General** and **Rules → Rulesets** (or **Branches**) — default branch `main`, effective protection and required checks. Both workflow files must be enabled on main. In **Actions → General**, allow the pinned actions and ensure organization policies permit the existing job permissions for GHCR publication and OIDC.
- **Secrets and variables → Actions → Variables** — set both release flags at repository scope so jobs can evaluate them before environment access. Verify `GCP_PROJECT`, `GCP_ZONE`, `GCP_VM`, `GCP_WIF_PROVIDER`, `GCP_DEPLOY_SERVICE_ACCOUNT` and `GCP_SSH_KNOWN_HOSTS` against the approved configuration above. Check for environment overrides.
- **Environments → gcp-production** — required independent reviewers, prevent self-review, disable administrator bypass, allow only the branch `main`. If these controls are unavailable, leave deployment disabled.

1. Before an authorized release, verify protected `main`, repository variables `GHCR_PUBLISH_ENABLED=true` and `GCP_DEPLOY_ENABLED=true`, and the [environment rules](#configure-deployment-identity-and-approval). Record the effective reviewer, branch, self-review and bypass settings. Enabling deployment can affect subsequent deliveries.
2. For the next approved merge, retain the successful **Container delivery** push run, attempt, current main SHA, mandatory job outcomes and unique unexpired `container-release` ID and digest. Confirm GHCR publication actually ran.
3. Check **Deploy verified release to GCP** started via `workflow_run` from that delivery. Verify the independent approval in `gcp-production` and retain its audit record. A skipped job or `workflow_dispatch` cannot demonstrate automatic triggering.
4. Require both deployment jobs to succeed. Match the deployment run and attempt in `deployment-evidence.json`, delivery identifiers, artifact digest, commit and both GHCR references against the manifest and host receipt. Retain links and UTC times. If main or the delivery attempt changed during approval, use the new eligible delivery.

### Post-deployment security smoke test

Under the host lock the assessor requests only `/` and `/api/users/me` anonymously through the loopback WAF. It verifies TLS and hostname, HTTP 200 and 401 respectively, cache policy, CSP, HSTS and selected browser headers. The wrapper limits the run to 25 seconds. The isolated CI stack retains the ZAP and fuzzing gates. Separate passive DAST on the deployed release is pending.

The `deployment-evidence-<run-id>-<attempt>` artifact binds the commit and registry references to the delivery and deployment attempts and the release artifact ID and digest. Only check outcomes and approved metadata are retained.

| Host exit and report | Evidence |
| --- | --- |
| 0 and all checks true | `verified / pass` |
| 3 and complete checks with a policy failure | `ready / fail` |
| 4 and at least one unavailable check (null) | `ready / error` |
| SSH failure, timeout, missing or inconsistent report | `unconfirmed / unconfirmed` |
| Validated manifest but SSH step never reached | `not-run / not-run` |

Only a pass succeeds. A failed smoke test leaves the ready candidate active for operator review. The host stores readiness and smoke status separately in `current.json`. A failed, unavailable or unconfirmed result excludes the release from future recovery selection. `previous.json` retains the eligible predecessor across retries and consecutive failures. A legacy receipt without assessment data is a provisional recovery source subject to the same runtime checks and smoke test. Its prior smoke status is unknown.

Under the host lock the wrapper records `pending.json` before Compose. When rotating releases it installs the last eligible receipt in `previous.json` before replacing `current.json`. Each file is replaced atomically. The wrapper reads back the installed receipts and checks the pending manifest before clearing the marker. A readiness or receipt-write failure triggers an attempt to restore an eligible release.

### Interrupted deployment and recovery

While `pending.json` exists, host verification stays blocked. The marker records the operation and exact manifest. For rollback and recovery it also carries the selected receipt's volume identities and prior verification fields. These describe the source of the recovery decision. Every resume repeats Compose readiness, image, volume, HTTPS and smoke checks.

| Persistent state | Allowed transitions under the host lock |
| --- | --- |
| No marker | Start an approved `deploy` or request `--rollback` to an eligible previous receipt. |
| `deploy` | Retry the identical manifest. Operator rollback selects the eligible current receipt if it differs from the candidate, otherwise the eligible previous receipt. A startup, readiness or receipt-write failure can start `recover`. |
| `rollback` | Resume the recorded target with `--rollback` or an identical approved manifest, even after receipt rotation. A failure can start `recover` to the eligible fallback. |
| `recover` | Resume the exact saved target with `--rollback` or an identical approved manifest. Failure to apply the target keeps recovery pending and blocks switching to an older release. |
| Receipts and marker confirmed | Clear the marker. A failed smoke result is recorded and excluded from recovery selection. |

A different deployment manifest or invalid state blocks the operation. Earlier plain-manifest markers permit an identical retry. When a legacy marker matches the eligible current receipt, rollback requires operator reconciliation because the original intent is ambiguous. Preserve the marker during investigation.

### Separate passive DAST proposal

Only the offline [aggregate evidence checker](https://github.com/Oralbaev/secure-university-portal/blob/main/docs/RUNTIME_SECURITY_EVIDENCE.md#offline-evidence-review) has local synthetic tests. It cannot collect traffic, attest to live identity or run ZAP. No environment, access path or deployment job is added for this proposal. See the [required evidence for acceptance](https://github.com/Oralbaev/secure-university-portal/blob/main/docs/RUNTIME_SECURITY_EVIDENCE.md#passive-dast-evidence-required).

**Pending separate authorization.** The release owner and an independent reviewer approve the exact SHA, both image references, private target, synthetic account, read-only scope, request and time budgets, and operator for a single review window. Use the existing private operator access and verified TLS trust. Keep deployment credentials, Docker access, real user accounts and production secrets outside the analysis environment.

Use a temporary isolated passive analysis session for approved synthetic demonstration traffic. Restrict collection to the approved origin and anonymous and authenticated read-only views. Exclude active testing, crawling, fuzzing, writes, external redirects and real records. Stop on a release change, unexpected data, service degradation or budget exhaustion. Record missing authenticated coverage as incomplete.

Confirm the active receipt and both running digests before and after the review. Bind sanitized coverage and findings to these identities, the deployment and delivery run IDs, release artifact digest, timestamps, tool and policy versions. Retain rule IDs, severity, route templates, disposition, owner and review date in restricted evidence. Exclude tokens, cookies, request and response bodies and raw logs. Apply the existing triage policy to this evidence. High findings block acceptance. Medium findings require a matching approved exception or remediation and retest. Missing evidence or release drift leaves verification open. Passive coverage extends only to observed traffic.

```sh
python3 scripts/gcp/verify-security.py local
# On a configured and deployed host, with authorization:
sudo python3 /usr/local/lib/uninet/verify-security.py host
# Explicit rollback by an administrator:
sudo /usr/local/sbin/uninet-deploy --rollback
```

The `cloud` and `host` modes gather separate read-only evidence. Local mode leaves runtime checks blocked without contacting any service. Rollback refuses changed volume names. The wrapper never deletes volumes. A database migration may need separate recovery from backups.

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

The operator reported a temporary Windows Schannel revocation-checking limitation during the earlier `c322381` demonstration. See the [operator confirmation](https://github.com/Oralbaev/secure-university-portal/blob/main/docs/RUNTIME_SECURITY_EVIDENCE.md#operator-confirmation). The script still uses its original TLS checks.

## Live deployment and defense evidence

Use the [Final requirements matrix](https://github.com/Oralbaev/secure-university-portal/blob/main/docs/RUNTIME_SECURITY_EVIDENCE.md#final-requirements) and [deployment evidence](https://github.com/Oralbaev/secure-university-portal/blob/main/docs/RUNTIME_SECURITY_EVIDENCE.md#release-artifacts) for `0e2ef58`. The operator verified the portal, Grafana, Prometheus, Alertmanager and Loki log access. Show the earlier manual deployment only as history.

### Earlier demonstration on 59ae042

The counts and scenarios below belong only to this earlier revision.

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

Public access stays disabled. Any future public entry point requires separate review. Keep API, MongoDB, Vault and monitoring off public ports. Docker port publishing can bypass UFW, so the rollout requires loopback-only proxy binding as well as GCP ingress restrictions.

## Defense FAQ

**What do IAP and OS Login do?** IAP authorizes access to TCP 22 on the VM private IP. Recheck that IP condition and the trusted host key if you replace the VM. OS Login authorizes the user on the VM. The fixed sudo wrapper limits what the deployment identity can run.

**What does an image digest prove?** It identifies immutable registry content. GitHub run and job success establish that the required controls passed for that release commit.

**What happens when the VM restarts?** Named volumes retain data. Vault stays sealed until operators unseal it, then Agent can render secrets and the backend can start.

**Where do the security layers end?** VPC and SSH controls protect the host. Container privileges and network separation constrain the runtime. Vault and application authorization control access to secrets and records.
