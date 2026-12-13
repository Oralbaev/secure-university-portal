"""Report deployment controls without fetching secrets or changing state."""
import argparse
import json
import os
from pathlib import Path
import re
import stat
import subprocess

from cloud import validate, vm_checks
from deployment import (APP, APP_SERVICES, COMPOSE_FILES, PERSISTENT_MOUNTS, check_volume_identity,
                        compose_bind_default, compose_controls, non_root, release, restricted, settings)

ROOT = Path("/opt/uninet")
CHECKS = (
    "GCP firewall restrictions", "Private Shielded VM and retained boot disk", "OS Login",
    "Dedicated least-privilege VM service account", "SSH login restrictions", "Host swap disabled",
    "Docker log rotation configuration", "Non-root application containers", "Container privilege restrictions",
    "Network segmentation", "Internal-only database and Vault", "Vault health",
    "Valid HTTPS", "Application health", "Deployed image identity",
    "Production Compose security contract", "Persistent deployment volume identity",
)


def command(args, env=None):
    try:
        return subprocess.run(args, text=True, capture_output=True, timeout=15, env=env, check=True).stdout.strip()
    except (OSError, subprocess.SubprocessError):
        return None


class Results:
    def __init__(self):
        self.recorded = {}

    def record(self, name, outcome):
        self.recorded[name] = "BLOCKED" if outcome is None else "PASS" if outcome else "FAIL"

    def finish(self):
        for name in CHECKS:
            print(f'{self.recorded.get(name, "BLOCKED")}  {name}')
        if "FAIL" in self.recorded.values():
            return 1
        return 0 if all(self.recorded.get(name) == "PASS" for name in CHECKS) else 2


def cloud_report(args, results):
    project, zone, vm = args.project, args.zone, args.vm
    if not project or not zone or not re.fullmatch(r"[a-z][a-z0-9-]{2,38}[a-z0-9]", vm):
        return
    cli = ["gcloud", "--quiet", "--project=" + project]
    vpc, subnet = vm + "-vpc", vm + "-subnet"
    account = vm[:20] + "-runtime@" + project + ".iam.gserviceaccount.com"

    firewall = command([*cli, "compute", "firewall-rules", "list", "--filter=network:" + vpc, "--format=json"])
    if firewall is not None:
        results.record(CHECKS[0], validate("firewall", json.loads(firewall), f"uninet-devsecops:{project}:{vm}",
                                           vm, vpc, subnet, "", "", "", account))
    machine = command([*cli, "compute", "instances", "describe", vm, "--zone=" + zone, "--format=json"])
    if machine is not None:
        checks = vm_checks(json.loads(machine), subnet, vpc, account, vm)
        results.record(CHECKS[1], all(checks[key] for key in ("private-vm", "shielded", "disk")))
        results.record(CHECKS[2], checks["os-login"])
        results.record(CHECKS[3], checks["service-account"])


def host_report(results):
    ssh = command(["sshd", "-T"])
    if ssh is not None:
        results.record(CHECKS[4], {"permitrootlogin no", "passwordauthentication no",
                                   "kbdinteractiveauthentication no"}.issubset(ssh.splitlines()))
    swap = command(["swapon", "--show=NAME", "--noheadings"])
    if swap is not None:
        results.record(CHECKS[5], swap == "")
    driver = command(["docker", "info", "--format", "{{.LoggingDriver}}"])
    daemon = Path("/etc/docker/daemon.json")
    if driver is not None and daemon.is_file():
        options = json.loads(daemon.read_text()).get("log-opts", {})
        results.record(CHECKS[6], driver == "json-file" and options.get("max-size") == "10m" and options.get("max-file") == "3")

    receipt, site_path = ROOT / "state/current.json", Path("/etc/uninet/deployment.json")
    if (ROOT / "state/pending.json").exists() or not (receipt.is_file() and site_path.is_file()):
        return
    site = settings(json.loads(site_path.read_text()))
    recorded = json.loads(receipt.read_text())
    manifest = release(recorded, site["repository"])
    docker_socket = Path("/var/run/docker.sock").stat()
    if not stat.S_ISSOCK(docker_socket.st_mode) or docker_socket.st_gid == 0:
        return
    env = {key: value for key, value in os.environ.items()
           if not key.startswith(("COMPOSE_", "DOCKER_")) and key != "UNINET_SECRET_DIR"}
    env.update({"COMPOSE_DISABLE_ENV_FILE": "1", "SERVER_NAME": site["hostname"],
           "CORS_ORIGIN": "https://" + site["hostname"], "DOCKER_GID": str(docker_socket.st_gid),
           **{name.upper() + "_IMAGE": item["reference"] for name, item in manifest["images"].items()}}
    )
    compose = ["docker", "compose", "--project-name", "uninet", "--project-directory", str(ROOT),
               "--env-file", "/dev/null",
               *(arg for file in COMPOSE_FILES for arg in ("-f", str(ROOT / file)))]
    model = command([*compose, "config", "--no-env-resolution", "--format", "json"], env)
    if model is None:
        return
    config = json.loads(model)
    checks, volumes = compose_controls(config, manifest["images"], omitted_create_host_path=compose_bind_default(env))
    results.record(CHECKS[15], all(checks.values()))
    names = tuple(config["services"])
    runtime = {}
    for name in names:
        ident = command([*compose, "ps", "-q", name], env)
        if not ident:
            continue
        pattern = ('{"user":{{json .Config.User}},"privileged":{{json .HostConfig.Privileged}},'
                   '"cap_add":{{json .HostConfig.CapAdd}},"cap_drop":{{json .HostConfig.CapDrop}},'
                   '"security_opt":{{json .HostConfig.SecurityOpt}},"networks":{{json .NetworkSettings.Networks}},'
                   '"ports":{{json .HostConfig.PortBindings}},"mounts":{{json .Mounts}},"image":{{json .Image}},'
                   '"reference":{{json .Config.Image}},"running":{{json .State.Running}}}')
        details = command(["docker", "inspect", "--format", pattern, ident])
        if details:
            runtime[name] = json.loads(details)
    if all(name in runtime for name in APP):
        results.record(CHECKS[7], all(non_root(runtime[name]["user"]) for name in APP))
        # Docker returns null for unset cap_add or security_opt.
        normalized = lambda svc: {key: (value or []) if key in ("cap_add", "cap_drop", "security_opt") else value
                                  for key, value in svc.items()}
        results.record(CHECKS[8], checks[CHECKS[8]] and all(restricted(normalized(runtime[name])) for name in APP))
    if len(runtime) == len(names):
        matching = all(set(runtime[name]["networks"]) ==
                       {config["networks"][key]["name"] for key in config["services"][name].get("networks", {})}
                       for name in names)
        private_keys = {"data", "vault", "monitoring-docker"}
        private = all(command(["docker", "network", "inspect", "--format", "{{.Internal}}",
                               config["networks"][key]["name"]]) == "true" for key in private_keys)
        ports = [(name, target, entry["HostIp"], entry["HostPort"]) for name, svc in runtime.items()
                 for target, bindings in (svc["ports"] or {}).items() for entry in (bindings or [])]
        results.record(CHECKS[9], checks[CHECKS[9]] and matching and ports == [("waf", "8443/tcp", "127.0.0.1", "443")])
        results.record(CHECKS[10], checks[CHECKS[10]] and matching and private and
                       not runtime["mongo"]["ports"] and not runtime["vault"]["ports"])
        try:
            check_volume_identity(recorded.get("persistent_volumes", {}), volumes)
        except ValueError:
            results.record(CHECKS[16], False)
        else:
            results.record(CHECKS[16], all(any(
                mount.get("Type") == "volume" and mount.get("Destination") == target and mount.get("Name") == volumes[key]
                for mount in runtime[service]["mounts"]) for key, (service, target) in PERSISTENT_MOUNTS.items()))
    health = command([*compose, "exec", "-T", "vault", "vault", "status", "-format=json"], env)
    if health is not None:
        status = json.loads(health)
        results.record(CHECKS[11], status.get("initialized") is True and status.get("sealed") is False and
                       status.get("storage_type") == "raft")
    elif "vault" in runtime:
        results.record(CHECKS[11], False)

    host = site["hostname"]
    code = command(["curl", "--disable", "--proto", "=https", "--noproxy", "*", "--silent", "--max-time", "10",
                    "--resolve", host + ":443:127.0.0.1", "--output", "/dev/null",
                    "--write-out", "%{http_code}", "https://" + host + site["health_path"]])
    results.record(CHECKS[12], bool(code and re.fullmatch(r"[1-5][0-9]{2}", code)))
    api_ready = command([*compose, "exec", "-T", "api", "node", "-e",
                         "fetch('http://127.0.0.1:5001/readyz').then(r => process.exit(r.ok ? 0 : 1))"
                         ".catch(() => process.exit(1))"], env)
    results.record(CHECKS[13], bool(code and re.fullmatch(r"2[0-9]{2}", code)) and api_ready is not None)
    if all(service in runtime for service in APP_SERVICES.values()):
        results.record(CHECKS[14], all(
            runtime[service]["running"] and runtime[service]["reference"] == manifest["images"][name]["reference"] and
            runtime[service]["image"] == command(
                ["docker", "image", "inspect", "--format", "{{.Id}}", manifest["images"][name]["reference"]])
            for name, service in APP_SERVICES.items()))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("mode", nargs="?", choices=("local", "cloud", "host"), default="local")
    parser.add_argument("--project", default=os.environ.get("GCP_PROJECT"))
    parser.add_argument("--zone", default=os.environ.get("GCP_ZONE"))
    parser.add_argument("--vm", default=os.environ.get("GCP_VM", "uninet-portal"))
    args = parser.parse_args()
    output = Results()
    try:
        if args.mode == "cloud":
            cloud_report(args, output)
        elif args.mode == "host":
            host_report(output)
    except (OSError, TypeError, AttributeError, ValueError, KeyError):
        print("Verification input could not be read. Unverified controls are blocked.")
    if args.mode == "local":
        print("Local mode did not contact GCP, Docker or a deployment host.")
    return output.finish()


if __name__ == "__main__":
    raise SystemExit(main())
