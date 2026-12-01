"""Synthetic snapshots only: no real Windows commands, serial, DNS or HTTP."""
import base64
import contextlib
import io
import json
from pathlib import Path
import subprocess
import sys
from types import ModuleType, SimpleNamespace
import unittest
from unittest.mock import Mock, patch

import agent
import network_route as nr
import probe

FIXTURES = Path(__file__).parent / 'fixtures' / 'network_route'
APPROVED = {(0x12d1, 0x1506)}


def fixture(name):
    return (FIXTURES / (name + '.json')).read_text(encoding='utf-8')


def parse(data):
    return nr.parse_network_snapshot(json.dumps(data), APPROVED)


class RouteTests(unittest.TestCase):
    def test_wifi_english_and_portuguese(self):
        for name in ('wifi_en', 'wifi_pt'):
            with self.subTest(name=name):
                result = nr.parse_network_snapshot(fixture(name), APPROVED)
                self.assertEqual(result.status, 'route_ok')
                self.assertEqual(result.interfaces[0].default_route_metric, 25)
                self.assertEqual(result.interfaces[1].interface_metric, 60)
                self.assertFalse(result.interfaces[1].dns_configured)

    def test_modem_default_portuguese(self):
        result = nr.parse_network_snapshot(fixture('modem_default_pt'), APPROVED)
        self.assertEqual(result.status, 'modem_default_route')
        self.assertEqual(result.interfaces[1].default_route_metric, 5)
        self.assertTrue(result.interfaces[1].dns_configured)
        self.assertIn('DNS configurado', result.message())

    def test_lower_metric_without_default(self):
        self.assertEqual(nr.parse_network_snapshot(fixture('modem_metric_en'), APPROVED).status,
                         'modem_metric_lower')

    def test_effective_metric_and_backup_default(self):
        data = json.loads(fixture('wifi_en'))
        data['routes'].append({'index': 18, 'metric': 100})
        result = parse(data)
        self.assertEqual(result.status, 'modem_default_route')
        self.assertEqual(result.interfaces[1].default_route_metric, 160)
        self.assertEqual(result.interfaces[0].default_route_metric, 25)

    def test_tied_default_is_risk(self):
        data = json.loads(fixture('modem_default_pt'))
        data['routes'][1]['metric'] = 20
        self.assertEqual(parse(data).status, 'modem_default_route')

    def test_ethernet_no_modem(self):
        data = json.loads(fixture('wifi_en'))
        data['adapters'][0].update(type=6, medium=14, description='Intel Ethernet')
        for key in data:
            data[key] = [x for x in data[key] if x['index'] == 7]
        result = parse(data)
        self.assertEqual(result.status, 'route_ok')
        self.assertIn('Ethernet', result.interfaces[0].name)

    def test_usb_id_identifies_generic_adapter(self):
        data = json.loads(fixture('modem_default_pt'))
        data['adapters'][1]['description'] = 'Remote NDIS Compatible Device'
        self.assertEqual(parse(data).status, 'modem_default_route')
        self.assertEqual(nr.parse_network_snapshot(json.dumps(data)).status, 'route_unknown')

    def test_disconnected_modem_does_not_lower_metric(self):
        data = json.loads(fixture('modem_metric_en'))
        data['interfaces'][1]['connected'] = False
        self.assertEqual(parse(data).status, 'route_ok')

    def test_dns_warning_even_when_route_ok(self):
        data = json.loads(fixture('wifi_en'))
        data['dns'][1]['configured'] = True
        result = parse(data)
        self.assertEqual(result.status, 'route_ok')
        self.assertIn('DNS configurado', result.message())

    def test_missing_dns_is_unknown(self):
        data = json.loads(fixture('wifi_en'))
        data['dns'].pop()
        self.assertEqual(parse(data).status, 'route_unknown')

    def test_unknown_default_and_no_default(self):
        data = json.loads(fixture('wifi_en'))
        data['adapters'][0].update(type=131, medium=0, physical=False, description='VPN')
        self.assertEqual(parse(data).status, 'route_unknown')
        data['routes'] = []
        self.assertEqual(parse(data).status, 'route_unknown')

    def test_unexpected_output(self):
        for raw in ('', 'Access denied', '{}', '[]', 'null', '{"adapters": 7}',
                    '{"adapters":[1],"interfaces":[],"routes":[],"dns":[]}'):
            with self.subTest(raw=raw):
                self.assertEqual(nr.parse_network_snapshot(raw).status, 'route_unknown')
        data = json.loads(fixture('wifi_en'))
        data['interfaces'][0]['metric'] = -1
        self.assertEqual(parse(data).status, 'route_unknown')

    def test_private_data_never_returned(self):
        data = json.loads(fixture('modem_default_pt'))
        data['adapters'][1]['description'] = 'HUAWEI 203.0.113.42 private name'
        result = parse(data)
        output = json.dumps(result.as_dict()) + result.message()
        for secret in ('203.0.113.42', 'private name', '12d1', '1506'):
            self.assertNotIn(secret, output)

    @patch('network_route.subprocess.run')
    def test_fixed_read_only_command(self, run):
        run.return_value = SimpleNamespace(stdout=fixture('wifi_pt').encode('utf-8'))
        with patch('network_route.os.name', 'nt'):
            self.assertEqual(nr.check_network_route(APPROVED).status, 'route_ok')
        args, kwargs = run.call_args
        self.assertFalse(kwargs['shell'])
        self.assertTrue(kwargs['check'])
        self.assertEqual(kwargs['timeout'], 8)
        command = base64.b64decode(args[0][-1]).decode('utf-16-le')
        for query in ('Get-NetAdapter', 'Get-NetIPInterface', 'Get-NetRoute', 'Get-DnsClientServerAddress'):
            self.assertIn(query, command)
        self.assertNotIn('Set-Net', command)
        self.assertNotIn('Disable-Net', command)

    @patch('network_route.subprocess.run')
    def test_command_failure_and_non_windows(self, run):
        for failure in (OSError(), subprocess.TimeoutExpired('powershell', 8),
                        subprocess.CalledProcessError(1, 'powershell')):
            run.side_effect = failure
            with patch('network_route.os.name', 'nt'):
                self.assertEqual(nr.check_network_route(APPROVED).status, 'route_unknown')
        run.reset_mock()
        with patch('network_route.os.name', 'posix'):
            self.assertEqual(nr.check_network_route(APPROVED).status, 'route_unknown')
        run.assert_not_called()

    def test_monitor_warns_and_refreshes_without_gate(self):
        first = nr.parse_network_snapshot(fixture('modem_default_pt'), APPROVED)
        second = nr.parse_network_snapshot(fixture('wifi_en'), APPROVED)
        with patch('network_route.check_network_route', side_effect=[first, second]) as check, \
             patch('network_route.time.monotonic', side_effect=[10, 20, 140, 141]):
            with self.assertLogs('klasse-connect', level='INFO') as logs:
                monitor = nr.RouteMonitor(APPROVED)
                self.assertEqual(monitor.status(), 'modem_default_route')
                self.assertEqual(monitor.status(), 'route_ok')
            self.assertEqual(check.call_count, 2)
        self.assertIn('WARNING', logs.output[0])
        self.assertTrue(any('route_ok' in line for line in logs.output))

    def test_probe_report_and_list_compatibility(self):
        serial = ModuleType('serial')
        tools = ModuleType('serial.tools')
        tools.list_ports = SimpleNamespace(comports=lambda: [SimpleNamespace(device='COM5', vid=0x12d1, pid=0x1506)])
        serial.tools = tools
        serial.Serial = Mock(side_effect=AssertionError('real serial prohibited'))
        result = nr.parse_network_snapshot(fixture('modem_default_pt'), APPROVED)
        with patch.dict(sys.modules, {'serial': serial, 'serial.tools': tools}), \
             patch('probe.check_network_route', return_value=result) as check, \
             patch('probe.probe', return_value=SimpleNamespace(state='ready_for_test', as_dict=lambda: {'state':'ready_for_test'})) as at:
            for flags in (['--usb-id','12d1:1506'], ['--list']):
                with patch.object(sys, 'argv', ['probe.py', *flags]), \
                     contextlib.redirect_stdout(io.StringIO()) as out, contextlib.redirect_stderr(io.StringIO()) as err:
                    self.assertEqual(probe.main(), 0)
                if '--list' in flags:
                    self.assertIsInstance(json.loads(out.getvalue()), list)
                    self.assertIn('network_route', err.getvalue())
                else:
                    self.assertEqual(json.loads(out.getvalue())['network_route']['status'], 'modem_default_route')
                self.assertIn('Atenção', err.getvalue())
            self.assertEqual(at.call_count, 1)
            self.assertEqual(check.call_args_list[0].args[0], APPROVED)
        serial.Serial.assert_not_called()

    def test_presence_heartbeat_warning_does_not_block(self):
        serial = ModuleType('serial')
        tools = ModuleType('serial.tools')
        tools.list_ports = SimpleNamespace(comports=lambda: [])
        serial.tools = tools
        result = nr.parse_network_snapshot(fixture('modem_default_pt'), APPROVED)
        with patch.dict(sys.modules, {'serial': serial, 'serial.tools': tools}), \
             patch.dict(agent.os.environ, {'KLASSE_CONNECT_TOKEN': 'a'*64}), \
             patch.object(sys, 'argv', ['agent.py','--usb-id','12d1:1506']), \
             patch('agent.discover', return_value=('ready_for_test','b'*64,'COM5')), \
             patch('network_route.check_network_route', return_value=result), \
             patch('agent.post') as post, patch('agent.time.sleep', side_effect=KeyboardInterrupt), \
             contextlib.redirect_stdout(io.StringIO()), self.assertLogs('klasse-connect', level='WARNING'):
            with self.assertRaises(KeyboardInterrupt):
                agent.main()
        post.assert_called_once_with('a'*64, {'action':'heartbeat','state':'ready_for_test',
                                             'fingerprint':'b'*64,'network_route':'modem_default_route'})


if __name__ == '__main__':
    unittest.main()
