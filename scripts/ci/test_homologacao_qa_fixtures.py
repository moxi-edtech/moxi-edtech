import base64
import json
import os
import time
import unittest
from unittest.mock import patch,MagicMock
import homologacao_qa_fixtures as fx

def jwt(body):
    # Parser test inputs only; never accepted as a real sign-in by the test harness.
    encoded=base64.urlsafe_b64encode(json.dumps(body).encode()).decode().rstrip("=")
    return "test."+encoded+".not-a-signed-token"

def context():
    config={}
    for name,fixture in fx.FIXTURES.items():
        config[name]={"school_id":fixture["school_id"],"slug":fixture["slug"],"accounts":{
            role:{"email":"qa."+name+"."+role+"@classe.invalid","password":"fixture-not-used-"+name+"-"+role}
            for role in fx.ROLES}}
    return {"GITHUB_REF":"refs/heads/main","GITHUB_REPOSITORY":fx.REPO,"GITHUB_EVENT_NAME":"workflow_dispatch",
        "KLASSE_CF_TARGET":"homologacao","PREPARE_CURRICULA":"true",
        "QA_PUBLIC_SUPABASE_KEY":jwt({"role":"anon","ref":fx.PROJECT,"exp":int(time.time())+3600}),
        "KLASSE_QA_ACCOUNTS_JSON":json.dumps(config)}

class FixtureTests(unittest.TestCase):
    def test_requires_explicit_main_stage_dispatch_and_no_deploy_credentials(self):
        key,accounts=fx.validate_context(context())
        self.assertEqual(set(accounts),{"alfa","beta"})
        for override in ({"GITHUB_REF":"refs/heads/feature"},{"GITHUB_EVENT_NAME":"pull_request"},
                         {"PREPARE_CURRICULA":"false"},{"KLASSE_CF_TARGET":"production"},
                         {"SUPABASE_SERVICE_ROLE_KEY":"synthetic-prohibited"},{"STAGE_CF_API_TOKEN":"synthetic-prohibited"},
                         {"QA_PUBLIC_SUPABASE_KEY":jwt({"role":"anon","ref":"wrong","exp":int(time.time())+3600})},
                         {"QA_PUBLIC_SUPABASE_KEY":jwt({"role":"service_role","ref":fx.PROJECT,"exp":int(time.time())+3600})}):
            with self.subTest(override=next(iter(override))),self.assertRaises(fx.FixtureFailure):
                fx.validate_context({**context(),**override})

    def test_exact_school_and_admin_account(self):
        env=context()
        config=json.loads(env["KLASSE_QA_ACCOUNTS_JSON"])
        for replacement in ({"school_id":"other"},{"slug":"outro"}):
            bad=json.loads(env["KLASSE_QA_ACCOUNTS_JSON"])
            bad["alfa"].update(replacement)
            with self.assertRaises(fx.FixtureFailure):fx.validate_context({**env,"KLASSE_QA_ACCOUNTS_JSON":json.dumps(bad)})
        config["alfa"]["accounts"]["admin_escola"]["email"]="qa.beta.admin_escola@classe.invalid"
        with self.assertRaises(fx.FixtureFailure):fx.validate_context({**env,"KLASSE_QA_ACCOUNTS_JSON":json.dumps(config)})

    def test_only_exact_three_payloads_and_no_generation(self):
        expected={"alfa":("esg_puniv_cej","esg_puniv_cch"),"beta":("tec_comunicacao_social",)}
        for name,keys in expected.items():
            self.assertEqual(set(fx.FIXTURES[name]["courses"]),set(keys))
            for preset in keys:
                f=fx.FIXTURES[name]
                self.assertEqual(fx.payload(name,preset),{"p_escola_id":f["school_id"],"p_preset_key":preset,
                    "p_ano_letivo_id":f["year_id"],"p_auto_publish":True,"p_generate_turmas":False,"p_custom_data":None,
                    "p_advanced_config":{"classes":[f["grade"]]},"p_idempotency_key":"qa-permanent-"+preset+"-v1"})
        for args in (("alfa","tec_comunicacao_social"),("beta","esg_puniv_cej"),("zinga","esg_puniv_cej")):
            with self.assertRaises(fx.FixtureFailure):fx.payload(*args)

    def test_reject_unapproved_http_paths_and_writer_without_live_preflight(self):
        for method,path in (("POST","/rest/v1/cursos"),("DELETE","/rest/v1/cursos"),("GET","https://production.invalid"),
            ("POST","/rest/v1/rpc/gerar_turmas_from_curriculo"),("GET","/auth/v1/admin/users"),("POST","/auth/v1/logout?scope=global")):
            self.assertFalse(fx.allowed_request(method,path))
        client=fx.Stage("test")
        client.token="test"
        with patch("urllib.request.build_opener") as opener,self.assertRaisesRegex(fx.FixtureFailure,"UNAPPROVED_WRITER_PAYLOAD"):
            client.request("POST",fx.WRITER,fx.payload("alfa","esg_puniv_cch"))
        opener.assert_not_called()
        client.approved_name="alfa"
        for body in (fx.payload("beta","tec_comunicacao_social"),{**fx.payload("alfa","esg_puniv_cch"),"p_generate_turmas":True}):
            with patch("urllib.request.build_opener") as opener,self.assertRaisesRegex(fx.FixtureFailure,"UNAPPROVED_WRITER_PAYLOAD"):
                client.request("POST",fx.WRITER,body)
            opener.assert_not_called()

    def test_session_claims_must_match_actual_authenticated_user(self):
        client=fx.Stage("test")
        actor="11111111-1111-4111-8111-111111111111"
        account={"email":"qa.alfa.admin_escola@classe.invalid","password":"fixture-not-used"}
        user={"id":actor,"email":account["email"],"role":"authenticated"}
        good={"iss":fx.ORIGIN+"/auth/v1","role":"authenticated","aud":"authenticated","sub":actor,
              "session_id":"22222222-2222-4222-8222-222222222222","exp":int(time.time())+3600}
        for override in ({"iss":"https://other/auth/v1"},{"role":"service_role"},{"sub":"invalid"},{"exp":0}):
            with patch.object(client,"request",return_value={"access_token":jwt({**good,**override}),"user":user}),self.assertRaises(fx.FixtureFailure):
                client.login(account)
            self.assertIsNone(client.token)
        with patch.object(client,"request",side_effect=[{"access_token":jwt(good),"user":user},{**user,"email":"wrong"}]),self.assertRaisesRegex(fx.FixtureFailure,"AUTH_USER_MISMATCH"):
            client.login(account)
        # Logout scoped to the actual newly acquired session, not all devices.
        with patch.object(client,"request") as req:
            client.logout()
            req.assert_called_once_with("POST",fx.LOGOUT)
            self.assertIsNone(client.token)

    def test_preflight_refuses_foreign_authority(self):
        name="alfa";f=fx.FIXTURES[name];school=f["school_id"];actor="11111111-1111-4111-8111-111111111111"
        account={"email":"qa.alfa.admin_escola@classe.invalid"}
        profile={"user_id":actor,"email":account["email"],"role":"admin_escola","escola_id":school,"deleted_at":None}
        member={"user_id":actor,"escola_id":school,"papel":"admin_escola","tenant_type":"k12"}
        auth={"user_id":actor,"school_id":school,"membership_role":"admin_escola"}
        client=MagicMock()
        client.read.side_effect=[[profile],[member]]
        client.request.side_effect=[auth,{"membership_role":"admin_escola"}]
        with self.assertRaisesRegex(fx.FixtureFailure,"CROSS_SCHOOL_AUTHORITY_PRESENT"):fx.preflight(client,name,actor,account)
        for invalid in ({**profile,"role":"super_admin"},{**profile,"escola_id":fx.FIXTURES["beta"]["school_id"]}):
            client=MagicMock();client.read.return_value=[invalid]
            with self.assertRaisesRegex(fx.FixtureFailure,"PROFILE_SCOPE_MISMATCH"):fx.preflight(client,name,actor,account)
            client.request.assert_not_called()

    def valid_result(self):
        f=fx.FIXTURES["alfa"];preset="esg_puniv_cej";cid="33333333-3333-4333-8333-333333333333"
        return {"ok":True,"status":"success","partial_failed":False,"presetKey":preset,"ano_letivo_id":f["year_id"],
                "applied":{"curso_id":f["courses"][preset][0],"status":"published"},
                "publish":{"ok":True,"published_curriculo_id":cid},
                "operation_status":{"apply":{"status":"success"},"publish":{"status":"success"},"generate_turmas":{"status":"skipped"}}}

    def test_response_only_exact_publish_and_scoped_readback(self):
        result=self.valid_result();preset="esg_puniv_cej";cid=result["publish"]["published_curriculo_id"]
        self.assertEqual(fx.validate_result(result,"alfa",preset),cid)
        for bad in ({**result,"partial_failed":True},{**result,"presetKey":"wrong"},
            {**result,"operation_status":{**result["operation_status"],"generate_turmas":{"status":"success"}}},
            {**result,"publish":{"ok":False}}):
            with self.assertRaises(fx.FixtureFailure):fx.validate_result(bad,"alfa",preset)
        client=MagicMock();client.request.return_value=result
        with patch.object(fx,"verify_baseline"),patch.object(fx,"read_published",side_effect=[None,"44444444-4444-4444-8444-444444444444"]),self.assertRaisesRegex(fx.FixtureFailure,"PUBLISHED_READBACK_MISMATCH"):
            fx.install(client,"alfa",preset)
        client.request.assert_called_once_with("POST",fx.WRITER,fx.payload("alfa",preset))

    def test_existing_verified_is_idempotent_without_writer_or_replay(self):
        client=MagicMock()
        with patch.object(fx,"verify_baseline"),patch.object(fx,"read_published",return_value="existing"):
            fx.install(client,"alfa","esg_puniv_cej")
        client.request.assert_not_called()

    def test_only_existing_exact_published_response_can_recheck(self):
        f=fx.FIXTURES["alfa"];preset="esg_puniv_cej"
        existing={"ok":False,"partial_failed":False,"step":"already_published","code":"CURRICULO_JA_PUBLICADO",
          "applied":{"curso_id":f["courses"][preset][0],"skipped":True,"reason":"already_published"},
          "operation_status":{"apply":{"status":"skipped"},"publish":{"status":"skipped"},"generate_turmas":{"status":"skipped"}}}
        self.assertIsNone(fx.validate_result(existing,"alfa",preset))
        for bad in ({**existing,"code":"CURRICULO_JA_CONFIGURADO"},{**existing,"applied":{**existing["applied"],"curso_id":fx.FIXTURES["beta"]["courses"]["tec_comunicacao_social"][0]}}):
            with self.assertRaises(fx.FixtureFailure):fx.validate_result(bad,"alfa",preset)

    def test_readback_cannot_accept_empty_or_foreign_matrix(self):
        f=fx.FIXTURES["alfa"];preset="esg_puniv_cej";course,grade=f["courses"][preset]
        cid="33333333-3333-4333-8333-333333333333"
        published={"id":cid,"escola_id":f["school_id"],"curso_id":course,"classe_id":grade,"ano_letivo_id":f["year_id"],"status":"published"}
        matrix={"id":"44444444-4444-4444-8444-444444444444","escola_id":f["school_id"],"curso_id":course,"classe_id":grade,"curso_curriculo_id":cid,"ativo":True}
        client=MagicMock();client.read.side_effect=[[published],[matrix]]
        self.assertEqual(fx.read_published(client,"alfa",preset),cid)
        for missing in ([],[{**matrix,"escola_id":fx.FIXTURES["beta"]["school_id"]}]):
            client=MagicMock();client.read.side_effect=[[published],missing]
            with self.assertRaises(fx.FixtureFailure):fx.read_published(client,"alfa",preset)

    def test_both_live_preflights_required_before_any_business_write(self):
        a,b=MagicMock(),MagicMock()
        a.login.return_value="11111111-1111-4111-8111-111111111111"
        b.login.return_value="22222222-2222-4222-8222-222222222222"
        with patch.dict(os.environ,context(),clear=True),patch.object(fx,"Stage",side_effect=[a,b]),patch.object(fx,"preflight",side_effect=[None,fx.FixtureFailure("BETA_DENIED")]),patch.object(fx,"verify_baseline"),patch.object(fx,"install") as install,self.assertRaisesRegex(fx.FixtureFailure,"BETA_DENIED"):
            fx.run()
        install.assert_not_called()
        a.logout.assert_called_once()
        b.logout.assert_called_once()

if __name__=="__main__":unittest.main()
