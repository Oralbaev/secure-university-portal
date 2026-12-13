"""Check the deployed HTTPS edge and retain only release identity and check outcomes."""
from contextlib import closing
from datetime import datetime, timezone
import http.client
import json
import os
from pathlib import Path
import re
import socket
import sys

from deployment import release, settings


CHECKS = (
    "frontend_https", "frontend_security_headers", "frontend_csp",
    "private_api_denies_anonymous", "private_api_security_headers", "private_api_csp",
)


class EdgeConnection(http.client.HTTPSConnection):
    def connect(self):
        with socket.create_connection(("127.0.0.1", 443), timeout=self.timeout) as sock:
            self.sock = self._context.wrap_socket(sock, server_hostname=self.host)


def headers_match(headers, expected):
    return all(headers.get_all(name) == [value] for name, value in expected.items())


def policy_matches(headers, expected):
    values = headers.get_all("Content-Security-Policy", [])
    if len(values) != 1:
        return False
    directives = [part.split() for part in values[0].split(";") if part.strip()]
    return all([part[1:] for part in directives if part[0].lower() == name] == [sources]
               for name, sources in expected.items())


def security_headers(headers, content_type):
    return (
        headers_match(headers, {"X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY",
                               "Referrer-Policy": "no-referrer", "Cache-Control": "no-store",
                               "Strict-Transport-Security": "max-age=31536000; includeSubDomains"})
        and headers.get("Content-Type", "").partition(";")[0].strip().lower() == content_type
    )


def check_edge(hostname, connect=EdgeConnection):
    results = dict.fromkeys(CHECKS)
    for path, offset, status, content_type, policy in (
        ("/", 0, 200, "text/html", {"default-src": ["'self'"], "script-src": ["'self'"],
                                  "object-src": ["'none'"], "frame-ancestors": ["'none'"]}),
        ("/api/users/me", 3, 401, "application/json",
         {"default-src": ["'none'"], "frame-ancestors": ["'none'"]}),
    ):
        try:
            with closing(connect(hostname, timeout=5)) as connection:
                connection.request("GET", path)
                with connection.getresponse() as response:
                    results[CHECKS[offset]] = response.status == status
                    results[CHECKS[offset + 1]] = security_headers(response.headers, content_type)
                    results[CHECKS[offset + 2]] = policy_matches(response.headers, policy)
        except (OSError, http.client.HTTPException, ValueError):
            continue
    return results


def outcome(checks):
    if None in checks.values():
        return "error", 4
    if not all(checks.values()):
        return "fail", 3
    return "pass", 0


def identity(manifest):
    return {"commit": manifest["commit"],
            "images": {name: image["reference"] for name, image in manifest["images"].items()}}


def evidence(manifest, report_path, ssh_status, provenance):
    unknown = "not-run" if ssh_status is None else "unconfirmed"
    result = {
        **identity(manifest), **provenance,
        "recorded_at": datetime.now(timezone.utc).isoformat(),
        "deployment": unknown, "assessment": unknown,
    }
    if ssh_status is None or ssh_status not in (0, 3, 4):
        return result
    try:
        with Path(report_path).open("rb") as source:
            raw = source.read(4097)
        if len(raw) > 4096:
            return result
        report = json.loads(raw)
        checks = report["checks"]
        if (report["commit"] != result["commit"] or report["images"] != result["images"] or
                checks.keys() != set(CHECKS) or any(value is not None and type(value) is not bool for value in checks.values())):
            return result
    except (OSError, ValueError, TypeError, KeyError, AttributeError, RecursionError):
        return result
    assessment, expected_status = outcome(checks)
    if ssh_status == expected_status:
        result.update(deployment="verified" if assessment == "pass" else "ready", assessment=assessment,
                      checks={name: checks[name] for name in CHECKS})
    return result


def main(args):
    command, *values = args
    if command == "probe":
        site_path, receipt_path = values
        site = settings(json.loads(Path(site_path).read_text(encoding="utf-8")))
        manifest = release(json.loads(Path(receipt_path).read_text(encoding="utf-8")), site["repository"])
        checks = check_edge(site["hostname"])
        print(json.dumps({**identity(manifest), "checks": checks}))
        return outcome(checks)[1]
    if command == "receipt":
        manifest_path, volume_path, report_path, status = values
        manifest = json.loads(Path(manifest_path).read_text(encoding="utf-8"))
        volumes = json.loads(Path(volume_path).read_text(encoding="utf-8"))
        result = evidence(manifest, report_path, int(status), {})
        print(json.dumps(dict(manifest, persistent_volumes=volumes, readiness="passed",
                              assessment=result["assessment"])))
        return 0 if result["assessment"] != "unconfirmed" else 5
    if command == "evidence":
        manifest_path, report_path, output_path, status = values
        manifest = release(json.loads(Path(manifest_path).read_text(encoding="utf-8")),
                           os.environ["GITHUB_REPOSITORY"].lower())
        fields = {"delivery_run_id": "DELIVERY_RUN_ID", "delivery_attempt": "DELIVERY_ATTEMPT",
                  "release_artifact_id": "RELEASE_ARTIFACT_ID", "deployment_run_id": "GITHUB_RUN_ID",
                  "deployment_attempt": "GITHUB_RUN_ATTEMPT"}
        provenance = {key: int(os.environ[value]) for key, value in fields.items()}
        digest = os.environ["RELEASE_ARTIFACT_DIGEST"]
        if not re.fullmatch(r"sha256:[0-9a-f]{64}", digest) or manifest["commit"] != os.environ["GITHUB_SHA"]:
            raise ValueError("Release identity mismatch.")
        provenance["release_artifact_digest"] = digest
        provenance["assessment_type"] = "anonymous-https-smoke"
        result = evidence(manifest, report_path, int(status) if status else None, provenance)
        Path(output_path).write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
        print(f'Deployment: {result["deployment"]}. Post-deployment assessment: {result["assessment"]}.')
        return 0 if result["assessment"] == "pass" else 1
    raise ValueError("Unknown post-deployment command.")


if __name__ == "__main__":
    try:
        sys.exit(main(sys.argv[1:]))
    except (OSError, ValueError, TypeError, KeyError, AttributeError):
        sys.exit("Could not produce post-deployment evidence.")
