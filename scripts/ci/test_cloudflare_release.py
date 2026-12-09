import os
import unittest
from unittest.mock import patch
import cloudflare_release as release

class ReleaseTests(unittest.TestCase):
    def test_cost_policy_blocks_new_resources(self):
        release.check_cost_policy({"env":{"ASSETS":{}}, "limits":{"cpuMs":1000,"subrequests":100}})
        for config in [{"containers":[]}, {"env":{"NATIVE":{}}}, {"limits":{"cpuMs":1001}}, {"limits":{"subrequests":101}}]:
            with self.subTest(config=config), self.assertRaises(RuntimeError):
                release.check_cost_policy(config)
    def test_denies_non_main_and_pull_request(self):
        for ref,event in [("refs/heads/test","push"),("refs/heads/main","pull_request")]:
            with patch.dict(os.environ,{"GITHUB_REF":ref,"GITHUB_EVENT_NAME":event,"GITHUB_REPOSITORY":"moxi-edtech/moxi-edtech","CLOUDFLARE_ACCOUNT_ID":release.ACCOUNT,"CLOUDFLARE_API_TOKEN":"test"},clear=True), patch.object(release,"api") as api:
                with self.assertRaises(RuntimeError):release.deploy()
                api.assert_not_called()
    def test_rejects_split_traffic(self):
        with patch.object(release,"api",return_value={"deployments":[{"versions":[{"version_id":"a","percentage":50},{"version_id":"b","percentage":50}]}]}):
            with self.assertRaises(RuntimeError):release.get_versions("klasse-app")
    def test_auth_rejects_privileged_binding(self):
        bindings=[{"name":n,"type":"secret_text"} for n in release.REQUIRED_BINDINGS["auth"]|{"SUPABASE_SERVICE_ROLE_KEY"}]
        with patch.object(release,"api",return_value={"bindings":bindings}):
            with self.assertRaises(RuntimeError):release.verify_bindings("auth")
    def test_missing_secret_fails_closed(self):
        with patch.object(release,"api",return_value={"bindings":[]}):
            with self.assertRaises(RuntimeError):release.verify_bindings("web")
    def test_outdated_main_does_not_deploy(self):
        with patch.dict(os.environ,{"GITHUB_REF":"refs/heads/main","GITHUB_EVENT_NAME":"push","GITHUB_REPOSITORY":"moxi-edtech/moxi-edtech","CLOUDFLARE_ACCOUNT_ID":release.ACCOUNT,"CLOUDFLARE_API_TOKEN":"test","GITHUB_SHA":"old"},clear=True), patch.object(release,"check"), patch.object(release,"current_main",return_value="new"), patch.object(release,"api") as api:
            release.deploy();api.assert_not_called()

if __name__ == "__main__":
    unittest.main()
