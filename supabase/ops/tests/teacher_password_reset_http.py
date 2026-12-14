"""Real HTTP reset on disposable GoTrue + PostgreSQL + Next. No hosted keys.
The final check reaches the canonical professor route via the real middleware;
the fixture deliberately does not model all dashboard data.
"""
import base64
import json
import os
import secrets
import subprocess
import time
import uuid
from urllib import request, error
from urllib.parse import urlparse

s=json.loads(subprocess.check_output(["supabase","status","-o","json"],text=True))
base,db,app=s["API_URL"],s["DB_URL"],os.environ["RECOVERY_TEST_APP"]
assert all(urlparse(x).hostname in {"localhost","127.0.0.1","::1"} for x in (base,db,app))
anon,service=s["ANON_KEY"],s["SERVICE_ROLE_KEY"]

class NoRedirect(request.HTTPRedirectHandler):
    def redirect_request(self,*args,**kwargs): return None
opener=request.build_opener(NoRedirect())
def req(url,method="GET",body=None,headers=None):
    q=request.Request(url,data=None if body is None else json.dumps(body).encode(),method=method,headers={"Content-Type":"application/json",**(headers or {})})
    try:
        with opener.open(q,timeout=90) as r:
            raw=r.read()
            return r.status,json.loads(raw) if raw and "application/json" in r.headers.get("Content-Type","") else {},r.headers
    except error.HTTPError as e:
        raw=e.read()
        try: result=json.loads(raw)
        except (ValueError,UnicodeDecodeError): result={}
        return e.code,result,e.headers

def sql(query):
    return subprocess.check_output(["psql",db,"-XAt","-v","ON_ERROR_STOP=1","-c",query],text=True).strip()

def auth(path,body=None,token=anon,key=anon,method="POST"):
    return req(base+"/auth/v1/"+path,method,body,{"apikey":key,"Authorization":"Bearer "+token})[:2]

def login(email,pw):
    return auth("token?grant_type=password",{"email":email,"password":pw})

def rpc(session):
    return req(base+"/rest/v1/rpc/klasse_password_rotation_status","POST",{},{"apikey":anon,"Authorization":"Bearer "+session["access_token"]})[:2]

def cookie(session):
    encoded="base64-"+base64.urlsafe_b64encode(json.dumps(session,separators=(",",":")).encode()).decode().rstrip("=")
    key="sb-"+urlparse(base).hostname.split(".")[0]+"-auth-token"
    chunks=[encoded[i:i+3000] for i in range(0,len(encoded),3000)]
    return key+"="+encoded if len(chunks)==1 else "; ".join(f"{key}.{i}={v}" for i,v in enumerate(chunks))

def app_req(path,session,method="GET",body=None):
    return req(app+path,method,body,{"Origin":app,"Cookie":cookie(session)})

def identity(school,role):
    email="teacher-reset-"+uuid.uuid4().hex+"@example.invalid"
    pw=secrets.token_urlsafe(24)+"Aa!1"
    code,data=auth("admin/users",{"email":email,"password":pw,"email_confirm":True,"user_metadata":{"escola_id":school}},service,service)
    assert code in (200,201),("create identity",code)
    uid=str(uuid.UUID((data.get("user") or data)["id"]))
    sql(f"update public.profiles set role='{role}',email_auth=email where user_id='{uid}'; insert into public.escola_users(escola_id,user_id,papel,role,tenant_type) values('{school}','{uid}','{role}','staff','k12')")
    if role=="professor":
        sql(f"insert into public.teachers(escola_id,profile_id) values('{school}','{uid}')")
    return uid,email,pw

school,other=[str(uuid.uuid4()) for _ in range(2)]
sql(f"insert into public.escolas(id,nome,slug) values('{school}','Synthetic school','synthetic-teacher-reset'),('{other}','Other school','synthetic-other')")
actor,actor_email,actor_pw=identity(school,"admin_secretaria")
_,clerk_email,clerk_pw=identity(school,"secretaria")
teacher,email,pw=identity(school,"professor")
outsider,_,_=identity(other,"professor")
code,operator=login(actor_email,actor_pw)
assert code==200,("operator login",code)
code,old=login(email,pw)
assert code==200,("teacher initial login",code)
def reset_path(school_id,user_id): return f"/api/escolas/{school_id}/professores/{user_id}/reset-password"
code,clerk=login(clerk_email,clerk_pw)
assert code==200,("clerk login",code)
code,denied,headers=app_req(reset_path(school,teacher),clerk,"POST")
assert code==403 and denied.get("code")=="RESET_ACTOR_FORBIDDEN",("ordinary secretary denied",code)
assert str(uuid.UUID(denied["requestId"]))==headers.get("X-Correlation-ID")
code,denied,headers=app_req(reset_path(other,outsider),operator,"POST")
assert code==403 and denied.get("code")=="RESET_ACTOR_FORBIDDEN",("foreign school",code)
assert str(uuid.UUID(denied["requestId"]))==headers.get("X-Correlation-ID")
code,_,_=app_req(reset_path(school,outsider),operator,"POST")
assert code in (403,409),("foreign identity",code)
code,result,headers=app_req(reset_path(school,teacher),operator,"POST")
assert code==200 and result.get("ok") and result.get("mustChange") is True and result.get("deliveryStatus")=="manual",("reset route",code,result.get("code"))
assert "no-store" in headers.get("Cache-Control","")
temporary=result["senha_temp"]
assert result["email"]==email
assert login(email,pw)[0] in (400,401,403), "old password still accepted"
code,state=rpc(old)
assert code==200 and state["session_stale"] is True,("old session",code)
code,session=login(email,temporary)
assert code==200,("temporary login",code)
code,state=rpc(session)
assert code==200 and state["required"] is True and not state["session_stale"],("required",code)
code,_,headers=app_req("/professor",session)
assert code in (302,303,307,308) and urlparse(headers.get("Location","")).path=="/reset-password",("rotation portal gate",code)
newpw=secrets.token_urlsafe(24)+"Aa!1"
code,_,_=app_req("/api/auth/password-rotation",session,"POST",{"mode":"temporary","current":"incorrect","next":newpw})
assert code==403,("wrong temporary password",code)
code,result,_=app_req("/api/auth/password-rotation",session,"POST",{"mode":"temporary","current":temporary,"next":newpw})
assert code==200 and result.get("reauthenticate") is True,("mandatory rotation",code)
assert login(email,temporary)[0] in (400,401,403)
code,fresh=login(email,newpw)
assert code==200,("new login",code)
code,state=rpc(fresh)
assert code==200 and state["required"] is False and state["session_stale"] is False
assert rpc(session)[1]["session_stale"] is True
code,_,headers=app_req("/professor",fresh)
assert code in (302,303,307,308),("canonical route",code)
location=urlparse(headers.get("Location","")).path
assert location in (f"/escola/{school}/professor","/escola/synthetic-teacher-reset/professor"),("teacher route",code,location)
assert sql(f"select count(*) from public.teachers where profile_id='{teacher}'")=="1"
assert sql(f"select count(*) from public.escola_users where user_id='{teacher}' and papel='professor' and escola_id='{school}'")=="1"
print("PASS admin_secretaria HTTP (secretaria denied): scoped reset, old session revoked, temporary login, compulsory rotation, new login and canonical professor route",flush=True)

# The legacy guardian profile label alone is not proof of an actual guardian identity.
legacy,legacy_email,legacy_pw=identity(school,"professor")
sql(f"insert into public.professores(profile_id,escola_id) values('{legacy}','{school}'); update public.profiles set role='encarregado' where user_id='{legacy}'")
assert sql(f"select public.klasse_teacher_credentials_target_v1('{school}','{legacy}')")=="t"
code,result,_=app_req(reset_path(school,legacy),operator,"POST")
assert code==200 and result.get("mustChange") is True,("exclusive legacy teacher reset",code,result.get("code"))
assert login(legacy_email,legacy_pw)[0] in (400,401,403)
assert login(legacy_email,result["senha_temp"])[0]==200
assert sql(f"select role from public.profiles where user_id='{legacy}'")=="encarregado"
shared,shared_email,shared_pw=identity(school,"professor")
sql(f"insert into public.professores(profile_id,escola_id) values('{shared}','{school}'); update public.profiles set role='encarregado' where user_id='{shared}'; insert into public.encarregados(email) values('{shared_email}')")
assert sql(f"select public.klasse_teacher_credentials_target_v1('{school}','{shared}')")=="f"
code,result,_=app_req(reset_path(school,shared),operator,"POST")
assert code==409 and result.get("code")=="RESET_TEACHER_SHARED_IDENTITY",("guardian conflict",code,result.get("code"))
assert login(shared_email,shared_pw)[0]==200
assert sql("select has_function_privilege('authenticated','public.klasse_teacher_credentials_target_v1(uuid,uuid)','EXECUTE')")=="f"
assert sql("select has_function_privilege('anon','public.klasse_teacher_credentials_target_v1(uuid,uuid)','EXECUTE')")=="f"
print("PASS exclusive legacy teacher and guardian conflict; no role rewrite",flush=True)
