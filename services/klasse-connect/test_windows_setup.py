import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch
from contextlib import nullcontext

import windows_app
import windows_setup as setup
from hardware import fingerprint
from network_route import RouteDiagnostic
from agent import Unauthorized


def port(device="COM5", serial="fixture", vid=0x12d1,pid=0x1506):
    return SimpleNamespace(device=device,serial_number=serial,vid=vid,pid=pid,description="Modem USB")


def config(paired=False):
    return {"token":"a"*64,"fingerprint":"b"*64,"usb_ids":["12d1:1506"],"paired":paired}


class WindowsSetupTests(unittest.TestCase):
    def test_choices_hide_ambiguous_and_unidentified_hardware(self):
        p=port()
        self.assertEqual(setup.devices([p]),[((p.vid,p.pid),fingerprint(p),"Modem USB",1)])
        self.assertEqual(setup.devices([p,port("COM6","different")]),[])
        self.assertEqual(setup.devices([port(serial=None)]),[])
        self.assertEqual(setup.devices([port(vid=None)]),[])

    @patch("windows_setup.exclusive",side_effect=lambda _:nullcontext())
    @patch("windows_setup.prepare_configuration")
    def test_qualification_persists_only_selected_identity(self,prepare,lock):
        p=port(); other=port("COM8","different",0x9999,1)
        choice=setup.devices([p])[0]
        prepare.return_value={**config(),"fingerprint":fingerprint(p)}
        with tempfile.TemporaryDirectory() as tmp, patch("hardware.probe",return_value=SimpleNamespace(state="ready_for_test")) as probe:
            result=setup.qualify(Path(tmp),choice,enumerate_ports=lambda:[other,p],
                serial_open=Mock(),route_check=lambda _:RouteDiagnostic("modem_default_route"))
        self.assertEqual(result[0],fingerprint(p))
        self.assertIn("Atenção",result[1])
        probe.assert_called_once()
        self.assertEqual(probe.call_args.args[0],"COM5")
        prepare.assert_called_once()

    @patch("windows_setup.exclusive",side_effect=lambda _:nullcontext())
    @patch("windows_setup.prepare_configuration")
    def test_device_swap_never_probes_or_persists(self,prepare,lock):
        p=port()
        with tempfile.TemporaryDirectory() as tmp,patch("hardware.probe") as probe:
            with self.assertRaises(ValueError):
                setup.qualify(Path(tmp),setup.devices([p])[0],enumerate_ports=lambda:[port(serial="changed")],serial_open=Mock())
            probe.assert_not_called()
        prepare.assert_not_called()

    @patch("windows_setup.exclusive",side_effect=OSError("worker busy"))
    def test_running_worker_blocks_qualification(self,lock):
        enumerate_ports=Mock()
        with tempfile.TemporaryDirectory() as tmp:
            with self.assertRaises(OSError):
                setup.qualify(Path(tmp),setup.devices([port()])[0],enumerate_ports=enumerate_ports,serial_open=Mock())
        enumerate_ports.assert_not_called()

    @patch("windows_setup.exclusive",side_effect=lambda _:nullcontext())
    @patch("windows_setup.load")
    @patch("windows_app.post",side_effect=[Unauthorized(),{"ok":True}])
    @patch("windows_app.save")
    def test_pairing_reuses_persisted_credential(self,save,post,load,lock):
        load.return_value=config()
        self.assertTrue(setup.associate(Path("fixture"),"c"*64))
        self.assertEqual(post.call_args_list[0].args,("a"*64,{"action":"heartbeat","state":"unverified"}))
        self.assertEqual(post.call_args_list[1].args,("a"*64,{"action":"pair","code":"c"*64,"fingerprint":"b"*64}))
        self.assertEqual(save.call_args.args[0],config(True))

    @patch("windows_setup.exclusive",side_effect=lambda _:nullcontext())
    @patch("windows_setup.load")
    @patch("windows_app.post",return_value={"ok":True})
    @patch("windows_app.save")
    def test_lost_response_recovers_without_second_pair(self,save,post,load,lock):
        load.return_value=config()
        self.assertTrue(setup.associate(Path("fixture"),"c"*64))
        post.assert_called_once_with("a"*64,{"action":"heartbeat","state":"unverified"})
        self.assertEqual(save.call_args.args[0],config(True))

    @patch("windows_setup.exclusive",side_effect=lambda _:nullcontext())
    @patch("windows_setup.load")
    @patch("windows_app.post",side_effect=OSError("offline"))
    @patch("windows_app.save")
    def test_offline_recovery_does_not_replace_token(self,save,post,load,lock):
        load.return_value=config()
        with self.assertRaises(OSError):
            setup.associate(Path("fixture"),"c"*64)
        save.assert_not_called()
        post.assert_called_once()

    @patch("windows_setup.exclusive")
    def test_invalid_code_no_io(self,lock):
        with self.assertRaises(ValueError):
            setup.associate(Path("fixture"),"bad")
        lock.assert_not_called()

    def test_start_task_fixed_command_no_shell(self):
        runner=Mock(return_value=SimpleNamespace(returncode=0))
        setup.start_task(run=runner)
        args,kwargs=runner.call_args
        self.assertIn("Start-ScheduledTask",args[0][-1])
        self.assertFalse(kwargs["shell"])
        self.assertEqual(kwargs["timeout"],15)
        runner.return_value.returncode=1
        with self.assertRaises(OSError):
            setup.start_task(run=runner)
