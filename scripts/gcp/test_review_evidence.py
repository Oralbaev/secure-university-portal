from contextlib import redirect_stderr, redirect_stdout
from hashlib import sha256
from io import StringIO
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from zipfile import ZIP_DEFLATED, ZipFile

from review_evidence import CHECKS, main, report


class EvidenceTests(unittest.TestCase):
    def setUp(self):
        identity = {
            "deployment_run_id": 1, "deployment_attempt": 1, "delivery_run_id": 2,
            "delivery_attempt": 1, "release_artifact_id": 3, "commit": "a" * 40,
            "release_artifact_digest": "sha256:" + "b" * 64,
            "images": {name: f"ghcr.io/oralbaev/secure-university-portal/{name}@sha256:" + char * 64
                       for name, char in (("backend", "c"), ("frontend", "d"))},
        }
        self.deployment = dict(identity, deployment="verified", assessment="pass",
                               assessment_type="anonymous-https-smoke", recorded_at="2025-01-01T00:00:00+00:00",
                               checks=dict.fromkeys(CHECKS, True), extra="PRIVATE")
        self.summary = {
            "before": identity.copy(), "after": identity.copy(), "completed": True,
            "started_at": "2025-01-01T01:00:00+00:00", "finished_at": "2025-01-01T01:01:00+00:00",
            "profile": "passive-synthetic-read-only-v1", "zap_version": "2.0.0",
            "coverage": {"anonymous": 1, "synthetic_authenticated": 1},
            "severity": {"high": 0, "medium": 0, "low": 0, "informational": 0},
        }

    def test_artifact_cli(self):
        def pack(path, name, record):
            with ZipFile(path, "w", ZIP_DEFLATED) as archive:
                archive.writestr(name, json.dumps(record))
            return "sha256:" + sha256(path.read_bytes()).hexdigest()

        def run(expected):
            with redirect_stdout(StringIO()) as out, redirect_stderr(StringIO()) as err:
                self.assertEqual(main(["--artifacts", deploy, digest, release, summary]), expected)
            self.assertNotIn("PRIVATE", out.getvalue() + err.getvalue())
            if expected == 2:
                self.assertEqual(out.getvalue(), "")
                return
            result = json.loads(out.getvalue())
            self.assertEqual(result["deployment"], "verified")
            self.assertEqual(result["deployment_artifact_digest"], digest)
            self.assertEqual(result["severity"], self.summary["severity"])
            return result["security_assessment"]

        with TemporaryDirectory() as folder:
            deploy, release, summary = (Path(folder, name) for name in ("deploy.zip", "release.zip", "summary.json"))
            commit = self.deployment["commit"]
            manifest = {"commit": commit, "validation": "passed", "images": {}}
            for name, ref in self.deployment["images"].items():
                image, image_id = ref.split("@")
                manifest["images"][name] = dict(reference=ref, tag=f"{image}:{commit}",
                                                imageId=image_id, configDigest=image_id)

            def bind_release():
                archive_digest = pack(release, "release.json", manifest)
                for record in (self.deployment, self.summary["before"], self.summary["after"]):
                    record["release_artifact_digest"] = archive_digest
                return pack(deploy, "deployment-evidence.json", self.deployment)

            digest = bind_release()
            run(2)  # No aggregate
            summary.write_text(json.dumps(self.summary), encoding="utf-8")
            self.assertEqual(run(0), "review-required")
            self.summary["severity"]["high"] = 1
            summary.write_text(json.dumps(self.summary), encoding="utf-8")
            self.assertEqual(run(1), "blocked")
            release.write_bytes(b"PRIVATE")
            run(2)
            manifest["images"]["frontend"]["reference"] = self.deployment["images"]["frontend"][:-64] + "e" * 64
            digest = bind_release()
            summary.write_text(json.dumps(self.summary), encoding="utf-8")
            run(2)  # Valid archive digests, wrong image
            deploy.write_bytes(b"PRIVATE")
            run(2)
            digest = "sha256:" + sha256(deploy.read_bytes()).hexdigest()
            run(2)  # Invalid ZIP with matching hash

    def test_aggregate_never_certifies_dast(self):
        result = report(self.deployment, self.summary)
        self.assertEqual(result["result"], "review-required")
        self.assertNotIn("PRIVATE", json.dumps(result))
        for level in ("high", "medium"):
            self.summary["severity"][level] = 1
            self.assertEqual(report(self.deployment, self.summary)["result"], "blocked")
            self.summary["severity"][level] = 0

    def test_partial_results(self):
        for changes in ({"completed": False}, {"coverage": {"anonymous": 1, "synthetic_authenticated": 0}}):
            self.assertEqual(report(self.deployment, self.summary | changes)["result"], "incomplete")

    def test_reject_drift_or_invalid_data(self):
        for side in ("before", "after"):
            for key in self.summary[side]:
                changed = self.summary[side] | {key: None}
                with self.subTest(side=side, key=key), self.assertRaises(ValueError):
                    report(self.deployment, self.summary | {side: changed})
        for changes in ({"severity": {}}, {"severity": self.summary["severity"] | {"high": False}},
                        {"profile": "other"}, {"finished_at": self.summary["started_at"]},
                        {"zap_version": "PRIVATE"}, {"cookies": "PRIVATE"}):
            with self.assertRaises(ValueError):
                report(self.deployment, self.summary | changes)
        with self.assertRaises(ValueError):
            report(self.deployment | {"assessment": "unconfirmed"}, self.summary)

    def test_cli_rejects_missing_duplicate_oversized_or_raw_input_without_echo(self):
        with TemporaryDirectory() as folder:
            deployment, summary = Path(folder, "deployment.json"), Path(folder, "summary.json")
            deployment.write_text(json.dumps(self.deployment), encoding="utf-8")
            for raw in (None, '{"a":1,"a":2}', "x" * 16385, '{"body":"PRIVATE"}', "PRIVATE"):
                if raw is not None:
                    summary.write_text(raw, encoding="utf-8")
                with redirect_stdout(StringIO()) as out, redirect_stderr(StringIO()) as err:
                    self.assertEqual(main([deployment, summary]), 2)
                self.assertEqual(out.getvalue(), "")
                self.assertNotIn("PRIVATE", err.getvalue())
