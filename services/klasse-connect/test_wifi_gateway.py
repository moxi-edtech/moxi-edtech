import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

from wifi_gateway import render_ruleset

RULES = render_ruleset("eth0", "wlan0", "mesh0", "10.83.42.0/24", "10.83.42.1")


class RulesetInvariants(unittest.TestCase):
    def test_both_chains_default_drop_and_no_ipv6(self):
        self.assertEqual(RULES.count("policy drop;"), 2)
        self.assertNotIn("ip6", RULES)

    def test_forward_only_wifi_to_mesh_tcp443(self):
        forward = RULES.split("chain forward")[1].split("chain output")[0]
        accepts = [line.strip() for line in forward.splitlines() if " accept" in line]
        self.assertEqual(accepts, [
            "ct state established,related accept",
            'iifname "wlan0" oifname "mesh0" ip saddr 10.83.42.0/24 tcp dport 443 accept',
        ])

    def test_no_path_to_uplink_or_udp_egress(self):
        self.assertNotIn('oifname "eth0"', RULES)
        forward = RULES.split("chain forward")[1].split("chain output")[0]
        self.assertNotIn("udp", forward)

    def test_dns_only_to_local_resolver(self):
        self.assertIn('iifname "wlan0" ip saddr 10.83.42.0/24 udp dport { 53, 67 } accept', RULES)
        self.assertNotIn("dport 853", RULES)

    def test_output_is_not_a_block(self):
        self.assertIn("policy accept", RULES.split("chain output")[1])


class RulesetValidation(unittest.TestCase):
    def test_rejects_unsafe_or_overlapping_inputs(self):
        cases = [
            ("eth0", "eth0", "mesh0", "10.83.42.0/24", "10.83.42.1"),
            ("eth0", "wlan0", "eth0", "10.83.42.0/24", "10.83.42.1"),
            ("eth0", "wlan0", "mesh0", "8.8.8.0/24", "8.8.8.1"),
            ("eth0", "wlan0", "mesh0", "10.83.42.0/24", "10.83.43.1"),
            ("eth0", "wlan0", "mesh0", "10.83.42.0/24", "10.83.42.0"),
            ("eth0; flush ruleset", "wlan0", "mesh0", "10.83.42.0/24", "10.83.42.1"),
            ("eth0", "wlan0", "mesh0", "10.83.42.0/24", "dns.example.com"),
        ]
        for args in cases:
            with self.subTest(args=args), self.assertRaises(ValueError):
                render_ruleset(*args)


@unittest.skipUnless(shutil.which("nft"), "nftables not installed")
class RulesetSyntax(unittest.TestCase):
    def test_nft_parses_without_applying(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "candidate.nft"
            path.write_text(RULES, encoding="utf-8")
            result = subprocess.run(["nft", "-c", "-f", str(path)],
                                    capture_output=True, text=True, timeout=60)
            self.assertEqual(result.returncode, 0, result.stderr)


if __name__ == "__main__":
    unittest.main()
