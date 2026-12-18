"""Real GoTrue + PostgREST, local disposable Supabase only. No production keys."""
import base64
import json
import re
import secrets
import subprocess
import time
import threading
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
    except TimeoutError:
        print('HTTP timeout: '+method+' '+urlparse(path).path,flush=True)
        # Synthetic local database metadata only: no query text or credentials.
        try:
            print('Database activity: '+sql("select coalesce(jsonb_agg(jsonb_build_object('backend',backend_type,'state',state,'wait_type',wait_event_type,'wait',wait_event,'blockers',cardinality(pg_blocking_pids(pid)))),'[]'::jsonb) from pg_stat_activity where datname=current_database() and pid<>pg_backend_pid() and state is distinct from 'idle'"),flush=True)
        except Exception as diagnostic_error:
            print('Database diagnostics unavailable: '+type(diagnostic_error).__name__,flush=True)
        raise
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

# Diagnostic probes are restricted to the disposable local fixture above.
# Never disclose JWTs, credentials, query text or raw profile data.
def profile_activity(label):
    q = """
    SELECT coalesce(jsonb_agg(jsonb_build_object(
      'pid',pid,'application',application_name,'role',usename,'state',state,
      'wait_type',wait_event_type,'wait',wait_event,
      'blockers',pg_blocking_pids(pid),'query_id',query_id,
      'elapsed_ms',round(extract(epoch from(clock_timestamp()-query_start))*1000),
      'stage',CASE
        WHEN strpos(query,'klasse_identity_admin_update_profile')>0 THEN 'profile_rpc'
        WHEN strpos(query,'klasse_password_rotation_pre_request')>0 THEN 'pre_request'
        ELSE 'other' END
    ) ORDER BY pid),'[]'::jsonb)
    FROM pg_stat_activity
    WHERE datname=current_database() AND pid<>pg_backend_pid()
      AND backend_type='client backend'
      AND (state IS DISTINCT FROM 'idle' OR application_name ILIKE '%postgrest%');
    """
    try:
        out = subprocess.check_output(["psql",db,"-XAtq","-v","ON_ERROR_STOP=1","-c",q],
                                      text=True,timeout=5).strip()
        print("PROFILE ACTIVITY "+label+" "+out,flush=True)
    except (subprocess.SubprocessError,OSError) as exc:
        print("PROFILE ACTIVITY unavailable "+type(exc).__name__,flush=True)

def profile_literal(value):
    if value is None:
        return "NULL"
    # Only synthetic, fixture-controlled values. Hex avoids quoting
    # ambiguities and keeps claims out of the process arguments.
    return "convert_from(decode('"+str(value).encode().hex()+"','hex'),'UTF8')"

def profile_state(cmd):
    user = str(uuid.UUID(cmd["p_user"]))
    name,phone = profile_literal(cmd["p_name"]),profile_literal(cmd["p_phone"])
    old_name,old_phone = profile_literal(cmd["p_expected_name"]),profile_literal(cmd["p_expected_phone"])
    query=f"""
      SELECT jsonb_build_object(
       'unchanged',p.nome IS NOT DISTINCT FROM {old_name} AND p.telefone IS NOT DISTINCT FROM {old_phone},
       'requested_values_present',p.nome IS NOT DISTINCT FROM {name} AND p.telefone IS NOT DISTINCT FROM {phone},
       'teacher_role_preserved',p.role::text='professor',
       'memberships',(SELECT count(*) FROM public.escola_users m WHERE m.user_id=p.user_id))
      FROM public.profiles p WHERE p.user_id='{user}'
    """
    return json.loads(subprocess.check_output(["psql",db,"-XAtq","-v","ON_ERROR_STOP=1","-c",query],
                                               text=True,timeout=5))

def profile_sql_probe(token,cmd,expected_conflict=False):
    # Decode only the actual GoTrue-issued synthetic JWT in this trusted
    # harness. Direct SQL is diagnostic, NOT HTTP/JWT verification.
    # Same claims, pre-request hook, current role, writer, RLS and triggers;
    # the explicitly rolled-back transaction cannot commit profile data.
    payload=token.split(".")[1]
    claims=json.loads(base64.urlsafe_b64decode(payload+"="*(-len(payload)%4)))
    assert claims.get("role")=="authenticated"
    assert claims.get("sub")==sa
    assert claims.get("session_id")
    args=",".join([profile_literal(cmd["p_user"])+"::uuid"]+
        [profile_literal(cmd[k]) for k in ("p_name","p_phone","p_expected_name","p_expected_phone")])
    claims_sql=profile_literal(json.dumps(claims,separators=(",",":")))
    baseline=profile_state(cmd)
    assert baseline['teacher_role_preserved'] and baseline['memberships']==2,baseline
    assert baseline['requested_values_present'] if expected_conflict else baseline['unchanged'],baseline
    query=f"""
    \\set VERBOSITY verbose
    BEGIN;
    SET LOCAL statement_timeout='10s';
    SET LOCAL application_name='klasse-profile-sql-probe';
    -- SET SESSION AUTHORIZATION and track_functions require elevated privileges.
    -- The fixture connection already has the supported SET ROLE path; retain
    -- its session_user, and execute all protected operations as authenticated.
    \\echo PROFILE_SQL_SET_ROLE
    SET LOCAL ROLE authenticated;
    SELECT set_config('request.jwt.claims',{claims_sql},true) IS NOT NULL;
    SELECT set_config('request.path','/rpc/klasse_identity_admin_update_profile',true) IS NOT NULL;
    SELECT set_config('request.method','POST',true) IS NOT NULL;
    DO $probe$ BEGIN
      IF current_user <> 'authenticated' OR auth.uid() IS DISTINCT FROM {profile_literal(sa)}::uuid THEN
        RAISE EXCEPTION 'PROFILE_DIAGNOSTIC_ACTOR_MISMATCH' USING ERRCODE='42501';
      END IF;
    END $probe$;
    SELECT jsonb_build_object('current_role',current_user,'session_role',session_user,
      'jit',current_setting('jit'),'jit_above_cost',current_setting('jit_above_cost'),
      'statement_timeout',current_setting('statement_timeout'));
    \\echo PROFILE_SQL_PRE_REQUEST
    \\timing on
    SELECT public.klasse_password_rotation_pre_request();
    \\echo PROFILE_SQL_WRITER
    SELECT (public.klasse_identity_admin_update_profile({args})->>'nome')={profile_literal(cmd['p_name'])} AS updated;
    \\timing off
    RESET ROLE;
    ROLLBACK;
    """
    started=time.monotonic()
    try:
        proc=subprocess.run(["psql",db,"-XAtq","-v","ON_ERROR_STOP=1"],
                            input=query,text=True,capture_output=True,timeout=18)
        # Output is limited to booleans, timings, settings and function
        # statistics. Never print stderr/SQL containing request claims.
        sqlstate=re.search(r"ERROR:\s+([0-9A-Z]{5}):",proc.stderr)
        print("PROFILE SQL "+json.dumps({"exit":proc.returncode,
              "sqlstate":sqlstate.group(1) if sqlstate else None,
              "elapsed_ms":round((time.monotonic()-started)*1000),
              "output":proc.stdout.splitlines()}),flush=True)
        passed=(proc.returncode != 0 and sqlstate is not None and sqlstate.group(1)=="PT409" and "IDENTITY_PROFILE_CONFLICT" in proc.stderr) if expected_conflict else (proc.returncode==0 and "PROFILE_SQL_WRITER" in proc.stdout and "t" in proc.stdout.splitlines())
        assert passed, "PROFILE_SQL_PROBE_FAILED (see redacted diagnostic above)"
    except subprocess.TimeoutExpired:
        raise AssertionError("PROFILE_SQL_PROBE_TIMEOUT; connection closed without commit") from None
    finally:
        state=profile_state(cmd)
        assert state==baseline,state
        print("PROFILE SQL rollback verified",flush=True)

def profile_http_probe(token,cmd):
    # Sample DURING the actual signed request, not just after timeout.
    # Never issue a second HTTP mutation after an ambiguous transport failure.
    stop=threading.Event()
    started=time.monotonic()
    def sample():
        for at in (0.2,1,3,8,15,25):
            if stop.wait(max(0,at-(time.monotonic()-started))):
                break
            profile_activity(str(round((time.monotonic()-started)*1000))+"ms")
    sampler=threading.Thread(target=sample,daemon=True)
    sampler.start()
    try:
        result=rpc("klasse_identity_admin_update_profile",token,cmd)
        print("PROFILE HTTP "+json.dumps({"status":result[0],
              "elapsed_ms":round((time.monotonic()-started)*1000)}),flush=True)
        return result
    except TimeoutError:
        try:
            print("PROFILE HTTP outcome "+json.dumps(profile_state(cmd)),flush=True)
        except (subprocess.SubprocessError,OSError,ValueError) as exc:
            print("PROFILE HTTP outcome unavailable "+type(exc).__name__,flush=True)
        raise
    finally:
        stop.set()
        sampler.join(timeout=6)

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
# Same RPC, explicit backend context. No client-provided subject or role claim.
for jwt, roles, expected in ((target_token,["admin"],False),(target_token,["secretaria"],True),(token,["admin"],True),(token,["financeiro"],True)):
    code,res=rpc("klasse_institutional_membership_context",jwt,{"p_school":a,"p_context_only":True,"p_roles":roles})
    assert code==200 and res["role_allowed"] is expected and res["global_actor"] is False and res["profile_role"] is None,(code,res)
code,res=rpc("klasse_institutional_membership_context",target_token,{"p_school":b,"p_context_only":True,"p_roles":["secretaria"]})
assert code==200 and res is None,(code,res)
code,res=rpc("klasse_institutional_membership_context",super_token,{"p_school":a,"p_context_only":True,"p_roles":["admin"]})
assert code==200 and res["global_actor"] is True and res["profile_role"]=="super_admin",(code,res)
deny(*rpc("klasse_institutional_membership_context",anon,{"p_school":a,"p_context_only":True,"p_roles":["admin"]}))
print("PASS institutional authority with a signed JWT and exact school membership")

# Both director roles use the existing provisioner and retain the exact
# identity during role changes and suspension/reactivation.
# Reproduce the production privilege stack with the actual installed identity
# functions. Only this disposable fixture creates the test-only RPC/role.
# No business-table ACL or Auth/session double is introduced.
# Isolate role DDL in committed statements (rather than a single multi-command
# query) and identify the exact failing step if the local database exits.
# Explicit postgres grant matches the local fixture owner; never grant to
# authenticated, anon, service_role, or the signed test actors.
assert sql("select current_user")=="postgres"
for label, statement in (
    ("create restricted writer", "CREATE ROLE klasse_curriculum_writer NOLOGIN NOBYPASSRLS"),
    ("grant fixture owner membership", "GRANT klasse_curriculum_writer TO postgres"),
    ("private schema usage", "GRANT USAGE ON SCHEMA klasse_private TO klasse_curriculum_writer"),
    ("existing function ACLs", """GRANT EXECUTE ON FUNCTION public.klasse_institutional_membership_authority(uuid),
      klasse_private.institutional_membership_authority(uuid) TO klasse_curriculum_writer"""),
    ("temporary fixture DDL", "GRANT CREATE ON SCHEMA public TO klasse_curriculum_writer"),
    ("create probe", """CREATE FUNCTION public.test_pedagogical_writer_context(p_school uuid)
      RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $probe$
      DECLARE a jsonb;
      BEGIN
        a := public.klasse_institutional_membership_authority(p_school);
        RETURN CASE WHEN a->>'membership_role'='diretor_pedagogico'
          AND a->'capabilities' ? 'curriculum.read' THEN a ELSE NULL END;
      END;
      $probe$"""),
    ("revoke public probe", "REVOKE ALL ON FUNCTION public.test_pedagogical_writer_context(uuid) FROM PUBLIC,anon,service_role"),
    ("grant authenticated probe", "GRANT EXECUTE ON FUNCTION public.test_pedagogical_writer_context(uuid) TO authenticated"),
    ("assign restricted owner", "ALTER FUNCTION public.test_pedagogical_writer_context(uuid) OWNER TO klasse_curriculum_writer"),
    ("revoke temporary DDL", "REVOKE CREATE ON SCHEMA public FROM klasse_curriculum_writer"),
    ("reload PostgREST", "NOTIFY pgrst,'reload schema'"),
):
    print("Writer ACL fixture: "+label,flush=True)
    sql(statement)
assert sql("select has_function_privilege('klasse_curriculum_writer','klasse_private.institutional_membership_context(uuid,boolean,text[])','EXECUTE')")=="f"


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
    expected_caps={"dashboard.read","academic.summary","curriculum.read","curriculum.manage"}
    if director_role=="diretor_pedagogico": expected_caps.add("curriculum.manage")
    assert res["portal"]==("admin" if director_role=="diretor" else "operacoes"),(code,res)
    assert set(res["capabilities"])==expected_caps
    assert res["approved_route_templates"]==[]
    if director_role=="diretor_pedagogico":
        # The real GoTrue-issued JWT reaches the nested SECURITY DEFINER
        # owner, then the invoker wrapper. Prove the exact production error
        # before applying the candidate to this disposable local database.
        body={"p_school":a}
        code,res=rpc("test_pedagogical_writer_context",director_token,body)
        assert code==403 and res["code"]=="42501" and "institutional_membership_context" in res["message"],(code,res)
        from pathlib import Path
        candidate=Path(__file__).resolve().parents[1]/"candidates"/"pedagogical_authority_writer_execute_reconciliation.sql"
        subprocess.run(["psql",db,"-X","-v","ON_ERROR_STOP=1","-f",str(candidate)],check=True)
        # Two independent live GoTrue sessions, not forged claims.
        second=login(email,director_pw)
        assert second!=director_token
        for signed in (director_token,second):
            code,res=rpc("test_pedagogical_writer_context",signed,body)
            assert code==200 and res["user_id"]==director_id and res["school_id"]==a,(code,res)
            assert res["membership_role"]=="diretor_pedagogico" and "finance.summary" not in res["capabilities"]
            code,res=rpc("test_pedagogical_writer_context",signed,{"p_school":b})
            assert code==200 and res is None,(code,res)
        code,res=rpc("test_pedagogical_writer_context",target_token,body)
        assert code==200 and res is None,(code,res)
        deny(*rpc("test_pedagogical_writer_context",anon,body))
        print("PASS curriculum writer nested ACL before/after, two signed DP sessions, foreign school and non-DP denial")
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
    code,res=rpc("klasse_institutional_membership_authority",director_token,{"p_school":a})
    assert code==200 and res is None,(code,res)
    if director_role=="diretor_pedagogico":
        code,res=rpc("test_pedagogical_writer_context",director_token,{"p_school":a})
        assert code==200 and res is None,(code,res)
    deny(*rpc("school_staff_lifecycle_v1",service,life_director,service))
    assert sql(f"select papel from public.escola_users where user_id='{director_id}'")==director_role
    sql(f"update klasse_presence_private.institutional_staff_rollout set enabled=true where school_id='{a}'")
    code,res=rpc("school_staff_lifecycle_v1",service,life_director,service)
    assert code==200 and res["papel"]==director_roles[1-index],(code,res)
    code,res=rpc("klasse_password_rotation_status",director_token,{})
    assert code==200 and res["session_stale"] is True,(code,res)
    if director_role=="diretor_pedagogico":
        for signed in (director_token,second):
            code,res=rpc("test_pedagogical_writer_context",signed,{"p_school":a})
            assert (code in (401,403)) or (code==200 and res is None),(code,res)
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
# The lifecycle fence replaces staff lifecycle functions and changes their
# prosrc hashes, so it must be installed after the Director-General candidate
# whose baseline preflight pins the original implementations.
subprocess.run(["psql", db, "-X", "-v", "ON_ERROR_STOP=1", "-f", str(candidates / "identity_staff_lifecycle_fence.sql")], check=True)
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


# Identity Core candidate using real signed JWT, live sessions and the
# installed incremental hardening. Academic tables remain a minimal fixture.
ia,ib=uid(),uid()
sql(f"insert into public.escolas(id,nome) values('{ia}','Identity A'),('{ib}','Identity B')")
actor_email=f"identity-actor-{uuid.uuid4().hex[:12]}@example.invalid"
target_email=f"identity-target-{uuid.uuid4().hex[:12]}@example.invalid"
iactor,apw=create(actor_email,ia)
itarget,tpw=create(target_email,ia)
sql(f"update public.profiles set role='secretaria' where user_id='{iactor}'; update public.profiles set role='professor' where user_id='{itarget}'; insert into public.escola_users(escola_id,user_id,papel) values('{ia}','{iactor}','secretaria'),('{ia}','{itarget}','professor'),('{ib}','{itarget}','professor')")
actor_mem=sql(f"select id from public.escola_users where escola_id='{ia}' and user_id='{iactor}'")
target_mem=sql(f"select id from public.escola_users where escola_id='{ia}' and user_id='{itarget}'")
other_mem=sql(f"select id from public.escola_users where escola_id='{ib}' and user_id='{itarget}'")
sql(f"insert into klasse_identity.membership_state(membership_id,state) values('{actor_mem}','active'),('{target_mem}','active'),('{other_mem}','active')")
sql(f"insert into klasse_identity.domain_transition values('{ia}','academic','shadow'),('{ib}','academic','shadow')")
sql(f"insert into klasse_identity.assignments(membership_id,role_code,scope_kind,created_by,operation_id) values('{other_mem}','director_general','school','{iactor}','{uid()}')")
at=login(actor_email,apw)
bt=login(target_email,tpw)
sql(f"insert into public.identity_test_legacy_records values('{ia}'),('{ib}')")
def legacy_access(token, allowed):
    for name,body in (("user_has_role_in_school",{"p_escola_id":ia,"p_roles":["professor"]}),
                      ("has_access_to_escola_fast",{"p_escola_id":ia})):
        code,res=rpc(name,token,body)
        assert code==200 and res is allowed,(name,code,res)
    code,res=http("/rest/v1/identity_test_legacy_records",token,method="GET")
    assert code==200 and {r["escola_id"] for r in res}==({ia,ib} if allowed else {ib}),(code,res)
legacy_access(bt,True)
preview={"p_school":ia,"p_capability":"curriculum.manage"}
code,res=rpc("klasse_identity_preview",bt,preview)
assert code==200 and res["candidate_allowed"] is False and res["authoritative"] is False,(code,res)
until_at=sql("select (clock_timestamp()+interval '30 minutes')::text")
cmd={"p_school":ia,"p_target":itarget,"p_action":"assign","p_role":"director_pedagogical","p_assignment":None,"p_operation":uid(),"p_reason":"synthetic delegated grant","p_until":until_at}
deny(*rpc("klasse_identity_change",at,cmd))
sql(f"insert into klasse_identity.delegations(membership_id,role_code,valid_until) values('{actor_mem}','director_pedagogical',clock_timestamp()+interval '1 hour'),('{target_mem}','director_pedagogical',clock_timestamp()+interval '1 hour')")
deny(*rpc("klasse_identity_change",at,{**cmd,"p_school":ib,"p_operation":uid()}))
deny(*rpc("klasse_identity_change",at,{**cmd,"p_target":iactor,"p_operation":uid()}))
code,assignment=rpc("klasse_identity_change",at,cmd)
assert code==200 and assignment,(code,assignment)
assert rpc("klasse_identity_change",at,cmd)==(200,assignment)
code,res=rpc("klasse_identity_preview_batch",bt,{"p_school":ia,"p_capabilities":["curriculum.manage","finance.read","curriculum.manage"]})
assert code==200 and [x["candidate_allowed"] for x in res]==[True,False,True] and all(x["authoritative"] is False for x in res),(code,res)
deny(*rpc("klasse_identity_preview",anon,preview))
deny(*rpc("klasse_identity_preview",service,preview,service))
# Atomic grant batch over the same writer and live JWT, not a new permission source.
sql(f"insert into klasse_identity.delegations(membership_id,role_code,valid_until) values('{actor_mem}','secretary',clock_timestamp()+interval '1 hour'),('{actor_mem}','teacher',clock_timestamp()+interval '1 hour')")
batch_until=sql("""select to_char((clock_timestamp()+interval '20 minutes') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"')""")
batch={"p_school":ia,"p_target":itarget,"p_reason":"synthetic reviewed batch","p_grants":[{"role":"secretary","operation_id":uid(),"valid_until":batch_until},{"role":"teacher","operation_id":uid(),"valid_until":batch_until}]}
bad={**batch,"p_grants":[batch["p_grants"][0],{**batch["p_grants"][1],"role":"finance"}]}
deny(*rpc("klasse_identity_assign_batch",at,bad))
assert sql(f"select count(*) from klasse_identity.assignments where operation_id='{batch['p_grants'][0]['operation_id']}'")=="0"
deny(*rpc("klasse_identity_assign_batch",service,batch,service))
code,res=rpc("klasse_identity_assign_batch",at,batch)
assert code==200 and res["authoritative"] is False and len(res["grants"])==2,(code,res)
assert rpc("klasse_identity_assign_batch",at,batch)==(code,res)
batch_revocations = []
for grant in res["grants"]:
    revoke={**cmd,"p_action":"revoke","p_role":grant["role"],"p_assignment":grant["assignment_id"],"p_operation":uid(),"p_until":None}
    code,result=rpc("klasse_identity_change",at,revoke)
    assert code==200 and result==grant["assignment_id"],(code,result)
    batch_revocations.append(revoke["p_operation"])
print("PASS real JWT atomic grant batch, rollback, retry and canonical revocation")
suspend={**cmd,"p_action":"suspend","p_role":None,"p_operation":uid(),"p_reason":"local synthetic suspension","p_until":None}
code,res=rpc("klasse_identity_change",at,suspend)
assert code==200 and res is None,(code,res)
assert sql(f"select count(*) from public.escola_users where user_id='{itarget}'")=="2"
assert sql(f"select revoked_at is not null from klasse_identity.delegations where membership_id='{target_mem}'")=="t"
legacy_access(bt,False)
code,res=rpc("klasse_identity_preview",bt,preview)
assert code==200 and res["candidate_allowed"] is False,(code,res)
other={"p_school":ib,"p_capability":"academic.summary"}
code,res=rpc("klasse_identity_preview",bt,other)
assert code==200 and res["candidate_allowed"] is True,(code,res)
# Recover only the membership using the authenticated authority writer.
# The original JWT must remain valid in B and unusable in A, even after
# an explicit new grant. No Auth ban, membership deletion or snapshot replay.
recover={"p_school":ia,"p_target":itarget,"p_action":"reactivate","p_operation":uid(),"p_reason":"reviewed institutional recovery"}
deny(*rpc("klasse_identity_lifecycle",service,recover,service))
code,res=rpc("klasse_identity_lifecycle",at,recover)
assert code==200 and res["authority_restored"] is False and res["reauthentication_required"] is True,(code,res)
assert rpc("klasse_identity_lifecycle",at,recover)==(code,res)
assert sql(f"select state='active' and legacy_blocked from klasse_identity.membership_state where membership_id='{target_mem}'")=="t"
assert sql(f"select count(*) from klasse_identity.assignments where membership_id='{target_mem}' and revoked_at is null and superseded_at is null")=="0"
assert sql(f"select count(*) from klasse_identity.delegations where membership_id='{target_mem}' and revoked_at is null")=="0"
code,res=rpc("klasse_institutional_membership_context",bt,{"p_school":ia,"p_context_only":True,"p_roles":None})
assert code==200 and res is None,(code,res)
fresh_identity_token=login(target_email,tpw)
legacy_access(fresh_identity_token,False)
code,res=rpc("klasse_identity_preview",fresh_identity_token,preview)
assert code==200 and res["candidate_allowed"] is False,(code,res)
new_grant={**cmd,"p_operation":uid(),"p_reason":"explicit role after recovery"}
code,res=rpc("klasse_identity_change",at,new_grant)
assert code==200 and res,(code,res)
code,res=rpc("klasse_identity_preview",bt,preview)
assert code==200 and res["candidate_allowed"] is False,(code,res)
code,res=rpc("klasse_identity_preview",fresh_identity_token,preview)
assert code==200 and res["candidate_allowed"] is True,(code,res)
code,res=rpc("klasse_identity_preview",bt,other)
assert code==200 and res["candidate_allowed"] is True,(code,res)
assert sql(f"select count(*) from public.escola_users where user_id='{itarget}'")=="2"
print("PASS authenticated recovery: no restored authority, fresh session required locally, other school preserved")
legacy_access(fresh_identity_token,False)
print("PASS legacy revocation: signed JWT role/access helpers and dependent RLS remain denied after recovery and explicit new grant")
sql(f"delete from auth.sessions where user_id='{itarget}'")
code,res=rpc("klasse_identity_preview",bt,other)
assert code==403 and res.get("message")=="SESSION_REVOKED",(code,res)
# Assert every committed operation, not a stale pre-batch event count.
expected_events = {cmd["p_operation"]:"assign",
    **{g["operation_id"]:"assign" for g in batch["p_grants"]},
    **{operation:"revoke" for operation in batch_revocations},
    suspend["p_operation"]:"suspend",recover["p_operation"]:"reactivate",
    new_grant["p_operation"]:"assign"}
events = json.loads(sql(f"select coalesce(jsonb_agg(jsonb_build_object('operation',operation_id,'action',action,'actor',actor_id,'target',membership_id)), '[]'::jsonb) from klasse_identity.authority_events where school_id='{ia}'"))
assert len(events)==len(expected_events)==8,events
assert {e["operation"]:e["action"] for e in events}==expected_events,events
assert all(e["actor"]==iactor and e["target"]==target_mem for e in events),events
# Existing canonical service writer refuses to delete or rewrite a managed
# membership before lifecycle cutover. No shadow grant is used as permission.
legacy_manager_email=f"identity-legacy-{uuid.uuid4().hex[:12]}@example.invalid"
legacy_manager,_=create(legacy_manager_email,ia)
sql(f"update public.profiles set role='admin' where user_id='{legacy_manager}'; insert into public.escola_users(escola_id,user_id,papel) values('{ia}','{legacy_manager}','admin')")
for action in ("update","deactivate","activate"):
    code,res=rpc("school_staff_lifecycle_v1",service,{"p_actor_id":legacy_manager,"p_escola_id":ia,"p_email":actor_email,"p_action":action,"p_papel":"secretaria" if action=="update" else None},service)
    assert code>=400 and res.get("message")=="IDENTITY_LIFECYCLE_TRANSITION_REQUIRED",(code,res)
assert sql(f"select count(*) from public.escola_users where id='{actor_mem}'")=="1"
print("PASS Identity Core real JWT delegation, batch, local suspension, revoked session and audit")

# Identity Admin read-plane: distinct opt-in, not business shadow authority.
directory={"p_school":ia,"p_portal":"operacoes"}
deny(*rpc("klasse_identity_admin_directory",at,directory))
sql(f"insert into klasse_identity.domain_transition values('{ia}','identity_admin','read_only')")
deny(*rpc("klasse_identity_admin_directory",at,directory))
sql(f"insert into klasse_identity.assignments(membership_id,role_code,scope_kind,created_by,operation_id) values('{actor_mem}','director_general','school','{iactor}','{uid()}'),('{actor_mem}','director_pedagogical','school','{iactor}','{uid()}'),('{target_mem}','finance','school','{iactor}','{uid()}')")
code,res=rpc("klasse_identity_admin_directory",at,directory)
assert code==200 and res["scope"]=="all" and res["authoritative"] is False,(code,res)
assert target_mem in [m["id"] for m in res["members"]],(code,res)
code,res=rpc("klasse_identity_admin_directory",at,{**directory,"p_portal":"admin","p_member":target_mem})
assert code==200 and res["scope"]=="academic" and len(res["members"])==1,(code,res)
assert all(a["role"]!="Financeiro" for a in res["members"][0]["assignments"]),res
code,res=rpc("klasse_identity_admin_directory",at,{**directory,"p_member":other_mem})
assert code==200 and res["members"]==[],(code,res)
deny(*rpc("klasse_identity_admin_directory",at,{**directory,"p_school":ib}))
deny(*rpc("klasse_identity_admin_directory",at,{**directory,"p_portal":"superadmin"}))
deny(*rpc("klasse_identity_admin_overview",at,{}))
deny(*rpc("klasse_identity_admin_directory",anon,directory))
deny(*rpc("klasse_identity_admin_directory",service,directory,service))
code,res=rpc("klasse_identity_admin_overview",super_token,{})
assert code==200 and res["schools"]==1 and res["active_identities"]==2,(code,res)
code,res=rpc("klasse_identity_admin_user_grants",super_token,{"p_users":[itarget]})
assert code==200 and [m["school_id"] for m in res["memberships"]]==[ia],(code,res)
# Real signed JWT + existing profile RLS: personal edit must preserve all
# institutional links and authority. No service-role writer.
code,ctx=rpc("klasse_identity_admin_profile_context",super_token,{"p_user":itarget})
assert code==200 and ctx["user_id"]==itarget and len(ctx["memberships"])==2,(code,ctx)
assert [m["school_id"] for m in ctx["memberships"] if m["authority_read"]]==[ia],ctx
deny(*rpc("klasse_identity_admin_profile_context",at,{"p_user":itarget}))
profile_cmd={"p_user":itarget,"p_name":"Synthetic Updated","p_phone":"923000123","p_expected_name":ctx["name"],"p_expected_phone":ctx["phone"]}
deny(*rpc("klasse_identity_admin_update_profile",at,profile_cmd))
deny(*rpc("klasse_identity_admin_update_profile",anon,profile_cmd))
deny(*rpc("klasse_identity_admin_update_profile",service,profile_cmd,service))
profile_sql_probe(super_token,profile_cmd)
code,res=profile_http_probe(super_token,profile_cmd)
assert code==200 and res["nome"]=="Synthetic Updated" and res["telefone"]=="923000123",(code,res)
profile_sql_probe(super_token,profile_cmd,expected_conflict=True)
code,res=profile_http_probe(super_token,profile_cmd)
assert code==409 and res.get("code")=="PT409" and res.get("message")=="IDENTITY_PROFILE_CONFLICT",(code,res)
assert profile_state(profile_cmd)=={"unchanged":False,"requested_values_present":True,"teacher_role_preserved":True,"memberships":2}
print("PASS stale profile edit returns exact HTTP 409/PT409 without retries or partial mutation",flush=True)
assert sql(f"select count(*) from public.escola_users where user_id='{itarget}'")=="2"
assert sql(f"select role::text from public.profiles where user_id='{itarget}'")=="professor"
print("PASS signed JWT personal profile update: global only, RLS, optimistic conflict and two memberships retained")
sql(f"update klasse_identity.assignments set revoked_at=clock_timestamp() where membership_id='{actor_mem}' and role_code='director_general'")
deny(*rpc("klasse_identity_admin_directory",at,directory))
code,res=rpc("klasse_identity_admin_access",at,{"p_school":ia,"p_portal":"admin"})
assert code==200 and res is True,(code,res)
sql(f"delete from auth.sessions where user_id='{iactor}'")
deny(*rpc("klasse_identity_admin_directory",at,{**directory,"p_portal":"admin"}))
print("PASS signed JWT Identity Admin read-plane isolation, academic projection, opt-in, revocation")


# Separate synthetic composite principal, real signed JWT. Do not reuse the
# whole-membership suspension fixture: this command must leave the account live.
ca,cb=uid(),uid()
sql(f"insert into public.escolas(id,nome) values('{ca}','Composite A'),('{cb}','Composite B')")
ce=f"composite-actor-{uid()}@example.invalid"
te=f"composite-target-{uid()}@example.invalid"
cu,cpw=create(ce,ca)
tu,tpw2=create(te,ca)
sql(f"update public.profiles set role='secretaria' where user_id in ('{cu}','{tu}'); insert into public.escola_users(escola_id,user_id,papel) values('{ca}','{cu}','secretaria'),('{ca}','{tu}','secretaria'),('{cb}','{tu}','professor')")
cm=sql(f"select id from public.escola_users where escola_id='{ca}' and user_id='{cu}'")
tm=sql(f"select id from public.escola_users where escola_id='{ca}' and user_id='{tu}'")
bm=sql(f"select id from public.escola_users where escola_id='{cb}' and user_id='{tu}'")
sql(f"insert into klasse_identity.membership_state(membership_id,state) values('{cm}','active'),('{tm}','active'),('{bm}','active'); insert into klasse_identity.domain_transition values('{ca}','enrollment','shadow'),('{ca}','teaching_access','enforced'),('{ca}','identity_admin','read_only'); insert into klasse_identity.delegations(membership_id,role_code,valid_until) values('{cm}','teacher',clock_timestamp()+interval '1 hour'); insert into klasse_identity.assignments(membership_id,role_code,scope_kind,created_by,operation_id) values('{tm}','secretary','school','{cu}','{uid()}'),('{cm}','director_general','school','{cu}','{uid()}')")
sql("create table public.identity_test_composite_records(escola_id uuid,scope text); alter table public.identity_test_composite_records enable row level security; grant select on public.identity_test_composite_records to authenticated; create policy teaching on public.identity_test_composite_records for select to authenticated using(scope='teacher' and public.has_access_to_escola_fast(escola_id) and public.klasse_identity_legacy_role_allowed(escola_id,'teacher')); create policy secretariat on public.identity_test_composite_records for select to authenticated using(scope='secretary' and public.user_has_role_in_school(escola_id,ARRAY['professor','secretaria']));")
sql(f"insert into public.identity_test_composite_records values('{ca}','teacher'),('{ca}','secretary'),('{cb}','teacher')")
sql("NOTIFY pgrst,'reload schema'")
ct,tt=login(ce,cpw),login(te,tpw2)
grant={"p_school":ca,"p_target":tu,"p_action":"assign","p_role":"teacher","p_assignment":None,"p_operation":uid(),"p_reason":"Explicit synthetic teaching grant","p_until":sql("select (clock_timestamp()+interval '20 minutes')::text")}
code,tid=rpc("klasse_identity_change",ct,grant)
assert code==200 and tid,(code,tid)
def composite_rows(token):
    code,rows=http("/rest/v1/identity_test_composite_records",token,method="GET")
    assert code==200,(code,rows)
    return {(r["escola_id"],r["scope"]) for r in rows}
assert composite_rows(tt)=={(ca,"teacher"),(ca,"secretary"),(cb,"teacher")}
revoke={**grant,"p_action":"revoke","p_assignment":tid,"p_operation":uid(),"p_until":None,"p_reason":"Suspend teaching function only"}
deny(*rpc("klasse_identity_change",ct,{**revoke,"p_school":cb}))
code,result=rpc("klasse_identity_change",ct,revoke)
assert code==200 and result==tid,(code,result)
assert rpc("klasse_identity_change",ct,revoke)==(code,result)
assert composite_rows(tt)=={(ca,"secretary"),(cb,"teacher")}
assert rpc("klasse_identity_legacy_role_allowed",tt,{"p_school":ca,"p_role":"teacher"})==(200,False)
assert rpc("user_has_role_in_school",tt,{"p_escola_id":ca,"p_roles":["professor","secretaria"]})==(200,True)
code,res=rpc("klasse_identity_preview",tt,{"p_school":ca,"p_capability":"enrollments.read"})
assert code==200 and res["candidate_allowed"] is True,(code,res)
assert rpc("klasse_auth_session_live",tt,{})==(200,True)
assert sql(f"select count(*) from public.escola_users where user_id='{tu}'")=="2"
assert sql(f"select state from klasse_identity.membership_state where membership_id='{tm}'")=="active"
assert sql(f"select count(*) from klasse_identity.authority_events where operation_id='{revoke['p_operation']}'")=="1"
print("PASS selective teacher revocation with same signed JWT: secretary and other school preserved",flush=True)
