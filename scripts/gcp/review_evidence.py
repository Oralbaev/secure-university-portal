"""Check an already anonymized aggregate against trusted deployment evidence offline."""
from datetime import datetime, timezone
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import re
import sys
from zipfile import BadZipFile, ZIP_DEFLATED, ZIP_STORED, ZipFile
import zlib

from deployment import APP_SERVICES, DIGEST, SHA, release
from post_deploy import CHECKS, identity as release_identity


REPO = "oralbaev/secure-university-portal"
IDS = ("deployment_run_id", "deployment_attempt", "delivery_run_id", "delivery_attempt",
       "release_artifact_id")
IDENTITY = (*IDS, "release_artifact_digest", "commit", "images")
SCOPE = ("anonymous", "synthetic_authenticated")
LEVELS = ("high", "medium", "low", "informational")


def require(condition):
    if not condition:
        raise ValueError("Invalid evidence")


def unique_object(pairs):
    result = dict(pairs)
    require(len(result) == len(pairs))
    return result


def parse_record(source):
    data = source.read(16385)
    require(len(data) <= 16384)
    return json.loads(data.decode("utf-8"), object_pairs_hook=unique_object)


def read_record(path):
    with Path(path).open("rb") as source:
        return parse_record(source)


def artifact(path, digest, filename):
    with Path(path).open("rb") as source:
        data = source.read(65537)
    require(len(data) <= 65536 and "sha256:" + sha256(data).hexdigest() == digest)
    with ZipFile(BytesIO(data)) as archive:
        require(archive.namelist() == [filename])
        entry = archive.getinfo(filename)
        require(entry.file_size <= 16384 and entry.compress_type in (ZIP_STORED, ZIP_DEFLATED))
        with archive.open(entry) as source:
            return parse_record(source)


def review_artifacts(deployment_zip, digest, release_zip, summary):
    deployment = artifact(deployment_zip, digest, "deployment-evidence.json")
    manifest = artifact(release_zip, deployment["release_artifact_digest"], "release.json")
    expected = release_identity(release(manifest, REPO))
    require(all(deployment[key] == value for key, value in expected.items()))
    result = report(deployment, read_record(summary))
    result["deployment_artifact_digest"] = digest
    return result


def timestamp(value):
    parsed = datetime.fromisoformat(value)
    require(parsed.tzinfo is not None)
    return parsed.astimezone(timezone.utc)


def report(deployment, summary):
    require(deployment["deployment"] == "verified" and deployment["assessment"] == "pass"
            and deployment["assessment_type"] == "anonymous-https-smoke"
            and deployment["checks"].keys() == set(CHECKS)
            and all(value is True for value in deployment["checks"].values()))
    identity = {key: deployment[key] for key in IDENTITY}
    require(SHA.fullmatch(identity["commit"]) and DIGEST.fullmatch(identity["release_artifact_digest"]))
    require(identity["images"].keys() == APP_SERVICES.keys())
    for name, ref in identity["images"].items():
        prefix = f"ghcr.io/{REPO}/{name}@"
        require(ref.startswith(prefix) and DIGEST.fullmatch(ref[len(prefix):]))
    for record in (identity, summary["before"], summary["after"]):
        require(record == identity and all(type(record[k]) is int and 0 < record[k] < 10**20 for k in IDS))

    require(summary.keys() == {"before", "after", "started_at", "finished_at", "zap_version",
                               "coverage", "severity", "completed", "profile"})
    require(summary["profile"] == "passive-synthetic-read-only-v1")
    start, end = timestamp(summary["started_at"]), timestamp(summary["finished_at"])
    now = datetime.now(timezone.utc)
    require(timestamp(deployment["recorded_at"]) <= start < end <= now)
    require(re.fullmatch(r"[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}", summary["zap_version"]))
    coverage, severity = summary["coverage"], summary["severity"]
    require(coverage.keys() == set(SCOPE) and severity.keys() == set(LEVELS))
    for counts in (coverage, severity):
        require(all(type(n) is int and 0 <= n <= 10**9 for n in counts.values()))
    require(type(summary["completed"]) is bool)
    status = "review-required"
    if not summary["completed"] or not all(coverage.values()):
        status = "incomplete"
    elif severity["high"] or severity["medium"]:
        status = "blocked"
    return {
        **identity, "recorded_at": now.isoformat(), "started_at": start.isoformat(),
        "finished_at": end.isoformat(), "tool": "OWASP ZAP", "version": summary["zap_version"],
        "scope": summary["profile"],
        "limitations": "Supplied aggregates only. No independent host, coverage or origin verification.",
        "deployment": "verified", "security_assessment": status,
        "coverage": coverage, "severity": severity, "result": status,
    }


def main(args):
    try:
        if args[:1] == ["--artifacts"]:
            result = review_artifacts(*args[1:])
        else:
            deployment, summary = args
            result = report(read_record(deployment), read_record(summary))
    except (OSError, ValueError, KeyError, TypeError, AttributeError, RuntimeError, OverflowError,
            BadZipFile, EOFError, zlib.error):
        print("Evidence unavailable or invalid.", file=sys.stderr)
        return 2
    print(json.dumps(result, indent=2))
    return 0 if result["result"] == "review-required" else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
