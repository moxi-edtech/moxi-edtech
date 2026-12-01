import unittest
from types import SimpleNamespace
from unittest.mock import MagicMock, Mock, patch
import urllib.error

from agent import modem_state, post, Unauthorized, ENDPOINT, NoRedirect


class AgentTests(unittest.TestCase):
    def test_absent_and_unapproved(self):
        opener = Mock()
        self.assertEqual(modem_state([SimpleNamespace(device="COM2",vid=1,pid=2)], {(2,3)}, opener), "absent")
        opener.assert_not_called()

    def test_known_modem(self):
        with patch("agent.probe", return_value=SimpleNamespace(state="ready_for_test")) as probe:
            self.assertEqual(modem_state([SimpleNamespace(device="COM5",vid=1,pid=2)], {(1,2)}, Mock()), "ready_for_test")
            probe.assert_called_once()

    def test_too_many_ports(self):
        ports = [SimpleNamespace(device=str(i),vid=1,pid=2) for i in range(5)]
        opener = Mock()
        self.assertEqual(modem_state(ports,{(1,2)},opener), "unverified")
        opener.assert_not_called()

    def test_token_in_header_not_body(self):
        opener = MagicMock()
        res = opener.open.return_value.__enter__.return_value
        res.status = 200
        res.read.return_value = b'{"ok":true}'
        post("a"*64, {"action":"heartbeat","state":"absent"}, opener)
        req = opener.open.call_args.args[0]
        self.assertEqual(req.full_url, ENDPOINT)
        self.assertEqual(req.get_header("Authorization"), "Bearer "+"a"*64)
        self.assertNotIn(b"a"*64, req.data)
        self.assertNotIn(b"escola_id", req.data)

    def test_revoked(self):
        opener = Mock()
        opener.open.side_effect = urllib.error.HTTPError(ENDPOINT,401,"",{},None)
        with self.assertRaises(Unauthorized):
            post("a"*64, {"action":"heartbeat","state":"absent"}, opener)

    def test_redirect_denied(self):
        self.assertIsNone(NoRedirect().redirect_request(None,None,302,"",{},"https://example.org"))

    def test_invalid_token(self):
        opener = Mock()
        with self.assertRaises(ValueError):
            post("bad", {}, opener)
        opener.open.assert_not_called()
