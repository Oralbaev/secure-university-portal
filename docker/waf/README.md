# Edge WAF (nginx + ModSecurity CRS)

The edge uses the digest-pinned OWASP CRS 4.31.0 image from [base Compose](../../compose.yaml). It terminates TLS, runs anomaly scoring at paranoia level 1 and proxies to `web`. Local Compose binds loopback HTTP 80 and HTTPS 443 by default and redirects HTTP to HTTPS. The local monitoring ports are separate.

The [production overlay](../../compose.production.yaml) publishes only `127.0.0.1:443` to WAF port 8443. The API and MongoDB have no host port in either configuration.

## Runtime layout

The image's entrypoint generates nginx and ModSecurity configuration at
startup, which is incompatible with a read-only root filesystem on its own.
The compose service therefore provides:

| Path | Kind | Purpose |
|---|---|---|
| `/etc/nginx` | named volume `waf-config` | generated nginx config and self-signed TLS keypair |
| `/etc/modsecurity.d` | named volume `waf-modsecurity` | generated ModSecurity setup |
| `/tmp`, `/tmp/modsecurity/*` | tmpfs | ModSecurity request/body/upload scratch space |
| `/var/cache/nginx` | tmpfs | nginx caches |
| `/var/log/nginx`, `/var/log/modsecurity` | tmpfs | bounded local log files |

The volumes are seeded from the image the first time they are created. For an
existing stack, preserve both old volumes and select fresh names in a local
Compose override loaded alongside the new image and CRS policy:

```yaml
volumes:
  waf-config:
    name: uninet_waf-config-crs431
  waf-modsecurity:
    name: uninet_waf-modsecurity-crs431
```

Verify HTTPS and the upstream response before switching traffic. Roll back the
WAF image, CRS policy and volume selection together. Keep named volumes for
MongoDB, uploads, Vault and observability attached to their original services.

## TLS

On first start the image generates a self-signed certificate under
`/etc/nginx/conf` inside `waf-config`. Browsers will warn; `curl -k` works.
For a local CA or a real host certificate, place `server.crt` and `server.key`
on the host and mount them read-only at:

```text
/etc/nginx/conf/server.crt
/etc/nginx/conf/server.key
```

The certificate generation script reuses an existing key, so it will not
overwrite mounted files. Production mounts `waf.crt` and `waf.key` read-only from the host secret directory. Keep the approved certificate and key outside the checkout.

## CRS policy and exclusions

`crs-exclusions.conf` is mounted as
`REQUEST-900-EXCLUSION-RULES-BEFORE-CRS.conf`. It:

- pins anomaly scoring and paranoia level 1;
- allows the HTTP methods used by the API (`PUT`, `PATCH`, `DELETE`);
- exempts the opaque bearer `Authorization` header from generic SQLi/XSS
  header rules;
- exempts password JSON fields from SQLi/XSS scoring (passwords are hashed);
- exempts only the multipart upload filename from CRS rule 920120, which
  otherwise rejects legitimate names containing an apostrophe;
- exempts the free-text upload description from SQLi scoring while keeping
  XSS inspection enabled.

Do not add blanket `SecRuleRemoveById` exclusions. Add narrow `ctl:` rules with
the application path and exact field, and document the reason here.

## Logs

The WAF keeps ModSecurity audit parts A, H and Z. The trailer can still carry
matched values. A FIFO on tmpfs feeds a filter that emits only numeric rule
IDs, transaction IDs, known HTTP methods and status codes. Nginx access
events retain request IDs and timings. Diagnostic events carry a fixed
category. Docker's json-file driver and Alloy receive the filtered events.
Review older evidence and retained Loki data separately after rollout.
