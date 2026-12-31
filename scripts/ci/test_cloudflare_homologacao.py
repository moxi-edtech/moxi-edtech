import io
import os
import unittest
from unittest.mock import patch, MagicMock
import cloudflare_homologacao as stage
from test_cloudflare_homologacao_diagnostics import SafeUploadDiagnostics  # included by existing CI discovery

HEAD="a"*40
CONTEXT={"GITHUB_REF":"refs/heads/main","GITHUB_REPOSITORY":stage.REPO,
         "GITHUB_EVENT_NAME":"workflow_dispatch","KLASSE_CF_TARGET":"homologacao",
         "STAGE_HEAD":HEAD,"STAGE_PR":"840","GITHUB_RUN_ID":"123","GITHUB_RUN_ATTEMPT":"1"}

class StageTests(unittest.TestCase):
    def test_only_main_manual_exact_head(self):
        for overrides in ({"GITHUB_REF":"refs/heads/feature"},{"GITHUB_EVENT_NAME":"pull_request"},
                          {"KLASSE_CF_TARGET":"production"},{"STAGE_HEAD":"main"},{"STAGE_PR":"840;exit"},
                          {"GITHUB_REPOSITORY":"fork/moxi-edtech"}):
            with self.subTest(overrides=overrides),patch.dict(os.environ,{**CONTEXT,**overrides},clear=True),self.assertRaises(RuntimeError):
                stage.context()

    def test_wrong_deployment_credential_fails_before_api_mutation(self):
        env={**CONTEXT,"CLOUDFLARE_ACCOUNT_ID":stage.ACCOUNT,"STAGE_CF_TOKEN_ID":"a"*32,
             "STAGE_CF_API_TOKEN":"stage-token","STAGE_PERIMETER_ONLY":"true"}
        with patch.dict(os.environ,env,clear=True),patch.object(stage,"get_json",return_value={"success":True,"result":{"status":"active","id":"b"*32}}),patch.object(stage,"cf") as cf,self.assertRaisesRegex(RuntimeError,"Wrong staging-only"):
            stage.deploy()
        cf.assert_not_called()
        with patch.dict(os.environ,{**env,"CLOUDFLARE_API_TOKEN":"production-token"},clear=True),patch.object(stage,"get_json") as api,self.assertRaisesRegex(RuntimeError,"contaminated"):
            stage.deploy()
        api.assert_not_called()

    def test_stage_api_cannot_target_production(self):
        with patch.object(stage.shared,"api") as api,self.assertRaisesRegex(RuntimeError,"Non-staging"):
            stage.cf("/workers/scripts/klasse-app/deployments",{})
        api.assert_not_called()

    def test_fork_and_drift_rejected(self):
        good={"state":"open","draft":False,"head":{"sha":HEAD,"repo":{"full_name":stage.REPO}},
              "base":{"ref":"main","repo":{"full_name":stage.REPO}}}
        for pr in ({**good,"draft":True},{**good,"head":{"sha":"b"*40,"repo":{"full_name":stage.REPO}}},
                   {**good,"head":{"sha":HEAD,"repo":{"full_name":"fork/repo"}}}):
            with patch.dict(os.environ,CONTEXT,clear=True),patch.object(stage,"gh",return_value=pr) as gh,self.assertRaisesRegex(RuntimeError,"same-repo"):
                stage.candidate()
            gh.assert_called_once()

    def test_exact_full_workflow_required(self):
        pr={"state":"open","draft":False,"head":{"sha":HEAD,"repo":{"full_name":stage.REPO}},
              "base":{"ref":"main","repo":{"full_name":stage.REPO}}}
        run={"id":1,"head_sha":HEAD,"event":"pull_request","pull_requests":[{"number":840}],
             "workflow_id":99,"run_number":1,"run_attempt":1,"status":"completed","conclusion":"success"}
        for workflow in ({"workflow_runs":[{**run,"conclusion":"failure"}]}, {"workflow_runs":[]}):
            with patch.dict(os.environ,CONTEXT,clear=True),patch.object(stage,"gh",side_effect=[pr,workflow]),self.assertRaises(RuntimeError):
                stage.candidate()
        other={**run,"workflow_id":100,"conclusion":"failure"}
        with patch.dict(os.environ,CONTEXT,clear=True),patch.object(stage,"gh",side_effect=[pr,{"workflow_runs":[run]},{"total_count":2,"workflow_runs":[run,other]}]),self.assertRaisesRegex(RuntimeError,"incomplete"):
            stage.candidate()
        jobs={"jobs":[{"name":"validate","conclusion":"success","steps":[{"name":"Full web unit suite before merge (no exclusions)","conclusion":"success"}]}]}
        with patch.dict(os.environ,CONTEXT,clear=True),patch.object(stage,"gh",side_effect=[pr,{"workflow_runs":[run]},{"total_count":1,"workflow_runs":[run]},jobs]):
            stage.candidate()

    def check_replay(self, accept="true", run=None, jobs=None, total=None):
        path=".github/workflows/klasse-connect-full-schema.yml"
        pr={"state":"open","draft":False,"head":{"sha":HEAD,"repo":{"full_name":stage.REPO}},
              "base":{"ref":"main","repo":{"full_name":stage.REPO}}}
        green={"id":1,"head_sha":HEAD,"event":"pull_request","pull_requests":[{"number":840}],
               "workflow_id":99,"run_number":1,"run_attempt":1,"status":"completed","conclusion":"success"}
        replay={**green,"id":2,"workflow_id":100,"path":path,"conclusion":"failure",**(run or {})}
        if jobs is None:jobs=[self.replay_job(),{"name":"web-contract","conclusion":"success"}]
        validate={"jobs":[{"name":"validate","conclusion":"success","steps":[{"name":"Full web unit suite before merge (no exclusions)","conclusion":"success"}]}]}
        def gh(url):
            if url.startswith("/pulls/"):return pr
            if "cloudflare-production.yml" in url:return {"workflow_runs":[green]}
            if url.startswith("/actions/runs?"):return {"total_count":2,"workflow_runs":[green,replay]}
            if url.startswith("/actions/runs/2/"):return {"total_count":len(jobs) if total is None else total,"jobs":jobs}
            if url.startswith("/actions/runs/1/"):return validate
            raise AssertionError(url)
        with patch.dict(os.environ,{**CONTEXT,"STAGE_ACCEPT_REPLAY_FAILURE":accept},clear=True),patch.object(stage,"gh",side_effect=gh):
            stage.candidate()

    def replay_job(self, step=None, **overrides):
        name=stage.REPLAY_STEPS[".github/workflows/klasse-connect-full-schema.yml"]
        return {"name":"full-schema","conclusion":"failure","steps":[{"name":"Set up job","conclusion":"success"},
                {"name":step or name,"conclusion":"failure"},{"name":"later","conclusion":"skipped"}],**overrides}

    def test_replay_failure_accepted_only_when_requested(self):
        self.check_replay()
        for accept in ("false","","TRUE","1"):
            with self.subTest(accept=accept),self.assertRaisesRegex(RuntimeError,"not green"):self.check_replay(accept=accept)

    def test_replay_exception_never_hides_another_failure(self):
        job=self.replay_job
        two=job(); two["steps"]=two["steps"]+[{"name":"other","conclusion":"failure"}]
        cases={"other workflow":{"run":{"path":".github/workflows/klasse-portal-consolidation.yml"}},
               "missing path":{"run":{"path":None}},
               "still running":{"run":{"status":"in_progress","conclusion":None}},
               "cancelled":{"run":{"conclusion":"cancelled"}},
               "timed out":{"run":{"conclusion":"timed_out"}},
               "other step":{"jobs":[job(step="Stage audited historical replay and compile forward migration")]},
               "two steps":{"jobs":[two]},
               "no steps":{"jobs":[job(steps=[])]},
               "other job":{"jobs":[job(name="web-contract")]},
               "second failed job":{"jobs":[job(),{"name":"web-contract","conclusion":"failure"}]},
               "pending job":{"jobs":[job(),{"name":"web-contract","conclusion":None}]},
               "truncated jobs":{"total":101},"no jobs":{"jobs":[]}}
        for name,case in cases.items():
            with self.subTest(name),self.assertRaisesRegex(RuntimeError,"not green"):self.check_replay(**case)

    def test_replay_steps_exist_in_workflows(self):
        for path,step in stage.REPLAY_STEPS.items():
            text=(stage.ROOT/path).read_text()
            self.assertIn("\n  full-schema:\n",text)
            self.assertEqual(text.count("- name: "+step+"\n"),1)

    def test_path_traversal_rejected(self):
        for name in ("/etc/passwd","auth/../secrets","auth\\..\\secrets","./x","x//y"):
            with self.subTest(name=name),self.assertRaises(RuntimeError):stage.safe_name(name)

    def test_production_supabase_key_and_urls_rejected_before_network(self):
        with patch.dict(os.environ,CONTEXT,clear=True),patch("urllib.request.build_opener") as opener,self.assertRaisesRegex(RuntimeError,"build environment"):
            stage.build_env()
        opener.assert_not_called()
        env={**CONTEXT,
             "NEXT_PUBLIC_SUPABASE_URL":"https://"+stage.PROJECT+".supabase.co",
             "NEXT_PUBLIC_KLASSE_K12_URL":stage.APP,"NEXT_PUBLIC_KLASSE_AUTH_URL":stage.AUTH,
             "NEXT_PUBLIC_KLASSE_FORMACAO_URL":stage.APP,"NEXT_PUBLIC_BASE_URL":stage.APP,
             "NEXT_PUBLIC_APP_URL":stage.APP,"NEXT_PUBLIC_VALIDATION_BASE_URL":stage.APP,
             "NEXT_PUBLIC_KLASSE_COOKIE_DOMAIN":"","NEXT_PUBLIC_KLASSE_AUTH_COOKIE_DOMAIN":"",
             "NEXT_PUBLIC_KLASSE_COOKIE_SAMESITE":"lax","NEXT_PUBLIC_KLASSE_AUTH_COOKIE_SAMESITE":"lax",
             **{f:"true" for f in stage.FLAGS},"KLASSE_INSTITUTIONAL_PORTAL":"true"}
        import json,base64
        payload=base64.urlsafe_b64encode(json.dumps({"ref":"production","role":"anon"}).encode()).decode()
        with patch.dict(os.environ,{**env,"NEXT_PUBLIC_SUPABASE_ANON_KEY":"x."+payload+".y"},clear=True),patch("urllib.request.build_opener") as opener,self.assertRaisesRegex(RuntimeError,"Not the staging anon key"):
            stage.build_env()
        opener.assert_not_called()

    def test_opaque_public_key_bound_to_stage_gateway(self):
        import urllib.error
        env={**CONTEXT,
             "NEXT_PUBLIC_SUPABASE_URL":"https://"+stage.PROJECT+".supabase.co",
             "NEXT_PUBLIC_KLASSE_K12_URL":stage.APP,"NEXT_PUBLIC_KLASSE_AUTH_URL":stage.AUTH,
             "NEXT_PUBLIC_KLASSE_FORMACAO_URL":stage.APP,"NEXT_PUBLIC_BASE_URL":stage.APP,
             "NEXT_PUBLIC_APP_URL":stage.APP,"NEXT_PUBLIC_VALIDATION_BASE_URL":stage.APP,
             "NEXT_PUBLIC_KLASSE_COOKIE_DOMAIN":"","NEXT_PUBLIC_KLASSE_AUTH_COOKIE_DOMAIN":"",
             "NEXT_PUBLIC_KLASSE_COOKIE_SAMESITE":"lax","NEXT_PUBLIC_KLASSE_AUTH_COOKIE_SAMESITE":"lax",
             **{f:"true" for f in stage.FLAGS},"KLASSE_INSTITUTIONAL_PORTAL":"true",
             "NEXT_PUBLIC_SUPABASE_ANON_KEY":"sb_"+"publishable_"+"x"*32}
        key=env["NEXT_PUBLIC_SUPABASE_ANON_KEY"]
        url=env["NEXT_PUBLIC_SUPABASE_URL"]+"/auth/v1/health"
        def gateway(req,timeout):
            self.assertEqual(req.full_url,url)
            if req.get_header("Apikey")==key:
                response=MagicMock();response.__enter__.return_value.status=200
                return response
            self.assertIsNone(req.get_header("Apikey"))
            raise urllib.error.HTTPError(url,401,"Unauthorized",{},None)
        with patch.dict(os.environ,env,clear=True),patch("urllib.request.build_opener") as opener:
            opener.return_value.open.side_effect=gateway
            stage.build_env()
            self.assertEqual(opener.return_value.open.call_count,2)
        with patch.dict(os.environ,{**env,"NEXT_PUBLIC_SUPABASE_ANON_KEY":"sb_"+"secret_"+"x"*32},clear=True),patch("urllib.request.build_opener") as opener,self.assertRaises(RuntimeError):
            stage.build_env()
        opener.assert_not_called()

    def test_access_guard_and_runtime_health_are_distinct(self):
        blocked=(302,{"Location":"https://test.cloudflareaccess.com/cdn-cgi/access/login"},b"")
        with patch.object(stage,"probe",return_value=blocked) as probe:
            stage.smoke("web",True)
            probe.assert_called_once()
        with patch.object(stage,"probe",return_value=(200,{},b"")) as probe,self.assertRaisesRegex(RuntimeError,"perimeter"):
            stage.smoke("web",True)
        with patch.object(stage,"probe",side_effect=[blocked,(200,{},b'{"ok":true,"auth":{"ok":true},"supabase":{"host":"production"},"env":{"hasServiceKey":false}}')]),self.assertRaisesRegex(RuntimeError,"isolation"):
            stage.smoke("web",False)

    def test_version_upload_config_matches_existing_access_perimeter(self):
        import json, tempfile
        from pathlib import Path
        with tempfile.TemporaryDirectory() as tmp:
            tree=Path(tmp)
            out=tree/stage.WORKER
            (out/"bundle").mkdir(parents=True)
            (tree/"config.json").write_text(json.dumps({"producer":{"name":"@cloudflare/vite-plugin","version":"2.0.0-rc.0"},"buildContext":{"isPreview":False,"mode":"production"}}))
            (out/"bundle/index.js").write_text(stage.PROJECT+".supabase.co")
            (out/"vinext-externals.json").write_text("[]")
            cfg={"name":stage.WORKERS["web"],"workersDev":False,"previewUrls":False,
                 "compatibilityDate":"2026-11-23","compatibilityFlags":["nodejs_compat"],
                 "env":{"ASSETS":{"type":"assets"}},
                 "assets":{"htmlHandling":"none","notFoundHandling":"none","runWorkerFirst":["/*","!/_next/static/*","!/*/_next/static/*"]},
                 "manifest":{"type":"partial","mainModule":"index.js","modules":{}},
                 "observability":{"enabled":True,"redactQueryString":True,"logs":{"enabled":True,"headSamplingRate":0.1},"traces":{"enabled":True,"headSamplingRate":0.05}}}
            config=out/"worker.config.json"
            config.write_text(json.dumps(cfg))
            stage.verify_config("web",tree,generated=True)
            for bad in ({"workersDev":True},{"previewUrls":True},{"domains":["unsafe.example"]}):
                config.write_text(json.dumps({**cfg,**bad}))
                with self.assertRaisesRegex(RuntimeError,"exposure"):
                    stage.verify_config("web",tree,generated=True)
            cfg["env"]["KLASSE_AUTH_URL"]={"type":"text","value":stage.AUTH+"/login"}
            config.write_text(json.dumps(cfg))
            with self.assertRaisesRegex(RuntimeError,"exposure"):
                stage.verify_config("web",tree)
            cfg["workersDev"]=True
            config.write_text(json.dumps(cfg))
            stage.verify_config("web",tree)
            for bad in ({"previewUrls":True},{"workersDev":False},{"domains":["unsafe.example"]}):
                config.write_text(json.dumps({**cfg,**bad}))
                with self.assertRaisesRegex(RuntimeError,"exposure"):
                    stage.verify_config("web",tree)

    def test_stage_binding_verification_rejects_service_key(self):
        names=[{"name":name,"type":"secret_text"} for name in stage.REQUIRED|{"SUPABASE_SERVICE_ROLE_KEY"}]
        with patch.object(stage,"cf",return_value={"id":"v","resources":{"bindings":names}}),self.assertRaisesRegex(RuntimeError,"privileged"):
            stage.bindings("auth","v")

    def test_failed_smoke_rolls_back_both_workers_in_reverse_order(self):
        env={**CONTEXT,"CLOUDFLARE_ACCOUNT_ID":stage.ACCOUNT,"STAGE_CF_TOKEN_ID":"a"*32,
             "STAGE_CF_API_TOKEN":"stage-token","STAGE_PERIMETER_ONLY":"true"}
        old={w:[{"version_id":"old-"+a,"percentage":100}] for a,w in stage.WORKERS.items()}
        current=old.copy()
        transitions=[]
        def cf(path,body=None):
            worker=next(w for w in old if "/"+w+"/" in path)
            if path.endswith("/versions"):
                return {"items":[{"id":"new-"+worker,"annotations":{"workers/message":"GitHub homologacao "+HEAD+" 123.1"}}]}
            if path.endswith("/deployments"):
                current[worker]=body["versions"]
                transitions.append((worker,body["versions"]))
                return {"id":"activation"}
            raise AssertionError(path)
        def active(worker):
            return {"id":"activation","versions":current[worker]}
        called=[]
        def smoke(app,perimeter):
            called.append(app)
            if len(called)>2:raise RuntimeError("smoke failed")
        token={"success":True,"result":{"status":"active","id":"a"*32}}
        with patch.dict(os.environ,env,clear=True),patch.object(stage,"get_json",return_value=token),patch.object(stage,"candidate"),patch.object(stage,"verify_config"),patch.object(stage,"subdomain"),patch.object(stage,"active",side_effect=active),patch.object(stage,"bindings",return_value=({"secret"},{})),patch.object(stage,"cf",side_effect=cf),patch.object(stage,"smoke",side_effect=smoke),patch.object(stage.subprocess,"run",return_value=MagicMock(returncode=0)),patch.object(stage.time,"sleep"),self.assertRaisesRegex(RuntimeError,"smoke failed"):
            stage.deploy()
        self.assertEqual([w for w,_ in transitions],list(stage.WORKERS.values())+list(reversed(stage.WORKERS.values())))
        self.assertEqual(current,old)

    def test_failed_second_upload_never_activates_first(self):
        env={**CONTEXT,"CLOUDFLARE_ACCOUNT_ID":stage.ACCOUNT,"STAGE_CF_TOKEN_ID":"a"*32,
             "STAGE_CF_API_TOKEN":"stage-token","STAGE_PERIMETER_ONLY":"true"}
        token={"success":True,"result":{"status":"active","id":"a"*32}}
        old=[{"version_id":"old","percentage":100}]
        version={"items":[{"id":"new","annotations":{"workers/message":"GitHub homologacao "+HEAD+" 123.1"}}]}
        with patch.dict(os.environ,env,clear=True),patch.object(stage,"get_json",return_value=token),patch.object(stage,"candidate"),patch.object(stage,"verify_config"),patch.object(stage,"subdomain"),patch.object(stage,"active",return_value={"versions":old}),patch.object(stage,"bindings",return_value=({"secret"},{})),patch.object(stage,"cf",return_value=version) as cf,patch.object(stage,"smoke"),patch.object(stage.subprocess,"run",side_effect=[MagicMock(returncode=0),MagicMock(returncode=1)]),self.assertRaisesRegex(RuntimeError,"upload failed"):
            stage.deploy()
        self.assertEqual(cf.call_args_list[0].args[0],"/workers/scripts/klasse-auth-homologacao/versions")
        self.assertEqual(cf.call_count,1)

if __name__=="__main__":unittest.main()
