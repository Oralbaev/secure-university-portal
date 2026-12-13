"""Validate release and Compose data without logging inputs."""
import json
import os
from pathlib import Path
import re
import subprocess
import sys

APP_SERVICES = {"backend": "api", "frontend": "web"}
APP = (*APP_SERVICES.values(), "waf")
COMPOSE_FILES = ("compose.yaml", "docker-compose.vault.yml", "compose.production.yaml", "compose.delivery.yaml")
SERVICE_NETWORKS = {
    "api": {"app", "data", "monitoring"}, "web": {"app", "edge"}, "waf": {"edge"},
    "mongo": {"data"}, "vault": {"vault"}, "vault-agent": {"vault"},
    "alloy": {"monitoring", "monitoring-docker"}, "cadvisor": {"monitoring", "monitoring-docker"},
    "docker-socket-proxy": {"monitoring-docker"},
    **{name: {"monitoring"} for name in ("alertmanager", "grafana", "loki", "prometheus", "node-exporter")},
}
PERSISTENT_MOUNTS = {
    "mongo": ("mongo", "/data/db"), "mongo-config": ("mongo", "/data/configdb"),
    "vault": ("vault", "/vault/data"), "vault-audit": ("vault", "/vault/audit"),
    "vault-ca": ("vault", "/ca"), "vault-tls": ("vault", "/tls"),
    "vault-approle": ("vault-agent", "/approle"), "uploads": ("api", "/data/uploads"),
    "waf-config": ("waf", "/etc/nginx"), "waf-modsecurity": ("waf", "/etc/modsecurity.d"),
    "prometheus": ("prometheus", "/prometheus"), "alertmanager": ("alertmanager", "/alertmanager"),
    "grafana": ("grafana", "/var/lib/grafana"), "loki": ("loki", "/loki"), "alloy": ("alloy", "/var/lib/alloy"),
}
SOCKET_BINDS = {
    "docker-socket-proxy": {"/var/run/docker.sock"}, "cadvisor": {"/run/containerd/containerd.sock"},
}
PROXY_ENDPOINTS = {"CONTAINERS", "EVENTS", "INFO", "NETWORKS", "VERSION", "PING"}
SHA = re.compile(r"[0-9a-f]{40}")
REPO = re.compile(r"[a-z0-9_.-]+/[a-z0-9_.-]+")
DIGEST = re.compile(r"sha256:[0-9a-f]{64}")
DOMAIN = re.compile(r"(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*", re.I)
HEALTH_PATH = re.compile(r"/[a-zA-Z0-9_./-]*")


def require(condition, message):
    if not condition:
        raise ValueError(message)


def settings(data):
    require(REPO.fullmatch(data["repository"]), "Invalid deployment repository.")
    require(DOMAIN.fullmatch(data["hostname"]), "A real HTTPS hostname is required.")
    require(HEALTH_PATH.fullmatch(data["health_path"]) and not data["health_path"].startswith("//"),
            "A local HTTPS readiness path is required.")
    return data


def release(data, repo):
    require(REPO.fullmatch(repo), "Invalid release repository.")
    require(data["validation"] == "passed" and SHA.fullmatch(data["commit"]), "Release is not verified.")
    require(set(data["images"]) == APP_SERVICES.keys(), "Both release images are required.")
    images = {}
    for name, item in data["images"].items():
        namespace = f"ghcr.io/{repo}/{name}"
        require(item["tag"] == f"{namespace}:{data['commit']}", "Release tag does not match the source commit.")
        require(item["reference"].startswith(namespace + "@") and
                DIGEST.fullmatch(item["reference"].split("@")[-1]) and item["reference"].count("@") == 1,
                "Image reference is not an immutable digest from the approved repository.")
        require(DIGEST.fullmatch(item["imageId"]) and DIGEST.fullmatch(item["configDigest"]),
                "Invalid publisher image ID or OCI config digest.")
        images[name] = {key: item[key] for key in ("tag", "reference", "imageId", "configDigest")}
    return {"commit": data["commit"], "validation": "passed", "images": images}


def networks(service):
    return set(service.get("networks") or ())


def non_root(user):
    return bool(re.fullmatch(r"[1-9][0-9]*(?::[0-9]+)?", str(user)))


def restricted(service):
    return (not service.get("privileged") and not service.get("cap_add") and
            "ALL" in service.get("cap_drop", []) and
            any(option in ("no-new-privileges", "no-new-privileges:true", "no-new-privileges=true")
                for option in service.get("security_opt", [])))


def mounts(service):
    return {mount["target"]: mount for mount in service.get("volumes", [])}


def compose_bind_default(env=None):
    expected = {"/no-create": False, "/create": True}
    probe = {"services": {"probe": {"image": "scratch", "volumes": [
        {"type": "bind", "source": "/uninet-bind-probe" + target, "target": target,
         "read_only": True, "bind": {"create_host_path": create}}
        for target, create in expected.items()
    ]}}}
    env = {key: value for key, value in (os.environ if env is None else env).items()
           if not key.startswith("COMPOSE_")}
    env["COMPOSE_DISABLE_ENV_FILE"] = "1"
    command = ["docker", "compose", "-p", "uninet-bind-probe", "-f", "-", "config",
               "--no-env-resolution", "--format", "json"]
    try:
        result = subprocess.run(command, input=json.dumps(probe), env=env, capture_output=True,
                                text=True, timeout=15, check=True)
        rendered = mounts(json.loads(result.stdout)["services"]["probe"])
        omitted = []
        require(rendered.keys() == expected.keys(), "Unexpected Compose bind probe mounts.")
        for target, create in expected.items():
            options = rendered[target].get("bind", {})
            require(rendered[target].get("type") == "bind" and isinstance(options, dict),
                    "Invalid Compose bind probe options.")
            if "create_host_path" not in options:
                omitted.append(create)
            else:
                require(options["create_host_path"] is create, "Compose changed the bind creation flag.")
        require(len(omitted) <= 1, "Compose omitted both bind creation flags.")
        # Compose v2 omits false. Compose v5 can omit true. No version guessing.
        return omitted[0] if omitted else None
    except (OSError, subprocess.SubprocessError, ValueError, TypeError, KeyError, AttributeError):
        raise ValueError("Could not determine how Compose renders bind creation.") from None


def read_only_bind_without_creation(mount, omitted_create_host_path):
    bind = mount.get("bind", {})
    return (mount.get("type") == "bind" and mount.get("read_only") is True and isinstance(bind, dict) and
            bind.get("create_host_path", omitted_create_host_path) is False)


def approved_socket_mounts(name, service):
    sockets = [mount for mount in service.get("volumes", [])
               if any(str(mount.get(key, "")).endswith(("/docker.sock", "/containerd.sock"))
                      for key in ("source", "target"))]
    return ({mount["target"] for mount in sockets} == SOCKET_BINDS.get(name, set()) and
            all(mount.get("type") == "bind" and mount["source"] == mount["target"] and
                mount.get("read_only") is True for mount in sockets))


def restricted_host_binds(name, service):
    for mount in service.get("volumes", []):
        if mount.get("type") != "bind":
            continue
        if mount.get("read_only") is not True:
            return False
        if mount.get("source") in {"/", "/run", "/var", "/var/run", "/run/containerd"} and not (
                name == "node-exporter" and mount["source"] == "/" and mount["target"] == "/host"):
            return False
    return True


def check_volume_identity(previous, current):
    # Version 1 receipts recorded only the two primary data volumes.
    require(set(previous) in ({"mongo", "vault"}, set(PERSISTENT_MOUNTS)) and
            set(current) == set(PERSISTENT_MOUNTS) and
            all(current[key] == value for key, value in previous.items()),
            "Persistent volume identities changed.")


def compose_controls(config, images, *, omitted_create_host_path=None):
    """Return named policy results and the actual Compose volume names."""
    entries = config["services"]
    require(set(entries) == SERVICE_NETWORKS.keys(), "Unexpected or missing production services.")
    results = {}
    results["Verified Compose image references"] = all(
        entries[service].get("image") == images[name]["reference"] and entries[service].get("pull_policy") == "never"
        for name, service in APP_SERVICES.items())
    results["Immutable infrastructure images"] = all(
        re.fullmatch(r"[^@\s]+@sha256:[0-9a-f]{64}", svc.get("image", "")) for svc in entries.values())
    # No builds, host networking or host namespaces on the deployment VM.
    results["Container privilege restrictions"] = all(
        restricted(svc) and svc.get("read_only") is True and
        not svc.get("build") and not svc.get("privileged") and
        (svc.get("user") == "0:0" if name == "cadvisor" else non_root(svc.get("user"))) and
        (not svc.get("group_add") if name != "docker-socket-proxy" else
         len(svc.get("group_add", [])) == 1 and re.fullmatch(r"[1-9][0-9]*", str(svc["group_add"][0]))) and
        not any(str(svc.get(key, "")).startswith(("host", "service:", "container:"))
                for key in ("network_mode", "pid", "ipc", "uts")) and
        approved_socket_mounts(name, svc) and restricted_host_binds(name, svc) for name, svc in entries.items())
    proxy_env = entries["docker-socket-proxy"].get("environment", {})
    results["Restricted Docker socket proxy"] = (
        all(proxy_env.get(key) == "1" for key in PROXY_ENDPOINTS) and proxy_env.get("POST") == "0" and
        all(key in PROXY_ENDPOINTS | {"POST", "LOG_LEVEL"} or value == "0" for key, value in proxy_env.items()))
    results["Non-root application containers"] = all(non_root(entries[name].get("user")) for name in APP)
    published = [(name, port) for name, svc in entries.items() for port in svc.get("ports", [])]
    results["HTTPS WAF is the only published port"] = len(published) == 1 and all(
        name == "waf" and port.get("host_ip") == "127.0.0.1" and port.get("target") == 8443 and
        str(port.get("published")) == "443" and port.get("protocol", "tcp") == "tcp"
        for name, port in published)

    configured = config["networks"]
    results["Network segmentation"] = all(networks(entries[name]) == expected
                                           for name, expected in SERVICE_NETWORKS.items())
    results["Internal-only database and Vault"] = (
        results["Network segmentation"] and
        all(configured[name].get("internal") is True and not configured[name].get("external")
            for name in ("data", "vault", "monitoring-docker")))
    results["Authenticated MongoDB"] = (entries["mongo"].get("command") == ["mongod", "--bind_ip_all", "--auth"]
                                         and entries["mongo"].get("user") == "999:999")
    waf = entries["waf"]
    waf_mounts = mounts(waf)
    results["Read-only WAF TLS files"] = all(
        waf.get("environment", {}).get(key) == target and
        read_only_bind_without_creation(waf_mounts.get(target, {}), omitted_create_host_path)
        for key, target in (("SSL_CERT_FILE", "/run/secrets/waf.crt"), ("SSL_CERT_KEY_FILE", "/run/secrets/waf.key")))

    api = entries["api"]
    backend_env = api.get("environment", {})
    forbidden = {"SECRET_KEY", "MONGO_DB_URL", "VAULT_TOKEN", "VAULT_ROLE_ID", "VAULT_SECRET_ID",
                 "ADMIN_PASSWORD", "TELEGRAM_BOT_TOKEN", "PS_CLOUD_ACCESS_KEY", "PS_CLOUD_SECRET_KEY"}
    rendered = mounts(api).get("/run/vault", {})
    renderer = mounts(entries["vault-agent"]).get("/run/vault", {})
    volume = config.get("volumes", {}).get(rendered.get("source"), {})
    results["Vault runtime secret file delivery"] = (
        backend_env.get("SECRETS_PROVIDER") == "vault" and
        backend_env.get("VAULT_SECRETS_FILE") == "/run/vault/backend.json" and
        backend_env.get("VAULT_READY_FILE") == "/run/vault/ready" and
        api.get("depends_on", {}).get("vault-agent", {}).get("condition") == "service_healthy" and
        not (forbidden & backend_env.keys()) and not api.get("env_file") and
        rendered.get("type") == "volume" and rendered.get("read_only") is True and
        renderer.get("type") == "volume" and renderer.get("source") == rendered.get("source") and
        not renderer.get("read_only") and
        volume.get("driver_opts", {}).get("type") == "tmpfs" and
        not ({"/operator", "/approle", "/tls"} & mounts(api).keys()))

    persistent = {}
    for key, (name, target) in PERSISTENT_MOUNTS.items():
        mount = mounts(entries[name]).get(target, {})
        definition = config.get("volumes", {}).get(mount.get("source"), {})
        if mount.get("type") == "volume" and not definition.get("driver_opts") and not definition.get("external") and \
                definition.get("driver", "local") == "local":
            persistent[key] = definition.get("name")
    results["Named persistent volumes"] = (
        len(persistent) == len(PERSISTENT_MOUNTS) and
        all(isinstance(name, str) and name for name in persistent.values()) and
        len(set(persistent.values())) == len(persistent))
    return results, persistent


def service_states(raw):
    if not raw.strip():
        return []
    rows = json.loads(raw) if raw.lstrip().startswith("[") else [json.loads(line) for line in raw.splitlines() if line.strip()]
    output = []
    for row in rows:
        service = row.get("Service")
        if service not in SERVICE_NETWORKS:
            continue
        state, health, code = row.get("State"), row.get("Health"), row.get("ExitCode")
        state = state if state in {"created", "running", "restarting", "removing", "paused", "exited", "dead"} else "unknown"
        health = health if health in {"starting", "healthy", "unhealthy"} else "unknown"
        code = code if type(code) is int and 0 <= code <= 255 else "unknown"
        output.append(f"{service}: state={state} health={health} exit={code}")
    return sorted(output)


def pending_operation(marker):
    # Older wrappers persisted just the canonical release manifest.
    if "operation" not in marker:
        require(set(marker) == {"commit", "images", "validation"}, "Invalid legacy pending manifest.")
        return "legacy"
    operation = marker["operation"]
    require(operation in ("deploy", "rollback", "recover"), "Invalid pending operation.")
    if operation != "deploy":
        require(isinstance(marker.get("persistent_volumes"), dict), "Missing recovery volume identities.")
    return operation


def main(args):
    command, *values = args
    if command == "release":
        site = settings(json.loads(Path(values[0]).read_text()))
        print(json.dumps(release(json.load(sys.stdin), site["repository"]), sort_keys=True))
    elif command == "pending-operation":
        print(pending_operation(json.loads(Path(values[0]).read_text())))
    elif command == "write-pending":
        operation, manifest_path, receipt_path = values
        marker = json.loads(Path(manifest_path).read_text())
        if operation != "deploy":
            receipt = json.loads(Path(receipt_path).read_text())
            require(all(receipt[key] == value for key, value in marker.items()), "Recovery target changed.")
            for key in ("persistent_volumes", "readiness", "assessment"):
                if key in receipt:
                    marker[key] = receipt[key]
        marker["operation"] = operation
        pending_operation(marker)
        print(json.dumps(marker, sort_keys=True))
    elif command == "receipt-status":
        receipt = json.loads(Path(values[0]).read_text())
        status = receipt.get("assessment", "legacy")
        require(status in ("pass", "fail", "error", "unconfirmed") or "assessment" not in receipt,
                "Invalid deployment receipt status.")
        if status == "legacy":
            require("readiness" not in receipt, "Missing assessment status.")
        else:
            require(receipt.get("readiness") == "passed", "Missing readiness status.")
        print(status)
    elif command == "env":
        manifest = json.loads(Path(values[0]).read_text())
        for name in APP_SERVICES:
            print(f'{name.upper()}_IMAGE={manifest["images"][name]["reference"]}')
    elif command == "runtime-images":
        manifest = json.loads(Path(values[0]).read_text())
        for name, service in APP_SERVICES.items():
            item = manifest["images"][name]
            print(service, item["reference"])
    elif command == "check-volumes":
        previous, current = (json.loads(Path(value).read_text()) for value in values)
        check_volume_identity(previous.get("persistent_volumes", {}), current)
    elif command == "inspect-compose":
        manifest = json.loads(Path(values[0]).read_text())
        model = json.load(sys.stdin)
        results, persistent = compose_controls(model, manifest["images"],
                                              omitted_create_host_path=compose_bind_default())
        for name, passed in results.items():
            print(f'{"PASS" if passed else "FAIL"}  {name}', file=sys.stderr)
        require(all(results.values()), "Compose security contract failed.")
        print(json.dumps(persistent, sort_keys=True))
    elif command == "service-states":
        print("\n".join(service_states(sys.stdin.read())) or "No approved service states available.")
    elif command == "settings":
        site = settings(json.loads(Path(values[0]).read_text()))
        print(site["hostname"])
        print(site["health_path"])
    else:
        raise ValueError("Unknown deployment validation command.")


if __name__ == "__main__":
    try:
        main(sys.argv[1:])
    except ValueError as error:
        # JSON errors may contain parts of the input.
        message = "Malformed deployment JSON." if isinstance(error, json.JSONDecodeError) else str(error)
        sys.exit(message)
    except (OSError, TypeError, AttributeError, KeyError, IndexError):
        sys.exit("Missing or invalid deployment configuration.")
