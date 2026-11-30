"""Single-segment UCS-2 SMS transport and durable at-most-one attempt ledger.

No delivery claim is made from an AT acknowledgement. No automatic retries.
Only use an explicitly qualified, dedicated modem port.
"""
from dataclasses import dataclass
import hashlib
import os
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
            error = ATRejected("modem rejected command")
            numeric = re.fullmatch(r"\+(CMS|CME) ERROR:\s*([0-9]{1,4})", item)
            if numeric:
                error.modem_code = numeric[1] + ":" + numeric[2]
            raise error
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
            db.execute("BEGIN IMMEDIATE")
            db.execute("""CREATE TABLE IF NOT EXISTS sms_attempt (
                id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL,
                state TEXT NOT NULL CHECK(state IN ('uncertain','not_sent','accepted')),
                reference INTEGER, diagnostic_reason TEXT, modem_code TEXT
            )""")
            columns = {row[1] for row in db.execute("PRAGMA table_info(sms_attempt)")}
            for name in ("diagnostic_reason", "modem_code"):
                if name not in columns:
                    db.execute("ALTER TABLE sms_attempt ADD COLUMN " + name + " TEXT")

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
                "INSERT INTO sms_attempt(id,fingerprint,state,reference) VALUES (?, ?, 'uncertain', NULL) "
                "ON CONFLICT(id) DO NOTHING", (job_id, fingerprint))
            if cursor.rowcount == 1:
                return None
            row = db.execute("SELECT fingerprint,state,reference,diagnostic_reason,modem_code FROM sms_attempt WHERE id=?",
                             (job_id,)).fetchone()
            if row[0] != fingerprint:
                raise ValueError("job ID reused with different payload")
            return self.evidence({"state": row[1], "reference": row[2], "replayed": True}, row[3], row[4])

    @staticmethod
    def evidence(result, reason, modem_code):
        if reason is not None:
            result["diagnostic_reason"] = reason
        if modem_code is not None:
            result["modem_code"] = modem_code
        return result

    def result(self, job_id):
        with self.connect() as db:
            row = db.execute("SELECT state,reference,diagnostic_reason,modem_code FROM sms_attempt WHERE id=?", (str(UUID(job_id)),)).fetchone()
        return self.evidence({"state": row[0], "reference": row[1]}, row[2], row[3]) if row else {"state": "uncertain", "reference": None}

    def finish(self, job_id, state, reference=None, diagnostic_reason=None, modem_code=None):
        with self.connect() as db:
            cursor = db.execute(
                "UPDATE sms_attempt SET state=?,reference=?,diagnostic_reason=?,modem_code=? WHERE id=? AND state='uncertain'",
                (state, reference, diagnostic_reason, modem_code, job_id))
            if cursor.rowcount != 1:
                raise RuntimeError("invalid attempt transition")


def suspend_clock():
    """Elapsed seconds including sleep on the pilot Windows/Linux platforms."""
    if os.name == "nt":
        import ctypes
        ticks = ctypes.windll.kernel32.GetTickCount64
        ticks.restype = ctypes.c_ulonglong
        return ticks() / 1000.0
    if hasattr(time, "CLOCK_BOOTTIME"):
        return time.clock_gettime(time.CLOCK_BOOTTIME)
    # Wall-clock fallback is checked together with monotonic time.
    return time.time()


class SubmissionWindow:
    """Fail closed on elapsed time or clock rollback; never extend on resume."""
    def __init__(self, seconds=20):
        self.seconds = seconds
        self.boot = suspend_clock()
        self.wall = time.time()
        self.mono = time.monotonic()

    def expired(self):
        elapsed = (suspend_clock()-self.boot, time.time()-self.wall,
                   time.monotonic()-self.mono)
        return min(elapsed) < 0 or max(elapsed) >= self.seconds


def submit_once(ledger, job_id, number, body, open_port, *, deadline=None, window=None):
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
    reason, modem_code = None, None
    stage = "authorization"
    def expired():
        return ((deadline is not None and time.monotonic()>=deadline)
                or (window is not None and window.expired()))
    try:
        if expired():
            raise ATTimeout("authorization expired")
        stage = "port"
        with open_port() as port:
            stage = "setup"
            # Only a dedicated modem with an idle AT session may be used.
            setup(port, "AT")
            setup(port, "AT+CMGF=0")
            stage = "prompt"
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
            if expired():
                stage = "authorization"
                try:
                    write_all(port,b"\x1b")
                except (ATError,OSError):
                    pass
                raise ATTimeout("authorization expired")
            state = "uncertain"
            stage = "submit"
            # Stage the PDU separately, then recheck the authorization immediately
            # before Ctrl-Z. A pause during staging must not submit on resume.
            write_all(port, pdu.hex.encode("ascii"))
            if expired():
                try:
                    write_all(port,b"\x1b")
                except (ATError,OSError):
                    pass
                state = "not_sent"
                stage = "authorization"
                raise ATTimeout("authorization expired")
            write_all(port, b"\x1a")
            # Once Ctrl-Z may have been written, never retry even after suspension.
            lines = response(port, 90)
            refs = [re.fullmatch(r"\+CMGS:\s*(\d+)(?:,.*)?", s) for s in lines]
            refs = [int(m[1]) for m in refs if m]
            if len(refs) == 1 and 0 <= refs[0] <= 255:
                reference = refs[0]
                state = "accepted"
            else:
                reason = "submit_missing_reference"
    except (ATError, OSError) as error:
        if state == "accepted":
            # A serial close failure after +CMGS/OK is not evidence of failed submission.
            reason = None
        elif stage == "authorization":
            reason = "authorization_expired"
        elif stage == "port":
            reason = "port_open_failed"
        else:
            suffix = ("timeout" if isinstance(error, ATTimeout) else
                      "rejected" if isinstance(error, ATRejected) else "io_error" if isinstance(error, OSError) else "protocol_error")
            reason = stage + "_" + suffix
            modem_code = getattr(error, "modem_code", None) if suffix == "rejected" else None
    # Persist the exact observed reason before ACK, including uncertain outcomes.
    # A crash before this update leaves the original uncertain reservation.
    ledger.finish(job_id, state, reference, reason, modem_code)
    return Ledger.evidence({"state": state, "reference": reference, "replayed": False}, reason, modem_code)
