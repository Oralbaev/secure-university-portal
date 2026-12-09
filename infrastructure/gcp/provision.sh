#!/usr/bin/env bash
set -euo pipefail

mode=${1:---plan}
if [[ $# -gt 1 || ! $mode =~ ^--(plan|apply|deployment-iam)$ ]]; then
  echo 'Usage: bash infrastructure/gcp/provision.sh [--plan|--apply|--deployment-iam]' >&2
  exit 2
fi
project=${GCP_PROJECT:?Set GCP_PROJECT}
region=${GCP_REGION:?Set GCP_REGION}
zone=${GCP_ZONE:?Set GCP_ZONE}
vm=${GCP_VM:-uninet-portal}
machine=${GCP_MACHINE_TYPE:-e2-standard-2}
disk=${GCP_DISK_GB:-30}
cidr=${GCP_SUBNET_CIDR:-10.90.0.0/24}
if [[ ! $project =~ ^[a-z][a-z0-9-]{4,28}[a-z0-9]$ || ! $region =~ ^[a-z]+(-[a-z0-9]+)+[0-9]$ ||
      ! $zone =~ ^${region}-[a-z]$ || ! $vm =~ ^[a-z][a-z0-9-]{2,38}[a-z0-9]$ ||
      ! $machine =~ ^[a-z][a-z0-9-]+$ || ! $disk =~ ^[1-9][0-9]{1,3}$ || $disk -lt 20 ]]; then
  echo 'Invalid deployment configuration.' >&2
  exit 2
fi
python3 - "$cidr" <<'PY'
from ipaddress import IPv4Network
import sys
try:
    net = IPv4Network(sys.argv[1])
    allowed = any(net.subnet_of(IPv4Network(s)) for s in ('10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16'))
except ValueError:
    allowed = False
if not allowed:
    sys.exit("Subnet must use an RFC1918 range.")
PY

root=$(cd "$(dirname "$0")/../.." && pwd)
if [[ $mode == --deployment-iam ]]; then
  exec python3 "$root/scripts/gcp/guest-iam.py" "$project" "$zone" "$vm"
fi
owner="uninet-devsecops:$project:$vm"
vpc="$vm-vpc"
subnet="$vm-subnet"
router="$vm-router"
nat="$vm-nat"
account="${vm:0:20}-runtime"
email="$account@$project.iam.gserviceaccount.com"
cloud=("${GCLOUD_BIN:-gcloud}" --quiet "--project=$project")
startup="$root/infrastructure/hardening/harden.sh"
if [[ $mode == --apply ]]; then
  command -v "${cloud[0]}" >/dev/null
  startup=$(mktemp)
  trap 'rm -f -- "$startup"' EXIT
  { printf '#!/usr/bin/env bash\nset -- --apply\n'; tail -n +2 "$root/infrastructure/hardening/harden.sh"; } > "$startup"
else
  echo 'PLAN ONLY: no gcloud calls. Review VM, disk and Cloud NAT costs before using --apply.'
  echo 'On apply the startup metadata wraps harden.sh with --apply.'
fi

ensure() {
  local kind=$1 output
  shift
  local -a describe=()
  while [[ $1 != -- ]]; do describe+=("$1"); shift; done
  shift
  if [[ $mode == --plan ]]; then
    printf 'If absent:'
    printf ' %q' "${cloud[@]}" "$@"
    printf '\n'
  elif output=$("${cloud[@]}" "${describe[@]}" --format=json 2>&1); then
    python3 "$root/scripts/gcp/cloud.py" "$kind" "$owner" "$vm" "$vpc" "$subnet" "$cidr" "$machine" "$disk" "$email" <<< "$output"
    printf 'Verified existing %s.\n' "$kind"
  elif [[ $kind == nat && $output == "ERROR: (gcloud.compute.routers.nats.describe) NAT \`$nat\` not found" ]] ||
       [[ $kind != nat && ( $output == *'was not found'* || $output == *'does not exist'* || $output == *'NOT_FOUND'* ) ]]; then
    "${cloud[@]}" "$@"
    output=$("${cloud[@]}" "${describe[@]}" --format=json)
    python3 "$root/scripts/gcp/cloud.py" "$kind" "$owner" "$vm" "$vpc" "$subnet" "$cidr" "$machine" "$disk" "$email" <<< "$output"
  else
    printf 'Unable to inspect resource safely: %s\n' "$kind" >&2
    exit 1
  fi
}

ensure network compute networks describe "$vpc" -- \
  compute networks create "$vpc" --subnet-mode=custom --bgp-routing-mode=regional "--description=$owner"
ensure subnet compute networks subnets describe "$subnet" "--region=$region" -- \
  compute networks subnets create "$subnet" "--region=$region" "--network=$vpc" "--range=$cidr" "--description=$owner"
ensure router compute routers describe "$router" "--region=$region" -- \
  compute routers create "$router" "--region=$region" "--network=$vpc" "--description=$owner"
ensure nat compute routers nats describe "$nat" "--router=$router" "--region=$region" -- \
  compute routers nats create "$nat" "--router=$router" "--region=$region" --auto-allocate-nat-external-ips --nat-all-subnet-ip-ranges

ensure iap compute firewall-rules describe "$vm-iap-ssh" -- \
  compute firewall-rules create "$vm-iap-ssh" "--network=$vpc" --direction=INGRESS --priority=900 --allow=tcp:22 \
    --source-ranges=35.235.240.0/20 "--target-tags=$vm" "--description=$owner"
ensure deny compute firewall-rules describe "$vm-deny-ingress" -- \
  compute firewall-rules create "$vm-deny-ingress" "--network=$vpc" --direction=INGRESS --priority=1000 --action=DENY --rules=all \
    --source-ranges=0.0.0.0/0 "--target-tags=$vm" "--description=$owner"
if [[ $mode == --apply ]]; then
  rules=$("${cloud[@]}" compute firewall-rules list "--filter=network:$vpc" --format=json)
  python3 "$root/scripts/gcp/cloud.py" firewall "$owner" "$vm" "$vpc" "$subnet" "$cidr" "$machine" "$disk" "$email" <<< "$rules"
fi
ensure account iam service-accounts describe "$email" -- \
  iam service-accounts create "$account" --display-name='University Portal VM runtime' "--description=$owner"

ensure vm compute instances describe "$vm" "--zone=$zone" -- \
  compute instances create "$vm" "--zone=$zone" "--machine-type=$machine" "--subnet=$subnet" --no-address \
    --image-family=ubuntu-2404-lts-amd64 --image-project=ubuntu-os-cloud "--boot-disk-size=${disk}GB" \
    --boot-disk-type=pd-balanced --no-boot-disk-auto-delete "--service-account=$email" --no-scopes \
    --shielded-secure-boot --shielded-vtpm --shielded-integrity-monitoring "--tags=$vm" "--description=$owner" \
    --metadata=enable-oslogin=TRUE,block-project-ssh-keys=TRUE,enable-guest-attributes=TRUE,serial-port-enable=FALSE \
    "--metadata-from-file=startup-script=$startup"
echo 'Public ingress stays disabled. Configure instance-scoped OS Login and IAP IAM before access.'
