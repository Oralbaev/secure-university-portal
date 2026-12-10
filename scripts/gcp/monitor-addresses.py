#!/usr/bin/python3
"""Return only approved private monitoring addresses."""
from ipaddress import IPv4Address, IPv4Network
import json
import subprocess
import sys

SERVICES = ("grafana", "prometheus", "alertmanager")
PRIVATE = tuple(IPv4Network(net) for net in ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16"))
FORMAT = ('{{json (index .Config.Labels "com.docker.compose.project")}} '
          '{{json (index .Config.Labels "com.docker.compose.service")}} '
          '{{json (index .NetworkSettings.Networks "uninet_monitoring").IPAddress}} '
          '{{json .State.Health.Status}}')


def addresses(run=subprocess.run):
    result = {}
    for service in SERVICES:
        inspection = run(["/usr/bin/docker", "--host", "unix:///var/run/docker.sock", "inspect", "--type=container",
                          "--format", FORMAT, f"uninet-{service}-1"], capture_output=True, text=True,
                         timeout=8, check=True)
        project, label, address, health = map(json.loads, inspection.stdout.split())
        if project != "uninet" or label != service or health != "healthy" or not any(
                IPv4Address(address) in subnet for subnet in PRIVATE):
            raise ValueError("Unexpected monitoring container identity, health or address.")
        result[service] = address
    return result


if __name__ == "__main__":
    try:
        if len(sys.argv) != 1:
            raise ValueError("The address helper accepts no arguments.")
        print(json.dumps(addresses()))
    except (OSError, ValueError, subprocess.SubprocessError):
        sys.exit("Approved monitoring addresses are unavailable.")
