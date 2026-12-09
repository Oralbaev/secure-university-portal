"""Exercise Bash provisioning against an isolated fake CLI only."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


@unittest.skipUnless(os.environ.get("UNINET_TEST_BASH"), "Set the local Bash path for the fake CLI test.")
class ProvisionTests(unittest.TestCase):
    def test_plan_repeat_apply_nat_errors_and_owned_resource_drift(self):
        root = Path(__file__).resolve().parents[2]
        vm, project = "uninet-fixture", "synthetic-local"
        owner = f"uninet-devsecops:{project}:{vm}"
        network, subnet = vm + "-vpc", vm + "-subnet"
        account = vm + "-runtime@" + project + ".iam.gserviceaccount.com"
        rule = {"description": owner, "network": network, "direction": "INGRESS", "targetTags": [vm]}
        fixtures = {
            network: {"description": owner, "autoCreateSubnetworks": False, "routingConfig": {"routingMode": "REGIONAL"}},
            subnet: {"description": owner, "ipCidrRange": "10.90.0.0/24", "network": network},
            vm + "-router": {"description": owner, "network": network},
            vm + "-nat": {"name": vm + "-nat", "natIpAllocateOption": "AUTO_ONLY",
                          "sourceSubnetworkIpRangesToNat": "ALL_SUBNETWORKS_ALL_IP_RANGES"},
            vm + "-iap-ssh": dict(rule, name=vm + "-iap-ssh", priority=900, sourceRanges=["35.235.240.0/20"],
                                 allowed=[{"IPProtocol": "tcp", "ports": ["22"]}]),
            vm + "-deny-ingress": dict(rule, name=vm + "-deny-ingress", priority=1000, sourceRanges=["0.0.0.0/0"],
                                      denied=[{"IPProtocol": "all"}]),
            account: {"description": owner, "email": account},
            vm: {"description": owner, "machineType": "e2-standard-2",
                 "networkInterfaces": [{"network": network, "subnetwork": subnet}], "tags": {"items": [vm]},
                 "serviceAccounts": [{"email": account}], "disks": [{"boot": True, "autoDelete": False, "diskSizeGb": "30"}],
                 "metadata": {"items": [{"key": "enable-oslogin", "value": "TRUE"},
                                        {"key": "block-project-ssh-keys", "value": "TRUE"}]},
                 "shieldedInstanceConfig": {"enableSecureBoot": True, "enableVtpm": True,
                                            "enableIntegrityMonitoring": True}},
        }
        with tempfile.TemporaryDirectory(prefix="uninet-gcp-mock-") as name:
            tmp = Path(name)
            shell = os.environ["UNINET_TEST_BASH"]
            shim = tmp / "python3"
            shim.write_text('#!/bin/bash\nexec "$MOCK_PYTHON" "$@"\n', encoding="utf-8", newline="\n")
            shim.chmod(0o755)
            fake = tmp / "gcloud"
            fake.write_text('#!/bin/bash\nexec "$MOCK_PYTHON" "$MOCK_GCLOUD" "$@"\n',
                            encoding="utf-8", newline="\n")
            fake.chmod(0o755)
            payload, trace, state = (tmp / file for file in ("fixtures.json", "trace.log", "state.json"))
            payload.write_text(json.dumps(fixtures))
            mock = tmp / "mock.py"
            mock.write_text(
                """import json, os, sys
from pathlib import Path
a = sys.argv[1:]
data = json.loads(Path(os.environ["MOCK_FIXTURES"]).read_text())
state = Path(os.environ["MOCK_STATE"])
seen = json.loads(state.read_text()) if state.exists() else []
verb = next(v for v in ("create","describe","list") if v in a)
with open(os.environ["MOCK_TRACE"], "a") as f: print(verb, file=f)
if verb == "list":
    print(json.dumps([data[k] for k in seen if k.endswith(("-iap-ssh", "-deny-ingress"))]))
    sys.exit(0)
key = a[a.index(verb) + 1]
if key.endswith("-runtime"): key += "@synthetic-local.iam.gserviceaccount.com"
if verb == "create":
    assert key in data and key not in seen
    if key.endswith("-deny-ingress"):
        assert "--action=DENY" in a and "--rules=all" in a
        assert not any(arg.startswith("--deny=") for arg in a)
    state.write_text(json.dumps(seen + [key]))
elif key in seen:
    print(json.dumps(data[key]))
elif key.endswith("-nat"):
    message = os.environ.get("MOCK_NAT_ERROR", f"NAT `{key}` not found")
    print(f"ERROR: (gcloud.compute.routers.nats.describe) {message}", file=sys.stderr)
    sys.exit(1)
else:
    print("NOT_FOUND", file=sys.stderr)
    sys.exit(1)
"""
            )
            env = {**os.environ, "PATH": str(tmp) + os.pathsep + os.environ["PATH"],
                   "MOCK_PYTHON": Path(sys.executable).as_posix(), "MOCK_GCLOUD": mock.as_posix(),
                   "MOCK_FIXTURES": payload.as_posix(), "MOCK_TRACE": trace.as_posix(), "MOCK_STATE": state.as_posix(),
                   "GCLOUD_BIN": fake.as_posix(), "GCP_PROJECT": project, "GCP_REGION": "us-central1",
                   "GCP_ZONE": "us-central1-a", "GCP_VM": vm}
            command = [shell, "infrastructure/gcp/provision.sh"]

            def run(mode, **overrides):
                return subprocess.run([*command, mode], cwd=root, env={**env, **overrides},
                                      text=True, capture_output=True)

            plan = run("--plan")
            self.assertEqual(plan.returncode, 0, plan.stderr)
            self.assertFalse(trace.exists())
            first = run("--apply")
            self.assertEqual(first.returncode, 0, first.stderr)
            self.assertEqual(trace.read_text().splitlines().count("create"), 8)
            second = run("--apply")
            self.assertEqual(second.returncode, 0, second.stderr)
            self.assertEqual(trace.read_text().splitlines().count("create"), 8)
            provisioned = state.read_text()
            nat = vm + "-nat"
            without_nat = json.dumps([resource for resource in json.loads(provisioned) if resource != nat])
            for message in (
                "PERMISSION_DENIED: compute.routers.get denied or resource NOT_FOUND",
                "UNAUTHENTICATED: active account does not exist",
                "ConnectionError: DNS hostname was not found",
                "NAT `unrelated-nat` not found",
            ):
                with self.subTest(nat_error=message):
                    state.write_text(without_nat)
                    failed = run("--apply", MOCK_NAT_ERROR=message)
                    self.assertEqual(failed.returncode, 1, failed.stderr)
                    self.assertIn("Unable to inspect resource safely: nat", failed.stderr)
                    self.assertEqual(trace.read_text().splitlines().count("create"), 8)
            state.write_text(provisioned)
            fixtures[network]["description"] = "unrelated"
            payload.write_text(json.dumps(fixtures))
            third = run("--apply")
            self.assertNotEqual(third.returncode, 0)
            self.assertIn("does not match the required owner", third.stderr)
            self.assertEqual(trace.read_text().splitlines().count("create"), 8)


if __name__ == "__main__":
    unittest.main()
