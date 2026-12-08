#!/usr/bin/env bash
set -euo pipefail

case ${1:---plan} in
  --plan)
    printf '%s\n' 'PLAN ONLY: Ubuntu 24.04 security updates and Docker installation.' \
      'OS Login compatible SSH, UFW IAP-only ingress, Docker log rotation and disabled swap.' \
      'Create root-owned deployment configuration and state directories.'
    exit 0 ;;
  --apply) ;;
  *) echo 'Usage: harden.sh [--plan|--apply]' >&2; exit 2 ;;
esac
[[ $# -eq 1 && $EUID -eq 0 ]] || { echo 'Apply requires root.' >&2; exit 2; }
# shellcheck source=/dev/null
source /etc/os-release
[[ $ID == ubuntu && $VERSION_ID == 24.04 ]] || { echo 'Run on Ubuntu 24.04 LTS.' >&2; exit 2; }

export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get upgrade -y
apt-get install -y ca-certificates curl gnupg ufw unattended-upgrades
systemctl enable --now unattended-upgrades
install -d -m 0755 /etc/apt/keyrings
key=$(mktemp)
trap 'rm -f -- "$key"' EXIT
curl --proto '=https' --tlsv1.2 --fail --silent --show-error https://download.docker.com/linux/ubuntu/gpg -o "$key"
fingerprint=$(gpg --batch --show-keys --with-colons "$key" | awk -F: '$1 == "fpr" && !seen++ {print $10}')
[[ $fingerprint == 9DC858229FC7DD38854AE2D88D81803C0EBFCD88 ]] || { echo 'Unexpected Docker APT key.' >&2; exit 1; }
install -m 0644 "$key" /etc/apt/keyrings/docker.asc
printf 'deb [arch=%s signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu noble stable\n' \
  "$(dpkg --print-architecture)" > /etc/apt/sources.list.d/uninet-docker.list
apt-get update
apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin

install -d -m 0750 -o root -g root /opt/uninet /opt/uninet/state /etc/uninet
install -d -m 0755 /etc/docker /etc/ssh/sshd_config.d
python3 - <<'PY'
import json
from pathlib import Path
import subprocess
import tempfile

path = Path('/etc/docker/daemon.json')
current = json.loads(path.read_text()) if path.exists() else {}
desired = dict(current, **{'log-driver': 'json-file'})
desired['log-opts'] = dict(current.get('log-opts', {}), **{'max-size': '10m', 'max-file': '3'})
if current != desired:
    if subprocess.check_output(['docker', 'ps', '-q'], text=True).strip():
        raise SystemExit('Docker config needs maintenance. Drain workloads before applying log rotation.')
    with tempfile.NamedTemporaryFile(mode='w', dir=path.parent, delete=False) as temporary:
        json.dump(desired, temporary, indent=2)
        draft = Path(temporary.name)
    try:
        subprocess.run(['dockerd', '--validate', '--config-file', draft], check=True)
        draft.chmod(0o644)
        draft.replace(path)
    finally:
        draft.unlink(missing_ok=True)
    subprocess.run(['systemctl', 'restart', 'docker'], check=True)
PY
systemctl enable --now docker
docker compose version

python3 - <<'PY'
from pathlib import Path
import subprocess

path = Path('/etc/ssh/sshd_config.d/00-uninet-hardening.conf')
before = path.read_bytes() if path.exists() else None
path.write_text('PermitRootLogin no\nPasswordAuthentication no\nKbdInteractiveAuthentication no\n')
path.chmod(0o644)
try:
    subprocess.run(['/usr/sbin/sshd', '-t'], check=True)
except subprocess.CalledProcessError:
    if before is None:
        path.unlink()
    else:
        path.write_bytes(before)
    raise
PY
systemctl reload ssh

ufw default deny incoming
ufw default allow outgoing
ufw allow from 35.235.240.0/20 to any port 22 proto tcp comment 'Google IAP SSH'
ufw --force enable

swapoff -a
python3 - <<'PY'
from pathlib import Path
path = Path('/etc/fstab')
rows = path.read_text().splitlines(keepends=True)
updated = []
for row in rows:
    columns = row.split()
    if len(columns) > 2 and not row.lstrip().startswith('#') and columns[2] == 'swap':
        row = '# Disabled for Vault: ' + row
    updated.append(row)
if rows != updated:
    path.write_text(''.join(updated))
PY
if [[ -n $(swapon --show=NAME --noheadings) ]]; then
  echo 'Swap is still active.' >&2
  exit 1
fi
echo 'Host hardening applied. Run security verification before deployment.'
