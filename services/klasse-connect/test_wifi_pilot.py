import json
import tempfile
import unittest
from pathlib import Path

from wifi_pilot import build_plan, inventory_har, qualify, exact_host, pilot_network


class PlanTests(unittest.TestCase):
    def plan(self, **changes):
        values = dict(school="curtume", cidr="10.83.42.0/24",
                      existing=["192.168.18.0/24"], hosts=["app.klasse.ao"])
        return build_plan(**(values | changes))

    def test_disabled_exact_scope(self):
        plan = self.plan(hosts=["app.klasse.ao", "auth.klasse.ao", "app.klasse.ao"])
        self.assertEqual(plan["status"], "candidate_not_enforced")
        allow, block = plan["rules_in_required_order"]
        self.assertEqual([allow["action"], block["action"]], ["allow", "block"])
        self.assertTrue(all(rule["enabled"] is False and rule["filters"] == ["l4"]
                            for rule in (allow, block)))
        self.assertEqual(block["traffic"],
                         '(onramp.type == "mesh" and ip.src_internal == "10.83.42.0/24")')
        self.assertTrue(allow["traffic"].startswith(block["traffic"] + " and "))
        self.assertIn('net.protocol == "tcp" and net.dst.port == 443', allow["traffic"])
        self.assertIn('net.sni.host == "auth.klasse.ao"', allow["traffic"])
        self.assertEqual(plan["reviewed_hosts"], ["app.klasse.ao", "auth.klasse.ao"])
        self.assertTrue(plan["activation_blockers"])

    def test_reject_unsafe_scope(self):
        for cidr in ("0.0.0.0/0", "192.168.18.0/24", "10.83.42.1/24",
                     "10.0.0.0/8", "8.8.8.0/24", "::/0", "100.96.0.0/24"):
            with self.subTest(cidr=cidr), self.assertRaises(ValueError):
                self.plan(cidr=cidr)
        for existing in ([], ["10.83.42.128/25"], ["bad"]):
            with self.subTest(existing=existing), self.assertRaises(ValueError):
                self.plan(existing=existing)
        with self.assertRaises(ValueError):
            self.plan(school='curtume" or true')

    def test_reject_unsafe_hosts(self):
        for host in ("*.klasse.ao", "https://app.klasse.ao", "app.klasse.ao/path",
                     "127.0.0.1", "app.klasse.ao\n", 'a.ao" or true', "a.LOCAL",
                     "test.internal", "app.klasse.ao:443"):
            with self.subTest(host=host), self.assertRaises(ValueError):
                self.plan(hosts=["app.klasse.ao", host])
        with self.assertRaises(ValueError):
            self.plan(hosts=["auth.klasse.ao"])
        with self.assertRaises(ValueError):
            self.plan(hosts=["app.klasse.ao"] + [f"a{i}.klasse.ao" for i in range(32)])

    def test_exact_host_validation(self):
        self.assertEqual(exact_host("app.klasse.ao"), "app.klasse.ao")
        self.assertEqual(str(pilot_network("10.83.42.0/28")), "10.83.42.0/28")


class InventoryTests(unittest.TestCase):
    def test_minimal_output_and_dedupe(self):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "local.har"
            entries = [{"request": {"url": url, "headers": [{"name": "Cookie", "value": "SECRET"}],
                                    "postData": {"text": "PRIVATE"}}}
                       for url in ("https://app.klasse.ao/a?token=PRIVATE",
                                   "wss://api.klasse.ao/ws",
                                   "https://app.klasse.ao/b",
                                   "http://ignored.klasse.ao")]
            path.write_text(json.dumps({"log": {"entries": entries}}))
            result = inventory_har(path)
            self.assertEqual(result, ["api.klasse.ao", "app.klasse.ao"])

    def test_reject_invalid(self):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "local.har"
            for content in ("{", '{"log":{"entries":[]}}',
                            '{"log":{"entries":[{"request":{"url":"https://user:pass@app.klasse.ao/"}}]}}',
                            '{"log":{"entries":[{"request":{"url":"https://app.klasse.ao:444/"}}]}}'):
                path.write_text(content)
                with self.assertRaises(ValueError):
                    inventory_har(path)


class QualifyTests(unittest.TestCase):
    def fixture(self, **changes):
        data = {
            ("ip", "-j", "link", "show"): json.dumps([
                {"ifname": "eth0", "link_type": "ether"}, {"ifname": "wlan0", "link_type": "ether"}]),
            ("iw", "dev"): "phy#0\n\tInterface wlan0\n",
            ("iw", "dev", "wlan0", "info"): "Interface wlan0\n\ttype managed\n\twiphy 0\n",
            ("iw", "dev", "wlan0", "link"): "Not connected.\n",
            ("iw", "phy", "phy0", "info"): "Wiphy phy0\n\tSupported interface modes:\n\t\t * managed\n\t\t * AP\n\tBand 1:\n",
            ("ip", "-j", "-4", "route", "show", "table", "all"): json.dumps([
                {"dst": "default", "dev": "eth0", "gateway": "192.168.18.1"},
                {"dst": "192.168.18.0/24", "dev": "eth0"}]),
        }
        data.update(changes.get("data", {}))
        return lambda command: data[tuple(command)]

    def qualify(self, run):
        return qualify("eth0", "wlan0", "10.83.42.0/24", run=run, platform="linux")

    def test_candidate_not_certification(self):
        result = self.qualify(self.fixture())
        self.assertEqual(result["status"], "hardware_candidate")
        self.assertTrue(all(result["checks"].values()))
        self.assertNotIn("192.168.18.1", json.dumps(result))

    def test_no_ap_or_active_wifi(self):
        for key, value in [
            (("iw", "phy", "phy0", "info"), "Supported interface modes:\n * AP/VLAN\n"),
            (("iw", "dev", "wlan0", "link"), "Connected to aa:bb:cc:dd:ee:ff"),
            (("iw", "dev"), "phy#0\n Interface wlan0\n Interface eth0\n"),
        ]:
            with self.subTest(key=key):
                self.assertEqual(self.qualify(self.fixture(data={key: value}))["status"],
                                 "qualification_incomplete")

    def test_overlap_and_alternative_default(self):
        key = ("ip", "-j", "-4", "route", "show", "table", "all")
        for routes in [
            [{"dst": "default", "dev": "eth0", "gateway": "192.168.18.1"},
             {"dst": "10.83.42.0/24", "dev": "eth0"}],
            [{"dst": "default", "dev": "wlan0", "gateway": "192.168.18.1"}],
        ]:
            with self.subTest(routes=routes):
                self.assertEqual(self.qualify(self.fixture(data={key: json.dumps(routes)}))["status"],
                                 "qualification_incomplete")

    def test_failure_and_unsupported_platform(self):
        def unavailable(command):
            raise FileNotFoundError("private output")
        result = self.qualify(unavailable)
        self.assertEqual(result["status"], "qualification_incomplete")
        self.assertNotIn("private output", json.dumps(result))
        self.assertEqual(qualify("eth0", "wlan0", "10.83.42.0/24",
                                 run=unavailable, platform="win32")["status"], "unsupported_platform")
        with self.assertRaises(ValueError):
            qualify("eth0", "eth0", "10.83.42.0/24", run=unavailable)
        with self.assertRaises(ValueError):
            qualify("eth0", "wlan0;reboot", "10.83.42.0/24", run=unavailable)


if __name__ == "__main__":
    unittest.main()
