"""Disposable GoTrue HTTP contract for the civil projection; no hosted credentials."""
import json, secrets, subprocess, uuid
from urllib import request, error
from urllib.parse import urlparse

s=json.loads(subprocess.check_output(["supabase","status","-o","json"],text=True))
base,db=s["API_URL"],s["DB_URL"]
assert all(urlparse(x).hostname in {"localhost","127.0.0.1","::1"} for x in (base,db))
anon,service=s["ANON_KEY"],s["SERVICE_ROLE_KEY"]
school="10000000-0000-0000-0000-000000000001"
other="10000000-0000-0000-0000-000000000002"

def sql(q):
    return subprocess.check_output(["psql",db,"-XAt","-v","ON_ERROR_STOP=1","-c",q],text=True).strip()

def http(path,body=None,token=None,key=None,method="POST",extra=None):
    req=request.Request(base+path,method=method,data=None if body is None else json.dumps(body).encode(),
        headers={"Content-Type":"application/json","apikey":key or anon,"Authorization":"Bearer "+(token or anon),**(extra or {})})
    try:
        with request.urlopen(req,timeout=45) as r:
            raw=r.read()
            return r.status,json.loads(raw) if raw else None
    except error.HTTPError as e:
        raw=e.read()
        try: data=json.loads(raw)
        except (ValueError,UnicodeDecodeError): data={}
        return e.code,data

def create(email,pw,app_metadata=None):
    code,v=http("/auth/v1/admin/users",{"email":email,"password":pw,"email_confirm":True,"app_metadata":app_metadata or {}},service,service)
    assert code in (200,201),("GoTrue creation",code)
    return str(uuid.UUID((v.get("user") or v)["id"]))

def login(email,pw):
    code,v=http("/auth/v1/token?grant_type=password",{"email":email,"password":pw})
    assert code==200,("GoTrue login",code)
    return v["access_token"]

def actor(tenant,role):
    email="civil-actor-"+uuid.uuid4().hex+"@example.invalid"
    pw=secrets.token_urlsafe(24)+"Aa!1"
    uid=create(email,pw)
    sql(f"UPDATE public.profiles SET role='{role}',escola_id='{tenant}',current_escola_id='{tenant}' WHERE user_id='{uid}'; INSERT INTO public.escola_users(escola_id,user_id,papel,tenant_type) VALUES('{tenant}','{uid}','{role}','k12')")
    return uid,login(email,pw)

def rpc(name,body,token,key=None):
    return http("/rest/v1/rpc/"+name,body,token,key)

def good(result,label):
    code,data=result
    assert code==200,(label,code,(data or {}).get("code") if isinstance(data,dict) else None)
    return data

_,secretary=actor(school,"secretaria")
_,outsider=actor(other,"secretaria")
assert good(rpc("klasse_auth_session_live",{},secretary),"live secretary") is True
assert good(rpc("klasse_auth_session_live",{},outsider),"live outsider") is True
email="civil-student-"+uuid.uuid4().hex+"@example.invalid"
password=secrets.token_urlsafe(24)+"Aa!1"
reg=good(rpc("student_integrity_register",{"p_escola_id":school,"p_payload":{"nome":"Civil Projection "+uuid.uuid4().hex,"email":email,"data_nascimento":"2005-01-01","naturalidade":"Benguela","provincia":"Benguela","encarregado_relacao":"Pai"}},secretary),"register")
student,event=map(lambda x:str(uuid.UUID(x)),(reg["id"],reg["event_id"]))
uid=create(email,password,{"student_integrity_event_id":event,"student_integrity_aluno_id":student})
bind={"p_event_id":event,"p_user_id":uid}
assert rpc("student_integrity_auth_bind",bind,secretary)[0] in (401,403,404)
for _ in range(2): assert good(rpc("student_integrity_auth_bind",bind,service,service),"bind")["ok"]
assert sql(f"SELECT count(*) FROM public.escola_users WHERE user_id='{uid}' AND escola_id='{school}' AND papel='aluno'")=="1"
assert sql(f"SELECT count(*) FROM public.alunos a JOIN public.profiles p ON a.profile_id=p.user_id AND a.escola_id=p.escola_id WHERE a.id='{student}' AND a.usuario_auth_id=p.user_id AND p.role='aluno' AND (p.naturalidade,p.provincia,p.encarregado_relacao)=('Benguela','Benguela','Pai')")=="1"
student_token=login(email,password)
assert good(rpc("klasse_auth_session_live",{},student_token),"live student") is True
def edit(token,patch):
    return rpc("student_integrity_edit",{"p_escola_id":school,"p_aluno_id":student,"p_patch":patch},token)
assert edit(outsider,{"naturalidade":"Forbidden"})[0] in (401,403)
assert edit(student_token,{"naturalidade":"Forbidden"})[0] in (401,403)
assert good(edit(secretary,{"naturalidade":"Lobito","provincia":None,"encarregado_relacao":"Mãe","pai_nome":"Synthetic Father","mae_nome":"Synthetic Mother"}),"edit")["ok"]
assert sql(f"SELECT count(*) FROM public.alunos a JOIN public.profiles p ON a.profile_id=p.user_id AND a.escola_id=p.escola_id WHERE a.id='{student}' AND a.naturalidade='Lobito' AND p.naturalidade='Lobito' AND a.provincia IS NULL AND p.provincia IS NULL AND a.encarregado_relacao='Mãe' AND p.encarregado_relacao='Mãe' AND a.pai_nome='Synthetic Father' AND a.mae_nome='Synthetic Mother'")=="1"
code,v=http("/rest/v1/profiles?user_id=eq."+uid,{"naturalidade":"Forbidden"},student_token,method="PATCH",extra={"Prefer":"return=representation"})
assert code==403 and v.get("message")=="STUDENT_CIVIL_FIELDS_CANONICAL_WRITE_REQUIRED",("direct profile write",code)
sql(f"UPDATE public.alunos SET naturalidade='Catumbela' WHERE id='{student}'")
assert sql(f"SELECT naturalidade FROM public.profiles WHERE user_id='{uid}'")=="Catumbela"
print("PASS real GoTrue login, registration, Auth creation and idempotent bind, civil edit/null, cross-tenant denial, student direct-write denial, reconciliation",flush=True)
