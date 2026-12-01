import tempfile
import unittest
from pathlib import Path
from windows_status import read_status, write_status

class StatusTests(unittest.TestCase):
    def test_allowlisted_status_and_expiry(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            self.assertEqual(read_status(root,now=lambda:100),"stale")
            write_status(root,"ready",now=lambda:100)
            self.assertEqual(read_status(root,now=lambda:110),"ready")
            self.assertEqual(read_status(root,now=lambda:191),"stale")
            self.assertEqual(read_status(root,now=lambda:99),"stale")
            write_status(root,"token-secret",now=lambda:110)
            self.assertNotIn("token-secret",(root/"status.json").read_text())
    def test_malformed_and_unavailable_storage(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            (root/"status.json").write_text('{"state":[],"at":100}')
            self.assertEqual(read_status(root,now=lambda:100),"stale")
            write_status(root/"missing","ready")
