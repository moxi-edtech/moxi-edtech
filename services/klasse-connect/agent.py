"""Pilot presence agent. Outbound TLS only; no local HTTP listener."""
import argparse
import getpass
import json
import logging
import os
import random
import re
import time
import urllib.error
import urllib.request

from modem import probe
from probe import usb_id
from hardware import discover
from network_route import RouteMonitor

ENDPOINT = "https://app.klasse.ao/api/workers/klasse-connect"
TOKEN = re.compile(r"[a-f0-9]{64}")
STATES = ("ready_for_test", "not_ready", "unverified")


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class Unauthorized(Exception):
    pass


def post(token, payload, opener=None):
    if not TOKEN.fullmatch(token):
        raise ValueError("invalid device token")
    # Do not forward credentials through redirects or environment-configured proxies.
    opener = opener or urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
    request = urllib.request.Request(ENDPOINT, data=json.dumps(payload).encode(),
        headers={"Authorization": "Bearer " + token, "Content-Type": "application/json"},
        method="POST")
    try:
        with opener.open(request, timeout=10) as res:
            data = res.read(4097)
            if len(data) > 4096:
                raise OSError("oversized cloud response")
            result = json.loads(data)
            if res.status != 200 or not isinstance(result, dict) or result.get("ok") is not True:
                raise OSError("invalid cloud response")
            return result
    except urllib.error.HTTPError as exc:
        if exc.code == 401:
            raise Unauthorized() from None
        raise OSError("cloud unavailable") from None


def modem_state(ports, approved, open_port):
    candidates = sorted({p.device for p in ports if (p.vid, p.pid) in approved})
    if not candidates:
        return "absent"
    if len(candidates) > 4:
        return "unverified"
    states = {probe(name, open_port).state for name in candidates}
    return next((state for state in STATES if state in states), "unverified")


def detect(approved):
    import serial
    from serial.tools import list_ports
    return modem_state(list_ports.comports(), approved, lambda name: serial.Serial(
        name, baudrate=115200, timeout=0.1, write_timeout=1,
        exclusive=True if os.name == "posix" else None))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pair", action="store_true")
    parser.add_argument("--identify", action="store_true", help="show fingerprint of a single qualified modem")
    parser.add_argument("--usb-id", type=usb_id, action="append", required=True)
    args = parser.parse_args()
    if args.identify:
        import serial
        from serial.tools import list_ports
        state, hw, _ = discover(list_ports.comports(),set(args.usb_id),lambda name: serial.Serial(
            name,baudrate=115200,timeout=0.1,write_timeout=1,exclusive=True if os.name=="posix" else None))
        print(json.dumps({"state":state,"fingerprint":hw if state=="ready_for_test" else None}))
        return 0 if state=="ready_for_test" else 1
    # Pilot: secret injected by the operator/service manager; never CLI args or logs.
    token = os.environ.get("KLASSE_CONNECT_TOKEN", "")
    if not TOKEN.fullmatch(token):
        parser.exit(2, "Configure a securely stored 32-byte random device token first.\n")
    if args.pair:
        code = getpass.getpass("Pairing code: ").strip()
        if not TOKEN.fullmatch(code):
            parser.exit(2, "Invalid pairing code.\n")
        try:
            post(token, {"action": "pair", "code": code})
        except (Unauthorized, OSError, ValueError):
            parser.exit(1, "Pairing not confirmed. Try heartbeat with the same token before issuing another code.\n")
        print("Pairing confirmed. Start the worker separately.")
        return 0
    route = RouteMonitor(set(args.usb_id))
    delay = 5
    while True:
        try:
            try:
                import serial
                from serial.tools import list_ports
                state, hw, _ = discover(list_ports.comports(),set(args.usb_id),lambda name: serial.Serial(
                    name,baudrate=115200,timeout=0.1,write_timeout=1,exclusive=True if os.name=="posix" else None))
            except (OSError, ImportError):
                state, hw = "unverified", None
            post(token, {"action": "heartbeat", "state": state, "fingerprint": hw,
                         "network_route": route.status()})
            print("Heartbeat:", state, flush=True)
            delay = 5
            time.sleep(60 + random.uniform(0, 5))
        except Unauthorized:
            parser.exit(1, "Device credential rejected; check pairing or revocation.\n")
        except (OSError, ValueError):
            print("Cloud unavailable; retrying presence only.", flush=True)
            time.sleep(delay + random.uniform(0, 3))
            delay = min(delay * 2, 60)


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    main()
