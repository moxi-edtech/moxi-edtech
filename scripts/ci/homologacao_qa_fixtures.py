"""Manual, stage-only canonical curriculum preparation for fixed synthetic fixtures.

Uses password authentication as the two approved synthetic school administrators,
never a service-role key, impersonation, direct DML or migration replay.
"""
import base64
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request
from urllib.parse import urlencode, urlsplit

PROJECT="hjmcxqchhqrjxdwrootk"
ORIGIN="https://"+PROJECT+".supabase.co"
REPO="moxi-edtech/moxi-edtech"
UUID=re.compile(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}")
FIXTURES={
 "alfa":{"school_id":"4089c237-b2f8-4317-b2d5-8a9db07284af","slug":"klasse-homologacao-alfa",
  "year_id":"610d003e-3a7e-444e-a7b5-245fc8a8edad","grade":"11ª Classe","courses":{
   "esg_puniv_cej":("08600000-0000-4000-8000-000000001010","08600000-0000-4000-8000-000000001011"),
   "esg_puniv_cch":("08600000-0000-4000-8000-000000001020","08600000-0000-4000-8000-000000001021")}},
 "beta":{"school_id":"bc4c3a28-d60d-43e7-b8f7-24604fe3dfce","slug":"klasse-homologacao-beta",
  "year_id":"fb45935f-5caf-4526-8ec4-ea987f48bd0d","grade":"12ª Classe","courses":{
   "tec_comunicacao_social":("08600000-0000-4000-8000-000000002010","08600000-0000-4000-8000-000000002011")}}
}
READ_TABLES={"profiles","escola_users","escolas","anos_letivos","cursos","classes","curso_curriculos","curso_matriz"}
COURSE_CODES={"esg_puniv_cej":"CEJ","esg_puniv_cch":"CCH","tec_comunicacao_social":"COMS"}
ROLES={"diretor","diretor_pedagogico","admin_financeiro","admin_escola","secretaria","professor","aluno"}
WRITER="/rest/v1/rpc/curriculo_install_orchestrated"
AUTHORITY="/rest/v1/rpc/klasse_institutional_membership_authority"
LOGIN="/auth/v1/token?grant_type=password"
LOGOUT="/auth/v1/logout?scope=local"
USER="/auth/v1/user"

class FixtureFailure(Exception):pass

def require(value,code):
    if not value:raise FixtureFailure(code)

def valid_id(value):return isinstance(value,str) and UUID.fullmatch(value) is not None

def claims(jwt):
    try:
        require(isinstance(jwt,str),"INVALID_JWT")
        parts=jwt.split(".")
        require(len(parts)==3 and all(parts),"INVALID_JWT")
        data=parts[1]
        value=json.loads(base64.urlsafe_b64decode(data+"="*(-len(data)%4)))
        require(isinstance(value,dict),"INVALID_JWT")
        return value
    except (ValueError,TypeError,KeyError):
        raise FixtureFailure("INVALID_JWT") from None

def opaque_public_key(key):
    return isinstance(key,str) and re.fullmatch(r"sb_publishable_[A-Za-z0-9_-]{20,}",key) is not None

def verify_opaque_key(key):
    if not opaque_public_key(key):return
    opener=urllib.request.build_opener(NoRedirect())
    path=ORIGIN+"/auth/v1/health"
    with opener.open(urllib.request.Request(path,headers={"apikey":key}),timeout=20) as response:
        require(response.status==200,"STAGE_PUBLIC_KEY_GATEWAY_UNVERIFIED")
    try:
        with opener.open(urllib.request.Request(path),timeout=20):
            raise FixtureFailure("STAGE_PUBLIC_KEY_GATEWAY_UNVERIFIED")
    except urllib.error.HTTPError as error:
        require(error.code==401,"STAGE_PUBLIC_KEY_GATEWAY_UNVERIFIED")

def validate_context(e):
    require(e.get("GITHUB_REF")=="refs/heads/main" and e.get("GITHUB_REPOSITORY")==REPO
      and e.get("GITHUB_EVENT_NAME")=="workflow_dispatch" and e.get("KLASSE_CF_TARGET")=="homologacao"
      and e.get("PREPARE_CURRICULA")=="true","UNAUTHORIZED_FIXTURE_CONTEXT")
    require(not any(e.get(k) for k in ("CLOUDFLARE_API_TOKEN","STAGE_CF_API_TOKEN","SUPABASE_SERVICE_ROLE_KEY",
        "KLASSE_HOMOLOGACAO_ACCESS_CLIENT_SECRET","KLASSE_HOMOLOGACAO_CF_API_TOKEN")),"UNEXPECTED_PRIVILEGED_CREDENTIAL")
    key=e.get("QA_PUBLIC_SUPABASE_KEY")
    if not opaque_public_key(key):
        info=claims(key)
        require(info.get("role")=="anon" and info.get("ref")==PROJECT and isinstance(info.get("exp"),int)
            and info["exp"]>time.time(),"NOT_STAGE_PUBLIC_ANON")
    try:config=json.loads(e.get("KLASSE_QA_ACCOUNTS_JSON",""))
    except (ValueError,TypeError):raise FixtureFailure("INVALID_QA_JSON") from None
    require(isinstance(config,dict) and set(config)==set(FIXTURES),"UNAPPROVED_SCHOOLS")
    accounts={}
    for name,fixture in FIXTURES.items():
        school=config[name]
        require(isinstance(school,dict) and school.get("school_id")==fixture["school_id"] and
            school.get("slug")==fixture["slug"],"UNAPPROVED_SCHOOL")
        roles=school.get("accounts")
        require(isinstance(roles,dict) and set(roles)==ROLES,"INVALID_QA_ROLES")
        account=roles["admin_escola"]
        require(isinstance(account,dict) and set(account)=={"email","password"} and
            account.get("email")=="qa."+name+".admin_escola@classe.invalid" and
            isinstance(account.get("password"),str) and 12<=len(account["password"])<=128,"INVALID_QA_ADMIN_IDENTITY")
        accounts[name]=account
    require(accounts["alfa"]["password"]!=accounts["beta"]["password"],"DUPLICATE_QA_ADMIN_SECRET")
    return key,accounts

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*args,**kwargs):return None

def allowed_request(method,relative):
    if not isinstance(relative,str) or not relative.startswith("/") or relative.startswith("//"):return False
    u=urlsplit(relative)
    if u.scheme or u.netloc or u.fragment:return False
    if method=="POST":return relative in {LOGIN,LOGOUT,AUTHORITY,WRITER}
    if method!="GET":return False
    return relative==USER or (u.path.startswith("/rest/v1/") and u.path.removeprefix("/rest/v1/") in READ_TABLES)

class Stage:
    def __init__(self,key):
        self.key=key
        self.token=None
        self.approved_name=None
    def request(self,method,relative,body=None):
        require(allowed_request(method,relative),"UNAPPROVED_NETWORK_OPERATION")
        if relative==WRITER:
            require(self.token and self.approved_name in FIXTURES and any(body==payload(self.approved_name,p) for p in FIXTURES[self.approved_name]["courses"]),"UNAPPROVED_WRITER_PAYLOAD")
        if relative==AUTHORITY:
            require(self.token and isinstance(body,dict) and set(body)=={"p_school"} and body["p_school"] in {f["school_id"] for f in FIXTURES.values()},"UNAPPROVED_AUTHORITY_QUERY")
        if relative in (USER,LOGOUT) or relative.startswith("/rest/v1/"):
            require(self.token,"AUTH_SESSION_REQUIRED")
        headers={"apikey":self.key,"Accept":"application/json",
                 "Content-Type":"application/json","User-Agent":"KLASSE-QA-fixtures/1"}
        if self.token or not opaque_public_key(self.key):headers["Authorization"]="Bearer "+(self.token or self.key)
        request=urllib.request.Request(ORIGIN+relative,method=method,headers=headers,
            data=None if body is None else json.dumps(body,ensure_ascii=False).encode())
        try:
            with urllib.request.build_opener(NoRedirect()).open(request,timeout=80 if relative==WRITER else 25) as response:
                raw=response.read(2*1024*1024+1)
                require(len(raw)<=2*1024*1024,"RESPONSE_TOO_LARGE")
                return None if not raw else json.loads(raw)
        except urllib.error.HTTPError as exc:
            status=exc.code
            exc.close()
            raise FixtureFailure("HTTP_"+str(status)) from None
        except (OSError,ValueError,TypeError):
            # In particular do not retry an uncertain writer: readback first on
            # the next explicitly dispatched run.
            raise FixtureFailure("NETWORK_OR_RESPONSE_FAILURE") from None
    def read(self,table,select,filters,limit=2):
        require(table in READ_TABLES and type(limit) is int and 1<=limit<=2,"UNAPPROVED_READ")
        rows=self.request("GET","/rest/v1/"+table+"?"+urlencode({"select":select,**filters,"limit":limit}))
        require(isinstance(rows,list) and all(isinstance(r,dict) for r in rows),"INVALID_READER_RESPONSE")
        return rows
    def login(self,account):
        require(self.token is None,"ALREADY_AUTHENTICATED")
        require(isinstance(account,dict) and set(account)=={"email","password"} and account.get("email") in {"qa."+n+".admin_escola@classe.invalid" for n in FIXTURES},"UNAPPROVED_LOGIN")
        session=self.request("POST",LOGIN,account)
        require(isinstance(session,dict) and isinstance(session.get("access_token"),str)
            and isinstance(session.get("user"),dict),"AUTH_SESSION_MISSING")
        token=session["access_token"]
        identity=session["user"]
        body=claims(token)
        require(body.get("iss")==ORIGIN+"/auth/v1" and body.get("role")=="authenticated"
          and body.get("aud") in ("authenticated",["authenticated"]) and valid_id(body.get("sub"))
          and valid_id(body.get("session_id")) and isinstance(body.get("exp"),int) and body["exp"]>time.time()
          and identity.get("id")==body["sub"] and identity.get("email")==account["email"]
          and identity.get("role")=="authenticated","AUTH_SESSION_SCOPE_MISMATCH")
        # A valid issued stage token is held only in memory, for this actor.
        self.token=token
        actual=self.request("GET",USER)
        require(isinstance(actual,dict) and actual.get("id")==body["sub"] and actual.get("email")==account["email"]
            and actual.get("role")=="authenticated","AUTH_USER_MISMATCH")
        return body["sub"]
    def logout(self):
        if self.token is None:return
        try:self.request("POST",LOGOUT)
        finally:self.token=None;self.approved_name=None

def only(rows,code):
    require(isinstance(rows,list) and len(rows)==1,code)
    return rows[0]

def authority_matches(value,school,actor):
    return isinstance(value,dict) and value.get("school_id")==school and value.get("user_id")==actor and value.get("membership_role")=="admin_escola"

def preflight(client,name,actor,account):
    fixture=FIXTURES[name]
    school=fixture["school_id"]
    profile=only(client.read("profiles","user_id,email,role,escola_id,deleted_at",{"user_id":"eq."+actor}),"PROFILE_MISSING_OR_AMBIGUOUS")
    require(profile=={"user_id":actor,"email":account["email"],"role":"admin_escola","escola_id":school,"deleted_at":None},"PROFILE_SCOPE_MISMATCH")
    member=only(client.read("escola_users","user_id,escola_id,papel,tenant_type",{"user_id":"eq."+actor}),"MEMBERSHIP_MISSING_OR_AMBIGUOUS")
    require(member=={"user_id":actor,"escola_id":school,"papel":"admin_escola","tenant_type":"k12"},"MEMBERSHIP_SCOPE_MISMATCH")
    require(authority_matches(client.request("POST",AUTHORITY,{"p_school":school}),school,actor),"LIVE_AUTHORITY_DENIED")
    foreign=FIXTURES["beta" if name=="alfa" else "alfa"]["school_id"]
    require(client.request("POST",AUTHORITY,{"p_school":foreign}) is None,"CROSS_SCHOOL_AUTHORITY_PRESENT")
    actual=only(client.read("escolas","id,slug",{"id":"eq."+school}),"SCHOOL_UNAVAILABLE")
    require(actual=={"id":school,"slug":fixture["slug"]},"SCHOOL_SCOPE_MISMATCH")
    year=only(client.read("anos_letivos","id,escola_id,ativo",{"escola_id":"eq."+school,"ativo":"eq.true"}),"ACTIVE_YEAR_UNAVAILABLE")
    require(year=={"id":fixture["year_id"],"escola_id":school,"ativo":True},"ACTIVE_YEAR_MISMATCH")
    client.approved_name=name

def payload(name,preset):
    require(name in FIXTURES and preset in FIXTURES[name]["courses"],"UNAPPROVED_PRESET")
    fixture=FIXTURES[name]
    return {"p_escola_id":fixture["school_id"],"p_preset_key":preset,"p_ano_letivo_id":fixture["year_id"],
      "p_auto_publish":True,"p_generate_turmas":False,"p_custom_data":None,
      "p_advanced_config":{"classes":[fixture["grade"]]},"p_idempotency_key":"qa-permanent-"+preset+"-v1"}

def verify_baseline(client,name,preset):
    fixture=FIXTURES[name]
    school=fixture["school_id"]
    course_id,class_id=fixture["courses"][preset]
    code=COURSE_CODES[preset]
    # Match the canonical orchestrator\'s lookup by key OR either course code.
    course=only(client.read("cursos","id,escola_id,curriculum_key,codigo,course_code",{"escola_id":"eq."+school,"or":"(curriculum_key.eq."+preset+",codigo.eq."+code+",course_code.eq."+code+")"}),"BASELINE_COURSE_UNAVAILABLE_OR_AMBIGUOUS")
    require(course=={"id":course_id,"escola_id":school,"curriculum_key":preset,"codigo":code,"course_code":code},"BASELINE_COURSE_MISMATCH")
    grade=only(client.read("classes","id,nome,curso_id,escola_id",{"escola_id":"eq."+school,"curso_id":"eq."+course_id,"nome":"eq."+fixture["grade"]}),"BASELINE_CLASS_UNAVAILABLE")
    require(grade=={"id":class_id,"nome":fixture["grade"],"curso_id":course_id,"escola_id":school},"BASELINE_CLASS_MISMATCH")

def read_published(client,name,preset):
    fixture=FIXTURES[name]
    school=fixture["school_id"]
    course_id,class_id=fixture["courses"][preset]
    filters={"escola_id":"eq."+school,"curso_id":"eq."+course_id,"classe_id":"eq."+class_id,
             "ano_letivo_id":"eq."+fixture["year_id"],"status":"eq.published"}
    rows=client.read("curso_curriculos","id,escola_id,curso_id,classe_id,ano_letivo_id,status",filters)
    if not rows:return None
    row=only(rows,"AMBIGUOUS_PUBLISHED_CURRICULUM")
    cid=row.get("id")
    require(valid_id(cid) and row=={"id":cid,"escola_id":school,"curso_id":course_id,"classe_id":class_id,
        "ano_letivo_id":fixture["year_id"],"status":"published"},"PUBLISHED_SCOPE_MISMATCH")
    matrix=client.read("curso_matriz","id,escola_id,curso_id,classe_id,curso_curriculo_id,ativo",
        {"escola_id":"eq."+school,"curso_id":"eq."+course_id,"classe_id":"eq."+class_id,
         "curso_curriculo_id":"eq."+cid,"ativo":"eq.true"},limit=1)
    entry=only(matrix,"PUBLISHED_MATRIX_EMPTY")
    require(valid_id(entry.get("id")) and entry=={"id":entry["id"],"escola_id":school,"curso_id":course_id,
        "classe_id":class_id,"curso_curriculo_id":cid,"ativo":True},"PUBLISHED_MATRIX_SCOPE_MISMATCH")
    return cid

def validate_result(response,name,preset):
    fixture=FIXTURES[name]
    require(isinstance(response,dict) and response.get("partial_failed") is False,"RPC_RESULT_INVALID")
    applied=response.get("applied")
    operations=response.get("operation_status")
    require(isinstance(applied,dict) and applied.get("curso_id")==fixture["courses"][preset][0]
            and isinstance(operations,dict),"RPC_RESULT_SCOPE_MISMATCH")
    require(operations.get("generate_turmas",{}).get("status")=="skipped","RPC_UNEXPECTED_CLASS_GENERATION")
    if response.get("ok") is False and response.get("code")=="CURRICULO_JA_PUBLICADO":
        require(response.get("step")=="already_published" and applied.get("reason")=="already_published"
          and applied.get("skipped") is True and operations.get("publish",{}).get("status")=="skipped"
          and operations.get("apply",{}).get("status")=="skipped","RPC_ALREADY_PUBLISHED_RESULT_INVALID")
        return None
    require(response.get("ok") is True and response.get("status")=="success"
        and applied.get("status")=="published" and operations.get("publish",{}).get("status")=="success",
        "RPC_PRESET_NOT_PUBLISHED")
    if applied.get("reason")=="existing_school_draft":
        require(applied.get("skipped") is True and operations.get("apply",{}).get("status")=="skipped",
            "RPC_RESUMED_RESULT_INVALID")
    else:
        require(response.get("presetKey")==preset and response.get("ano_letivo_id")==fixture["year_id"]
          and operations.get("apply",{}).get("status")=="success","RPC_PRESET_YEAR_MISMATCH")
    published=response.get("publish")
    require(isinstance(published,dict) and published.get("ok") is True and valid_id(published.get("published_curriculo_id")),
        "RPC_PUBLISHED_ID_MISSING")
    return published["published_curriculo_id"]

def install(client,name,preset):
    verify_baseline(client,name,preset)
    existing=read_published(client,name,preset)
    if existing:
        print("VERIFIED already published",name,preset,flush=True)
        return
    # The only business mutation: a fixed canonical RPC, exact school actor,
    # selected class and no generated turmas or custom curriculum.
    response=client.request("POST",WRITER,payload(name,preset))
    expected=validate_result(response,name,preset)
    actual=read_published(client,name,preset)
    require(actual and (expected is None or actual==expected),"PUBLISHED_READBACK_MISMATCH")
    print("VERIFIED published",name,preset,flush=True)

def run():
    key,accounts=validate_context(os.environ)
    verify_opaque_key(key)
    os.environ.pop("KLASSE_QA_ACCOUNTS_JSON",None)
    clients={}
    try:
        # Certify both actual identities and all exact baseline IDs before
        # performing any curriculum write in either school.
        for name,fixture in FIXTURES.items():
            client=clients[name]=Stage(key)
            actor=client.login(accounts[name])
            preflight(client,name,actor,accounts[name])
            for preset in fixture["courses"]:verify_baseline(client,name,preset)
        for name,fixture in FIXTURES.items():
            for preset in fixture["courses"]:install(clients[name],name,preset)
    finally:
        original_failure=sys.exc_info()[0] is not None
        logout_failed=False
        for name,client in clients.items():
            try:client.logout()
            except Exception:
                logout_failed=True
                print("LOCAL_LOGOUT_FAILED",name,file=sys.stderr)
        if logout_failed and not original_failure:raise FixtureFailure("LOCAL_LOGOUT_FAILED")
    print("Three synthetic curricula verified; no class generation or enrollment performed.")

if __name__=="__main__":
    try:run()
    except FixtureFailure as exc:
        print("QA curriculum preparation failed:",str(exc),file=sys.stderr)
        sys.exit(1)
    except Exception:
        # Do not emit a traceback with response, query, tokens or credentials.
        print("QA curriculum preparation failed: UNEXPECTED_ERROR",file=sys.stderr)
        sys.exit(1)
