import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4
from concurrent.futures import ThreadPoolExecutor

from sms import encode_submit, Ledger, SubmissionWindow, submit_once


class Port:
    def __init__(self, final=b"\r\n+CMGS: 42\r\nOK\r\n", prompt=b"\r\n> "):
        self.final = final
        self.prompt = prompt
        self.buffer = bytearray()
        self.writes = []
    def __enter__(self):
        return self
    def __exit__(self, *args):
        pass
    def reset_input_buffer(self):
        self.buffer.clear()
    def read(self, n):
        result = bytes(self.buffer[:n])
        del self.buffer[:n]
        return result
    def write(self, data):
        self.writes.append(data)
        if data.startswith(b"AT+CMGS="):
            self.buffer.extend(self.prompt)
        elif data.endswith(b"\x1a"):
            self.buffer.extend(self.final)
        elif data in (b"AT\r", b"AT+CMGF=0\r"):
            self.buffer.extend(b"\r\nOK\r\n")
        return len(data)


class SmsTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.path = Path(self.tmp.name) / "attempts.db"
        self.ledger = Ledger(self.path)
        self.id = str(uuid4())
        self.phone = "+244923000001"

    def send(self, port, body="Propina: confirmação"):
        return submit_once(self.ledger, self.id, self.phone, body, lambda: port)

    def test_pdu_known_vector(self):
        pdu = encode_submit(self.phone, "Aç")
        self.assertEqual(pdu.hex, "0021000C91429432000010000804004100E7")
        self.assertEqual(pdu.tpdu_length, len(bytes.fromhex(pdu.hex))-1)

    def test_odd_address(self):
        pdu = encode_submit("+1234567", "A")
        self.assertIn("0791214365F7", pdu.hex)

    def test_limits(self):
        encode_submit(self.phone, "á"*70)
        for body in ("á"*71, "😀", "", "\x1a", "\ud800"):
            with self.assertRaises(ValueError):
                encode_submit(self.phone, body)
        with self.assertRaises(ValueError):
            encode_submit("+244923000001\rAT", "A")

    def test_accept_not_delivered_and_replay(self):
        port = Port()
        self.assertEqual(self.send(port)["state"], "accepted")
        self.ledger = Ledger(self.path)
        replay = self.send(port)
        self.assertEqual(replay, {"state":"accepted", "reference":42, "replayed":True})
        self.assertEqual(sum(w.endswith(b"\x1a") for w in port.writes), 1)

    def test_existing_ledger_upgrade(self):
        import sqlite3
        path = Path(self.tmp.name) / "legacy.db"
        with sqlite3.connect(path) as db:
            db.execute("CREATE TABLE sms_attempt(id TEXT PRIMARY KEY,fingerprint TEXT NOT NULL,state TEXT NOT NULL,reference INTEGER)")
            db.execute("INSERT INTO sms_attempt VALUES(?,?,?,?)",(self.id,"old","uncertain",None))
        self.assertEqual(Ledger(path).result(self.id),{"state":"uncertain","reference":None})

    def test_payload_conflict(self):
        port = Port()
        self.send(port)
        with self.assertRaises(ValueError):
            self.send(port, "different")

    def test_error_after_submit_is_uncertain(self):
        port = Port(final=b"\r\n+CMS ERROR: 500\r\n")
        result = self.send(port)
        self.assertEqual(result["state"], "uncertain")
        self.assertEqual(result["diagnostic_reason"], "submit_rejected")
        self.assertEqual(result["modem_code"], "CMS:500")
        self.ledger = Ledger(self.path)
        replay = self.send(port)
        self.assertTrue(replay["replayed"])
        self.assertEqual(replay["modem_code"], "CMS:500")
        self.assertEqual(sum(w.endswith(b"\x1a") for w in port.writes), 1)

    def test_ok_without_reference_is_uncertain(self):
        self.assertEqual(self.send(Port(final=b"\r\nOK\r\n"))["state"], "uncertain")

    def test_no_prompt_no_payload(self):
        port = Port(prompt=b"\r\nERROR\r\n")
        result = self.send(port)
        self.assertEqual(result["state"], "not_sent")
        self.assertEqual(result["diagnostic_reason"], "prompt_rejected")
        self.assertFalse(any(w.endswith(b"\x1a") for w in port.writes))

    def test_timeout_after_submit(self):
        port = Port(final=b"")
        # Fast fake clock but enough ticks for setup and prompt.
        with patch("sms.time.monotonic", side_effect=(i / 100 for i in range(20000))):
            self.assertEqual(self.send(port)["state"], "uncertain")

    def test_concurrent_claim(self):
        ports = [Port(), Port()]
        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(self.send, ports))
        self.assertEqual(sum(r["replayed"] for r in results), 1)
        self.assertEqual(sum(w.endswith(b"\x1a") for p in ports for w in p.writes), 1)

    def test_suspend_during_staging_never_writes_ctrl_z(self):
        port = Port()
        with patch("sms.suspend_clock", side_effect=[100,101,102,401]):
            window = SubmissionWindow()
            result = submit_once(self.ledger,self.id,self.phone,"Teste",lambda:port,window=window)
        self.assertEqual(result["state"],"not_sent")
        self.assertEqual(result["diagnostic_reason"],"authorization_expired")
        self.assertFalse(any(w.endswith(b"\x1a") for w in port.writes))
        self.assertIn(b"\x1b",port.writes)

    def test_suspend_before_open_never_touches_modem(self):
        port = Port()
        with patch("sms.suspend_clock", side_effect=[100,401]):
            window = SubmissionWindow()
            result = submit_once(self.ledger,self.id,self.phone,"Teste",lambda:port,window=window)
        self.assertEqual(result["diagnostic_reason"],"authorization_expired")
        self.assertEqual(port.writes,[])

    def test_clock_rollback_invalidates_window(self):
        with patch("sms.time.time",side_effect=[1000,999]):
            window = SubmissionWindow()
            self.assertTrue(window.expired())

    def test_crash_after_reserve(self):
        import hashlib, json
        body = "Propina: confirmação"
        fingerprint = hashlib.sha256(json.dumps([self.phone, body], ensure_ascii=False,
                                                separators=(",", ":")).encode()).hexdigest()
        self.ledger.reserve(self.id, fingerprint)
        port = Port()
        self.assertEqual(self.send(port)["state"], "uncertain")
        self.assertEqual(port.writes, [])


if __name__ == "__main__":
    unittest.main()
