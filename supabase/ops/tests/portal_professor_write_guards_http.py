"""Real signed GoTrue JWT + PostgREST against disposable PG17; never hosted credentials."""
import json
import secrets
import subprocess
import uuid
import time
from urllib import request,error
from urllib.parse import urlparse

env=json.loads(subprocess.check_output(["supabase","status","-o","json"],text=True))
base,db=env["API_URL"],env["DB_URL"]
assert all(urlparse(x).hostname in ("127.0.0.1","localhost","::1") for x in (base,db))
anon,service=env["ANON_KEY"],env["SERVICE_ROLE_KEY"]
def sql(q):
    return subprocess.check_output(["psql",db,"-XAt","-v","ON_ERROR_STOP=1","-c",q],text=True).strip()
def http(path,token,body=None,method="POST",key=anon):
    req=request.Request(base+path,data=None if body is None else json.dumps(body).encode(),method=method,
        headers={"apikey":key,"Authorization":"Bearer "+token,"Content-Type":"application/json","Prefer":"return=representation"})
    try:
        with request.urlopen(req,timeout=20) as res:
            raw=res.read()
            return res.status,json.loads(raw) if raw else None
    except error.HTTPError as exc:
        raw=exc.read()
        return exc.code,json.loads(raw) if raw else None
def user(school,assigned=False):
    email=f"grade-{uuid.uuid4().hex}@example.invalid"
    password=secrets.token_urlsafe(28)+"Aa1!"
    code,res=http("/auth/v1/admin/users",service,{"email":email,"password":password,"email_confirm":True,"app_metadata":{"escola_id":school}},key=service)
    assert code in (200,201),code
    uid=str(uuid.UUID((res.get("user") or res)["id"]))
    if assigned:
        sql(f"update public.professores set profile_id='{uid}' where id='00000000-0000-4000-8000-000000000005'; update public.escola_users set user_id='{uid}' where user_id='00000000-0000-4000-8000-000000000002'; update public.profiles set user_id='{uid}' where user_id='00000000-0000-4000-8000-000000000002'")
    code,res=http("/auth/v1/token?grant_type=password",anon,{"email":email,"password":password})
    assert code==200,code
    return uid,res["access_token"]
def rpc(token,payload,key=anon):return http("/rest/v1/rpc/klasse_professor_grade_save_v1",token,payload,key=key)
def denied(result):
    assert result[0] in (401,403) and result[1].get("code")=="42501",result
assert sql("select current_setting('server_version_num')::int / 10000")=="17"
school="00000000-0000-4000-8000-000000000001"
other="00000000-0000-4000-8000-000000000099"
uid,teacher=user(school,True)
_,unassigned=user(school)
_,foreign=user(other)
revision=json.loads(sql("select jsonb_build_object('id',id,'updated_at',updated_at,'valor',valor,'is_isento',is_isento) from public.notas"))
params={"p_escola_id":school,"p_ano_letivo_id":"00000000-0000-4000-8000-000000000010","p_turma_id":"00000000-0000-4000-8000-000000000020","p_disciplina_id":"00000000-0000-4000-8000-000000000030","p_turma_disciplina_id":"00000000-0000-4000-8000-000000000032","p_trimestre":1,"p_tipo_avaliacao":"MAC","p_notas":[{"aluno_id":"00000000-0000-4000-8000-000000000040","matricula_id":"00000000-0000-4000-8000-000000000041","valor":0,"expected":revision}],"p_request_key":"signed-http-"+uuid.uuid4().hex}
# PostgREST reload is asynchronous in the disposable stack.
for _ in range(20):
    code,res=rpc(teacher,params)
    if code!=404:break
    time.sleep(1)
assert code==200 and res["ok"] and res["versions"]["00000000-0000-4000-8000-000000000041"]["valor"]==0,(code,res)
count=sql("select count(*) from public.audit_logs")
assert rpc(teacher,params)==(200,res)
assert sql("select count(*) from public.audit_logs")==count
conflicting={**params,"p_notas":[{**params["p_notas"][0],"valor":3}]}
status,body=rpc(teacher,conflicting)
assert status==409 and body.get("code")=="PT409" and body.get("message","").startswith("GRADE_REQUEST_CONFLICT"),(status,body)
stale={**conflicting,"p_request_key":"stale-"+uuid.uuid4().hex}
status,body=rpc(teacher,stale)
assert status==409 and body.get("code")=="PT409" and body.get("message","").startswith("GRADE_CONFLICT"),(status,body)
assert sql("select count(*) from public.audit_logs")==count
assert sql("select count(*) from public.idempotency_keys where scope='professor_grade_save_v1'")=="1"
# Verify numeric equality and exact cardinality, not PostgreSQL's decimal text format.
grade_state = sql("select count(*)=1 and coalesce(bool_and(valor=0 and is_isento is false),false) from public.notas")
assert grade_state=="t", ("grade changed after rejected conflict", sql("select jsonb_agg(jsonb_build_object('valor',valor,'is_isento',is_isento)) from public.notas"))
denied(rpc(foreign,params))
denied(rpc(unassigned,params))
for token,key in ((anon,anon),(service,service)):
    status,_=rpc(token,params,key)
    assert status in (401,403,404),status
assert http("/rest/v1/idempotency_keys?scope=eq.professor_grade_save_v1&select=key",teacher,method="GET")== (200,[])
status,_=http("/rest/v1/idempotency_keys",teacher,{"escola_id":school,"scope":"professor_grade_save_v1","key":"forged","result":{}})
assert status in (401,403),status
status,_=http("/auth/v1/logout?scope=local",teacher)
assert status in (200,204),status
denied(rpc(teacher,params))
assert sql("select count(*) from public.audit_logs")==count
assert sql("select count(*) from public.idempotency_keys where scope='professor_grade_save_v1'")=="1"
print("PASS real GoTrue/PostgREST: zero, replay, conflict, cross-tenant, unassigned, reserved ledger and revoked JWT")
