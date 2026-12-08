"""Report deployment controls without fetching secrets or changing state."""
import argparse
import json
import os
from pathlib import Path
import re
import subprocess

from cloud import validate, vm_checks
from deployment import APP, compose_controls, non_root, release, restricted, settings

ROOT = Path("/opt/uninet")
CHECKS = (
    "GCP firewall restrictions", "Private Shielded VM and retained boot disk", "OS Login",
    "Dedicated least-privilege VM service account", "SSH login restrictions", "Host swap disabled",
    "Docker log rotation configuration", "Non-root application containers", "Container privilege restrictions",
    "Network segmentation", "Internal-only database and Vault", "Vault health",
    "Valid HTTPS", "Application health", "Deployed image identity",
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
    if not (receipt.is_file() and site_path.is_file()):
        return
    site = settings(json.loads(site_path.read_text()))
    manifest = release(json.loads(receipt.read_text()), site["repository"])
    env = {**os.environ, "COMPOSE_DISABLE_ENV_FILE": "1",
           **{name.upper() + "_IMAGE": item["reference"] for name, item in manifest["images"].items()}}
    compose = ["docker", "compose", "--project-name", "uninet", "--project-directory", str(ROOT),
               "--env-file", "/dev/null", "-f", str(ROOT / "compose.yml"), "-f", str(ROOT / "docker-compose.vault.yml")]
    model = command([*compose, "config", "--no-env-resolution", "--format", "json"], env)
    if model is None:
        return
    config = json.loads(model)
    checks, _ = compose_controls(config, manifest["images"])
    names = tuple(config["services"])
    runtime = {}
    for name in names:
        ident = command([*compose, "ps", "-q", name], env)
        if not ident:
            continue
        pattern = ('{"user":{{json .Config.User}},"privileged":{{json .HostConfig.Privileged}},'
                   '"cap_add":{{json .HostConfig.CapAdd}},"cap_drop":{{json .HostConfig.CapDrop}},'
                   '"security_opt":{{json .HostConfig.SecurityOpt}},"networks":{{json .NetworkSettings.Networks}},'
                   '"ports":{{json .HostConfig.PortBindings}},"image":{{json .Image}},'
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
        private_keys = {key for name in ("mongo", "vault") for key in config["services"][name].get("networks", {})}
        private = all(command(["docker", "network", "inspect", "--format", "{{.Internal}}",
                               config["networks"][key]["name"]]) == "true" for key in private_keys)
        ports = [(name, entry["HostIp"], entry["HostPort"]) for name, svc in runtime.items()
                 for bindings in (svc["ports"] or {}).values() for entry in (bindings or [])]
        results.record(CHECKS[9], checks[CHECKS[9]] and matching and ports == [("proxy", "127.0.0.1", "443")])
        results.record(CHECKS[10], checks[CHECKS[10]] and matching and private and
                       not runtime["mongo"]["ports"] and not runtime["vault"]["ports"])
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
    results.record(CHECKS[13], bool(code and re.fullmatch(r"2[0-9]{2}", code)))
    if all(name in runtime for name in manifest["images"]):
        results.record(CHECKS[14], all(
            runtime[name]["running"] and runtime[name]["reference"] == item["reference"] and
            runtime[name]["image"] == command(["docker", "image", "inspect", "--format", "{{.Id}}", item["reference"]])
            for name, item in manifest["images"].items()))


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
