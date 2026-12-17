import os
import tempfile
import unittest
from pathlib import Path
from windows_store import crypt, load, save, validate


class StoreTests(unittest.TestCase):
    def config(self):
        return {"token":"a"*64,"fingerprint":"b"*64,"usb_ids":["1234:5678"],"paired":False}

    def test_invalid(self):
        for patch in ({"token":"bad"},{"fingerprint":"bad"},{"usb_ids":[]},{"paired":1},{"extra":True}):
            with self.assertRaises(ValueError):
                validate({**self.config(),**patch})

    @unittest.skipUnless(os.name=="nt","DPAPI Windows only")
    def test_roundtrip(self):
        with tempfile.TemporaryDirectory() as tmp:
            cfg=self.config()
            save(cfg,tmp)
            raw=(Path(tmp)/"config.dpapi").read_bytes()
            self.assertNotIn(cfg["token"].encode(),raw)
            self.assertEqual(load(tmp),cfg)
            save({**cfg,"paired":True},tmp)
            self.assertTrue(load(tmp)["paired"])

    @unittest.skipUnless(os.name=="nt","DPAPI Windows only")
    def test_tamper(self):
        raw=bytearray(crypt(b"secret"))
        raw[-1]^=1
        with self.assertRaises(OSError):
            crypt(bytes(raw),decrypt=True)
