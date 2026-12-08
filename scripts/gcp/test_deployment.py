import copy
from pathlib import Path
import subprocess
import sys
import unittest

from cloud import validate
from deployment import compose_controls, release

REPO = "example/portal"
COMMIT = "a" * 40
DIGEST = "sha256:" + "b" * 64


def candidate():
    return {"commit": COMMIT, "validation": "passed", "images": {
        name: {"reference": f"ghcr.io/{REPO}/{name}@{DIGEST}",
               "tag": f"ghcr.io/{REPO}/{name}:{COMMIT}", "imageId": DIGEST, "configDigest": DIGEST}
        for name in ("backend", "frontend")
    }}


def compose_fixture():
    volumes = {key: {"name": "uninet_" + key} for key in ("mongo-data", "vault-data", "rendered")}
    volumes["rendered"]["driver_opts"] = {"type": "tmpfs"}
    mount = lambda source, target, read_only=False: {"type": "volume", "source": source,
                                                      "target": target, "read_only": read_only}
    app = {"user": "1000:1000", "cap_drop": ["ALL"], "security_opt": ["no-new-privileges:true"]}
    return {"volumes": volumes, "networks": {"edge": {}, "db": {"internal": True}, "vault": {"internal": True}},
            "services": {
                "proxy": dict(app, networks={"edge": {}}, ports=[
                    {"published": "443", "target": 8443, "host_ip": "127.0.0.1", "protocol": "tcp"}]),
                "frontend": dict(app, networks={"edge": {}}, image=candidate()["images"]["frontend"]["reference"]),
                "backend": dict(app, networks={"edge": {}, "db": {}}, environment={"SECRETS_PROVIDER": "vault"},
                                image=candidate()["images"]["backend"]["reference"],
                                volumes=[mount("rendered", "/run/vault", True)]),
                "mongo": {"networks": {"db": {}}, "volumes": [mount("mongo-data", "/data/db")]},
                "vault": {"networks": {"vault": {}}, "volumes": [mount("vault-data", "/vault/data")]},
                "vault-agent": {"networks": {"vault": {}}, "volumes": [mount("rendered", "/run/vault")]},
            }}


class DeploymentTests(unittest.TestCase):
    def test_manifest_rejects_failed_validation_mutable_and_alternate_refs(self):
        self.assertEqual(release(candidate(), REPO), candidate())
        data = candidate()
        data["validation"] = "skipped"
        with self.assertRaises(ValueError):
            release(data, REPO)
        for ref in ("ghcr.io/example/portal/backend:latest", f"ghcr.io/other/repo/backend@{DIGEST}"):
            data = candidate()
            data["images"]["backend"]["reference"] = ref
            with self.assertRaises(ValueError):
                release(data, REPO)

    def test_compose_requires_authorized_images_private_networks_and_named_volumes(self):
        config = compose_fixture()
        results, volumes = compose_controls(config, candidate()["images"])
        self.assertTrue(all(results.values()), results)
        self.assertEqual(volumes, {"mongo": "uninet_mongo-data", "vault": "uninet_vault-data"})
        cases = [
            ("proxy", "ports", [{"host_ip": "0.0.0.0", "published": 443}], "HTTPS proxy is the only published port"),
            ("mongo", "networks", {"edge": {}}, "Internal-only database and Vault"),
            ("frontend", "user", "0:0", "Non-root application containers"),
            ("backend", "privileged", True, "Container privilege restrictions"),
            ("backend", "image", "example/backend:latest", "Verified Compose image references"),
            ("vault", "volumes", [], "Named persistent MongoDB and Raft volumes"),
            ("backend", "environment", {"SECRETS_PROVIDER": "vault", "SECRET_KEY": "synthetic"}, "Vault runtime secret file delivery"),
        ]
        for name, field, value, control in cases:
            with self.subTest(control=control):
                changed = copy.deepcopy(config)
                changed["services"][name][field] = value
                self.assertFalse(compose_controls(changed, candidate()["images"])[0][control])

    def test_firewall_rejects_broad_ingress_and_unrelated_resources(self):
        vm = "uninet-portal"
        owner = "uninet-devsecops:demo-project:" + vm
        vpc = vm + "-vpc"
        base = {"description": owner, "network": "projects/demo-project/global/networks/" + vpc,
                "direction": "INGRESS", "targetTags": [vm]}
        iap = dict(base, name=vm + "-iap-ssh", priority=900, sourceRanges=["35.235.240.0/20"],
                   allowed=[{"IPProtocol": "tcp", "ports": ["22"]}])
        deny = dict(base, name=vm + "-deny-ingress", priority=1000, sourceRanges=["0.0.0.0/0"],
                    denied=[{"IPProtocol": "all"}])
        params = (owner, vm, vpc, vm + "-subnet", "", "", "", "")
        self.assertTrue(validate("firewall", [iap, deny], *params))
        self.assertFalse(validate("firewall", [dict(iap, sourceRanges=["0.0.0.0/0"]), deny], *params))
        self.assertFalse(validate("firewall", [iap, deny, dict(iap, name="unrelated")], *params))
        self.assertFalse(validate("network", {"description": "unrelated"}, *params))

    def test_local_verifier_never_claims_runtime_pass(self):
        verifier = Path(__file__).with_name("verify-security.py")
        run = subprocess.run([sys.executable, "-B", str(verifier), "local"], capture_output=True, text=True)
        self.assertEqual(run.returncode, 2)
        self.assertIn("BLOCKED  Valid HTTPS", run.stdout)
        self.assertNotIn("PASS  ", run.stdout)


if __name__ == "__main__":
    unittest.main()
