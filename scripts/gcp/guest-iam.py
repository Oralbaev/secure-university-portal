"""Provision the instance-scoped Guest Attributes permission as an IAM operator."""
import json
import os
import re
import subprocess
import sys

ROLE_ID = "uninetDeploymentGuestRead"
PERMISSION = "compute.instances.getGuestAttributes"


def provision(project, zone, vm, account, run=subprocess.run):
    if not re.fullmatch(r"[a-z][a-z0-9-]{4,28}[a-z0-9]", project) or not re.fullmatch(
            r"[a-z][a-z0-9-]*-[a-z]", zone) or not re.fullmatch(r"[a-z][a-z0-9-]{2,38}[a-z0-9]", vm):
        raise ValueError("Invalid project, zone or instance.")
    if not re.fullmatch(r"[a-z][a-z0-9-]{4,28}[a-z0-9]@" + re.escape(project) + r"\.iam\.gserviceaccount\.com",
                        account):
        raise ValueError("Specify GCP_DEPLOY_SERVICE_ACCOUNT in the target project.")
    role = f"projects/{project}/roles/{ROLE_ID}"
    member = f"serviceAccount:{account}"
    cli = [os.environ.get("GCLOUD_BIN", "gcloud"), "--quiet", f"--project={project}"]

    def call(*args, describe=False):
        result = run([*cli, *args, "--format=json"], capture_output=True, text=True, timeout=45)
        if result.returncode == 0:
            return json.loads(result.stdout)
        if describe and re.search(r"(?:^|\) )NOT_FOUND:\s*[^\n]*" + ROLE_ID + r"\b", result.stderr):
            return None
        raise ValueError("Guest Attributes IAM inspection or update failed.")

    instance = ("compute", "instances")
    instance_args = (vm, f"--zone={zone}")
    project_policy = call("projects", "get-iam-policy", project)
    if any(binding["role"] == role for binding in project_policy.get("bindings", ())):
        raise ValueError("Guest Attributes role has a project-level binding. Review it before proceeding.")
    description = call("iam", "roles", "describe", ROLE_ID, describe=True)
    if description is None:
        description = call("iam", "roles", "create", ROLE_ID, "--title=UNINET deployment guest attributes",
                           f"--permissions={PERMISSION}", "--stage=GA")
    if description.get("includedPermissions") != [PERMISSION] or description.get("deleted") or \
            description.get("stage") in ("DISABLED", "DEPRECATED"):
        raise ValueError("Existing Guest Attributes role differs from the approved contract.")

    def bound(policy):
        bindings = [binding for binding in policy.get("bindings", ()) if binding["role"] == role]
        if bindings and (len(bindings) != 1 or bindings[0].get("condition") or bindings[0]["members"] != [member]):
            raise ValueError("Existing instance binding differs from the approved contract.")
        return bool(bindings)

    if not bound(call(*instance, "get-iam-policy", *instance_args)):
        updated = call(*instance, "add-iam-policy-binding", *instance_args, f"--member={member}",
                       f"--role={role}", "--condition=None")
        if not bound(updated):
            raise ValueError("Instance IAM update did not return the expected binding.")


if __name__ == "__main__":
    try:
        provision(*sys.argv[1:], os.environ.get("GCP_DEPLOY_SERVICE_ACCOUNT", ""))
        print("Instance-scoped Guest Attributes binding verified. Allow time for IAM propagation.")
    except (ValueError, OSError, KeyError, TypeError, subprocess.SubprocessError) as error:
        sys.exit(str(error) if type(error) is ValueError else "Guest Attributes IAM command failed.")
