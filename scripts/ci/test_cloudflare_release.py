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
    def test_placement_allowlist(self):
        for worker in ("klasse-auth", "klasse-app"):
            cfg = {"name":worker, "placement":{"region":release.PLACEMENT_REGION}}
            if worker == "klasse-app":
                cfg["env"] = {n:"true" for n in release.INSTITUTIONAL_FLAGS}
            release.check_cost_policy(cfg)
            for bad in ({"region":"aws:us-east-1"}, {"mode":"smart"}, {"region":release.PLACEMENT_REGION,"extra":True}, {}):
                with self.assertRaises(RuntimeError):
                    release.check_cost_policy({**cfg,"placement":bad})
        with self.assertRaises(RuntimeError):
            release.check_cost_policy({"name":"klasse-landing","placement":{"region":release.PLACEMENT_REGION}})

    def test_placement_verification_fails_closed(self):
        with patch.object(release,"api",side_effect=[{"placement":{}},{"placement":{"mode":"targeted","region":release.PLACEMENT_REGION}}]), patch.object(release.time,"sleep"):
            release.verify_placement("klasse-auth")
        with patch.object(release,"api",return_value={"placement":{}}), patch.object(release.time,"sleep"):
            with self.assertRaisesRegex(RuntimeError,"Regional placement not confirmed"):
                release.verify_placement("klasse-app")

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
        with patch.object(release,"api",return_value={"id":"v","resources":{"bindings":bindings}}):
            with self.assertRaises(RuntimeError):release.verify_bindings("auth","v")
    def test_missing_secret_fails_closed(self):
        with patch.object(release,"api",return_value={"id":"v","resources":{"bindings":[]}}), patch.object(release.time,"sleep"):
            with self.assertRaises(RuntimeError):release.verify_bindings("web","v")
    def test_web_only_allows_two_literal_flags(self):
        cfg = {"name":"klasse-app","env":{"ASSETS":{}, **{n:{"type":"text","value":"true"} for n in release.INSTITUTIONAL_FLAGS}}}
        release.check_cost_policy(cfg)
        for binding in ({"type":"kv_namespace","value":"true"}, {"type":"text","value":"false"}):
            with self.assertRaises(RuntimeError):
                release.check_cost_policy({**cfg, "env":{**cfg["env"],"KLASSE_INSTITUTIONAL_PORTAL":binding}})
        with self.assertRaises(RuntimeError):
            release.check_cost_policy({**cfg,"name":"klasse-landing"})

    def test_version_binding_verification_retries_without_losing_secrets(self):
        required = release.REQUIRED_BINDINGS["landing"] | {"EXISTING"}
        bindings = [{"name":n,"type":"secret_text"} for n in required]
        with patch.object(release,"api",side_effect=[{"id":"v","resources":{"bindings":[]}},{"id":"v","resources":{"bindings":bindings}}]) as api, patch.object(release.time,"sleep") as sleep:
            self.assertEqual(release.verify_bindings("landing","v",{"EXISTING"}),required)
            self.assertTrue(all(call.args[0] == "/workers/scripts/klasse-landing/versions/v" for call in api.call_args_list))
            sleep.assert_called_once()

    def test_runtime_flags_and_previous_secrets_required(self):
        bindings = [{"name":n,"type":"secret_text"} for n in release.REQUIRED_BINDINGS["web"]|{"EXISTING"}]
        flags = [{"name":n,"type":"plain_text","text":"true"} for n in release.INSTITUTIONAL_FLAGS]
        with patch.object(release,"api",return_value={"id":"v","resources":{"bindings":bindings+flags}}):
            release.verify_bindings("web","v",{"EXISTING"},require_flags=True)
        with patch.object(release,"api",return_value={"id":"v","resources":{"bindings":bindings}}), patch.object(release.time,"sleep"):
            with self.assertRaises(RuntimeError):
                release.verify_bindings("web","v",{"EXISTING"},require_flags=True)

    def test_outdated_main_does_not_deploy(self):
        with patch.dict(os.environ,{"GITHUB_REF":"refs/heads/main","GITHUB_EVENT_NAME":"push","GITHUB_REPOSITORY":"moxi-edtech/moxi-edtech","CLOUDFLARE_ACCOUNT_ID":release.ACCOUNT,"CLOUDFLARE_API_TOKEN":"test","GITHUB_SHA":"old"},clear=True), patch.object(release,"check"), patch.object(release,"current_main",return_value="new"), patch.object(release,"api") as api:
            release.deploy();api.assert_not_called()

    def version(self, value):
        return [{"version_id":value,"percentage":100}]

    def test_cli_uses_exact_version(self):
        v = "fb7fb714-dd7b-4a8b-9ac1-466e866cb780"
        self.assertEqual(release.deployed_version("Deploy complete\nCurrent Version ID: "+v), self.version(v))
        self.assertIsNone(release.deployed_version("Deploy complete"))
        self.assertIsNone(release.deployed_version("Current Version ID: "+v+"\nCurrent Version ID: 47e645de-67dc-454a-aa59-3cdd65942247"))

    def test_activation_waits_for_propagation(self):
        old,new = self.version("old"),self.version("new")
        with patch.object(release,"get_deployment",side_effect=[{"id":"old-deploy","versions":old},{"id":"new-deploy","versions":new}]), patch.object(release.time,"sleep") as sleep:
            release.wait_for_deployment("klasse-app",new,old)
            sleep.assert_called_once_with(release.ACTIVATION_DELAY)

    def test_activation_rejects_unrelated_version(self):
        with patch.object(release,"get_deployment",return_value={"id":"other","versions":self.version("other")}), patch.object(release.time,"sleep") as sleep:
            with self.assertRaisesRegex(RuntimeError,"Unexpected active version"):
                release.wait_for_deployment("klasse-app",self.version("new"),self.version("old"))
            sleep.assert_not_called()

    def test_activation_timeout_is_bounded(self):
        with patch.object(release,"get_deployment",return_value={"id":"old-deploy","versions":self.version("old")}) as reads, patch.object(release.time,"sleep") as sleep:
            with self.assertRaisesRegex(RuntimeError,"Timed out"):
                release.wait_for_deployment("klasse-app",self.version("new"),self.version("old"))
            self.assertEqual(reads.call_count,release.ACTIVATION_ATTEMPTS)
            self.assertEqual(sleep.call_count,release.ACTIVATION_ATTEMPTS-1)

    def test_rollback_restores_even_if_initial_read_is_stale(self):
        old,new = self.version("old"),self.version("new")
        with patch.object(release,"get_deployment",side_effect=[{"id":"original","versions":old},{"id":"original","versions":old},{"id":"new","versions":new},{"id":"restoration","versions":old}]), patch.object(release,"api",return_value={"id":"restoration"}) as api, patch.object(release.time,"sleep") as sleep:
            release.rollback_worker("klasse-app",old,new,"sha")
            api.assert_called_once()
            self.assertEqual(api.call_args.args[1]["versions"],old)
            self.assertEqual(sleep.call_count,2)

    def test_rollback_refuses_unrelated_version(self):
        with patch.object(release,"get_deployment",return_value={"id":"unrelated","versions":self.version("other"),"annotations":{"workers/message":"other release"}}), patch.object(release,"api") as api:
            with self.assertRaisesRegex(RuntimeError,"Unrelated deployment"):
                release.rollback_worker("klasse-app",self.version("old"),self.version("new"),"sha")
            api.assert_not_called()

    def test_rollback_requires_exact_restoration_id(self):
        old,new=self.version("old"),self.version("new")
        with patch.object(release,"get_deployment",return_value={"id":"original","versions":old}), patch.object(release,"api",return_value={"id":"restoration"}), patch.object(release.time,"sleep"):
            with self.assertRaisesRegex(RuntimeError,"Timed out"):
                release.rollback_worker("klasse-auth",old,new,"sha")

if __name__ == "__main__":
    unittest.main()
