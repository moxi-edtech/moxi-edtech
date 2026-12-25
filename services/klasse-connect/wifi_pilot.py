"""Connect Wi-Fi pilot: offline policy planning and read-only Linux qualification.

This module never applies a policy, changes networking, enrols a connector,
starts an SMS worker, sends telemetry, or writes to the KLASSE backend.
"""
import argparse
import ipaddress
import json
import re
import subprocess
import sys
from pathlib import Path
from urllib.parse import urlsplit

APP_HOST = "app.klasse.ao"
PRIVATE = tuple(ipaddress.ip_network(value) for value in (
    "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16"))
HOST = re.compile(r"(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?")
IFACE = re.compile(r"[a-zA-Z0-9][a-zA-Z0-9_.-]{0,14}")
SLUG = re.compile(r"[a-z0-9][a-z0-9-]{0,39}")
MAX_HAR = 16 * 1024 * 1024


def exact_host(value):
    if not isinstance(value, str) or not HOST.fullmatch(value):
        raise ValueError("Use exact lowercase DNS hostnames; no wildcards, URLs or IPs.")
    if value.endswith((".local", ".localhost", ".internal", ".test", ".invalid")):
        raise ValueError("Only public DNS names are candidates.")
    return value


def pilot_network(value):
    try:
        network = ipaddress.IPv4Network(value, strict=True)
    except (ValueError, TypeError):
        raise ValueError("Use a canonical IPv4 pilot CIDR.") from None
    if not 24 <= network.prefixlen <= 28 or not any(network.subnet_of(p) for p in PRIVATE):
        raise ValueError("Use a dedicated RFC1918 subnet (/24 through /28).")
    return network


def check_no_overlap(network, used):
    for value in used:
        try:
            other = ipaddress.IPv4Network(value, strict=False)
        except (ValueError, TypeError):
            raise ValueError("Invalid existing IPv4 network.") from None
        if network.overlaps(other):
            raise ValueError("Pilot subnet overlaps an existing network.")


def inventory_har(path):
    """Extract only HTTPS/WSS hosts; do not copy URLs, cookies, headers or payloads."""
    with Path(path).open("rb") as handle:
        raw = handle.read(MAX_HAR + 1)
    if len(raw) > MAX_HAR:
        raise ValueError("HAR exceeds 16 MiB.")
    try:
        entries = json.loads(raw)["log"]["entries"]
        if not isinstance(entries, list):
            raise ValueError
        hosts = set()
        for entry in entries:
            url = urlsplit(entry["request"]["url"])
            if url.scheme not in ("https", "wss"):
                continue
            if url.username is not None or url.password is not None or url.port not in (None, 443):
                raise ValueError
            hosts.add(exact_host(url.hostname))
        if not hosts:
            raise ValueError
    except (KeyError, ValueError, AttributeError, TypeError, UnicodeError, RecursionError):
        raise ValueError("Invalid or empty HTTPS/WSS HAR inventory.") from None
    return sorted(hosts)


def build_plan(school, cidr, existing, hosts):
    """Return disabled, review-only Cloudflare L4 policy drafts; no API client."""
    if not isinstance(school, str) or not SLUG.fullmatch(school):
        raise ValueError("Invalid school slug.")
    net = pilot_network(cidr)
    if not existing:
        raise ValueError("Supply the existing LAN and allocated pilot CIDRs.")
    check_no_overlap(net, existing)
    host_set = sorted({exact_host(host) for host in hosts})
    if APP_HOST not in host_set or not 1 <= len(host_set) <= 32:
        raise ValueError("Include app.klasse.ao and at most 32 individually reviewed hosts.")
    # Source is doubly scoped; the operator must prove source CIDR preservation
    # and uniqueness in Gateway logs before installing even disabled drafts.
    scope = f'(onramp.type == "mesh" and ip.src_internal == "{net}")'
    sni = " or ".join(f'net.sni.host == "{host}"' for host in host_set)
    prefix = f"KLASSE Connect Wi-Fi / {school} / "
    def rule(name, action, expression):
        return {"name": prefix + name, "action": action, "enabled": False,
                "filters": ["l4"], "traffic": expression,
                "description": "Candidate only. Establish source scope, DNS and destination binding in pilot."}
    return {
        "schema_version": 1, "status": "candidate_not_enforced",
        "school": school, "pilot_cidr": str(net), "reviewed_hosts": host_set,
        "rules_in_required_order": [
            rule("allow reviewed TLS names", "allow",
                 f'{scope} and net.protocol == "tcp" and net.dst.port == 443 and ({sni})'),
            rule("deny other traffic", "block", scope),
        ],
        "activation_blockers": [
            "unique_mesh_source_and_rule_order_unverified",
            "local_firewall_and_dns_binding_unverified",
            "sni_destination_binding_and_ech_unverified",
            "authenticated_browser_dependency_inventory_unverified",
            "ios_android_and_tunnel_failure_tests_unverified",
            "account_plan_and_hardware_unverified",
        ],
    }


def read_command(args):
    result = subprocess.run(args, shell=False, capture_output=True, text=True,
                            check=True, timeout=5)
    if len(result.stdout) > 256 * 1024:
        raise ValueError("Oversized diagnostic.")
    return result.stdout


def qualify(uplink, wifi, cidr, run=read_command, platform=sys.platform):
    """Read-only candidate checks. No network probing or identifiers in output."""
    if any(not isinstance(x, str) or not IFACE.fullmatch(x) for x in (uplink, wifi)) or uplink == wifi:
        raise ValueError("Select two distinct, valid interface names.")
    network = pilot_network(cidr)
    if platform != "linux":
        return {"status": "unsupported_platform", "checks": {},
                "next_action": "Use a supported Linux live environment on the dedicated laptop."}
    checks = {"interfaces_present": False, "uplink_default_ipv4": False,
              "uplink_not_wifi": False, "wifi_managed_idle": False,
              "wifi_ap_supported": False, "subnet_available": False}
    try:
        links = json.loads(run(["ip", "-j", "link", "show"]))
        names = {item["ifname"]: item for item in links}
        checks["interfaces_present"] = uplink in names and wifi in names
        if not checks["interfaces_present"]:
            raise ValueError
        wifi_list = run(["iw", "dev"])
        # Uplink must be separate Ethernet, not another wireless interface.
        wireless_names = set(re.findall(r"^\s*Interface\s+(\S+)\s*$", wifi_list, re.M))
        checks["uplink_not_wifi"] = (names[uplink].get("link_type") == "ether" and
                                     uplink not in wireless_names)
        info = run(["iw", "dev", wifi, "info"])
        phy = re.search(r"^\s*wiphy\s+([0-9]+)\s*$", info, re.M)
        # Do not reuse a running AP or Wi-Fi client in the pilot.
        link = run(["iw", "dev", wifi, "link"]).strip()
        checks["wifi_managed_idle"] = bool(re.search(r"^\s*type managed\s*$", info, re.M)
                                            and link == "Not connected.")
        if phy:
            capabilities = run(["iw", "phy", "phy" + phy.group(1), "info"])
            modes = re.search(r"^\s*Supported interface modes:\s*\n((?:[ \t]*\*[^\n]+\n?)+)",
                              capabilities, re.M)
            checks["wifi_ap_supported"] = bool(modes and re.search(r"^\s*\* AP\s*$", modes.group(1), re.M))
        routes = json.loads(run(["ip", "-j", "-4", "route", "show", "table", "all"]))
        defaults = [item for item in routes if item.get("dst") == "default"]
        checks["uplink_default_ipv4"] = bool(defaults and
            all(item.get("dev") == uplink and item.get("gateway") for item in defaults))
        used = [item["dst"] for item in routes if item.get("dst") not in (None, "default")]
        check_no_overlap(network, used)
        checks["subnet_available"] = True
    except (OSError, subprocess.SubprocessError, ValueError, KeyError, TypeError, AttributeError):
        # Never export raw output, interfaces, IPs, SSIDs or stderr.
        pass
    ready = all(checks.values())
    return {"status": "hardware_candidate" if ready else "qualification_incomplete",
            "checks": checks,
            "next_action": ("Validate hotspot capacity, Mesh path and fail-closed isolation in a physical pilot."
                            if ready else "Verify missing checks locally; do not enable the hotspot.")}


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    inventory = sub.add_parser("inventory", help="Extract DNS hosts from a local HAR.")
    inventory.add_argument("har")
    plan = sub.add_parser("plan", help="Print disabled, scoped L4 drafts; never apply.")
    plan.add_argument("--school", required=True)
    plan.add_argument("--cidr", required=True)
    plan.add_argument("--existing-cidr", action="append", required=True)
    plan.add_argument("--host", action="append", required=True)
    probe = sub.add_parser("qualify", help="Read-only hardware/network candidate checks.")
    probe.add_argument("--uplink", required=True)
    probe.add_argument("--wifi", required=True)
    probe.add_argument("--cidr", required=True)
    args = parser.parse_args(argv)
    try:
        if args.command == "inventory":
            result = {"status": "unreviewed_inventory", "hosts": inventory_har(args.har)}
        elif args.command == "plan":
            result = build_plan(args.school, args.cidr, args.existing_cidr, args.host)
        else:
            result = qualify(args.uplink, args.wifi, args.cidr)
        print(json.dumps(result, indent=2))
        return 1 if args.command == "qualify" and result["status"] != "hardware_candidate" else 0
    except (ValueError, OSError):
        print("Input or diagnostic unavailable. Review arguments locally; no change applied.", file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
