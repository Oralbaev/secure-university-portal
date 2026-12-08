"""Validate release and Compose data without logging inputs."""
import json
from pathlib import Path
import re
import sys

APP = ("backend", "frontend", "proxy")
REQUIRED = (*APP, "mongo", "vault", "vault-agent")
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
    require(set(data["images"]) == {"backend", "frontend"}, "Both release images are required.")
    images = {}
    for name, item in data["images"].items():
        namespace = f"ghcr.io/{repo}/{name}"
        require(item["tag"] == f"{namespace}:{data['commit']}", "Release tag does not match the source commit.")
        require(item["reference"].startswith(namespace + "@") and
                DIGEST.fullmatch(item["reference"].split("@")[-1]) and item["reference"].count("@") == 1,
                "Image reference is not an immutable digest from the approved repository.")
        require(DIGEST.fullmatch(item["imageId"]) and DIGEST.fullmatch(item["configDigest"]),
                "Validated image IDs are missing.")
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


def compose_controls(config, images):
    """Return named policy results and the actual Compose volume names."""
    entries = config["services"]
    require(all(name in entries for name in REQUIRED), "Required teammate services are missing.")
    results = {}
    results["Verified Compose image references"] = all(
        entries[name].get("image") == item["reference"] for name, item in images.items())
    # No builds, host networking or host namespaces on the deployment VM.
    results["Container privilege restrictions"] = all(
        restricted(entries[name]) for name in APP) and all(
        not svc.get("build") and not svc.get("privileged") and
        not any(str(svc.get(key, "")).startswith(("host", "service:", "container:"))
                for key in ("network_mode", "pid", "ipc", "uts")) and
        not any(str(m.get("source", "")).endswith(("/docker.sock", "/containerd.sock"))
                for m in svc.get("volumes", [])) for svc in entries.values())
    results["Non-root application containers"] = all(non_root(entries[name].get("user")) for name in APP)
    published = [(name, port) for name, svc in entries.items() for port in svc.get("ports", [])]
    results["HTTPS proxy is the only published port"] = len(published) == 1 and all(
        name == "proxy" and port.get("host_ip") == "127.0.0.1" and
        str(port.get("published")) == "443" and port.get("protocol", "tcp") == "tcp"
        for name, port in published)

    configured = config["networks"]
    proxy, frontend, backend, mongo, vault, agent = (networks(entries[name]) for name in
                                                     ("proxy", "frontend", "backend", "mongo", "vault", "vault-agent"))
    data_net = backend & mongo
    vault_net = vault & agent
    private = lambda names: bool(names) and all(configured[name].get("internal") is True for name in names)
    results["Network segmentation"] = (bool(proxy & backend) and bool(proxy & frontend) and
                                       not ((proxy | frontend) & (mongo | vault)))
    results["Internal-only database and Vault"] = (
        private(mongo) and private(vault) and private(data_net) and private(vault_net) and not (backend & vault))

    backend_env = entries["backend"].get("environment", {})
    forbidden = {"SECRET_KEY", "MONGO_DB_URL", "VAULT_TOKEN", "VAULT_ROLE_ID", "VAULT_SECRET_ID",
                 "ADMIN_PASSWORD", "TELEGRAM_BOT_TOKEN", "PS_CLOUD_ACCESS_KEY", "PS_CLOUD_SECRET_KEY"}
    rendered = mounts(entries["backend"]).get("/run/vault", {})
    renderer = mounts(entries["vault-agent"]).get("/run/vault", {})
    volume = config.get("volumes", {}).get(rendered.get("source"), {})
    results["Vault runtime secret file delivery"] = (
        backend_env.get("SECRETS_PROVIDER") == "vault" and
        not (forbidden & backend_env.keys()) and not entries["backend"].get("env_file") and
        rendered.get("type") == "volume" and rendered.get("read_only") is True and
        renderer.get("type") == "volume" and renderer.get("source") == rendered.get("source") and
        volume.get("driver_opts", {}).get("type") == "tmpfs" and
        not ({"/operator", "/approle", "/tls"} & mounts(entries["backend"]).keys()))

    persistent = {}
    for name, target in (("mongo", "/data/db"), ("vault", "/vault/data")):
        mount = mounts(entries[name]).get(target, {})
        definition = config.get("volumes", {}).get(mount.get("source"), {})
        if mount.get("type") == "volume" and definition.get("driver_opts", {}).get("type") != "tmpfs":
            persistent[name] = definition.get("name")
    results["Named persistent MongoDB and Raft volumes"] = (
        len(persistent) == 2 and all(isinstance(name, str) and name for name in persistent.values()) and
        len(set(persistent.values())) == 2)
    return results, persistent


def main(args):
    command, *values = args
    if command == "release":
        site = settings(json.loads(Path(values[0]).read_text()))
        print(json.dumps(release(json.load(sys.stdin), site["repository"])))
    elif command == "env":
        manifest = json.loads(Path(values[0]).read_text())
        for name in ("backend", "frontend"):
            print(f'{name.upper()}_IMAGE={manifest["images"][name]["reference"]}')
    elif command == "inspect-compose":
        manifest = json.loads(Path(values[0]).read_text())
        results, persistent = compose_controls(json.load(sys.stdin), manifest["images"])
        for name, passed in results.items():
            print(f'{"PASS" if passed else "FAIL"}  {name}', file=sys.stderr)
        require(all(results.values()), "Compose security contract failed.")
        print(json.dumps(persistent, sort_keys=True))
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
