"""Check the requested GCP resources using JSON, with fail-closed matching."""
import json
import sys


def basename(url):
    return url.rstrip("/").split("/")[-1]


def rule_ok(rule, kind, owner, vm, vpc):
    expected = {
        "iap": (vm + "-iap-ssh", 900, "35.235.240.0/20", "allowed", [{"IPProtocol": "tcp", "ports": ["22"]}]),
        "deny": (vm + "-deny-ingress", 1000, "0.0.0.0/0", "denied", [{"IPProtocol": "all"}]),
    }
    name, priority, source, action, entries = expected[kind]
    return (rule.get("name") == name and rule.get("description") == owner and
            basename(rule["network"]) == vpc and rule.get("direction") == "INGRESS" and
            rule.get("priority") == priority and not rule.get("disabled", False) and
            rule.get("targetTags") == [vm] and rule.get("sourceRanges") == [source] and
            not rule.get("sourceTags") and not rule.get("sourceServiceAccounts") and
            not rule.get("destinationRanges") and rule.get(action) == entries)


def vm_checks(vm, subnet, vpc, account, tag, machine=None, disk=None):
    interfaces = vm.get("networkInterfaces", [])
    accounts = vm.get("serviceAccounts", [])
    boot = [device for device in vm.get("disks", []) if device.get("boot")]
    metadata = {item["key"]: item.get("value") for item in vm.get("metadata", {}).get("items", [])}
    shielded = vm.get("shieldedInstanceConfig", {})
    return {
        "private-vm": (len(interfaces) == 1 and not interfaces[0].get("accessConfigs") and
                       not interfaces[0].get("ipv6AccessConfigs") and
                       basename(interfaces[0]["subnetwork"]) == subnet and
                       basename(interfaces[0]["network"]) == vpc and vm.get("tags", {}).get("items") == [tag]),
        "os-login": (metadata.get("enable-oslogin", "").upper() == "TRUE" and
                     metadata.get("block-project-ssh-keys", "").upper() == "TRUE"),
        "service-account": len(accounts) == 1 and accounts[0]["email"] == account and not accounts[0].get("scopes"),
        "shielded": all(shielded.get(key) is True for key in ("enableSecureBoot", "enableVtpm", "enableIntegrityMonitoring")),
        "disk": (len(boot) == 1 and boot[0].get("autoDelete") is False and
                 (disk is None or int(boot[0].get("diskSizeGb", 0)) == int(disk))),
        "machine": machine is None or basename(vm["machineType"]) == machine,
    }


def validate(kind, data, owner, vm, vpc, subnet, cidr, machine, disk, account):
    if kind == "firewall":
        ingress = [rule for rule in data if rule.get("direction") == "INGRESS" and not rule.get("disabled", False)]
        return len(ingress) == 2 and all(any(rule_ok(rule, name, owner, vm, vpc) for rule in ingress)
                                        for name in ("iap", "deny"))
    if kind == "nat":
        # NAT lives within a separately verified, dedicated router.
        return (data["name"] == vm + "-nat" and data["natIpAllocateOption"] == "AUTO_ONLY" and
                data["sourceSubnetworkIpRangesToNat"] == "ALL_SUBNETWORKS_ALL_IP_RANGES")
    if data.get("description") != owner:
        return False
    if kind == "network":
        return not data.get("autoCreateSubnetworks") and data["routingConfig"]["routingMode"] == "REGIONAL"
    if kind == "subnet":
        return data["ipCidrRange"] == cidr and basename(data["network"]) == vpc
    if kind == "router":
        return basename(data["network"]) == vpc
    if kind == "account":
        return data["email"] == account and not data.get("disabled", False)
    if kind == "vm":
        return all(vm_checks(data, subnet, vpc, account, vm, machine, disk).values())
    return rule_ok(data, kind, owner, vm, vpc)


if __name__ == "__main__":
    kind, *arguments = sys.argv[1:]
    try:
        ok = validate(kind, json.load(sys.stdin), *arguments)
    except (KeyError, TypeError, ValueError, AttributeError):
        ok = False
    if not ok:
        sys.exit("Existing GCP resource does not match the required owner or configuration: " + kind)
