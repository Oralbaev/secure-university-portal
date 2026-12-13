"""Exercise release and rollback in a sandbox using the real validator and a mock daemon."""
from contextlib import contextmanager
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from deployment import COMPOSE_FILES, compose_bind_default, compose_controls
from post_deploy import evidence
from test_post_deploy import LocalTLS
from test_deployment import candidate, render_contract


@unittest.skipUnless(os.environ.get("UNINET_TEST_BASH") and os.environ.get("UNINET_TEST_COMPOSE"),
                     "Set UNINET_TEST_BASH and UNINET_TEST_COMPOSE for the wrapper test.")
class WrapperTests(LocalTLS, unittest.TestCase):
    @contextmanager
    def deployment_fixture(self):
        with tempfile.TemporaryDirectory() as path:
            base = Path(path)
            state = base / "state"
            state.mkdir()
            current, previous = state / "current.json", state / "previous.json"
            baseline = candidate()
            baseline["images"]["backend"]["imageId"] = "sha256:" + "9" * 64
            def next_release(commit, digest):
                manifest = candidate()
                manifest["commit"] = commit * 40
                for item in manifest["images"].values():
                    item["tag"] = item["tag"].split(":")[0] + ":" + manifest["commit"]
                    item["reference"] = item["reference"].split("@")[0] + "@sha256:" + digest * 64
                return manifest

            updated = next_release("c", "d")
            config = render_contract()
            _, volumes = compose_controls(config, baseline["images"], omitted_create_host_path=compose_bind_default())
            current.write_text(json.dumps(dict(baseline, persistent_volumes={k: volumes[k] for k in ("mongo", "vault")})))
            mock_config = base / "compose.json"
            mock_config.write_text(json.dumps(config))
            site = base / "site.json"
            site.write_text(json.dumps({"repository": "example/portal", "hostname": "portal.test",
                                        "health_path": "/healthz"}))
            for file in COMPOSE_FILES:
                (base / file).touch()
            source = Path(__file__).resolve().parents[1] / "deploy.sh"
            validator = Path(__file__).with_name("deployment.py").resolve()
            # Redirect only the TCP destination to the ephemeral TLS fixture.
            assessor = base / "post_deploy.py"
            assessor.write_text(
                """import os, runpy, socket
dial = socket.create_connection
def loopback(address, timeout):
    assert address == ("127.0.0.1", 443)
    return dial(("127.0.0.1", int(os.environ["MOCK_PORT"])), timeout)
socket.create_connection = loopback
runpy.run_path(os.environ["MOCK_ASSESSOR"], run_name="__main__")
"""
            )
            wrapper = base / "deploy.sh"
            script = source.read_text().replace('root=/opt/uninet', f'root="{base.as_posix()}"')
            script = script.replace('site=/etc/uninet/deployment.json', f'site="{site.as_posix()}"')
            script = script.replace('validator=/usr/local/lib/uninet/deployment.py', f'validator="{validator.as_posix()}"')
            script = script.replace('assessment="${validator%/*}/post_deploy.py"', f'assessment="{assessor.as_posix()}"')
            # Redirect host-only prerequisites. The rest of the wrapper runs verbatim.
            script = script.replace('$EUID -eq 0', '0 -eq 0')
            script = script.replace('-S /var/run/docker.sock && -S /run/containerd/containerd.sock && ', '')
            # The render-only probe must discover the test runner's Compose plugin.
            script = script.replace(' HOME=/root DOCKER_CONFIG=/root/.docker', '')
            mock = base / "daemon.py"
            mock.write_text(
                """import json, os, sys
from pathlib import Path
tool, *args = sys.argv[1:]
root = Path(os.environ['MOCK_BIN'])
image_id = os.environ.get('MOCK_LOCAL_ID', 'f')
if tool == 'stat':
    print({'%g':'984', '%u':'0', '%a':'640', '%a:%u':'750:0'}[args[1]])
elif tool == 'curl':
    print('200')
elif tool == 'docker':
    if 'config' in args:
        config = json.loads((root / 'compose.json').read_text())
        images = dict(line.split('=', 1) for line in Path(args[args.index('--env-file') + 1]).read_text().splitlines())
        for service, key in [('api', 'BACKEND_IMAGE'), ('web', 'FRONTEND_IMAGE')]:
            config['services'][service]['image'] = images[key]
        print(json.dumps(config))
    elif 'exec' in args:
        assert '/readyz' in args[-1]
        if os.environ.get("MOCK_API_DOWN"):
            sys.exit(1)
    elif 'up' in args:
        assert '--wait' in args and '--wait-timeout' in args
        images = dict(line.split('=', 1) for line in Path(args[args.index('--env-file') + 1]).read_text().splitlines())
        with (root / 'trace').open('a') as trace:
            print(images['BACKEND_IMAGE'], file=trace)
        if os.environ.get('MOCK_FAIL_REF') == images['BACKEND_IMAGE']:
            sys.exit(1)
        (root / 'active.json').write_text(json.dumps(images))
    elif 'ps' in args:
        if '--all' in args:
            print(json.dumps({"Service":"vault-agent","State":"restarting","Health":"unhealthy","ExitCode":1,
                              "Command":"SYNTHETIC_PRIVATE_DATA"}))
        else:
            assert args[-1] in ('api', 'web')
            print(args[-1])
    elif args[0] == 'image':
        print('sha256:' + ('e' if os.environ.get('MOCK_WRONG_IMAGE_ID') == args[-1] else image_id) * 64)
    elif args[0] == 'inspect':
        active = json.loads((root / 'active.json').read_text())
        print('sha256:' + image_id * 64, active[{'api':'BACKEND_IMAGE','web':'FRONTEND_IMAGE'}[args[-1]]], 'true')
    elif args[0] != 'pull':
        sys.exit(2)
"""
            )
            python = base / "python3"
            python.write_text('#!/bin/bash\nexec "$MOCK_PYTHON" "$@"\n', newline="\n")
            python.chmod(0o755)
            env = dict(os.environ, MOCK_BIN=base.as_posix(), MOCK_PYTHON=Path(sys.executable).as_posix(),
                       SSL_CERT_FILE=self.cert.as_posix(), MOCK_PORT=str(self.server.server_port),
                       MOCK_ASSESSOR=(validator.parent / "post_deploy.py").as_posix(),
                       PYTHONDONTWRITEBYTECODE="1", PYTHONPATH=validator.parent.as_posix())
            stubs = "\n".join(f'{name}() {{ "$MOCK_PYTHON" "$MOCK_BIN/daemon.py" {name} "$@" | tr -d "\\r"; }}'
                              for name in ("docker", "stat", "curl"))
            stubs += '\nflock() { return 0; }\npython3() { "$MOCK_PYTHON" "$@" | tr -d "\\r"; }'
            stubs += """
interrupt_count=0
rm() {
  command rm "$@" || return 1
  if [[ ${MOCK_INTERRUPT_AFTER:-} == cleared && $3 == "$state/pending.json" ]]; then exit 99; fi
}
mv() {
  if [[ -n ${MOCK_FAIL_WRITE:-} && $4 == "$state/current.json" && ! -f $MOCK_BIN/failed-write ]]; then
    touch "$MOCK_BIN/failed-write"
    return 1
  fi
  if [[ ${MOCK_INTERRUPT_AFTER:-} == before-recovery && $4 == "$state/pending.json" && $operation == recover ]]; then
    exit 99
  fi
  command mv "$@" || return 1
  if [[ $4 == "$state/${MOCK_INTERRUPT_AFTER:-}" ]]; then
    interrupt_count=$((interrupt_count + 1))
    if [[ $interrupt_count == ${MOCK_INTERRUPT_NUMBER:-1} ]]; then exit 99; fi
  fi
  if [[ -n ${MOCK_PENDING_DRIFT:-} && $4 == "$state/current.json" ]]; then
    printf '{}' > "$state/pending.json"
  fi
}
"""
            script = script.replace("set -euo pipefail", "set -euo pipefail\n" + stubs, 1)
            # Use Git Bash's coreutils on Windows when system paths are absent.
            script = script.replace(':/usr/bin:/sbin:/bin\n', ':/usr/bin:/sbin:/bin:$PATH\n')
            script = script.replace('umask 077', 'export PATH="$(cd "$MOCK_BIN" && pwd):$PATH"\numask 077')
            wrapper.write_text(script, newline="\n")

            def run(*args, manifest=updated, **extra):
                return subprocess.run([os.environ["UNINET_TEST_BASH"], wrapper.as_posix(), *args],
                                      input=json.dumps(manifest), env=dict(env, **extra), text=True,
                                      encoding='utf-8', capture_output=True, timeout=90)

            yield base, run, baseline, updated, next_release

    def test_check_release_automatic_recovery_explicit_rollback_and_volume_drift(self):
        with self.deployment_fixture() as (base, run, baseline, updated, next_release):
            state = base / "state"
            current, previous = state / "current.json", state / "previous.json"
            mock_config = base / "compose.json"
            config = json.loads(mock_config.read_text())
            check = run("--check")
            self.assertEqual(check.returncode, 0, check.stderr)
            self.assertFalse((base / "trace").exists())
            failed = run("--release", MOCK_FAIL_REF=updated["images"]["backend"]["reference"])
            self.assertEqual(failed.returncode, 1, failed.stderr)
            self.assertIn("vault-agent: state=restarting health=unhealthy exit=1", failed.stderr)
            self.assertNotIn("SYNTHETIC_PRIVATE_DATA", failed.stderr)
            self.assertIn("Restored the last verified release.", failed.stderr)
            self.assertEqual(json.loads(current.read_text())["commit"], baseline["commit"])
            self.assertFalse(previous.exists())
            wrong_id = run("--release", MOCK_WRONG_IMAGE_ID=updated["images"]["backend"]["reference"])
            self.assertEqual(wrong_id.returncode, 1, wrong_id.stderr)
            self.assertIn("Verified HTTPS readiness or running image identity failed.", wrong_id.stderr)
            self.assertIn("Restored the last verified release.", wrong_id.stderr)
            self.assertEqual(json.loads(current.read_text())["commit"], baseline["commit"])
            write_error = run("--release", MOCK_FAIL_WRITE="1")
            self.assertEqual(write_error.returncode, 1, write_error.stderr)
            self.assertIn("Restored the last verified release.", write_error.stderr)
            self.assertEqual(json.loads(current.read_text())["commit"], baseline["commit"])
            self.assertFalse((state / "pending.json").exists())
            self.assertFalse(previous.exists())

            completed = run("--release", MOCK_LOCAL_ID="b")
            self.assertEqual(completed.returncode, 0, completed.stderr)
            report = base / "host.json"
            report.write_text(completed.stdout)
            result = evidence(updated, report, completed.returncode, {})
            self.assertEqual(result["assessment"], "pass", completed.stdout)
            self.assertEqual(json.loads(current.read_text())["assessment"], "pass")
            self.assertEqual(json.loads(previous.read_text())["commit"], baseline["commit"])
            self.assertEqual(json.loads(previous.read_text())["assessment"], "pass")

            calls = (base / "trace").read_text()
            before = len(self.server.requests)
            unready = run("--release", MOCK_API_DOWN="1")
            self.assertEqual(unready.returncode, 1, unready.stderr)
            self.assertIn("readiness or running image identity failed", unready.stderr)
            self.assertNotEqual((base / "trace").read_text(), calls)
            self.assertEqual(len(self.server.requests), before)
            self.assertTrue((state / "pending.json").exists())

            self.server.weak = True
            for manifest in (updated, next_release("e", "8")):
                failure = run("--release", manifest=manifest)
                self.assertEqual(failure.returncode, 3, failure.stderr)
                report.write_text(failure.stdout)
                self.assertEqual(evidence(manifest, report, 3, {})["assessment"], "fail")
                active = json.loads(current.read_text())
                self.assertEqual(active["assessment"], "fail")
                self.assertEqual(active["commit"], manifest["commit"])
                self.assertEqual(json.loads(previous.read_text())["commit"], baseline["commit"])
            valid_previous = previous.read_text()
            failed_rollback = run("--rollback")
            self.assertEqual(failed_rollback.returncode, 3, failed_rollback.stderr)
            self.assertEqual(json.loads(previous.read_text())["assessment"], "fail")
            refused = run("--rollback")
            self.assertEqual(refused.returncode, 2, refused.stderr)
            self.assertIn("no eligible rollback receipt", refused.stderr)
            # Simulate an operator supplying an independently known good receipt.
            self.server.weak = False
            previous.write_text(valid_previous)
            restored = run("--rollback")
            self.assertEqual(restored.returncode, 0, restored.stderr)
            self.assertEqual(json.loads(current.read_text())["assessment"], "pass")
            self.assertEqual(json.loads(current.read_text())["images"], baseline["images"])
            config["volumes"]["uploads"]["name"] = "different_uploads"
            mock_config.write_text(json.dumps(config))
            calls = (base / "trace").read_text()
            refused = run("--rollback")
            self.assertEqual(refused.returncode, 1, refused.stderr)
            self.assertIn("Persistent volume identities changed.", refused.stderr)
            self.assertEqual((base / "trace").read_text(), calls)

    def test_interruption_after_current_retry_and_rollback(self):
        with self.deployment_fixture() as (base, run, baseline, updated, _):
            state = base / "state"
            history = []

            def snapshot(result):
                def receipt(name):
                    path = state / name
                    if not path.exists():
                        return None
                    data = json.loads(path.read_text())
                    return data["commit"][0], data.get("assessment")
                history.append((result.returncode, receipt("current.json"), receipt("previous.json"),
                                receipt("pending.json")))

            snapshot(run("--release", manifest=baseline))
            self.server.weak = True
            snapshot(run("--release", MOCK_INTERRUPT_AFTER="current.json"))
            snapshot(run("--release"))
            self.server.weak = False
            snapshot(run("--rollback"))
            self.assertEqual(history, [
                (0, ("a", "pass"), None, None),
                (99, ("c", "fail"), ("a", "pass"), ("c", None)),
                (3, ("c", "fail"), ("a", "pass"), None),
                (0, ("a", "pass"), ("a", "pass"), None),
            ])
            self.assertEqual(json.loads((base / "active.json").read_text())["BACKEND_IMAGE"],
                             baseline["images"]["backend"]["reference"])

    def test_interruption_between_receipts_blocks_other_releases_and_allows_retry(self):
        with self.deployment_fixture() as (base, run, baseline, updated, next_release):
            state = base / "state"
            current, previous, pending = (state / name for name in ("current.json", "previous.json", "pending.json"))
            self.assertEqual(run("--release", manifest=baseline).returncode, 0)
            verified = current.read_bytes()
            interrupted = run("--release", MOCK_INTERRUPT_AFTER="previous.json")
            self.assertEqual(interrupted.returncode, 99, interrupted.stderr)
            self.assertEqual(current.read_bytes(), verified)
            self.assertEqual(previous.read_bytes(), verified)
            self.assertEqual(json.loads(pending.read_text()), dict(updated, operation="deploy"))
            trace = (base / "trace").read_bytes()
            blocked = run("--release", manifest=next_release("e", "8"))
            self.assertEqual(blocked.returncode, 2, blocked.stderr)
            self.assertIn("pending release", blocked.stderr)
            self.assertEqual((base / "trace").read_bytes(), trace)
            self.assertEqual(json.loads(pending.read_text()), dict(updated, operation="deploy"))
            self.assertEqual(previous.read_bytes(), verified)

            retried = run("--release")
            self.assertEqual(retried.returncode, 0, retried.stderr)
            self.assertFalse(pending.exists())
            self.assertEqual(json.loads(current.read_text())["commit"], updated["commit"])
            self.assertEqual(previous.read_bytes(), verified)
            restored = run("--rollback")
            self.assertEqual(restored.returncode, 0, restored.stderr)
            self.assertEqual(current.read_bytes(), verified)
            self.assertEqual(json.loads(previous.read_text())["commit"], updated["commit"])
            self.assertFalse(pending.exists())

    def test_marker_stays_when_the_installed_state_cannot_be_confirmed(self):
        with self.deployment_fixture() as (base, run, baseline, _, _):
            state = base / "state"
            result = run("--release", MOCK_PENDING_DRIFT="1")
            self.assertEqual(result.returncode, 1, result.stderr)
            self.assertIn("Automatic recovery failed", result.stderr)
            self.assertTrue((state / "pending.json").exists())
            self.assertEqual(json.loads((state / "current.json").read_text())["commit"], baseline["commit"])
            self.assertEqual(run("--release").returncode, 2)

    def test_pending_before_rotation_recovers_legacy_current_and_rejects_corruption(self):
        with self.deployment_fixture() as (base, run, baseline, updated, _):
            state = base / "state"
            pending = state / "pending.json"
            pending.write_text('{"commit":')
            blocked = run("--release")
            self.assertEqual(blocked.returncode, 2, blocked.stderr)
            self.assertEqual(pending.read_text(), '{"commit":')
            self.assertFalse((base / "trace").exists())

            # Earlier wrappers wrote a plain manifest without a transaction envelope.
            pending.write_text(json.dumps(updated, indent=2))
            restored = run("--rollback")
            self.assertEqual(restored.returncode, 0, restored.stderr)
            self.assertFalse(pending.exists())
            active = json.loads((state / "current.json").read_text())
            self.assertEqual(active["commit"], baseline["commit"])
            self.assertEqual(active["assessment"], "pass")
            self.assertFalse((state / "previous.json").exists())

    def test_rollback_resumes_interrupted_automatic_recovery(self):
        for older in (False, True):
            with self.subTest(older=older), self.deployment_fixture() as (base, run, baseline, updated, next_release):
                state = base / "state"
                previous = state / "previous.json"
                pending = state / "pending.json"
                if older:
                    self.assertEqual(run("--release", manifest=next_release("e", "8")).returncode, 0)
                self.assertEqual(run("--release", manifest=baseline).returncode, 0)
                prior = previous.read_bytes() if older else None
                if older:
                    self.assertEqual(json.loads(prior)["commit"], "e" * 40)
                bad_ref = updated["images"]["backend"]["reference"]
                stopped = run("--release", MOCK_WRONG_IMAGE_ID=bad_ref,
                              MOCK_INTERRUPT_AFTER="pending.json", MOCK_INTERRUPT_NUMBER="2")
                self.assertEqual(stopped.returncode, 99, stopped.stderr)
                self.assertIn("running image identity failed", stopped.stderr)
                marker = json.loads(pending.read_text())
                self.assertEqual(marker["operation"], "recover")
                self.assertEqual(marker["commit"], baseline["commit"])
                self.assertEqual(marker["persistent_volumes"], json.loads((state / "current.json").read_text())["persistent_volumes"])
                self.assertEqual(json.loads((base / "active.json").read_text())["BACKEND_IMAGE"], bad_ref)
                resumed = run("--rollback")
                current = json.loads((state / "current.json").read_text())
                self.assertEqual((resumed.returncode, current["commit"]), (0, baseline["commit"]), resumed.stderr)
                self.assertEqual(current["assessment"], "pass")
                self.assertEqual(json.loads((base / "active.json").read_text())["BACKEND_IMAGE"],
                                 baseline["images"]["backend"]["reference"])
                self.assertEqual(previous.read_bytes() if previous.exists() else None, prior)
                self.assertFalse(pending.exists())

    def test_interrupted_deploy_and_repeated_recovery_until_marker_clear(self):
        with self.deployment_fixture() as (base, run, baseline, updated, _):
            state = base / "state"
            pending = state / "pending.json"
            self.assertEqual(run("--release", manifest=baseline).returncode, 0)
            verified = (state / "current.json").read_bytes()
            bad_ref = updated["images"]["backend"]["reference"]

            # The old deploy marker is still authoritative until recovery publication.
            for point in ("pending.json", "before-recovery"):
                result = run("--release", MOCK_INTERRUPT_AFTER=point, MOCK_WRONG_IMAGE_ID=bad_ref)
                self.assertEqual(result.returncode, 99, result.stderr)
                self.assertEqual(json.loads(pending.read_text()), dict(updated, operation="deploy"))
                self.assertEqual((state / "current.json").read_bytes(), verified)
            self.assertEqual(json.loads((base / "active.json").read_text())["BACKEND_IMAGE"], bad_ref)

            stopped = run("--release", MOCK_WRONG_IMAGE_ID=bad_ref, MOCK_INTERRUPT_AFTER="pending.json",
                          MOCK_INTERRUPT_NUMBER="2")
            self.assertEqual(stopped.returncode, 99, stopped.stderr)
            target = pending.read_bytes()
            self.assertEqual(json.loads(target)["operation"], "recover")
            trace = (base / "trace").read_bytes()
            self.assertEqual(run("--release").returncode, 2)
            self.assertEqual((base / "trace").read_bytes(), trace)
            self.assertEqual(pending.read_bytes(), target)

            # Failure to resume cannot redirect recovery to a different receipt.
            failed = run("--rollback", MOCK_API_DOWN="1")
            self.assertEqual(failed.returncode, 1, failed.stderr)
            self.assertEqual(pending.read_bytes(), target)
            for point in ("pending.json", "current.json", "cleared"):
                result = run("--rollback", MOCK_INTERRUPT_AFTER=point)
                self.assertEqual(result.returncode, 99, result.stderr)
                if point == "cleared":
                    self.assertFalse(pending.exists())
                else:
                    self.assertEqual(pending.read_bytes(), target)
            self.assertEqual((state / "current.json").read_bytes(), verified)
            self.assertFalse((state / "previous.json").exists())
            self.assertEqual(json.loads((base / "active.json").read_text())["BACKEND_IMAGE"],
                             baseline["images"]["backend"]["reference"])

    def test_rollback_resumes_after_each_receipt_replacement(self):
        with self.deployment_fixture() as (base, run, baseline, updated, _):
            state = base / "state"
            current, previous, pending = (state / name for name in ("current.json", "previous.json", "pending.json"))
            self.assertEqual(run("--release", manifest=baseline).returncode, 0)
            target = current.read_bytes()
            self.assertEqual(run("--release").returncode, 0)
            source = current.read_bytes()
            for point in ("pending.json", "previous.json", "current.json"):
                result = run("--rollback", MOCK_INTERRUPT_AFTER=point)
                self.assertEqual(result.returncode, 99, result.stderr)
                self.assertEqual(json.loads(pending.read_text()), dict(json.loads(target), operation="rollback"))
                self.assertEqual(current.read_bytes(), target if point == "current.json" else source)
                self.assertEqual(previous.read_bytes(), target if point == "pending.json" else source)
            result = run("--rollback")
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(current.read_bytes(), target)
            self.assertEqual(previous.read_bytes(), source)
            self.assertFalse(pending.exists())
            self.assertEqual(json.loads((base / "active.json").read_text())["BACKEND_IMAGE"],
                             baseline["images"]["backend"]["reference"])

    def test_invalid_recovery_markers_never_fall_back_to_other_receipts(self):
        with self.deployment_fixture() as (base, run, baseline, _, _):
            state = base / "state"
            pending = state / "pending.json"
            receipt = json.loads((state / "current.json").read_text())
            (state / "previous.json").write_text(json.dumps(receipt))
            for invalid in (dict(receipt, operation="other"), dict(baseline, operation="recover"),
                            dict(receipt, operation="recover", readiness="passed", assessment="fail"),
                            dict(receipt, operation="rollback", persistent_volumes={"mongo": "wrong"}),
                            baseline):
                with self.subTest(marker=invalid.get("operation")):
                    original = json.dumps(invalid)
                    pending.write_text(original)
                    result = run("--rollback")
                    self.assertNotEqual(result.returncode, 0)
                    self.assertEqual(pending.read_text(), original)
                    self.assertFalse((base / "trace").exists())
