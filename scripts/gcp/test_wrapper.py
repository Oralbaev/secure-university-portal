"""Exercise release and rollback in a sandbox using the real validator and a mock daemon."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from deployment import COMPOSE_FILES, compose_bind_default, compose_controls
from test_deployment import candidate, render_contract


@unittest.skipUnless(os.environ.get("UNINET_TEST_BASH") and os.environ.get("UNINET_TEST_COMPOSE"),
                     "Set UNINET_TEST_BASH and UNINET_TEST_COMPOSE for the wrapper test.")
class WrapperTests(unittest.TestCase):
    def test_check_release_automatic_recovery_explicit_rollback_and_volume_drift(self):
        with tempfile.TemporaryDirectory() as path:
            base = Path(path)
            state = base / "state"
            state.mkdir()
            current, previous = state / "current.json", state / "previous.json"
            baseline = candidate()
            updated = candidate()
            updated["commit"] = "c" * 40
            for item in updated["images"].values():
                item["tag"] = item["tag"].split(":")[0] + ":" + updated["commit"]
                item["reference"] = item["reference"].split("@")[0] + "@sha256:" + "d" * 64
            config = render_contract()
            _, volumes = compose_controls(config, baseline["images"], omitted_create_host_path=compose_bind_default())
            current.write_text(json.dumps(dict(baseline, persistent_volumes=volumes)))
            mock_config = base / "compose.json"
            mock_config.write_text(json.dumps(config))
            site = base / "site.json"
            site.write_text(json.dumps({"repository": "example/portal", "hostname": "example.test",
                                        "health_path": "/healthz"}))
            for file in COMPOSE_FILES:
                (base / file).touch()
            source = Path(__file__).resolve().parents[1] / "deploy.sh"
            validator = Path(__file__).with_name("deployment.py").resolve()
            wrapper = base / "deploy.sh"
            script = source.read_text().replace('root=/opt/uninet', f'root="{base.as_posix()}"')
            script = script.replace('site=/etc/uninet/deployment.json', f'site="{site.as_posix()}"')
            script = script.replace('validator=/usr/local/lib/uninet/deployment.py', f'validator="{validator.as_posix()}"')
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
    elif 'up' in args:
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
        print('local-id')
    elif args[0] == 'inspect':
        active = json.loads((root / 'active.json').read_text())
        print('local-id', active[{'api':'BACKEND_IMAGE','web':'FRONTEND_IMAGE'}[args[-1]]], 'true')
    elif args[0] != 'pull':
        sys.exit(2)
"""
            )
            env = dict(os.environ, MOCK_BIN=base.as_posix(), MOCK_PYTHON=Path(sys.executable).as_posix())
            stubs = "\n".join(f'{name}() {{ "$MOCK_PYTHON" "$MOCK_BIN/daemon.py" {name} "$@" | tr -d "\\r"; }}'
                              for name in ("docker", "stat", "curl"))
            stubs += '\nflock() { return 0; }\npython3() { "$MOCK_PYTHON" "$@" | tr -d "\\r"; }'
            script = script.replace("set -euo pipefail", "set -euo pipefail\n" + stubs, 1)
            # Use Git Bash's coreutils on Windows when system paths are absent.
            wrapper.write_text(script.replace(':/usr/bin:/sbin:/bin\n', ':/usr/bin:/sbin:/bin:$PATH\n'), newline="\n")

            def run(*args, manifest=updated, **extra):
                return subprocess.run([os.environ["UNINET_TEST_BASH"], wrapper.as_posix(), *args],
                                      input=json.dumps(manifest), env=dict(env, **extra), text=True,
                                      capture_output=True)

            check = run("--check")
            self.assertEqual(check.returncode, 0, check.stderr)
            self.assertFalse((base / "trace").exists())
            failed = run(MOCK_FAIL_REF=updated["images"]["backend"]["reference"])
            self.assertEqual(failed.returncode, 1, failed.stderr)
            self.assertIn("vault-agent: state=restarting health=unhealthy exit=1", failed.stderr)
            self.assertNotIn("SYNTHETIC_PRIVATE_DATA", failed.stderr)
            self.assertIn("Restored the last verified release.", failed.stderr)
            self.assertEqual(json.loads(current.read_text())["commit"], baseline["commit"])
            self.assertFalse(previous.exists())
            for args, expected in (((), updated), (("--rollback",), baseline)):
                completed = run(*args)
                self.assertEqual(completed.returncode, 0, completed.stderr)
                self.assertEqual(json.loads(current.read_text()), dict(expected, persistent_volumes=volumes))
            config["volumes"]["uploads"]["name"] = "different_uploads"
            mock_config.write_text(json.dumps(config))
            calls = (base / "trace").read_text()
            refused = run("--rollback")
            self.assertEqual(refused.returncode, 1, refused.stderr)
            self.assertIn("Persistent volume identities changed.", refused.stderr)
            self.assertEqual((base / "trace").read_text(), calls)
