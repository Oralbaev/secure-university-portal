# UNINET network architecture

The diagrams describe the repository configuration for the [private GCP release](RUNTIME_SECURITY_EVIDENCE.md). Arrows show who initiates a connection or writes data. Dashed arrows indicate file handoffs or configuration. Replies are implicit. Network membership permits more traffic than the application flows shown.

## Private ingress and outbound access

```mermaid
flowchart TB
  User["Operator workstation"] -->|IAP TCP tunnel| IAP["Google IAP"]
  Runner["Deployment job"] -->|IAP SSH| IAP
  subgraph VPC["Custom VPC"]
    FW["Tagged ingress rules"]
    subgraph Subnet["Regional private subnet"]
      VM["Shielded Compute Engine VM<br/>OS Login and SSH, no external IP"]
      Loop["VM loopback 443"]
      Mon["Monitoring container IPs"]
    end
    Router["Cloud Router"] -.->|configures| NAT["Cloud NAT"]
    FW -->|TCP 22| VM
    VM -->|SSH local forward| Loop
    VM -->|SSH local forwards| Mon
    VM -->|outbound| NAT
  end
  IAP -->|35.235.240.0/20| FW
  NAT -->|HTTPS| External["GHCR, package sources and Telegram"]
```

[Provisioning](../infrastructure/gcp/provision.sh) allows IAP TCP 22 at priority 900 and denies other IPv4 ingress to the VM tag at 1000. Cloud NAT provides outbound translation. The [host hardening script](../infrastructure/hardening/harden.sh) configures SSH and UFW. No public HTTP, HTTPS or dashboard listener is part of this design.

The [Windows client](../scripts/connect-uninet.ps1) opens local `127.0.0.1:2222` for IAP. SSH forwards `https://uninet.test:8443` to VM loopback 443. Local HTTP ports 3000, 9090 and 9093 forward to the respective Grafana, Prometheus and Alertmanager container addresses discovered on the VM. Restart the tunnel after address changes. See [Windows access](../developer-hub/infrastructure.md#windows-demonstration-access) and the [Schannel observation](RUNTIME_SECURITY_EVIDENCE.md#operator-confirmation).

## Application and secrets

The [deployment wrapper](../scripts/deploy.sh) layers [base Compose](../compose.yaml), [Vault](../docker-compose.vault.yml), [production](../compose.production.yaml) and [delivery](../compose.delivery.yaml) under project `uninet`. Only WAF `127.0.0.1:443 → 8443` is published. Base Compose also binds HTTP for a redirect and publishes monitoring UIs on loopback. Those bindings are removed in production.

```mermaid
flowchart TB
  Client["Forwarded HTTPS"] -->|443 to 8443| WAF
  subgraph Host["Private VM / Compose project uninet"]
    WAF["waf · Nginx + ModSecurity CRS"] -->|edge · HTTP 8080| Web["web · Nginx / React SPA"]
    Web -->|app · /api/ HTTP 5001| API["api · Express"]
    API -->|data · authenticated TCP 27017| DB[("mongo")]
    API -->|private files| Files[("uploads")]
    subgraph Secrets["vault · internal network"]
      Agent["vault-agent"] -->|TLS 8200 · AppRole| Vault["Vault KV v2"]
    end
    Vault -.-> State[("Raft and audit volumes")]
    Agent -.->|renders JSON and readiness| Tmp["vault-rendered tmpfs"]
    Tmp -.->|read-only| API
    Cert["Host certificate and key"] -.-> WAF
  end
```

The WAF terminates TLS. [Web Nginx](../docker/web/nginx.conf) serves the SPA and forwards API traffic. The two proxy hops inside Docker use HTTP. The API has no Vault network membership. [Agent](../infrastructure/vault/agent.hcl) reads the [backend path](../infrastructure/vault/backend-policy.hcl), and the [watcher](../infrastructure/vault/watch-agent.sh) maintains the readiness marker. The API loads the signing key and authenticated MongoDB URI at startup. Secret replacement requires an API restart. Vault unseal and AppRole renewal are operator responsibilities.

## Monitoring and notifications

```mermaid
flowchart LR
  SSH["Operator SSH forwards"] --> G
  SSH --> P
  SSH --> AM
  subgraph Metrics["monitoring"]
    G["Grafana 3000"] -->|PromQL| P["Prometheus 9090"]
    G -->|LogQL| L["Loki 3100"]
    P -->|scrape| API["api 5001 /metrics"]
    P -->|scrape| C["cAdvisor 8080"]
    P -->|scrape| N["node-exporter 9100"]
    P -->|scrape| A["Alloy 12345"]
    P -->|scrape| L
    A -->|filtered log push| L
    P -->|alerts| AM["Alertmanager 9093"]
  end
  A -->|monitoring-docker| Proxy["docker-socket-proxy 2375"]
  C -->|monitoring-docker| Proxy
  Proxy --> Sock["Host Docker socket"]
  C --> Host["Host sysfs and containerd socket"]
  AM -->|HTTPS via NAT| TG["Telegram Bot API"]
```

[Prometheus](../docker/observability/prometheus/prometheus.yml) also scrapes itself. MongoDB state comes from the API. [Alloy](../docker/observability/alloy/config.alloy) selects running `uninet` containers and filters API and edge log formats. The [alert rules](../docker/observability/prometheus/alerts.yml) feed [Alertmanager](../docker/observability/alertmanager/alertmanager.yml). Its [production entrypoint](../docker/observability/alertmanager/start-production.sh) uses mounted Telegram secrets. Grafana also reads its initial admin password from a file.

| Docker network | Members in normal production | Boundary |
| --- | --- | --- |
| `edge` | waf, web | TLS edge to static server |
| `app` | web, api | Reverse proxy to API |
| `data` | api, mongo | Internal database segment |
| `vault` | vault, vault-agent | Internal secrets segment. The ops profile adds vault-admin. |
| `monitoring` | api, prometheus, grafana, loki, alloy, cadvisor, node-exporter, alertmanager | Shared telemetry segment with an outbound alert path |
| `monitoring-docker` | alloy, cadvisor, docker-socket-proxy | Internal Docker API segment |

Only `data`, `vault` and `monitoring-docker` use `internal: true` here. Shared bridges provide connectivity without per-route authorization. Host access, the proxy's permitted Docker metadata and cAdvisor's root/containerd access remain sensitive. ZAP runs separately for isolated testing.

## Software delivery

```mermaid
flowchart TD
  Push["Protected main push"] --> Checks["Quality, Security and Hub build"]
  Push --> Images["Build backend and frontend archives<br/>Trivy and CycloneDX"]
  Images --> Tests["Smoke and isolated WAF DAST"]
  Tests --> Reports["Container security reports"]
  Reports --> Gate["Same-SHA mandatory jobs"]
  Checks --> Gate
  Gate -->|publication enabled| Pub["Publish validated archives"]
  Pub --> Registry["GHCR images by digest"]
  Pub -.-> Release["container-release / release.json"]
  Release -->|GCP_DEPLOY_ENABLED| Verify["workflow_run or workflow_dispatch<br/>Verify current main and artifact"]
  Verify --> Env["gcp-production environment<br/>Apply configured approval rules"]
  Env -->|GitHub OIDC| WIF["Google Workload Identity Federation"]
  WIF --> SA["Deployment service account"]
  SA -->|OS Login via IAP| Wrapper["VM restricted sudo wrapper"]
  Wrapper -->|pull by digest via NAT| Registry
  Wrapper --> Ready["Compose readiness, identity checks<br/>and HTTPS smoke test"]
  Ready -.-> Receipt["Host receipts and sanitized Actions evidence"]
  Receipt -.-> Offline["Offline evidence review only<br/>No VM connection"]
  Aggregate["Separately authorized aggregate<br/>Pending"] -.-> Offline
```

[Publication](../.github/workflows/container-delivery.yml) reuses the scanned archives. [Deployment](../.github/workflows/deploy-gcp.yml) validates the manifest before cloud authentication and [rechecks the release](../scripts/gcp/release-run.cjs) before SSH. The VM uses its own registry access. Changes to the staged host configuration require separate operator handling. See the [Hub pipeline](../developer-hub/pipeline.md) for the independent Pages and AI workflows, approval requirements and trigger conditions.

## Local AI agents

This separate [Compose project](../compose.agents.yaml) runs on a developer machine. No agent, gateway, credential volume or agent network belongs to the GCP stack.

```mermaid
flowchart LR
  subgraph Local["Developer host"]
    Work["Disposable HEAD export or synthetic demo workspace"]
    Work -.-> OC["OpenCode"]
    Work -.-> CL["Claude Code"]
    Work -.-> CX["Codex"]
    Work -.-> Review["Patch review"]
    Op["Operator"] -->|loopback host port| GW["LiteLLM"]
    OC -->|ai-internal · virtual key| GW
    GW -->|ai-data| PG[("PostgreSQL")]
    CL -->|ai-proxy-claude| PC["Claude Squid proxy"]
    CX -->|ai-proxy-codex| PX["Codex Squid proxy"]
  end
  GW -->|ai-egress| DS["DeepSeek or Gemini API"]
  GW -->|ai-internal| Mock["Local mock in CI or demo mode"]
  PC -->|ai-egress| Anth["Allowed Claude hosts"]
  PX -->|ai-egress| Open["Allowed Codex hosts"]
```

The gateway host port defaults to 4000. The three sandboxes share `ai-internal` with the gateway and optional `mongo-test`. The diagram shows intended model routes. The internal proxy networks and `ai-data` are separate. Dependency preparation uses `ai-prep`. Only OpenCode uses [LiteLLM controls](../docker/agents/litellm/config.yaml). Claude Code and Codex use native subscription login, separate credential mounts and [per-tool proxies](../docker/agents/egress/). The [CI overlay](../compose.agents.ci.yaml) substitutes a mock provider. See [AI agent hardening](security/AI_AGENT_HARDENING.md) for limitations.
