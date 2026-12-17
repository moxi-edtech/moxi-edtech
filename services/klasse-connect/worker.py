"""Opt-in pilot queue consumer. No local listener and no automatic SMS retry."""
import argparse
import logging
import os
import random
import time
from uuid import UUID

from agent import post, TOKEN, Unauthorized
from hardware import discover, fingerprint
from probe import usb_id
from network_route import RouteMonitor
from sms import Ledger, SubmissionWindow, encode_submit, submit_once


def identity(value):
    return {"id": str(UUID(value["id"])), "lease": str(UUID(value["lease"]))}


def acknowledge(send, ident, result):
    evidence = {key: result[key] for key in ("diagnostic_reason","modem_code") if result.get(key) is not None}
    return send({"action":"ack", **ident, "result":result["state"], "reference":result["reference"], **evidence})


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
    window = SubmissionWindow(20)
    authorized = send({"action":"start", **ident})["job"]
    if identity(authorized) != ident:
        raise ValueError("invalid authorization")
    try:
        encode_submit(authorized["destination"], authorized["body"])
    except (ValueError, KeyError, TypeError):
        acknowledge(send, ident, {"state":"not_sent","reference":None,"diagnostic_reason":"invalid_payload"})
        return True
    result = submit_once(ledger, ident["id"], authorized["destination"],
                         authorized["body"], open_port, window=window)
    acknowledge(send, ident, result)
    return True


def pause(seconds, should_stop, *, clock=time.monotonic, sleep=time.sleep):
    deadline = clock() + seconds
    while not should_stop():
        remaining = deadline - clock()
        if remaining <= 0:
            break
        sleep(min(remaining, 1))

def main(argv=None, *, credential=None, report=None, should_stop=lambda:False):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--usb-id", type=usb_id, action="append", required=True)
    parser.add_argument("--fingerprint", required=True, help="school-bound modem fingerprint")
    parser.add_argument("--ledger", required=True)
    parser.add_argument("--enable-pilot-send", action="store_true", required=True)
    args = parser.parse_args(argv)
    token = credential if credential is not None else os.environ.get("KLASSE_CONNECT_TOKEN", "")
    if not TOKEN.fullmatch(token) or not TOKEN.fullmatch(args.fingerprint):
        parser.exit(2, "Device credential missing.\n")
    import serial
    from serial.tools import list_ports
    approved=set(args.usb_id)
    def open_checked(name):
        if not any(p.device==name and (p.vid,p.pid) in approved and fingerprint(p)==args.fingerprint
                   for p in list_ports.comports()):
            raise OSError("bound modem absent")
        return serial.Serial(name, baudrate=115200, timeout=0.1, write_timeout=1,
                             exclusive=True if os.name=="posix" else None)
    ledger = Ledger(args.ledger)
    send = lambda payload: post(token, payload)
    route = RouteMonitor(approved)
    delay=5
    def observe(state):
        if report is not None:
            report(state)
    while not should_stop():
        try:
            state, hw, port=discover(list_ports.comports(),approved,open_checked,args.fingerprint)
            network = route.status()
            send({"action":"heartbeat","state":state,"fingerprint":hw,
                  "network_route":network})
            observe(state if state != "ready_for_test" else
                    "network_warning" if network in ("modem_default_route", "modem_metric_lower") else "ready")
            # Even absent hosts may reconcile an old authorization. They cannot claim new work.
            if should_stop():
                break
            # An already-started claim/submit/ACK is allowed to finish.
            processed = process_one(send, ledger, lambda: open_checked(port))
            delay=5
            pause(10 if processed else 15+random.uniform(0,3), should_stop)
        except Unauthorized:
            observe("revoked")
            parser.exit(1,"Device revoked or not paired.\n")
        except (OSError, ValueError, KeyError, TypeError):
            observe("offline")
            print("Queue unavailable; retrying polling, never a physical submission.",flush=True)
            pause(delay+random.uniform(0,3), should_stop)
            delay=min(delay*2,60)


if __name__=="__main__":
    logging.basicConfig(level=logging.INFO)
    main()
