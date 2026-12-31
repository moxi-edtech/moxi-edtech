"""Tests for the staging upload error summary; never expose CLI output."""
import types
import unittest
import os
import sys
from pathlib import Path
from unittest.mock import patch
import cloudflare_stage_cli as cli

from cloudflare_homologacao import upload_failure_summary


class SafeUploadDiagnostics(unittest.TestCase):
    def test_classified_limit_and_codes(self):
        result = upload_failure_summary("web", types.SimpleNamespace(
            returncode=1, stdout="HTTP status: 413 Request too large [code: 10021] token=super-secret"))
        for value in ("app=web", "exit=1", "413", "10021", "bundle-size"):
            self.assertIn(value, result)
        self.assertNotIn("super-secret", result)

    def test_api_response(self):
        result = upload_failure_summary("auth", types.SimpleNamespace(
            returncode=1, stdout="API request failed status 403 code: 10000 private=opaque-value"))
        for value in ("app=auth", "403", "10000", "api-request"):
            self.assertIn(value, result)
        self.assertNotIn("opaque-value", result)

    def test_network_error(self):
        result = upload_failure_summary("web", types.SimpleNamespace(
            returncode=1, stdout="Error: fetch failed ECONNRESET"))
        self.assertIn("network", result)

    def test_unknown_output(self):
        result = upload_failure_summary("web", types.SimpleNamespace(
            returncode=1, stdout="garbage p=very-secret"))
        self.assertIn("unclassified", result)
        self.assertNotIn("very-secret", result)

    def test_api_origin_and_pnpm_classification_never_leaks_raw_output(self):
        for raw, expected in ((cli.WARNING+"\nAborting the upload operation because of conflicts.", "api-origin-confirmation"),
                              ("ERR_PNPM_RECURSIVE_EXEC_FIRST_FAIL command not found: secret-user", "command-not-found"),
                              ("Unknown argument: hidden-credential", "invalid-cli-argument")):
            result=cli.summary("auth",types.SimpleNamespace(returncode=1,stdout=raw+"\nopaque=secret-value"))
            self.assertIn(expected,result)
            self.assertIn("output_bytes=",result)
            self.assertNotIn("secret-value",result)
            self.assertNotIn("hidden-credential",result)

    def test_approval_is_exact_candidate_and_first_attempt_only(self):
        e={"STAGE_CONFIRM_API_ORIGIN_QA":"true","GITHUB_RUN_ATTEMPT":"1",
            "STAGE_PERIMETER_ONLY":"true","STAGE_EXPECTED_QA_APP_VERSION":"abc01234-5678-4567-8abc-123456789012"}
        self.assertTrue(cli.approval(e,cli.HEAD,"999"))
        self.assertFalse(cli.approval({},cli.HEAD,"999"))
        for changed in ({"GITHUB_RUN_ATTEMPT":"2"},{"STAGE_PERIMETER_ONLY":"false"},
                        {"STAGE_EXPECTED_QA_APP_VERSION":"main"},{"STAGE_CONFIRM_API_ORIGIN_QA":"false"}):
            with self.subTest(changed=changed),self.assertRaises(RuntimeError):
                cli.approval({**e,**changed},cli.HEAD,"999")
        with self.assertRaises(RuntimeError):cli.approval(e,"a"*40,"999")
        with self.assertRaises(RuntimeError):cli.approval(e,cli.HEAD,"996")

    def test_exact_active_version_code_binding_and_source(self):
        values=[{"name":"SUPABASE_URL","type":"secret_text"},
                {"name":"KLASSE_AUTH_URL","type":"plain_text","text":"synthetic"}]
        binding=cli.compact_hash([[b["name"],b["type"]] for b in values])
        plain=cli.compact_hash([["KLASSE_AUTH_URL","synthetic"]])
        app_version="abc01234-5678-4567-8abc-123456789012"
        with patch.dict(cli.BINDING_SHAS,{"auth":binding,"web":binding}),patch.dict(cli.PLAIN_SHAS,{"auth":plain,"web":plain}):
            for app,version,source in (("auth",cli.AUTH_VERSION,"api"),("web",app_version,"dash")):
                data={"id":version,"resources":{"script":{"etag":cli.ETAGS[app]},"bindings":values}}
                service={"default_environment":{"script":{"last_deployed_from":source}}}
                self.assertEqual(cli.verify_baseline(app,version,app_version,data,service),app=="auth")
                for changed in ({"id":"other"},{"resources":{"script":{"etag":"other"},"bindings":values}},
                                {"resources":{"script":{"etag":cli.ETAGS[app]},"bindings":values+[{"name":"OTHER","type":"secret_text"}]}},
                                {"resources":{"script":{"etag":cli.ETAGS[app]},"bindings":[values[0],{"name":"KLASSE_AUTH_URL","type":"plain_text","text":"other"}]}}):
                    with self.assertRaises(RuntimeError):
                        cli.verify_baseline(app,version,app_version,{**data,**changed},service)
                with self.assertRaises(RuntimeError):
                    cli.verify_baseline(app,version,app_version,data,{"default_environment":{"script":{"last_deployed_from":"cf_cli"}}})

    def test_only_exact_api_warning_and_complete_confirmation_get_one_key(self):
        expected=cli.WARNING+"\n"+cli.EXPLANATION+"\n◇ "+cli.QUESTION+"\n│ ○ Yes / ● No"
        self.assertEqual(cli.prompt_action(expected),"accept")
        self.assertEqual(cli.prompt_action(expected,accepted=True),"wait")
        self.assertEqual(cli.prompt_action(cli.WARNING),"wait")
        self.assertEqual(cli.prompt_action(cli.WARNING+"\n"+cli.QUESTION),"deny")
        self.assertEqual(cli.prompt_action(cli.QUESTION+"\nYes / No"),"deny")
        self.assertEqual(cli.prompt_action("set via the Cloudflare Dashboard\n"+expected),"deny")
        self.assertEqual(cli.prompt_action(expected+"\nDo you want to continue?"),"deny")

    def test_real_pty_accepts_once_and_denies_unrelated_prompt_without_log(self):
        def invoke(text):
            script="import sys,tty;tty.setraw(sys.stdin.fileno());print("+repr(text)+",flush=True); c=sys.stdin.read(1);sys.exit(0 if c=='y' else 8)"
            return cli.run_prompt(Path.cwd(),[sys.executable,"-c",script],{"PATH":os.getenv("PATH","")},3,"auth")
        expected=cli.WARNING+"\n"+cli.EXPLANATION+"\n"+cli.QUESTION+"\n○ Yes / ● No"
        result=invoke(expected)
        self.assertEqual(result.returncode,0)
        result=invoke(cli.QUESTION+"\nYes / No\nopaque=never-print")
        self.assertNotEqual(result.returncode,0)
        self.assertIn("unknown-prompt",cli.summary("auth",result))
        self.assertNotIn("never-print",cli.summary("auth",result))

    def test_dry_run_refuses_any_credential_and_uses_only_dry_run_flag(self):
        with patch.dict(os.environ,{"STAGE_CF_API_TOKEN":"secret"},clear=True),patch.object(cli.subprocess,"run") as run,self.assertRaises(RuntimeError):
            cli.dry_run(Path.cwd(),"auth")
        run.assert_not_called()
        responses=[types.SimpleNamespace(returncode=0,stdout=cli.VERSION+"\n"),
                   types.SimpleNamespace(returncode=0,stdout="--prebuilt --dry-run without actually uploading"),
                   types.SimpleNamespace(returncode=0,stdout="synthetic dry run")]
        with patch.dict(os.environ,{"PATH":"/bin","CLOUDFLARE_ACCOUNT_ID":"not-a-token","PRIVATE_UNKNOWN":"secret"},clear=True),patch.object(cli.subprocess,"run",side_effect=responses) as run:
            cli.dry_run(Path.cwd(),"auth")
        args=[c.args[0] for c in run.call_args_list]
        self.assertEqual(args[-1][:10],cli.command("auth",["workers","versions","create","--prebuilt","--dry-run"]))
        self.assertNotIn("PRIVATE_UNKNOWN",run.call_args.kwargs["env"])
        self.assertNotIn("CLOUDFLARE_ACCOUNT_ID",run.call_args.kwargs["env"])


if __name__ == "__main__":
    unittest.main()
