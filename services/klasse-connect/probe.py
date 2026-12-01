"""Local CLI for initial hardware qualification; never sends SMS."""
import argparse
import json
import re
import sys

from modem import probe
from network_route import check_network_route


def usb_id(value):
    if not re.fullmatch(r"[0-9a-fA-F]{4}:[0-9a-fA-F]{4}", value):
        raise argparse.ArgumentTypeError("expected USB VID:PID in hexadecimal")
    return tuple(int(part, 16) for part in value.split(":"))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--list", action="store_true", help="list serial ports, no AT commands")
    mode.add_argument("--port", help="explicitly approved serial port, e.g. COM5")
    mode.add_argument("--usb-id", type=usb_id, action="append", help="approved VID:PID; repeatable")
    parser.add_argument("--baud", type=int, choices=[9600, 19200, 38400, 57600, 115200],
                        default=115200)
    args = parser.parse_args()

    try:
        import serial
        from serial.tools import list_ports
    except ImportError:
        parser.exit(2, "Install dependencies from requirements.txt first.\n")

    ports = list(list_ports.comports())
    approved = set(args.usb_id or ())
    if args.port:
        approved.update((p.vid, p.pid) for p in ports
                        if p.device == args.port and p.vid is not None and p.pid is not None)
    route = check_network_route(approved)
    print(route.message(), file=sys.stderr)
    if args.list:
        print(json.dumps({"network_route": route.as_dict()}, ensure_ascii=False), file=sys.stderr)
        print(json.dumps([{"port": p.device, "vid": p.vid, "pid": p.pid}
                          for p in ports]))
        return 0
    if args.port:
        candidates = [args.port]
    else:
        candidates = sorted({p.device for p in ports if (p.vid, p.pid) in approved})
    if not candidates:
        print(json.dumps({"state": "absent", "modems": [], "network_route": route.as_dict()}))
        return 1

    def open_port(name):
        # Finite read and write timeouts. Exclusive on POSIX where supported.
        import os
        return serial.Serial(name, baudrate=args.baud, timeout=0.1,
                             write_timeout=1, exclusive=True if os.name == "posix" else None)

    statuses = [probe(name, open_port) for name in candidates]
    print(json.dumps({"modems": [status.as_dict() for status in statuses], "network_route": route.as_dict()}))
    return 0 if any(s.state == "ready_for_test" for s in statuses) else 1


if __name__ == "__main__":
    raise SystemExit(main())
