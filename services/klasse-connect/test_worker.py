import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch
from uuid import uuid4

from sms import Ledger
from worker import process_one, pause


class WorkerTests(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.ledger=Ledger(Path(tmp.name)/"ledger.db")
        self.ident={"id":str(uuid4()),"lease":str(uuid4())}
        self.payload={**self.ident,"destination":"+244923000001","body":"Teste"}

    def test_upgrade_pause_stops_without_full_backoff(self):
        now=[0.0]
        def sleep(seconds):
            now[0]+=seconds
        pause(60,lambda:now[0]>=2,clock=lambda:now[0],sleep=sleep)
        self.assertEqual(now[0],2)

    def test_upgrade_pause_respects_normal_deadline(self):
        now=[0.0]
        pause(2.5,lambda:False,clock=lambda:now[0],sleep=lambda seconds:now.__setitem__(0,now[0]+seconds))
        self.assertEqual(now[0],2.5)

    def test_empty(self):
        send=Mock(return_value={"ok":True,"job":None})
        self.assertFalse(process_one(send,self.ledger,Mock()))
        send.assert_called_once_with({"action":"claim"})

    def test_lost_start_response_never_sends(self):
        send=Mock(side_effect=[{"job":self.ident},OSError()])
        with patch("worker.submit_once") as modem:
            with self.assertRaises(OSError):
                process_one(send,self.ledger,Mock())
            modem.assert_not_called()

    def test_success(self):
        send=Mock(side_effect=[{"job":self.ident},{"job":self.payload},{"ok":True}])
        with patch("worker.submit_once",return_value={"state":"accepted","reference":42}) as modem:
            self.assertTrue(process_one(send,self.ledger,Mock()))
            modem.assert_called_once()
        self.assertEqual(send.call_args.args[0],{"action":"ack",**self.ident,"result":"accepted","reference":42})

    def test_reconcile_never_sends(self):
        send=Mock(side_effect=[{"reconcile":self.ident},{"ok":True}])
        with patch("worker.submit_once") as modem:
            self.assertTrue(process_one(send,self.ledger,Mock()))
            modem.assert_not_called()
        self.assertEqual(send.call_args.args[0],{"action":"ack",**self.ident,"result":"uncertain","reference":None})

    def test_diagnostic_ack(self):
        send=Mock(side_effect=[{"job":self.ident},{"job":self.payload},{"ok":True}])
        with patch("worker.submit_once",return_value={"state":"uncertain","reference":None,"diagnostic_reason":"submit_rejected","modem_code":"CMS:500"}):
            self.assertTrue(process_one(send,self.ledger,Mock()))
        self.assertEqual(send.call_args.args[0],{"action":"ack",**self.ident,"result":"uncertain","reference":None,"diagnostic_reason":"submit_rejected","modem_code":"CMS:500"})

    def test_invalid_start_identity(self):
        send=Mock(side_effect=[{"job":self.ident},{"job":{**self.payload,"id":str(uuid4())}}])
        with patch("worker.submit_once") as modem:
            with self.assertRaises(ValueError):
                process_one(send,self.ledger,Mock())
            modem.assert_not_called()
