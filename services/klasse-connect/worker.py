"""Opt-in pilot queue consumer. No local listener and no automatic SMS retry."""
import argparse
import os
import random
import time
from uuid import UUID

from agent import post, TOKEN, Unauthorized
from modem import probe
from probe import usb_id
from sms import Ledger, encode_submit, submit_once


def identity(value):
    return {"id": str(UUID(value["id"])), "lease": str(UUID(value["lease"]))}


def acknowledge(send, ident, result):
    return send({"action":"ack", **ident, "result":result["state"], "reference":result["reference"]})


def process_one(send, ledger, open_port):
    claimed = send({"action":"claim"})
    if claimed.get("reconcile"):
        ident = identity(claimed["reconcile"])
        # Reconciliation never invokes the modem. Server waits five minutes.
        acknowledge(send, ident, ledger.result(ident["id"]))
        return True
    if not claimed.get("job"):
        return False
    ident = identity(claimed["job"])
    # Start is deliberately never retried. No payload before successful start.
    authorized = send({"action":"start", **ident})["job"]
    if identity(authorized) != ident:
        raise ValueError("invalid authorization")
    try:
        encode_submit(authorized["destination"], authorized["body"])
    except (ValueError, KeyError, TypeError):
        acknowledge(send, ident, {"state":"not_sent","reference":None})
        return True
    result = submit_once(ledger, ident["id"], authorized["destination"],
                         authorized["body"], open_port)
    acknowledge(send, ident, result)
    return True


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", required=True)
    parser.add_argument("--usb-id", type=usb_id, required=True)
    parser.add_argument("--ledger", required=True)
    parser.add_argument("--enable-pilot-send", action="store_true", required=True)
    args = parser.parse_args()
    token = os.environ.get("KLASSE_CONNECT_TOKEN", "")
    if not TOKEN.fullmatch(token):
        parser.exit(2, "Device credential missing.\n")
    import serial
    from serial.tools import list_ports
    def open_port():
        if not any(p.device==args.port and (p.vid,p.pid)==args.usb_id for p in list_ports.comports()):
            raise OSError("approved modem absent")
        return serial.Serial(args.port, baudrate=115200, timeout=0.1, write_timeout=1,
                             exclusive=True if os.name=="posix" else None)
    ledger = Ledger(args.ledger)
    send = lambda payload: post(token, payload)
    delay=5
    while True:
        try:
            state=probe(args.port, lambda _: open_port()).state
            send({"action":"heartbeat","state":state})
            processed = process_one(send, ledger, open_port) if state=="ready_for_test" else False
            delay=5
            time.sleep(10 if processed else 60+random.uniform(0,5))
        except Unauthorized:
            parser.exit(1,"Device revoked or not paired.\n")
        except (OSError, ValueError, KeyError, TypeError):
            print("Queue unavailable; retrying polling, never a physical submission.",flush=True)
            time.sleep(delay+random.uniform(0,3))
            delay=min(delay*2,60)


if __name__=="__main__":
    main()
