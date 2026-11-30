"""Single-segment UCS-2 SMS transport and durable at-most-one attempt ledger.

No delivery claim is made from an AT acknowledgement. No automatic retries.
Only use an explicitly qualified, dedicated modem port.
"""
from dataclasses import dataclass
import hashlib
import json
import re
import sqlite3
import time
from pathlib import Path
from uuid import UUID

from modem import ATError, ATTimeout, ATRejected, FINAL_ERROR, MAX_RESPONSE


@dataclass(frozen=True)
class SubmitPdu:
    hex: str
    tpdu_length: int


def encode_submit(number: str, body: str) -> SubmitPdu:
    if not re.fullmatch(r"\+[1-9][0-9]{6,14}", number):
        raise ValueError("E.164 destination required")
    if not body.strip() or any(ord(c) > 0xffff or 0xd800 <= ord(c) <= 0xdfff
                               or (ord(c) < 32 and c not in "\n\r")
                               or 0x7f <= ord(c) <= 0x9f for c in body):
        raise ValueError("unsupported SMS content")
    data = body.encode("utf-16-be")
    if len(data) > 140:
        raise ValueError("single UCS-2 SMS limited to 70 characters")
    digits = number[1:]
    padded = digits + ("F" if len(digits) % 2 else "")
    swapped = "".join(padded[i+1] + padded[i] for i in range(0, len(padded), 2))
    # SMSC length 00 (configured SMSC), SUBMIT + status-report request,
    # MR 00, DA international, PID 00, DCS 08 (UCS-2), no validity period.
    tpdu = bytes([0x21, 0, len(digits), 0x91]) + bytes.fromhex(swapped)
    tpdu += bytes([0, 8, len(data)]) + data
    return SubmitPdu((b"\x00" + tpdu).hex().upper(), len(tpdu))


def write_all(port, payload):
    if port.write(payload) != len(payload):
        raise ATError("short write")


def response(port, timeout, *, prompt=False, echo=None):
    deadline = time.monotonic() + timeout
    received = 0
    line = bytearray()
    lines = []
    while time.monotonic() < deadline:
        char = port.read(1)
        if not char:
            continue
        received += len(char)
        if received > MAX_RESPONSE:
            raise ATError("response too large")
        if prompt and char == b">" and not line.strip():
            return lines
        if char not in (b"\r", b"\n"):
            line.extend(char)
            continue
        item = line.decode("ascii", errors="replace").strip()
        line.clear()
        if not item or item == echo:
            continue
        if FINAL_ERROR.fullmatch(item):
            raise ATRejected("modem rejected command")
        if item == "OK":
            if prompt:
                raise ATError("expected SMS prompt")
            return lines
        lines.append(item)
    raise ATTimeout("modem response timed out")


def setup(port, cmd):
    if cmd not in {"AT", "AT+CMGF=0"}:
        raise ValueError("invalid setup command")
    port.reset_input_buffer()
    write_all(port, (cmd + "\r").encode("ascii"))
    response(port, 5, echo=cmd)


class Ledger:
    """Keep a single persistent database per agent, under OS-restricted storage.

    UUID is global within that agent. Store only a fingerprint, never message text
    or recipient. A crash leaves 'uncertain'; the UUID cannot be replayed.
    """
    def __init__(self, path):
        if str(path) == ":memory:":
            raise ValueError("persistent ledger required")
        self.path = Path(path)
        with self.connect() as db:
            db.execute("""CREATE TABLE IF NOT EXISTS sms_attempt (
                id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL,
                state TEXT NOT NULL CHECK(state IN ('uncertain','not_sent','accepted')),
                reference INTEGER
            )""")

    def connect(self):
        from contextlib import contextmanager
        @contextmanager
        def connection():
            db = sqlite3.connect(self.path, timeout=5)
            try:
                db.execute("PRAGMA synchronous=FULL")
                with db:
                    yield db
            finally:
                db.close()
        return connection()

    def reserve(self, job_id, fingerprint):
        with self.connect() as db:
            cursor = db.execute(
                "INSERT INTO sms_attempt VALUES (?, ?, 'uncertain', NULL) "
                "ON CONFLICT(id) DO NOTHING", (job_id, fingerprint))
            if cursor.rowcount == 1:
                return None
            row = db.execute("SELECT fingerprint,state,reference FROM sms_attempt WHERE id=?",
                             (job_id,)).fetchone()
            if row[0] != fingerprint:
                raise ValueError("job ID reused with different payload")
            return {"state": row[1], "reference": row[2], "replayed": True}

    def result(self, job_id):
        with self.connect() as db:
            row = db.execute("SELECT state,reference FROM sms_attempt WHERE id=?", (str(UUID(job_id)),)).fetchone()
        return {"state": row[0], "reference": row[1]} if row else {"state": "uncertain", "reference": None}

    def finish(self, job_id, state, reference=None):
        with self.connect() as db:
            cursor = db.execute(
                "UPDATE sms_attempt SET state=?,reference=? WHERE id=? AND state='uncertain'",
                (state, reference, job_id))
            if cursor.rowcount != 1:
                raise RuntimeError("invalid attempt transition")


def submit_once(ledger, job_id, number, body, open_port, *, deadline=None):
    job_id = str(UUID(job_id))
    pdu = encode_submit(number, body)
    fingerprint = hashlib.sha256(json.dumps([number, body], ensure_ascii=False,
                                            separators=(",", ":")).encode()).hexdigest()
    existing = ledger.reserve(job_id, fingerprint)
    if existing is not None:
        return existing
    # Reservation commits before opening the serial port. After a crash, no
    # retry is allowed, even if the modem never actually saw the submission.
    state, reference = "not_sent", None
    try:
        if deadline is not None and time.monotonic()>=deadline:
            raise ATTimeout("authorization expired")
        with open_port() as port:
            # Only a dedicated modem with an idle AT session may be used.
            setup(port, "AT")
            setup(port, "AT+CMGF=0")
            cmd = "AT+CMGS=" + str(pdu.tpdu_length)
            write_all(port, (cmd + "\r").encode("ascii"))
            try:
                response(port, 10, prompt=True, echo=cmd)
            except (ATError, OSError):
                # Abort a potentially pending input prompt without Ctrl-Z.
                try:
                    write_all(port, b"\x1b")
                except (ATError, OSError):
                    pass
                raise
            # From this boundary onwards even an explicit modem error may
            # follow an actual submit. Never auto-retry.
            if deadline is not None and time.monotonic()>=deadline:
                try:
                    write_all(port,b"\x1b")
                except (ATError,OSError):
                    pass
                raise ATTimeout("authorization expired")
            state = "uncertain"
            write_all(port, pdu.hex.encode("ascii") + b"\x1a")
            lines = response(port, 90)
            refs = [re.fullmatch(r"\+CMGS:\s*(\d+)(?:,.*)?", s) for s in lines]
            refs = [int(m[1]) for m in refs if m]
            if len(refs) == 1 and 0 <= refs[0] <= 255:
                reference = refs[0]
                state = "accepted"
    except (ATError, OSError):
        pass
    # Failure to persist must propagate; the durable reservation remains
    # uncertain, protecting against a second submission.
    if state != "uncertain":
        ledger.finish(job_id, state, reference)
    return {"state": state, "reference": reference, "replayed": False}
