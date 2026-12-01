import unittest
from types import SimpleNamespace
from unittest.mock import Mock,patch
from hardware import fingerprint,discover


def port(name,serial="device-1"):
    return SimpleNamespace(device=name,vid=0x1234,pid=0x5678,serial_number=serial)


class HardwareTests(unittest.TestCase):
    def test_same_modem_new_com(self):
        self.assertEqual(fingerprint(port("COM3")),fingerprint(port("COM9")))
        self.assertNotEqual(fingerprint(port("COM3")),fingerprint(port("COM9","other")))

    def test_no_serial(self):
        opener=Mock()
        self.assertEqual(discover([port("COM3",None)],{(0x1234,0x5678)},opener),("unverified",None,None))
        opener.assert_not_called()

    def test_wrong_modem(self):
        opener=Mock()
        self.assertEqual(discover([port("COM9","other")],{(0x1234,0x5678)},opener,fingerprint(port("COM3"))),("unverified",None,None))
        opener.assert_not_called()

    @patch("hardware.probe")
    def test_hotplug_new_port(self,probe):
        probe.return_value=SimpleNamespace(state="ready_for_test")
        expected=fingerprint(port("COM3"))
        self.assertEqual(discover([port("COM9")],{(0x1234,0x5678)},Mock(),expected),("ready_for_test",expected,"COM9"))

    @patch("hardware.probe")
    def test_ambiguous_ports(self,probe):
        probe.return_value=SimpleNamespace(state="ready_for_test")
        self.assertEqual(discover([port("COM3"),port("COM9")],{(0x1234,0x5678)},Mock())[0],"unverified")
