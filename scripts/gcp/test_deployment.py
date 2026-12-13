import copy
import json
import os
from pathlib import Path
import subprocess
import sys
import unittest
from unittest.mock import patch

from cloud import validate
from deployment import (COMPOSE_FILES, PERSISTENT_MOUNTS, check_volume_identity, compose_bind_default,
                        compose_controls, read_only_bind_without_creation, release)

REPO = "example/portal"
COMMIT = "a" * 40
DIGEST = "sha256:" + "b" * 64


def candidate():
    return {"commit": COMMIT, "validation": "passed", "images": {
        name: {"reference": f"ghcr.io/{REPO}/{name}@{DIGEST}",
               "tag": f"ghcr.io/{REPO}/{name}:{COMMIT}", "imageId": DIGEST, "configDigest": DIGEST}
        for name in ("backend", "frontend")
    }}


def render_contract(override=None):
    root = Path(__file__).resolve().parents[2]
    env = {key: value for key, value in os.environ.items() if not key.startswith("COMPOSE_")}
    env.update(COMPOSE_DISABLE_ENV_FILE="1", DOCKER_GID="984", SERVER_NAME="example.test")
    for name, item in candidate()["images"].items():
        env[name.upper() + "_IMAGE"] = item["reference"]
    command = ["docker", "compose", "-p", "uninet", *(arg for file in COMPOSE_FILES for arg in ("-f", file))]
    if override is not None:
        command.extend(("-f", "-"))
    command.extend(("config", "--no-env-resolution", "--format", "json"))
    return json.loads(subprocess.run(command, cwd=root, env=env, input=override, capture_output=True,
                                     text=True, check=True).stdout)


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

    def test_publisher_ids_and_oci_config_are_independent_in_old_and_new_receipts(self):
        manifest = candidate()
        manifest["images"]["backend"]["imageId"] = "sha256:" + "c" * 64
        receipt = dict(manifest, persistent_volumes={"mongo": "data", "vault": "raft"})
        self.assertEqual(release(receipt, REPO), manifest)
        for field in ("imageId", "configDigest"):
            invalid = copy.deepcopy(receipt)
            invalid["images"]["backend"][field] = "sha256:invalid"
            with self.assertRaises(ValueError):
                release(invalid, REPO)

    @unittest.skipUnless(os.environ.get("UNINET_TEST_COMPOSE"), "Set UNINET_TEST_COMPOSE=1 to render Compose locally.")
    def test_compose_requires_authorized_images_private_networks_and_named_volumes(self):
        config = render_contract()
        default = compose_bind_default()
        results, volumes = compose_controls(config, candidate()["images"], omitted_create_host_path=default)
        self.assertTrue(all(results.values()), results)
        self.assertEqual(volumes["mongo"], "uninet_mongo-data")
        self.assertEqual(volumes["vault"], "uninet_vault-data")
        self.assertEqual(volumes["uploads"], "uninet_uploads")
        cases = [
            ("waf", "ports", [{"host_ip": "0.0.0.0", "published": 443, "target": 8443}], "HTTPS WAF is the only published port"),
            ("grafana", "ports", [{"host_ip": "127.0.0.1", "published": 3000}], "HTTPS WAF is the only published port"),
            ("mongo", "networks", {"edge": {}}, "Internal-only database and Vault"),
            ("mongo", "command", ["mongod", "--noauth"], "Authenticated MongoDB"),
            ("web", "user", "0:0", "Non-root application containers"),
            ("api", "privileged", True, "Container privilege restrictions"),
            ("api", "image", "example/backend:latest", "Verified Compose image references"),
            ("api", "build", {"context": "."}, "Container privilege restrictions"),
            ("api", "pid", "host", "Container privilege restrictions"),
            ("api", "volumes", [{"type": "bind", "source": "/var/run/docker.sock",
                                 "target": "/var/run/docker.sock", "read_only": True}], "Container privilege restrictions"),
            ("api", "volumes", [{"type": "bind", "source": "/var/run",
                                 "target": "/host-run", "read_only": True}], "Container privilege restrictions"),
            ("cadvisor", "volumes", [], "Container privilege restrictions"),
            ("docker-socket-proxy", "group_add", ["0"], "Container privilege restrictions"),
            ("docker-socket-proxy", "environment", {"POST": "1"}, "Restricted Docker socket proxy"),
            ("vault", "volumes", [], "Named persistent volumes"),
            ("waf", "volumes", [], "Read-only WAF TLS files"),
            ("api", "environment", {**config["services"]["api"]["environment"], "SECRET_KEY": "synthetic"},
             "Vault runtime secret file delivery"),
        ]
        for name, field, value, control in cases:
            with self.subTest(control=control):
                changed = copy.deepcopy(config)
                changed["services"][name][field] = value
                checks, _ = compose_controls(changed, candidate()["images"], omitted_create_host_path=default)
                self.assertFalse(checks[control])

    def test_omitted_bind_flag_requires_a_proven_false_default(self):
        bind = {"type": "bind", "read_only": True}
        for mount in (bind, dict(bind, bind={})):
            self.assertTrue(read_only_bind_without_creation(mount, False))
            self.assertFalse(read_only_bind_without_creation(mount, True))
            self.assertFalse(read_only_bind_without_creation(mount, None))
        self.assertTrue(read_only_bind_without_creation(dict(bind, bind={"create_host_path": False}), True))
        for mount in (dict(bind, bind={"create_host_path": True}), dict(bind, bind={"create_host_path": "false"}),
                      dict(bind, bind={"create_host_path": None}), dict(bind, bind=None),
                      dict(bind, read_only=False), dict(bind, type="volume")):
            self.assertFalse(read_only_bind_without_creation(mount, False))

    def test_bind_probe_rejects_ambiguous_flags(self):
        rendered = {"services": {"probe": {"volumes": [
            {"type": "bind", "target": target, "bind": {}}
            for target in ("/no-create", "/create")
        ]}}}
        with patch("deployment.subprocess.run", return_value=subprocess.CompletedProcess(
                [], 0, stdout=json.dumps(rendered))):
            with self.assertRaisesRegex(ValueError, "Could not determine how Compose renders bind creation"):
                compose_bind_default()

    @unittest.skipUnless(os.environ.get("UNINET_TEST_COMPOSE"), "Set UNINET_TEST_COMPOSE=1 to render Compose locally.")
    def test_rendered_tls_mounts_cannot_create_host_paths(self):
        default = compose_bind_default()
        for mount in (
            "/fixture/waf.crt:/run/secrets/waf.crt:ro",
            {"type": "bind", "source": "/fixture/waf.crt", "target": "/run/secrets/waf.crt",
             "read_only": True, "bind": {"create_host_path": True}},
        ):
            with self.subTest(mount=mount):
                override = json.dumps({"services": {"waf": {"volumes": [mount]}}})
                checks, _ = compose_controls(render_contract(override), candidate()["images"],
                                             omitted_create_host_path=default)
                self.assertFalse(checks["Read-only WAF TLS files"])

    def test_volume_identity_refuses_mutations_and_supports_legacy_receipts(self):
        volumes = {key: "uninet_" + key for key in PERSISTENT_MOUNTS}
        legacy = {key: volumes[key] for key in ("mongo", "vault")}
        check_volume_identity(legacy, volumes)
        check_volume_identity(volumes, volumes)
        for changed in (dict(volumes, uploads="new-uploads"), dict(volumes, vault="new-vault")):
            with self.assertRaisesRegex(ValueError, "Persistent volume identities changed"):
                check_volume_identity(volumes, changed)
        with self.assertRaises(ValueError):
            check_volume_identity({"vault": volumes["vault"]}, volumes)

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
