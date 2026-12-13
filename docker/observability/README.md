# Observability stack

The local monitoring tier runs beside the application stack:

```text
api:5001/metrics ─┐
cadvisor:8080 ────┤
node-exporter ────┼──▶ prometheus:9090 ──┬──▶ grafana:3000 (127.0.0.1)
loki:3100 ────────┤                      └──▶ alertmanager:9093 ──▶ Telegram
alloy:12345 ──────┘
docker JSON logs ──▶ alloy ──▶ loki
```

In [production](../../compose.production.yaml), only WAF HTTPS is published on VM loopback. Use the [SSH forwards](../../developer-hub/infrastructure.md#windows-demonstration-access) for Grafana, Prometheus and Alertmanager. Loki stays internal.

The following loopback bindings apply to local [base Compose](../../compose.yaml).

| Service | Loopback URL |
|---|---|
| Grafana | <http://127.0.0.1:3000> |
| Prometheus | <http://127.0.0.1:9090> |
| Loki | <http://127.0.0.1:3100> |
| Alertmanager | <http://127.0.0.1:9093> |

Grafana's admin user is `admin`; its password comes from
`GRAFANA_ADMIN_PASSWORD` (default `change-me-local` for local dev).
The Vault production override uses protected files for Grafana and Telegram
instead. See the [production setup](../../developer-hub/secrets-management.md#run-with-the-hardened-stack).

## Components

| Component | Image | Purpose |
|---|---|---|
| Prometheus | `prom/prometheus:v3.16.0` | Metrics scrape, 7-day / 1 GB TSDB retention |
| Alertmanager | `prom/alertmanager:v0.35.1` | Alert routing and optional Telegram delivery |
| Grafana | `grafana/grafana:13.2.8` | Provisioned Prometheus/Loki dashboards |
| Loki | `grafana/loki:3.6.22` | Log store, 7-day retention |
| Alloy | `grafana/alloy:v1.22.0` | Docker log collection and Loki push |
| cAdvisor | `ghcr.io/google/cadvisor:v0.61.1` | Per-container CPU and memory |
| node-exporter | `prom/node-exporter:v1.13.1` | Host CPU, memory and filesystem |
| docker-socket-proxy | `tecnativa/docker-socket-proxy:3.4` (pinned digest) | Read-only Docker API access for Alloy/cAdvisor |

Prometheus loads alerting rules from
`docker/observability/prometheus/alerts.yml` and sends firing alerts to
Alertmanager. Local Compose can start with placeholder Telegram values. The production entrypoint requires valid token and chat file formats. See [Alerts](#alerts) below.

## Hardening

Every monitoring service inherits the stack-wide `x-hardening` anchor:
`no-new-privileges`, `cap_drop: [ALL]`, `json-file` log rotation at 10 MB x 3,
plus per-service memory/CPU/pid limits. All new services use a read-only root
filesystem and bounded tmpfs for writable scratch space.

| Service | User | Notes |
|---|---|---|
| Prometheus | `65534:65534` | Named data volume at `/prometheus` |
| Alertmanager | `65534:65534` | Data volume at `/alertmanager`; config read-only |
| Grafana | `472:472` | Data volume plus read-only provisioning/dashboards |
| Loki | `10001:10001` | Data volume at `/loki` |
| Alloy | `473:473` | Data volume for positions; config read-only |
| cAdvisor | `0:0` | Documented exception, see below |
| node-exporter | `65534:65534` | Host `/proc`, `/sys`, `/` mounted read-only |
| docker-socket-proxy | `65534:65534` | Supplementary Docker GID, socket mounted read-only |

`DOCKER_GID` must match the group that owns `/var/run/docker.sock`. Find it on
the host with:

```bash
stat -c '%g' /var/run/docker.sock
```

The default is `984` for the current local machine.

## Docker socket privilege boundary

Alloy needs the Docker API to discover containers and tail their logs. It does
not mount the Docker socket. Instead:

- `docker-socket-proxy` is the only container with `/var/run/docker.sock:ro`.
- It runs non-root with the host Docker group as a supplementary group.
- It allows only `GET`/`HEAD` (`POST=0`) and only the containers, events, info,
  networks, version and ping API sections. Exec, secrets, volumes, images,
  auth, builds and all mutating calls are denied.
- It is attached only to the internal `monitoring-docker` network, which is
  reachable only by `alloy` and `cadvisor`.

Limitation: a read-only Docker API still allows container inspection, which
can expose container environment variables. Treat the monitoring containers as
trusted; if Alloy or cAdvisor is compromised, rotate application secrets and the
Grafana admin password. No container can use this proxy to start, stop, exec
into, or modify another container.

cAdvisor is the one root service in the stack. It needs the root-owned
containerd socket and host cgroup view to collect container metrics. It still
has `cap_drop: [ALL]`, `no-new-privileges`, a read-only root filesystem and
read-only bind mounts (`/sys` and the containerd socket). Access to the runtime socket remains a privileged trust boundary.

## Retention and disk

- **Prometheus**: `--storage.tsdb.retention.time=7d` and
  `--storage.tsdb.retention.size=1GB`. The TSDB volume is `prometheus-data`.
- **Loki**: 168-hour retention, compactor deletion enabled, and ingestion/stream
  limits sized to keep the local store near 1 GB. Loki's filesystem store has no
  native byte quota, so 1 GB is a documented budget rather than a hard quota.
- **Grafana**: small SQLite/state volume `grafana-data`.
- **Alloy**: positions/state volume `alloy-data`.

No host port is opened for cAdvisor, node-exporter, Alloy or the socket proxy.

## Dashboards

Provisioned automatically from `grafana/dashboards/`:

| UID | Dashboard |
|---|---|
| `uninet-api` | API latency, status rates, error ratio, in-flight requests, API logs |
| `uninet-containers` | Container CPU/memory/limits/uptime/restarts plus host CPU/memory/disk |
| `uninet-mongo` | Mongo connection gauge, Mongo container resources, API process health |
| `uninet-auth` | 401/403 rate, top routes, recent failed requests |
| `uninet-security` | Active incidents by severity, security events by category, auth-failure rate, API 5xx ratio and incident audit logs |

The auth-failure panels use the API's
`uninet_auth_failures_total{method,route,status}` counter. The security dashboard
also uses `uninet_security_events_total` and `uninet_incidents_open` from the
incident module.

## Alerts

`prometheus/alerts.yml` defines three rule groups:

| Group | Alerts |
|---|---|
| `uninet-availability` | API scrape down, API 5xx ratio above 5%, MongoDB unavailable, container restart |
| `uninet-security` | Elevated 401/403 rate, open SEV1 incident |
| `uninet-capacity` | Host root filesystem below 10% free, host memory above 90% |

Rules are visible under Prometheus **Alerts** and are backed by the
`uninet-security` Grafana dashboard. Alertmanager groups them and sends
Telegram messages for firing and resolved alerts. The response steps are in
`docs/INCIDENT_RESPONSE.md`.

### Telegram delivery

Use the [Vault production override](../../developer-hub/secrets-management.md#run-with-the-hardened-stack)
with protected `telegram-token` and `telegram-chat` files. Use a private chat
and keep credentials and student data out of alert annotations. Recreate
Alertmanager with the production Compose files after replacing its secret files.

The local stack keeps its synthetic defaults. Check Alertmanager without a
Telegram connection:

```bash
curl -s http://127.0.0.1:9093/-/healthy
```

In an approved notification environment, send a short-lived test alert:

```bash
python3 - <<'PY'
import json, urllib.request
from datetime import datetime, timedelta, timezone
now = datetime.now(timezone.utc)
payload = [{
  "labels": {"alertname": "UninetTestAlert", "severity": "warning", "service": "uninet-test"},
  "annotations": {"summary": "UNINET test alert", "description": "Testing Telegram delivery."},
  "startsAt": now.isoformat(),
  "endsAt": (now + timedelta(minutes=2)).isoformat(),
}]
req = urllib.request.Request(
  "http://127.0.0.1:9093/api/v2/alerts",
  data=json.dumps(payload).encode(),
  headers={"Content-Type": "application/json"},
  method="POST",
)
print(urllib.request.urlopen(req).status)
PY
```

Confirm the firing and resolved messages arrive, then remove any test alert
with `amtool` or the Alertmanager UI silence page.

## Operations

```bash
# Start or update the full stack
docker compose up -d --build --wait

# Check service health
docker compose ps

# Follow monitoring logs
docker compose logs -f prometheus alertmanager grafana loki alloy cadvisor

# Reset Grafana state/password (also deletes its local database)
docker compose rm -sf grafana
docker volume rm uninet_grafana-data
docker compose up -d --wait grafana
```

## Verification

```bash
# Prometheus targets
curl -s http://127.0.0.1:9090/api/v1/targets | jq -r \
  '.data.activeTargets[] | "\(.labels.job) \(.health)"'

# Alertmanager health and alertmanager discovery
curl -s http://127.0.0.1:9093/-/healthy
curl -s http://127.0.0.1:9090/api/v1/alertmanagers | jq

# Grafana datasources and dashboards (curl prompts for the admin password)
curl -s -u admin http://127.0.0.1:3000/api/datasources | jq
curl -s -u admin \
  'http://127.0.0.1:3000/api/search?query=UNINET' | jq

# A request through the edge should appear in Loki within seconds
curl -sk -o /dev/null https://localhost/api/courses
curl -sG http://127.0.0.1:3100/loki/api/v1/query_range \
  --data-urlencode 'query={service="api"} |= "request completed"' \
  --data-urlencode 'limit=5' | jq

# Local Compose defaults to loopback for both edge and monitoring ports
ss -ltn

# Inspect hardening and loopback bindings
for c in $(docker compose ps -q); do
  docker inspect "$c" --format \
    '{{.Name}} user={{.Config.User}} ro={{.HostConfig.ReadonlyRootfs}} capdrop={{.HostConfig.CapDrop}} secopt={{.HostConfig.SecurityOpt}} ports={{json .HostConfig.PortBindings}}'
done
```
