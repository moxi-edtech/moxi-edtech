"""Discover a bound USB modem without relying on a COM number.

Serial descriptors are pseudonymous hardware hints, not authentication.
No raw serial is logged or transmitted. Fail closed on ambiguous AT ports.
"""
import hashlib
import json

from modem import probe


def fingerprint(port):
    serial = getattr(port, "serial_number", None)
    if not isinstance(serial, str) or not serial.strip() or len(serial)>256 or port.vid is None or port.pid is None:
        return None
    value=json.dumps([port.vid,port.pid,serial.strip()],ensure_ascii=False,separators=(",",":"))
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def discover(ports, approved, open_port, expected=None):
    candidates=[p for p in ports if (p.vid,p.pid) in approved]
    if not candidates:
        return "absent",None,None
    if len(candidates)>4:
        return "unverified",None,None
    identified=[(p,fingerprint(p)) for p in candidates]
    identified=[(p,h) for p,h in identified if h and (expected is None or h==expected)]
    if not identified or len({h for _,h in identified})!=1:
        return "unverified",None,None
    ready=[]
    for p,h in identified:
        if probe(p.device,open_port).state=="ready_for_test":
            ready.append((p.device,h))
    if len(ready)==1:
        return "ready_for_test",ready[0][1],ready[0][0]
    return ("not_ready" if not ready else "unverified"),identified[0][1],None
