import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch
from setup_wizard import select_modem, SelectedModem
from hardware import fingerprint
from network_route import RouteDiagnostic
import windows_app


def port(name='COM5', serial='synthetic', vid=0x12d1,pid=0x1506):
    return SimpleNamespace(device=name, serial_number=serial, vid=vid, pid=pid)


class WizardTests(unittest.TestCase):
    def run_wizard(self, ports, answers):
        opener=Mock(); show=Mock()
        with patch('hardware.probe',return_value=SimpleNamespace(state='ready_for_test')) as probe:
            result=select_modem(enumerate_ports=lambda:ports, serial_open=opener,
                read=Mock(side_effect=answers),show=show,
                route_check=Mock(return_value=RouteDiagnostic('modem_default_route')))
        return result,probe,show

    def test_explicit_selection_and_route_warning(self):
        p=port(); other=port('COM8','other',0x9999,0x0001)
        result,probe,show=self.run_wizard([p,other],['1','s'])
        self.assertEqual(result,SelectedModem(fingerprint(p),('12d1:1506',)))
        probe.assert_called_once()
        self.assertEqual(probe.call_args.args[0],'COM5')
        self.assertNotIn('synthetic',str(show.call_args_list))
        self.assertTrue(any('Atenção' in str(x) for x in show.call_args_list))

    def test_no_automatic_probe(self):
        for answer in (['0'],['1','n'],['99']):
            result,probe,_=self.run_wizard([port()],answer)
            self.assertIsNone(result);probe.assert_not_called()

    def test_ambiguous_serial(self):
        result,probe,_=self.run_wizard([port(),port('COM8','different')],['1'])
        self.assertIsNone(result);probe.assert_not_called()

    def test_unidentified_serial(self):
        result,probe,_=self.run_wizard([port(serial=None)],['1'])
        self.assertIsNone(result);probe.assert_not_called()

    def test_multiple_ready_ports_fail_closed(self):
        result,probe,_=self.run_wizard([port(),port('COM8')],['1','s'])
        self.assertIsNone(result);self.assertEqual(probe.call_count,2)

    def test_usb_changed_before_open(self):
        p=port(); other=port(serial='different'); opener=Mock()
        snapshots=Mock(side_effect=[[p],[p],[other]])
        def fake_probe(name,open_port):
            try: open_port(name)
            except OSError: return SimpleNamespace(state='unverified')
            return SimpleNamespace(state='ready_for_test')
        with patch('hardware.probe',side_effect=fake_probe):
            result=select_modem(enumerate_ports=snapshots,serial_open=opener,read=Mock(side_effect=['1','s']),show=Mock())
        self.assertIsNone(result);opener.assert_not_called()

    @patch('windows_app.post')
    @patch('windows_app.save')
    @patch('windows_app.select_modem',return_value=None)
    def test_cancel_never_pairs(self, select,save,post):
        with tempfile.TemporaryDirectory() as tmp:
            self.assertEqual(windows_app.configure(Path(tmp)),2)
        save.assert_not_called();post.assert_not_called()

    @patch('windows_app.getpass.getpass',return_value='c'*64)
    @patch('windows_app.post')
    @patch('windows_app.save')
    @patch('windows_app.select_modem',return_value=SelectedModem('b'*64,('12d1:1506',)))
    def test_existing_enrollment_contract(self,select,save,post,code):
        saved=[]
        save.side_effect=lambda cfg,root:saved.append(dict(cfg))
        with tempfile.TemporaryDirectory() as tmp:
            self.assertEqual(windows_app.configure(Path(tmp)),0)
        self.assertEqual([c['paired'] for c in saved],[False,True])
        self.assertEqual(saved[0]['token'],saved[1]['token'])
        post.assert_called_once_with(saved[0]['token'],{'action':'pair','code':'c'*64})
