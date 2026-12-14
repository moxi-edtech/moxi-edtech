"""Real GoTrue + PostgREST, local disposable Supabase only. No production keys."""
import json
import secrets
import subprocess
import time
import uuid
from urllib import request, error
from urllib.parse import urlparse

s = json.loads(subprocess.check_output(["supabase","status","-o","json"],text=True))
base, db = s["API_URL"],s["DB_URL"]
assert urlparse(base).hostname in {"127.0.0.1","localhost","::1"}
assert urlparse(db).hostname in {"127.0.0.1","localhost","::1"}
anon, service = s["ANON_KEY"],s["SERVICE_ROLE_KEY"]
def sql(q):
    return subprocess.check_output(["psql",db,"-XAt","-v","ON_ERROR_STOP=1","-c",q],text=True).strip()
assert sql("select current_setting('server_version_num')::int / 10000")=="17"
def http(path, token, body=None, method="POST", key=anon):
    req = request.Request(base+path,data=None if body is None else json.dumps(body).encode(),method=method,
        headers={"apikey":key,"Authorization":"Bearer "+token,"Content-Type":"application/json","Prefer":"return=representation"})
    try:
        with request.urlopen(req,timeout=30) as res:
            raw=res.read()
            return res.status,json.loads(raw) if raw else None
    except error.HTTPError as exc:
        raw=exc.read()
        return exc.code,json.loads(raw) if raw else None
def uid():
    return str(uuid.uuid4())
def create(email, school=None, pending=None):
    password=secrets.token_urlsafe(28)+"Aa!1"
    metadata={"role":"encarregado"}
    if school: metadata["escola_id"]=school
    if pending: metadata.update(pending)
    code,res=http("/auth/v1/admin/users",service,{"email":email,"password":password,"email_confirm":True,
          "user_metadata":{"nome":"Synthetic",**({"escola_id":school} if school else {})},"app_metadata":metadata},key=service)
    assert code in (200,201),(code,res)
    return str(uuid.UUID((res.get("user") or res)["id"])),password
def login(email,password):
    code,res=http("/auth/v1/token?grant_type=password",anon,{"email":email,"password":password})
    assert code==200,(email,code)
    return res["access_token"]
def rpc(name,token,body,key=anon):
    return http("/rest/v1/rpc/"+name,token,body,key=key)
def deny(code,res):
    assert 400<=code<500 or (code==200 and res==[]),(code,res)
a,b=uid(),uid()
sql(f"insert into public.escolas(id,nome) values('{a}','A'),('{b}','B')")
emails={k:f"{k}-{uuid.uuid4().hex[:12]}@example.invalid" for k in ("actor","target","foreign","admin","super","new")}
u,pw=create(emails["actor"],a)
v,vpw=create(emails["target"],a)
w,_=create(emails["foreign"],b)
boss,bpw=create(emails["admin"],a)
sa,spw=create(emails["super"])
for x,school,role in ((u,a,"admin_financeiro"),(v,a,"secretaria"),(w,b,"secretaria"),(boss,a,"admin")):
    sql(f"update public.profiles set role='{role}' where user_id='{x}'; insert into public.escola_users(escola_id,user_id,papel) values('{school}','{x}','{role}')")
sql(f"update public.profiles set role='super_admin' where user_id='{sa}'")
token=login(emails["actor"],pw)
admin=login(emails["admin"],bpw)
super_token=login(emails["super"],spw)
target_token=login(emails["target"],vpw)
code,res=rpc("klasse_password_rotation_status",target_token,{})
assert code==200 and res["session_stale"] is False,(code,res)
# Real authenticated REST reads/writes.
code,res=http(f"/rest/v1/escola_users?user_id=eq.{v}",token,method="GET")
assert code==200 and len(res)==1
code,res=http(f"/rest/v1/escola_users?user_id=eq.{w}",token,method="GET")
assert code==200 and res==[]
for target in (u,v):
    deny(*http(f"/rest/v1/escola_users?user_id=eq.{target}",token,{"papel":"admin"},method="PATCH"))
deny(*http(f"/rest/v1/profiles?user_id=eq.{u}",token,{"role":"admin"},method="PATCH"))
deny(*http(f"/rest/v1/profiles?user_id=eq.{u}",token,{"current_escola_id":b},method="PATCH"))
deny(*http("/rest/v1/escola_users",token,{"escola_id":a,"user_id":w,"papel":"admin"}))
deny(*http("/rest/v1/escola_administradores",token,{"escola_id":a,"user_id":u}))
assert sql(f"select papel from public.escola_users where user_id='{u}'")=="admin_financeiro"
assert sql(f"select papel from public.escola_users where user_id='{v}'")=="secretaria"
assert sql(f"select role from public.profiles where user_id='{u}'")=="admin_financeiro"
print("PASS signed JWT direct RLS and authority-field guards")
# The same authenticated HTTP fixture must resolve institutional authority
# exclusively from a live membership, without approving any domain routes.
code,res=rpc("klasse_institutional_membership_authority",target_token,{"p_school":a})
assert code==200 and res["membership_role"]=="secretaria" and res["school_id"]==a and res["user_id"]==v,(code,res)
assert set(res["capabilities"])=={"dashboard.read","operations.summary"} and res["approved_route_templates"]==[]
code,res=rpc("klasse_institutional_membership_authority",target_token,{"p_school":b})
assert code==200 and res is None,(code,res)
print("PASS institutional authority with a signed JWT and exact school membership")

# Both director roles use the existing provisioner and retain the exact
# identity during role changes and suspension/reactivation.
director_roles = ("diretor", "diretor_pedagogico")
for index, director_role in enumerate(director_roles):
    email = f"director-{uuid.uuid4().hex[:12]}@example.invalid"
    director_id, director_pw = create(email, pending={
        "school_staff_pending_actor_id":boss, "school_staff_pending_school_id":a,
        "school_staff_pending_papel":director_role})
    provision = {"p_actor_id":boss,"p_escola_id":a,"p_user_id":director_id,
        "p_papel":director_role,"p_nome":"Synthetic Director","p_email":email,"p_telefone":None}
    sql(f"delete from klasse_presence_private.institutional_staff_rollout where school_id='{a}'")
    deny(*rpc("complete_school_staff_provision_v1",service,provision,service))
    assert sql(f"select count(*) from public.escola_users where user_id='{director_id}'")=="0"
    sql(f"insert into klasse_presence_private.institutional_staff_rollout(school_id,enabled) values('{a}',true)")
    for _ in range(2):
        code,res=rpc("complete_school_staff_provision_v1",service,provision,service)
        assert code in (200,204),(code,res)
    assert sql(f"select role from public.profiles where user_id='{director_id}'")==director_role
    assert sql(f"select count(*) from public.escola_users where user_id='{director_id}' and papel='{director_role}'")== "1"
    director_token=login(email,director_pw)
    code,res=rpc("klasse_institutional_membership_authority",director_token,{"p_school":a})
    assert code==200 and res["membership_role"]==director_role,(code,res)
    assert set(res["capabilities"])=={"dashboard.read","academic.summary","curriculum.read","curriculum.manage"}
    assert res["approved_route_templates"]==[]
    if director_role=="diretor_pedagogico":
        # Exact JWT, real GoTrue and PostgREST. The fixture intentionally has
        # tenant-only permissive finance policies; the fence must intersect.
        for table in ("pagamentos","mensalidades","pagamento_intents","financeiro_ledger"):
            row=uid()
            sql(f"insert into public.{table}(id,escola_id,payload) values('{row}','{a}','unchanged')")
            code,rows=http(f"/rest/v1/{table}?id=eq.{row}",director_token,method="GET")
            assert code==200 and rows==[],(table,code,rows)
            deny(*http(f"/rest/v1/{table}",director_token,{"escola_id":a,"payload":"forbidden"}))
            deny(*http(f"/rest/v1/{table}?id=eq.{row}",director_token,{"payload":"forbidden"},method="PATCH"))
            deny(*http(f"/rest/v1/{table}?id=eq.{row}",director_token,method="DELETE"))
            assert sql(f"select payload from public.{table} where id='{row}'")=="unchanged"
            code,rows=http(f"/rest/v1/{table}?id=eq.{row}",token,method="GET")
            assert code==200 and len(rows)==1,(table,code,rows)
        row=uid()
        sql(f"insert into public.matriculas(id,escola_id,payload) values('{row}','{a}','unchanged')")
        deny(*http("/rest/v1/matriculas",director_token,{"escola_id":a,"payload":"forbidden"}))
        deny(*http(f"/rest/v1/matriculas?id=eq.{row}",director_token,{"payload":"forbidden"},method="PATCH"))
        deny(*http(f"/rest/v1/matriculas?id=eq.{row}",director_token,method="DELETE"))
        assert sql(f"select payload from public.matriculas where id='{row}'")=="unchanged"
        deny(*http(f"/rest/v1/profiles?user_id=eq.{v}",director_token,{"email_auth":"forbidden@example.invalid"},method="PATCH"))
        deny(*http(f"/rest/v1/escola_users?user_id=eq.{director_id}",director_token,{"papel":"admin"},method="PATCH"))
        deny(*rpc("school_staff_lifecycle_v1",director_token,{"p_actor_id":director_id,"p_escola_id":a,"p_email":emails["target"],"p_action":"update","p_papel":"admin"}))
        assert sql(f"select papel from public.escola_users where user_id='{director_id}'")=="diretor_pedagogico"
        assert sql(f"select count(*) from public.profiles where user_id='{v}' and email_auth='forbidden@example.invalid'")=="0"
        print("PASS signed DP JWT finance reads/writes, enrolment writes, credential aliases and staff authority denied")
    code,res=rpc("klasse_institutional_membership_authority",director_token,{"p_school":b})
    assert code==200 and res is None,(code,res)
    life_director={"p_actor_id":boss,"p_escola_id":a,"p_email":email,"p_action":"update","p_papel":director_roles[1-index]}
    deny(*rpc("school_staff_lifecycle_v1",service,{**life_director,"p_actor_id":u},service))
    sql(f"update klasse_presence_private.institutional_staff_rollout set enabled=false where school_id='{a}'")
    deny(*rpc("school_staff_lifecycle_v1",service,life_director,service))
    assert sql(f"select papel from public.escola_users where user_id='{director_id}'")==director_role
    sql(f"update klasse_presence_private.institutional_staff_rollout set enabled=true where school_id='{a}'")
    code,res=rpc("school_staff_lifecycle_v1",service,life_director,service)
    assert code==200 and res["papel"]==director_roles[1-index],(code,res)
    code,res=rpc("klasse_password_rotation_status",director_token,{})
    assert code==200 and res["session_stale"] is True,(code,res)
    new_director_token=login(email,director_pw)
    sql(f"update klasse_presence_private.institutional_staff_rollout set enabled=false where school_id='{a}'")
    code,res=rpc("school_staff_lifecycle_v1",service,{**life_director,"p_action":"deactivate","p_papel":None},service)
    assert code==200 and not res["active"],(code,res)
    code,res=rpc("klasse_password_rotation_status",new_director_token,{})
    assert code==200 and res["session_stale"] is True,(code,res)
    for supplied in (None, director_roles[1-index], "secretaria"):
        deny(*rpc("school_staff_lifecycle_v1",service,{**life_director,"p_action":"activate","p_papel":supplied},service))
    assert sql(f"select count(*) from public.escola_users where user_id='{director_id}'")=="0"
    assert sql(f"select count(*) from klasse_presence_private.school_staff_suspensions where user_id='{director_id}' and school_id='{a}'")=="1"
    sql(f"update klasse_presence_private.institutional_staff_rollout set enabled=true where school_id='{a}'")
    code,res=rpc("school_staff_lifecycle_v1",service,{**life_director,"p_action":"activate","p_papel":None},service)
    assert code==200 and res["active"] and res["papel"]==director_roles[1-index],(code,res)
    assert login(email,director_pw)
sql(f"delete from klasse_presence_private.institutional_staff_rollout where school_id=\'{a}\'")
print("PASS director provision, role change, session revocation, reactivation and closed SQL rollout")


# Newly created Auth identity carries a trusted pending marker, no school association.
f,fpw=create(emails["new"],pending={"school_staff_pending_actor_id":u,"school_staff_pending_school_id":a,"school_staff_pending_papel":"secretaria"})
assert sql(f"select (escola_id is null and current_escola_id is null) from public.profiles where user_id='{f}'")=="t"
args={"p_actor_id":u,"p_escola_id":a,"p_user_id":f,"p_papel":"secretaria","p_nome":"New","p_email":emails["new"],"p_telefone":None}
deny(*rpc("complete_school_staff_provision_v1",token,args))
deny(*rpc("complete_school_staff_provision_v1",service,{**args,"p_papel":"admin"},service))
deny(*rpc("complete_school_staff_provision_v1",service,{**args,"p_escola_id":b},service))
for _ in range(2):
    code,res=rpc("complete_school_staff_provision_v1",service,args,service)
    assert code in (200,204),(code,res)
assert sql(f"select count(*) from public.escola_users where user_id='{f}' and papel='secretaria'")=="1"
new_token=login(emails["new"],fpw)
assert new_token
print("PASS real Auth identity + service-only atomic provision and retry")
# Existing admin lifecycle, no cross-school access or implicit activation.
life={"p_actor_id":boss,"p_escola_id":a,"p_email":emails["target"],"p_action":"update","p_papel":"financeiro"}
deny(*rpc("school_staff_lifecycle_v1",admin,life))
deny(*rpc("school_staff_lifecycle_v1",service,{**life,"p_actor_id":u},service))
deny(*rpc("school_staff_lifecycle_v1",service,{**life,"p_email":emails["foreign"]},service))
code,res=rpc("school_staff_lifecycle_v1",service,life,service)
assert code==200 and res["papel"]=="financeiro",(code,res)
code,res=rpc("klasse_password_rotation_status",target_token,{})
assert code==200 and res["session_stale"] is True,(code,res)
deny(*http(f"/rest/v1/profiles?user_id=eq.{v}",target_token,method="GET"))
deny(*rpc("tenant_profiles_by_ids",target_token,{"p_user_ids":[v]}))
deny(*rpc("klasse_institutional_membership_authority",target_token,{"p_school":a}))
# A new session after changing role is legitimate; the old one is not.
changed_token=login(emails["target"],vpw)
code,res=rpc("school_staff_lifecycle_v1",service,{**life,"p_action":"deactivate","p_papel":None},service)
assert code==200 and res["active"] is False,(code,res)
code,res=http("/auth/v1/token?grant_type=password",anon,{"email":emails["target"],"password":vpw})
assert 400<=code<500,(code,res)
deny(*rpc("tenant_profiles_by_ids",target_token,{"p_user_ids":[v]}))
deny(*http(f"/rest/v1/profiles?user_id=eq.{v}",changed_token,method="GET"))
deny(*rpc("school_staff_lifecycle_v1",service,{**life,"p_action":"activate","p_papel":"admin"},service))
code,res=rpc("school_staff_lifecycle_v1",service,{**life,"p_action":"activate","p_papel":None},service)
assert code==200 and res["active"] and res["papel"]=="financeiro",(code,res)
fresh_token=login(emails["target"],vpw)
code,res=rpc("klasse_password_rotation_status",fresh_token,{})
assert code==200 and res["session_stale"] is False,(code,res)
for old in (target_token,changed_token):
    code,res=rpc("klasse_password_rotation_status",old,{})
    assert code==200 and res["session_stale"] is True,(code,res)
    deny(*rpc("tenant_profiles_by_ids",old,{"p_user_ids":[v]}))
    deny(*http(f"/rest/v1/profiles?user_id=eq.{v}",old,method="GET"))
print("PASS signed JWTs revoked after role change, suspension and reactivation")
print("PASS authorized edit, suspension, Auth login blocked, exact reactivation")
# Install only the new increment after the original authority assertions.
# The disposable fixture uses the exact installed availability RPC definition,
# not a production backfill or a replay of the full migration history.
from pathlib import Path
candidates = Path(__file__).resolve().parents[1] / "candidates"
baseline = (candidates / "institutional_staff_global_rollout.sql").read_text()
begin = baseline.index("CREATE FUNCTION public.institutional_staff_provision_available_v1(")
end = baseline.index("NOTIFY pgrst", begin)
sql(baseline[begin:end])
subprocess.run(["psql", db, "-X", "-v", "ON_ERROR_STOP=1", "-f", str(candidates / "director_general_staff_authority.sql")], check=True)
sql(f"insert into klasse_presence_private.institutional_staff_rollout(school_id,enabled) values('{a}',true) on conflict(school_id) do update set enabled=true")
sql("NOTIFY pgrst,'reload schema';")
time.sleep(2)
# Exercise the existing synthetic actors and existing signed sessions.
for role in ("secretaria","financeiro","diretor_pedagogico"):
    for action in ("create","update","activate","deactivate"):
        assert sql(f"select klasse_presence_private.school_staff_authorized_v1('{u}','{a}','{role}','{action}')")=="t"
        assert sql(f"select klasse_presence_private.school_staff_authorized_v1('{u}','{b}','{role}','{action}')")=="f"
for role in ("admin_financeiro","admin","admin_escola","staff_admin","diretor","professor","aluno","secretaria_financeiro","super_admin","global_admin"):
    for action in ("create","update","activate","deactivate"):
        assert sql(f"select klasse_presence_private.school_staff_authorized_v1('{u}','{a}','{role}','{action}')")=="f"
code,res=rpc("institutional_staff_provision_available_v1",token,{"p_school":a})
assert code==200 and res is True,(code,res)
code,res=rpc("institutional_staff_provision_available_v1",token,{"p_school":b})
assert code==200 and res is False,(code,res)
# Global staff authority must work without any school membership.
assert sql(f"select count(*) from public.escola_users where user_id='{sa}'")=="0"
code,res=rpc("institutional_staff_provision_available_v1",super_token,{"p_school":a})
assert code==200 and res is True,(code,res)
assert sql(f"select klasse_presence_private.school_staff_authorized_v1('{sa}','{a}','diretor_pedagogico','create')")=="t"
directory={"p_school":a,"p_query":"","p_page":1,"p_page_size":50}
code,res=rpc("director_general_staff_directory_v1",token,directory)
assert code==200 and res["ok"] is True,(code,res)
assert any(row["user_id"]==u and row["manageable"] is False for row in res["items"]),(code,res)
assert any(row["user_id"]==v and row["papel"]=="financeiro" and row["manageable"] is True for row in res["items"]),(code,res)
assert all(row["user_id"]!=w for row in res["items"]),(code,res)
deny(*rpc("director_general_staff_directory_v1",token,{**directory,"p_school":b}))
deny(*rpc("director_general_staff_directory_v1",fresh_token,directory))
deny(*rpc("director_general_staff_directory_v1",anon,directory))
deny(*rpc("school_staff_lifecycle_v1",token,life))
print("PASS Director-General exact departmental authority and scoped directory with existing signed JWTs")
# Actual role revocation with a previously signed JWT.
sql(f"delete from public.escola_users where user_id='{u}'")
code,res=rpc("tenant_profiles_by_ids",token,{"p_user_ids":[v,f]})
assert code==200 and res==[],(code,res)
deny(*rpc("complete_school_staff_provision_v1",service,args,service))
code,res=rpc("tenant_profiles_by_ids",super_token,{"p_user_ids":[v,w]})
assert code==200 and len(res)==2,(code,res)
print("PASS revoked actor and preserved Super Admin")

# Auth logout deletes its session; test the same authority for ordinary users.
code,res=http("/auth/v1/logout?scope=local",fresh_token)
assert code in (200,204),(code,res)
code,res=rpc("klasse_password_rotation_status",fresh_token,{})
assert code==200 and res["session_stale"] is True,(code,res)
deny(*http(f"/rest/v1/profiles?user_id=eq.{v}",fresh_token,method="GET"))
print("PASS logout revocation and no reactivation of an earlier JWT")

# Legacy access preparation and service-only binding, using real GoTrue identities.
student, other, pending, missing=uid(),uid(),uid(),uid()
process=uuid.uuid4().hex[:12].upper()
sql(f"insert into public.alunos(id,escola_id,numero_processo) values('{student}','{a}','{process}'),('{other}','{b}','OTHER'),('{pending}','{a}','PENDING'),('{missing}','{a}',null)")
sql(f"insert into internal.student_integrity_auth_requests(aluno_id) values('{pending}')")
access={"p_escola_id":a,"p_aluno_id":student,"p_user_id":None}
deny(*rpc("student_access_identity_v1",admin,access))
deny(*rpc("student_access_identity_v1",service,{**access,"p_aluno_id":other},service))
deny(*rpc("student_access_identity_v1",service,{**access,"p_aluno_id":pending},service))
deny(*rpc("student_access_identity_v1",service,{**access,"p_aluno_id":missing},service))
code,res=rpc("student_access_identity_v1",service,access,service)
assert code==200 and res["user_id"] is None and res["email"]==("tst"+process.lower()+"@klasse.ao"),(code,res)
# Existing unrelated Auth account is not adopted by email or by supplied UUID.
deny(*rpc("student_access_identity_v1",service,{**access,"p_user_id":w},service))
student_email=res["email"]
student_user,student_pw=create(student_email,pending={"student_access_aluno_id":student,"student_access_school_id":a})
code,res=rpc("student_access_identity_v1",service,access,service)
assert code==200 and res["user_id"]==student_user and not res["bound"],(code,res)
for _ in range(2):
    code,res=rpc("student_access_identity_v1",service,{**access,"p_user_id":student_user},service)
    assert code==200 and res["user_id"]==student_user,(code,res)
assert sql(f"select count(*) from public.alunos where id='{student}' and profile_id='{student_user}' and usuario_auth_id='{student_user}' and acesso_liberado")=="1"
assert sql(f"select count(*) from public.escola_users where user_id='{student_user}' and escola_id='{a}' and papel='aluno'")=="1"
assert sql(f"select role from public.profiles where user_id='{student_user}'")=="aluno"
assert login(student_email,student_pw)
# Retry preserves the existing binding, school context and process.
assert sql(f"select numero_processo from public.alunos where id='{student}'")==process
sql(f"update public.alunos set acesso_bloqueado=true where id='{student}'")
deny(*rpc("student_access_identity_v1",service,access,service))
print("PASS student access identity, scope, pending registration, no fabricated number and idempotent binding")

# Super Admin UI uses real caller JWT and the existing staff lifecycle writer.
# Extend only the disposable fixture with the production reader/audit columns.
sql("""ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS email_real text;
ALTER TABLE public.alunos ADD COLUMN IF NOT EXISTS encarregado_email text;
CREATE TABLE IF NOT EXISTS public.encarregados(email text);
CREATE TABLE IF NOT EXISTS public.audit_logs(
 escola_id uuid,acao text,action text,entity text,tabela text,entity_id text,registro_id text,portal text,
 actor_id uuid,user_id uuid,actor_role text,details jsonb
);""")
subprocess.run(["psql",db,"-X","-v","ON_ERROR_STOP=1","-f",str(candidates/"super_admin_staff_lifecycle_ui.sql")],check=True)
time.sleep(2)
global_jwt=login(emails["super"],spw)
school_jwt=login(emails["admin"],bpw)
other_jwt=login(emails["target"],vpw)
teacher_email=f"parallel-teacher-{uuid.uuid4().hex}@example.invalid"
teacher_id,teacher_pw=create(teacher_email,a)
sql(f"update public.profiles set role='professor' where user_id='{teacher_id}'; insert into public.escola_users(escola_id,user_id,papel) values('{a}','{teacher_id}','professor'); insert into public.teachers(profile_id,escola_id) values('{teacher_id}','{a}')")
teacher_jwt=login(teacher_email,teacher_pw)
directory_args={"p_user":boss}
life_args={"p_user":boss,"p_school":a,"p_email":emails["admin"],"p_active":False}
deny(*rpc("global_staff_lifecycle_directory_v1",school_jwt,directory_args))
deny(*rpc("global_staff_lifecycle_directory_v1",anon,directory_args))
deny(*rpc("global_staff_lifecycle_by_id_v1",other_jwt,life_args))
deny(*rpc("global_staff_lifecycle_by_id_v1",anon,life_args))
deny(*rpc("global_staff_lifecycle_by_id_v1",service,life_args,service))
deny(*rpc("global_staff_lifecycle_by_id_v1",global_jwt,{**life_args,"p_school":b}))
code,res=rpc("global_staff_lifecycle_by_id_v1",global_jwt,{**life_args,"p_email":emails["foreign"]})
assert code==409 and res.get("code")=="PT409",(code,res)
deny(*rpc("global_staff_lifecycle_by_id_v1",global_jwt,{**life_args,"p_user":teacher_id,"p_email":teacher_email}))
code,res=rpc("global_staff_lifecycle_directory_v1",global_jwt,directory_args)
assert code==200 and len(res)==1 and res[0]["active"] and res[0]["manageable"],(code,res)
# Two independent sessions may request the same suspension; only one audit
# event and one saved membership, with no mutation to the other identity.
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
second_global_jwt=login(emails["super"],spw)
barrier=Barrier(2)
def suspend_with(jwt):
    barrier.wait(timeout=20)
    return rpc("global_staff_lifecycle_by_id_v1",jwt,life_args)
with ThreadPoolExecutor(max_workers=2) as pool:
    outcomes=list(pool.map(suspend_with,[global_jwt,second_global_jwt]))
assert all(code==200 and res["active"] is False for code,res in outcomes),outcomes
assert sql(f"select count(*) from public.audit_logs where entity_id='{boss}' and acao='SCHOOL_STAFF_DEACTIVATED'")=="1"
assert sql(f"select count(*) from klasse_presence_private.school_staff_suspensions where user_id='{boss}'")=="1"
assert sql(f"select count(*) from auth.sessions where user_id='{boss}'")=="0"
assert sql(f"select count(*) from public.escola_users where user_id='{boss}'")=="0"
assert sql(f"select count(*) from public.teachers where profile_id='{teacher_id}'")=="1"
code,res=rpc("klasse_password_rotation_status",teacher_jwt,{})
assert code==200 and res["session_stale"] is False,(code,res)
deny(*http("/auth/v1/token?grant_type=password",anon,{"email":emails["admin"],"password":bpw}))
code,res=rpc("global_staff_lifecycle_directory_v1",global_jwt,directory_args)
assert code==200 and len(res)==1 and res[0]["active"] is False and res[0]["manageable"] and res[0]["papel"]=="admin",(code,res)
code,res=rpc("global_staff_lifecycle_by_id_v1",global_jwt,{**life_args,"p_active":True})
assert code==200 and res["active"] is True and res["papel"]=="admin",(code,res)
assert login(emails["admin"],bpw)
code,res=rpc("klasse_password_rotation_status",school_jwt,{})
assert code==200 and res["session_stale"] is True,(code,res)
assert sql(f"select count(*) from public.audit_logs where entity_id='{boss}' and acao='SCHOOL_STAFF_ACTIVATED'")=="1"
# Global role revoked after login must fail, despite stale app_metadata.
sql(f"update public.profiles set role='guest' where user_id='{sa}'")
deny(*rpc("global_staff_lifecycle_directory_v1",global_jwt,directory_args))
deny(*rpc("global_staff_lifecycle_by_id_v1",global_jwt,life_args))
print("PASS global UI directory, exact target, concurrent suspension, preserved teacher, reactivation, audit and stale authority")
