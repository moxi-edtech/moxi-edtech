"""Tests for the staging upload error summary; never expose CLI output."""
import types
import unittest
import os
import sys
from pathlib import Path
from unittest.mock import patch
import cloudflare_stage_cli as cli

from cloudflare_homologacao import upload_failure_summary, verify_approved_dispatch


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

    def test_fiscal_approval_requires_exact_scope_and_app_version(self):
        e={"STAGE_CONFIRM_API_ORIGIN_QA":"true","GITHUB_RUN_ATTEMPT":"1",
            "STAGE_PERIMETER_ONLY":"true","STAGE_EXPECTED_QA_APP_VERSION":cli.FISCAL_APP_VERSION}
        self.assertTrue(cli.approval(e,cli.FISCAL_HEAD,"985"))
        for head,pr,changed in ((cli.HEAD,"985",{}),(cli.FISCAL_HEAD,"999",{}),
            (cli.FISCAL_HEAD,"985",{"STAGE_EXPECTED_QA_APP_VERSION":cli.FISCAL_AUTH_VERSION}),
            (cli.FISCAL_HEAD,"985",{"GITHUB_RUN_ATTEMPT":"2"}),
            (cli.FISCAL_HEAD,"985",{"STAGE_PERIMETER_ONLY":"false"})):
            with self.subTest(head=head,pr=pr,changed=changed),self.assertRaises(RuntimeError):
                cli.approval({**e,**changed},head,pr)

    def test_fiscal_approval_is_consumed_by_first_subsequent_dispatch(self):
        e={"GITHUB_RUN_ID":"555"}
        prior={"run_attempt":1,"status":"completed","conclusion":"failure","event":"workflow_dispatch"}
        runs={"workflow_runs":[{"id":555},{"id":52978196825}]}
        with patch("cloudflare_homologacao.gh",side_effect=[prior,runs]) as gh:
            verify_approved_dispatch(e,cli.FISCAL_HEAD)
            self.assertEqual(gh.call_args_list[0].args[0],"/actions/runs/52978196825")
        for changed_prior,changed_runs in (({**prior,"run_attempt":2},runs),
            ({**prior,"conclusion":"success"},runs),(prior,{"workflow_runs":[{"id":555},{"id":666}]})):
            with patch("cloudflare_homologacao.gh",side_effect=[changed_prior,changed_runs]),self.assertRaises(RuntimeError):
                verify_approved_dispatch(e,cli.FISCAL_HEAD)

    def test_fiscal_baseline_checks_both_workers_and_refuses_drift(self):
        values=[{"name":"SUPABASE_URL","type":"secret_text"}]
        binding=cli.compact_hash([[b["name"],b["type"]] for b in values])
        plain=cli.compact_hash([])
        with patch.dict(cli.FISCAL_BINDING_SHAS,{"auth":binding,"web":binding}),patch.dict(cli.PLAIN_SHAS,{"auth":plain,"web":plain}):
            for app,version,source in (("auth",cli.FISCAL_AUTH_VERSION,"api"),("web",cli.FISCAL_APP_VERSION,"dash")):
                data={"id":version,"resources":{"script":{"etag":cli.FISCAL_ETAGS[app]},"bindings":values}}
                service={"default_environment":{"script":{"last_deployed_from":source}}}
                self.assertEqual(cli.verify_baseline(app,version,cli.FISCAL_APP_VERSION,data,service,head=cli.FISCAL_HEAD),app=="auth")
                for changed in ({"id":"other"},{"resources":{"script":{"etag":"other"},"bindings":values}},
                    {"resources":{"script":{"etag":cli.FISCAL_ETAGS[app]},"bindings":values+[{"name":"SUPABASE_SERVICE_ROLE_KEY","type":"secret_text"}]}}):
                    with self.assertRaises(RuntimeError):
                        cli.verify_baseline(app,version,cli.FISCAL_APP_VERSION,{**data,**changed},service,head=cli.FISCAL_HEAD)
                with self.assertRaises(RuntimeError):
                    cli.verify_baseline(app,version,"other",data,service,head=cli.FISCAL_HEAD)
                with self.assertRaises(RuntimeError):
                    cli.verify_baseline(app,version,cli.FISCAL_APP_VERSION,data,{"default_environment":{"script":{"last_deployed_from":"cf_cli"}}},head=cli.FISCAL_HEAD)

    def test_fiscal_interactive_command_cannot_be_used_for_web_or_wrong_head(self):
        cmd=cli.command("auth",["workers","versions","create","--prebuilt","--message","GitHub homologacao "+cli.FISCAL_HEAD+" 555.1"])
        with patch.object(cli,"run_prompt",return_value="ok") as run:
            self.assertEqual(cli.interactive_upload(Path.cwd(),"auth",cmd,{},head=cli.FISCAL_HEAD),"ok")
            self.assertEqual(run.call_count,1)
            for app,head in (("web",cli.FISCAL_HEAD),("auth",cli.HEAD),("auth","a"*40)):
                with self.assertRaises(RuntimeError):cli.interactive_upload(Path.cwd(),app,cmd,{},head=head)
            self.assertEqual(run.call_count,1)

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
