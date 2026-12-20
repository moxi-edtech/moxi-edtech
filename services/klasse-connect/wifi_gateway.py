"""Connect Wi-Fi gateway: offline, default-deny nftables ruleset renderer.

Renders a candidate ruleset for the dedicated teacher segment. It never loads,
applies or flushes rules, never changes interfaces, routes, DHCP or DNS, and
performs no network I/O. Applying it is a separate, physically supervised step
(gate P3 in WIFI_PILOT.md).

Enforced here (fail-closed by construction):
- input and forward chains default to drop; IPv6 is not allowed at all;
- wireless clients reach only the local resolver (UDP/TCP 53) and DHCP;
- forwarding is only wireless -> Mesh, only TCP/443 (no UDP, no QUIC, no other ports);
- no path from the wireless segment to the uplink (school LAN / ZTE).

Not enforced here, and therefore not a security claim: destination control.
SNI, DNS and IP-level allowlists cannot prove the destination reached is
KLASSE. That is enforced by the Cloudflare Gateway policy and the controlled
resolver, validated in P4 (see WIFI_PILOT.md, "Limitação de segurança").
"""
import argparse
import ipaddress
import re
import sys

from wifi_pilot import IFACE, pilot_network

TABLE = "klasse_connect"


def _iface(name, label):
    if not isinstance(name, str) or not IFACE.fullmatch(name):
        raise ValueError(f"Invalid {label} interface name.")
    return name


def render_ruleset(uplink, wifi, mesh, cidr, resolver):
    uplink = _iface(uplink, "uplink")
    wifi = _iface(wifi, "wifi")
    mesh = _iface(mesh, "mesh")
    if len({uplink, wifi, mesh}) != 3:
        raise ValueError("Uplink, wifi and mesh interfaces must be distinct.")
    network = pilot_network(cidr)
    try:
        resolver_ip = ipaddress.IPv4Address(resolver)
    except (ValueError, TypeError):
        raise ValueError("Resolver must be an IPv4 address.") from None
    if resolver_ip not in network or resolver_ip == network.network_address \
            or resolver_ip == network.broadcast_address:
        raise ValueError("Resolver must be a host address inside the pilot subnet.")
    for label, value in (("uplink", uplink), ("wifi", wifi), ("mesh", mesh)):
        if not re.fullmatch(r"[A-Za-z0-9_.-]+", value):
            raise ValueError(f"Unsafe {label} interface name.")

    return f"""#!/usr/sbin/nft -f
# Candidate ruleset — not applied. Generated for interfaces {wifi} (teachers),
# {mesh} (Cloudflare Mesh on-ramp). {uplink} (school LAN) is never a forward target.
table inet {TABLE} {{
  chain input {{
    type filter hook input priority filter; policy drop;
    iifname "lo" accept
    ct state established,related accept
    ct state invalid drop
    iifname "{wifi}" ip saddr {network} udp dport {{ 53, 67 }} accept
    iifname "{wifi}" ip saddr {network} tcp dport 53 accept
    limit rate 5/minute log prefix "klasse-connect-input-drop " drop
  }}
  chain forward {{
    type filter hook forward priority filter; policy drop;
    ct state invalid drop
    ct state established,related accept
    iifname "{wifi}" oifname "{mesh}" ip saddr {network} tcp dport 443 accept
    limit rate 5/minute log prefix "klasse-connect-forward-drop " drop
  }}
  chain output {{
    type filter hook output priority filter; policy accept;
  }}
}}
"""


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    sub = parser.add_subparsers(dest="command", required=True)
    render = sub.add_parser("render", help="print the candidate ruleset to stdout (never applied)")
    render.add_argument("--uplink", required=True)
    render.add_argument("--wifi", required=True)
    render.add_argument("--mesh", required=True)
    render.add_argument("--cidr", required=True)
    render.add_argument("--resolver", required=True)
    args = parser.parse_args(argv)
    try:
        sys.stdout.write(render_ruleset(args.uplink, args.wifi, args.mesh, args.cidr, args.resolver))
    except ValueError as error:
        print(f"error: {error}", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
