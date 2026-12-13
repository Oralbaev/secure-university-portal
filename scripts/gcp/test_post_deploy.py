from contextlib import redirect_stdout
import copy
import io
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
import os
from pathlib import Path
import shutil
import socket
import ssl
import subprocess
import tempfile
import threading
import unittest
from unittest.mock import patch

from post_deploy import CHECKS, EdgeConnection, check_edge, evidence, identity, main, outcome
from test_deployment import candidate


class TestEdge(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        self.server.requests.append((self.command, self.path, self.headers["Host"]))
        if self.server.broken:
            self.wfile.write(b"invalid HTTP\r\n")
            return
        frontend = self.path == "/"
        if self.server.weak:
            self.send_response(302 if frontend else 200)
            self.send_header("Location", "https://elsewhere.test")
        else:
            self.send_response(200 if frontend else 401)
        self.send_header("Content-Type", "text/html" if frontend else "application/json; charset=utf-8")
        csp = "default-src 'none'; frame-ancestors 'none'"
        if frontend:
            csp = "frame-ancestors 'none'; default-src 'self'; script-src 'self'; object-src 'none'"
            if self.server.weak:
                csp = "default-src *"
        self.send_header("Content-Security-Policy", csp)
        self.send_header("Strict-Transport-Security", "max-age=1" if self.server.weak else
                         "max-age=31536000; includeSubDomains")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()


class LocalTLS:
    @classmethod
    def setUpClass(cls):
        directory = tempfile.TemporaryDirectory()
        cls.addClassCleanup(directory.cleanup)
        cert = Path(directory.name) / "cert.pem"
        key = Path(directory.name) / "key.pem"
        openssl = shutil.which("openssl")
        if not openssl and os.name == "nt":
            openssl = Path(os.environ["ProgramFiles"]) / "Git/usr/bin/openssl.exe"
        subprocess.run([openssl or "openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes",
                        "-keyout", key, "-out", cert, "-days", "1", "-subj", "/CN=portal.test",
                        "-addext", "subjectAltName=DNS:portal.test"], check=True, capture_output=True, timeout=20)
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        context.load_cert_chain(cert, key)
        cls.cert = cert
        cls.client = ssl.create_default_context(cafile=str(cert))
        cls.server = HTTPServer(("127.0.0.1", 0), TestEdge)
        cls.addClassCleanup(cls.server.server_close)
        cls.server.socket = context.wrap_socket(cls.server.socket, server_side=True)
        thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        thread.start()
        cls.addClassCleanup(cls.server.shutdown)

    def setUp(self):
        self.server.requests = []
        self.server.weak = self.server.broken = False


class EdgeTests(LocalTLS, unittest.TestCase):
    def probe(self, hostname="portal.test"):
        dial = socket.create_connection
        connections = []

        def loopback(address, timeout):
            self.assertEqual(address, ("127.0.0.1", 443))
            self.assertEqual(timeout, 5)
            return dial(self.server.server_address, timeout)

        def connect(host, timeout):
            connection = EdgeConnection(host, timeout=timeout, context=self.client)
            connections.append(connection)
            return connection

        with patch("post_deploy.socket.create_connection", loopback):
            results = check_edge(hostname, connect)
        self.assertEqual(len(connections), 2)
        self.assertTrue(all(connection.sock is None for connection in connections))
        return results

    def test_real_https_connections_and_fixed_requests(self):
        self.assertEqual(self.probe(), dict.fromkeys(CHECKS, True))
        self.assertEqual(self.server.requests, [("GET", "/", "portal.test"),
                                                ("GET", "/api/users/me", "portal.test")])

    def test_redirect_weak_headers_and_open_private_route(self):
        self.server.weak = True
        results = self.probe()
        self.assertEqual(outcome(results), ("fail", 3))
        self.assertTrue(results["private_api_csp"])
        self.assertFalse(any(value for key, value in results.items() if key != "private_api_csp"))
        self.assertEqual(len(self.server.requests), 2)

    def test_hostname_mismatch_and_protocol_errors_are_inconclusive(self):
        self.assertEqual(self.probe("wrong.test"), dict.fromkeys(CHECKS))
        self.assertEqual(self.server.requests, [])
        self.server.broken = True
        self.assertEqual(outcome(self.probe()), ("error", 4))


class PostDeploymentTests(unittest.TestCase):
    def test_evidence_cli_binds_digest_and_excludes_untrusted_fields(self):
        manifest = candidate()
        digest = "sha256:" + "8" * 64
        env = dict(GITHUB_SHA=manifest["commit"], GITHUB_REPOSITORY="Example/Portal",
                   RELEASE_ARTIFACT_DIGEST=digest, RELEASE_ARTIFACT_ID="5", DELIVERY_RUN_ID="6",
                   DELIVERY_ATTEMPT="2", GITHUB_RUN_ID="7", GITHUB_RUN_ATTEMPT="3")
        with tempfile.TemporaryDirectory() as directory, patch.dict(os.environ, env):
            source, report, output = (Path(directory) / name for name in ("manifest", "report", "output"))
            source.write_text(json.dumps(manifest))
            report.write_text(json.dumps({**identity(manifest), "checks": dict.fromkeys(CHECKS, True),
                                          "unexpected": "SYNTHETIC_PRIVATE_DATA"}))
            args = ["evidence", source, report, output, "0"]
            with redirect_stdout(io.StringIO()):
                self.assertEqual(main(args), 0)
            data = json.loads(output.read_text())
            self.assertEqual(data["release_artifact_digest"], digest)
            self.assertEqual(data["release_artifact_id"], 5)
            self.assertEqual(data["images"], identity(manifest)["images"])
            self.assertNotIn("SYNTHETIC_PRIVATE_DATA", output.read_text())
            os.environ["RELEASE_ARTIFACT_DIGEST"] = "invalid"
            with self.assertRaises(ValueError):
                main(args)

    def test_evidence_rejects_mismatched_or_malformed_reports_and_copies_only_allowlisted_fields(self):
        manifest = candidate()
        report = {**identity(manifest), "checks": dict.fromkeys(CHECKS, True), "raw": "SYNTHETIC_PRIVATE_DATA"}
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "host.json"
            self.assertEqual(evidence(manifest, path, None, {})["deployment"], "not-run")
            self.assertEqual(evidence(manifest, path, 255, {})["deployment"], "unconfirmed")
            path.write_text(json.dumps(report))
            passed = evidence(manifest, path, 0, {"delivery_run_id": 42})
            self.assertEqual(passed["deployment"], "verified")
            self.assertEqual(passed["assessment"], "pass")
            self.assertEqual(passed["delivery_run_id"], 42)
            self.assertNotIn("SYNTHETIC_PRIVATE_DATA", json.dumps(passed))
            self.assertEqual(evidence(manifest, path, 255, {})["assessment"], "unconfirmed")

            wrong_image = copy.deepcopy(report)
            wrong_image["images"]["backend"] = "different"
            for invalid in (wrong_image, {**report, "commit": "c" * 40},
                            {**report, "checks": {**report["checks"], "extra": True}},
                            {**report, "checks": dict.fromkeys(CHECKS, 1)}):
                path.write_text(json.dumps(invalid))
                self.assertEqual(evidence(manifest, path, 0, {})["deployment"], "unconfirmed")
            path.write_text('{"commit":')
            self.assertEqual(evidence(manifest, path, 124, {})["assessment"], "unconfirmed")
            self.assertEqual(evidence(manifest, path, 0, {})["assessment"], "unconfirmed")
            path.write_text("x" * 4097)
            self.assertEqual(evidence(manifest, path, 0, {})["assessment"], "unconfirmed")
            report["checks"]["frontend_https"] = False
            path.write_text(json.dumps(report))
            failed = evidence(manifest, path, 3, {})
            self.assertEqual((failed["deployment"], failed["assessment"]), ("ready", "fail"))
            for status in (1, 4, 124, 255):
                self.assertEqual(evidence(manifest, path, status, {})["deployment"], "unconfirmed")
            report["checks"]["frontend_https"] = None
            path.write_text(json.dumps(report))
            self.assertEqual(evidence(manifest, path, 4, {})["assessment"], "error")
            self.assertEqual(evidence(manifest, path, 3, {})["assessment"], "unconfirmed")
            self.assertEqual(evidence(manifest, path, 0, {})["assessment"], "unconfirmed")
