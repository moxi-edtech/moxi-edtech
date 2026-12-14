"""Disposable GoTrue + PostgREST only. Never run against a hosted database."""
import json, secrets, subprocess, uuid
from urllib import request, error
from urllib.parse import urlparse

config=json.loads(subprocess.check_output(["supabase","status","-o","json"],text=True))
base,db=config["API_URL"],config["DB_URL"]
assert all(urlparse(v).hostname in {"127.0.0.1","localhost","::1"} for v in (base,db))
anon,service=config["ANON_KEY"],config["SERVICE_ROLE_KEY"]
def sql(q):
    return subprocess.check_output(["psql",db,"-XAt","-v","ON_ERROR_STOP=1","-c",q],text=True).strip()
def http(path,body,token=anon,key=anon):
    req=request.Request(base+path,data=json.dumps(body).encode(),method="POST",headers={"Content-Type":"application/json","apikey":key,"Authorization":"Bearer "+token})
    try:
        with request.urlopen(req,timeout=20) as r:
            return r.status,json.loads(r.read())
    except error.HTTPError as e:
        return e.code,json.loads(e.read())
def login(email,pw):
    code,r=http("/auth/v1/token?grant_type=password",{"email":email,"password":pw})
    assert code==200,("login",code)
    return r["access_token"]
def identity(school,role):
    email="rotation-"+uuid.uuid4().hex+"@example.invalid"
    pw=secrets.token_urlsafe(24)+"Aa!1"
    code,r=http("/auth/v1/admin/users",{"email":email,"password":pw,"email_confirm":True,"app_metadata":{"role":role,"escola_id":school},"user_metadata":{"nome":"Synthetic","escola_id":school}},service,service)
    assert code in (200,201),("create",code)
    user=str(uuid.UUID((r.get("user") or r)["id"]))
    sql(f"update public.profiles set role='{role}',escola_id='{school}',current_escola_id='{school}',email_auth=email where user_id='{user}'; insert into public.escola_users(escola_id,user_id,papel,tenant_type) values('{school}','{user}','{role}','k12')")
    if role=="professor": sql(f"insert into public.teachers(escola_id,profile_id) values('{school}','{user}')")
    return user,email,pw
def require(token,school,user,key=anon):
    return http("/rest/v1/rpc/school_require_password_change_v1",{"p_school":school,"p_user":user},token,key)
def status(token):
    return http("/rest/v1/rpc/klasse_password_rotation_status",{},token)
a,b=[str(uuid.uuid4()) for _ in range(2)]
sql(f"insert into public.escolas(id,nome) values('{a}','Synthetic A'),('{b}','Synthetic B')")
dg,dg_email,dg_pw=identity(a,"admin_financeiro")
teacher,email,pw=identity(a,"professor")
staff,staff_email,staff_pw=identity(a,"financeiro")
other,other_email,other_pw=identity(b,"professor")
shared,shared_email,shared_pw=identity(a,"professor")
sql(f"insert into public.encarregados(email) values('{shared_email}')")
actor=login(dg_email,dg_pw)
old=login(email,pw)
staff_old=login(staff_email,staff_pw)
for token,school,user,key in [(anon,a,teacher,anon),(service,a,teacher,service),(old,a,staff,anon),(actor,b,other,anon),(actor,a,other,anon),(actor,a,dg,anon),(actor,a,shared,anon)]:
    code,r=require(token,school,user,key)
    assert 400<=code<500,("denial",code)
assert sql(f"select count(*) from klasse_auth_security.password_rotations where user_id in ('{teacher}','{staff}','{other}','{shared}')")=="0"
for user,login_email,password,old_token in [(teacher,email,pw,old),(staff,staff_email,staff_pw,staff_old)]:
    # Compare hash only inside PostgreSQL; never print the credential or its hash.
    before=sql(f"select md5(encrypted_password) from auth.users where id='{user}'")
    for _ in range(2):
        code,r=require(actor,a,user)
        assert code==200 and r=={"ok":True,"required":True},("require",code,r)
    assert sql(f"select md5(encrypted_password) from auth.users where id='{user}'")==before
    assert sql(f"select count(*) from klasse_auth_security.password_rotations where user_id='{user}' and completed_at is null")=="1"
    assert sql(f"select count(*) from auth.sessions where user_id='{user}'")=="0"
    assert status(old_token)[1]["session_stale"] is True
    fresh=login(login_email,password)
    code,r=status(fresh)
    assert code==200 and r["required"] is True and not r["session_stale"],("next login",code,r)
    assert sql(f"select count(*) from public.audit_logs where entity_id='{user}' and acao='SCHOOL_PASSWORD_CHANGE_REQUIRED'")== "1"
    assert sql(f"select count(*) from public.audit_logs where entity_id='{user}' and acao='SCHOOL_PASSWORD_CHANGE_REQUIRED' and action=acao and escola_id='{a}' and actor_id='{dg}' and user_id='{dg}' and entity='escola_users' and tabela=entity and registro_id=entity_id and portal='admin_escola' and actor_role='admin_financeiro' and details->>'generation'=(select generation::text from klasse_auth_security.password_rotations where user_id='{user}' and completed_at is null)")== "1"
    assert sql(f"select count(*) from public.audit_logs where entity_id='{user}' and acao='SCHOOL_PASSWORD_CHANGE_REQUIRED' and escola_id is distinct from '{a}'::uuid")== "0"
print("PASS signed school authority, other tenants and shared identities denied, password unchanged, old sessions ended, required next login, idempotent audit",flush=True)
