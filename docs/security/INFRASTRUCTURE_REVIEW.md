# Infrastructure image review

Trivy 0.77.0 assessed Linux AMD64 images against the database published on 2026-12-09 at 13:20 UTC. Counts are package and scan-target occurrences. This historical review flagged findings and coverage gaps for release review. The [subsequent deployment](../RUNTIME_SECURITY_EVIDENCE.md) provides no new infrastructure scan counts or blanket risk acceptance. The application image gates are independent of this review.

| Updated image | HIGH / CRITICAL before | HIGH / CRITICAL after | Local verification |
| --- | ---: | ---: | --- |
| OWASP CRS 4.31.0 Nginx Alpine | 134 / 1 (OS only) | 0 / 0 (final filesystem) | Production-style TLS file mounts, HTTPS with hostname and trust verification, HTTP redirect, healthcheck, benign upstream response |
| Alertmanager 0.35.1 | 95 / 2 | 2 / 0 | Readiness, production file-based secrets, `amtool check-config` |
| [cAdvisor 0.61.1](https://github.com/google/cadvisor/releases/tag/v0.61.1) | 91 / 4 | 17 / 0 | Health and `/metrics` with a synthetic Docker API. The Docker Desktop socket has UID/GID 0:0 and mode 0660, which prevents the configured non-root proxy from accessing it in this fixture. Linux host integration remains pending. |
| [Grafana 13.2.8](https://github.com/grafana/grafana/releases/tag/v13.2.8) | 22 / 0 (final filesystem) | 10 / 0 | Healthy with the production file-based admin credential and disposable database. |
| MongoDB 7.0.50 Jammy | 38 / 1 | 38 / 1 | Same AMD64 image ID as the original rolling tag. Authenticated read on the same disposable volume after switching references, unauthenticated query rejected. |
| Vault TLS helper on Debian Bookworm | 58 / 2 | 24 / 1 | Certificate generation, verification, idempotent rerun and retained key ownership and mode on disposable tmpfs. The ops helper uses shell and OpenSSL; the backend demo still uses Node. |

The WAF's original full scan needs the Java vulnerability database. The before count is current OS-only evidence. The new WAF filesystem scan completed with OS and library analysis enabled. Keep the previous WAF config volumes when using [fresh config volumes for this release](../../docker/waf/README.md#runtime-layout).

## Outstanding production risks

| Component | Findings and fix availability | Runtime applicability and residual risk |
| --- | --- | --- |
| Alertmanager and Prometheus | `CVE-2026-78661` affects `golang.org/x/net`. Trivy lists 0.62.0 as fixed. | Both are non-root. The GCP overlay removes host port bindings and operators use SSH forwards. Network code remains present in the services. Recheck the next compatible upstream images. |
| cAdvisor | Remaining HIGH examples include `CVE-2026-107494` and `CVE-2026-124709` (Alpine OpenSSL 3.5.10-r0), `CVE-2026-140044` (BusyBox 1.37.0-r31) and `CVE-2026-84445` (gRPC 1.82.2/1.83.2). The old CRITICAL `CVE-2026-31789`, `CVE-2026-33186` and `CVE-2025-68121` are absent from the new scan. | cAdvisor requires root and has read-only access to host cgroup and containerd metadata. Internal networking and dropped capabilities limit exposure while host impact remains possible. Verify the real read-only socket proxy on the Linux host before release. |
| MongoDB | `CVE-2025-68121` remains in `gosu`. Trivy lists Go 1.24.13/1.25.7 or a later patched branch. | Production uses UID 999 and authentication on the internal data network. The image entrypoint uses `gosu` for root startup. The tool remains present and must stay unused in production. |
| Vault server and Agent | `CVE-2026-107494`, `CVE-2026-124709` and `CVE-2026-140044` have distribution package fixes. Trivy records no fixed version of `go-jose/v3` for `CVE-2026-116587`. | Private TLS network, non-root runtime, scoped AppRole and read-only secret delivery reduce exposure. The impact of a Vault compromise remains high. Verify a patched compatible Vault image before release. |
| Vault TLS helper | Dropping Node and npm removes `CVE-2026-137199` (`cross-spawn`). Trivy still reports `CVE-2023-45853` in Debian `zlib1g` without a fix for Bookworm. | The helper is profile-gated and has no network. Debian records that the vulnerable MiniZip code is not built into Bookworm's zlib packages. Keep the finding visible and review it separately from the running Vault services. [Debian advisory](https://security-tracker.debian.org/tracker/CVE-2023-45853) |
| Alloy | `CVE-2026-136270` has an Ubuntu glibc fix. `GHSA-vf52-ppm4-c35w` lists OpenTelemetry Collector 1.71.0 component fixes. | Non-root and an internal network with limited Docker proxy access. The current readiness probe requires Bash. Preserve that probe when evaluating image variants. |
| Grafana | 13.2.8 fixes `CVE-2026-111006` and `CVE-2026-88965` according to upstream. Remaining HIGH examples include `CVE-2026-137181` (OpenFGA 1.23.0), `CVE-2026-21728` and `CVE-2026-28377` (Tempo 2.10.3), and Alpine OpenSSL and BusyBox advisories also found in Vault. | The UI is loopback-only and authenticated. The configuration provisions Prometheus and Loki; exploitability of embedded authorization and Tempo code has not been verified. |

The local `security-reports/infrastructure-remediation/` directory contains the before/after summary, digest inventory, sanitized interactive report, and per-finding CSV with fix availability, affected artifact, controls and residual risk. It also records optional ZAP and Vault demo coverage separately. A missing scan is an open verification item. No finding is accepted by this review.

## Applicability of the CRITICAL findings

- **MongoDB `CVE-2025-68121`.** The Linux AMD64 `gosu` binary was extracted from the pinned MongoDB 7.0.50 Jammy image. Its SHA-256 is `52c8749d0142edd234e9d6bd5237dff2d81e71f43537e2f4f66f75dd4b243dd0`. `go version -m` shows gosu 1.19 and Go 1.24.6. Reading the ELF Go function table with `debug/elf` and `debug/gosym` yielded 2,020 linked functions and zero `crypto/tls` functions. The affected handshake and connection symbols are absent. The pinned image entrypoint also calls `gosu` only on root startup, while the production contract requires UID 999. Go lists fixes in 1.24.13 and 1.25.7 on the corresponding branches. The latest upstream `gosu` release checked, 1.20, still uses Go 1.24.6, so replacing this binary with that release would not change the compiler-based finding. Reassess on digest or entrypoint changes. [Go advisory](https://pkg.go.dev/vuln/GO-2026-4337), [gosu release](https://github.com/tianon/gosu/releases/tag/1.20).
- **Vault TLS helper `CVE-2023-45853`.** The built helper contains Debian Bookworm `zlib1g:amd64` version `1:1.2.13.dfsg-1`. The package's file list contained `libz.so.1.2.13` and its link. The package inventory and filesystem check found no MiniZip package or library under the binary/library paths. Debian confirms Bookworm's zlib source does not build the vulnerable contrib/MiniZip code. The separate MiniZip source package has a fix in Bookworm version `1.1-8+deb12u1`. This result is specific to the inspected helper. [Debian advisory](https://security-tracker.debian.org/tracker/CVE-2023-45853).

These are applicability findings for the assessed Linux AMD64 artifacts. Raw Trivy severities remain unchanged. Other HIGH findings and incomplete Java scan coverage for the original WAF and optional ZAP remain open. The operator reported approval for the isolated educational deployment of commit 59ae042. Reassess outstanding risks before a new release or any network expansion.

## Log exposure review

The source review found that default HTTP serializers, raw exception stacks
and ModSecurity match details could carry sensitive data. It established no
actual credential exposure. The application and edge now emit allowlisted
metadata before Docker collection. Alloy filters the earlier raw application
and edge formats. Existing Docker and Loki history is outside this change;
review it in place without copying raw values. If inspection confirms exposure,
restrict access to the affected data and rotate or revoke the affected secrets
through the approved process before authorizing a new release.
