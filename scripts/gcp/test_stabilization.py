import json
import os
from pathlib import Path
import runpy
import subprocess
import unittest

from deployment import service_states

HERE = Path(__file__).parent
guest_iam = runpy.run_path(str(HERE / "guest-iam.py"))
monitor = runpy.run_path(str(HERE / "monitor-addresses.py"))


class StabilizationTests(unittest.TestCase):
    @unittest.skipUnless(os.environ.get("UNINET_TEST_BASH"), "Set UNINET_TEST_BASH to test the edge filter.")
    def test_edge_filter_drops_sensitive_fields_and_keeps_security_metadata(self):
        fixture = {"transaction": {
            "unique_id": "123.45", "request": {"method": "GET", "uri": "/?s=SYNTHETIC_PRIVATE_DATA"},
            "response": {"http_code": 403, "body": "SYNTHETIC_PRIVATE_DATA"},
            "messages": [{"details": {"ruleId": "942001", "data": "SYNTHETIC_PRIVATE_DATA"}}]
        }}
        lines = (json.dumps(fixture, separators=(",", ":")) +
                 "\nUNINET_ACCESS 0123456789abcdef0123456789abcdef GET 403 0.042"
                 "\n[error] SYNTHETIC_PRIVATE_DATA\n")
        process = subprocess.run([os.environ["UNINET_TEST_BASH"], "-c", 'awk -f "$1"', "filter",
                                  "docker/waf/log-filter.awk"], cwd=HERE.parents[1],
                                 text=True, input=lines, capture_output=True, check=True)
        self.assertNotIn("SYNTHETIC_PRIVATE_DATA", process.stdout)
        audit, access, diagnostic = [json.loads(line) for line in process.stdout.splitlines()]
        self.assertEqual(audit, {"event": "waf_audit", "request_id": "123.45", "method": "GET",
                                 "status": 403, "rules": ["942001"]})
        self.assertEqual(access["seconds"], 0.042)
        self.assertEqual(diagnostic, {"event": "nginx_diagnostic"})

    def test_guest_role_is_idempotent_instance_only_and_refuses_drift(self):
        project, vm, account = "synthetic-local", "uninet-fixture", "uninet-deploy@synthetic-local.iam.gserviceaccount.com"
        permission = guest_iam["PERMISSION"]
        role_id = guest_iam["ROLE_ID"]
        role = f"projects/{project}/roles/{role_id}"
        binding = {"role": role, "members": ["serviceAccount:" + account]}
        state = {"role": None, "instance": [], "project": []}
        writes = []

        def run(args, **_):
            verb = args[5]
            if verb == "get-iam-policy":
                return subprocess.CompletedProcess(args, 0, json.dumps({"bindings": state["instance"]}))
            if args[3:5] == ["projects", "get-iam-policy"]:
                return subprocess.CompletedProcess(args, 0, json.dumps({"bindings": state["project"]}))
            if verb == "describe":
                if state["role"] is None:
                    return subprocess.CompletedProcess(args, 1, "", "ERROR: (gcloud.iam.roles.describe) NOT_FOUND: " + role)
                return subprocess.CompletedProcess(args, 0, json.dumps(state["role"]))
            writes.append(args)
            if verb == "create":
                self.assertIn("--permissions=" + permission, args)
                state["role"] = {"includedPermissions": [permission]}
                return subprocess.CompletedProcess(args, 0, json.dumps(state["role"]))
            self.assertEqual(args[3:7], ["compute", "instances", "add-iam-policy-binding", vm])
            self.assertIn("--condition=None", args)
            self.assertIn("--member=" + binding["members"][0], args)
            state["instance"] = [binding]
            return subprocess.CompletedProcess(args, 0, json.dumps({"bindings": state["instance"]}))

        provision = guest_iam["provision"]
        for _ in range(2):
            provision(project, "us-central1-a", vm, account, run)
        self.assertEqual(len(writes), 2)
        state["project"] = [binding]
        with self.assertRaisesRegex(ValueError, "project-level"):
            provision(project, "us-central1-a", vm, account, run)
        state["project"] = []
        state["role"]["includedPermissions"].append("compute.instances.list")
        with self.assertRaisesRegex(ValueError, "differs"):
            provision(project, "us-central1-a", vm, account, run)
        self.assertEqual(len(writes), 2)

    def test_service_states_allowlist_values_and_support_both_compose_formats(self):
        row = {"Service": "vault", "State": "restarting", "Health": "unhealthy", "ExitCode": 1,
               "Command": "SYNTHETIC_PRIVATE_DATA"}
        for data in (json.dumps([row]), json.dumps(row) + "\n" + json.dumps({"Service": "unapproved"})):
            self.assertEqual(service_states(data), ["vault: state=restarting health=unhealthy exit=1"])
        self.assertEqual(service_states(json.dumps(dict(row, State="SYNTHETIC_PRIVATE_DATA", ExitCode="secret"))),
                         ["vault: state=unknown health=unhealthy exit=unknown"])

    def test_monitor_discovery_checks_identity_health_and_private_network(self):
        def fixture(address, health):
            def run(args, **_):
                name = args[-1].removeprefix("uninet-").removesuffix("-1")
                return subprocess.CompletedProcess(args, 0,
                                                   " ".join(map(json.dumps, ("uninet", name, address, health))))
            return run
        self.assertEqual(set(monitor["addresses"](fixture("172.20.0.12", "healthy"))), set(monitor["SERVICES"]))
        for address, health in (("8.8.8.8", "healthy"), ("172.20.0.12", "starting")):
            with self.assertRaises(ValueError):
                monitor["addresses"](fixture(address, health))
