"""Real GoTrue and PostgREST against an EMPTY local CLI project only.

Business SQL is extracted from the reviewed candidate. The reduced academic
schema still doubles MED profile/window, secondary evidence, finance trigger,
password-rotation state and legacy role resolver; no hosted certification.
The seven read-only authority/polo definitions and live session guard are the
exact stage/production readback. No mocked auth.uid, fake JWT or session GUC.
"""
import base64, json, os, re, secrets, subprocess, time, uuid, shutil
from pathlib import Path
from urllib import request, error
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parents[3]
assert Path.cwd().name == "class-organization-http" and os.environ.get("CI") == "true"
state = json.loads(subprocess.check_output(["supabase", "status", "-o", "json"], text=True))
base, db = state["API_URL"], state["DB_URL"]
for address in (base, db):
    assert urlparse(address).hostname in ("127.0.0.1", "localhost", "::1")
anon, service = state["ANON_KEY"], state["SERVICE_ROLE_KEY"]

def sql(text):
    return subprocess.check_output(["psql", db, "-XAt", "-v", "ON_ERROR_STOP=1"], input=text, text=True).strip()

def read(path):
    return (ROOT / path).read_text()

def install(path):
    sql(read(path))

def cut(path, start, end, inclusive=False):
    s = read(path)
    a = s.index(start)
    b = s.index(end, a)
    if inclusive:
        b = s.index("\n", b)
    return s[a:b]

def http(path, token, body=None, method="POST", key=None):
    req = request.Request(base + path, data=None if body is None else json.dumps(body).encode(),
        method=method, headers={"apikey": key or anon, "Authorization": "Bearer " + token,
        "Content-Type":"application/json"})
    try:
        with request.urlopen(req, timeout=45) as res:
            raw = res.read()
            return res.status, json.loads(raw) if raw else None
    except error.HTTPError as exc:
        raw = exc.read()
        return exc.code, json.loads(raw) if raw else None

def rpc(name, token, body):
    return http("/rest/v1/rpc/" + name, token, body)

def ok(result):
    status, value = result
    assert 200 <= status < 300, ("HTTP failed", status, value)
    return value

def denied(result, codes=(400,401,403,404,409), expected_code=None):
    status, value = result
    assert status in codes, ("Unexpected successful or server-failure result", status)
    if expected_code:
        assert value.get("code") == expected_code, (status, value)
    return value

assert sql("SELECT to_regclass('public.matriculas') IS NULL;") == "t"
suite = "supabase/ops/tests/"
base_candidate = "supabase/ops/candidates/pedagogical_class_organization_20261227.sql"
recon = "supabase/ops/candidates/pedagogical_class_organization_reconciliation_20261227.sql"
grade = "supabase/ops/candidates/course_transfer_equivalence_plan_v1.sql"
legacy = "supabase/ops/candidates/course_transfer_equivalence_write_v1.sql"
install(suite + "class_organization_assessment_gate_bootstrap.sql")
s = read(suite + "class_organization_writer_fixture.sql")
# Do not replace auth schema/functions provided by real GoTrue.
s = s.replace("CREATE SCHEMA auth;\n", "")
for name in ("auth.uid", "public.current_tenant_escola_id", "public.klasse_auth_session_live",
             "public.klasse_institutional_membership_authority", "klasse_private.has_academic_capability",
             "cc_security.allowed_turma", "cc_security.allowed_aluno"):
    pattern = r"CREATE FUNCTION " + re.escape(name) + r"\([^\n]*?\) RETURNS [\s\S]*?\$\$;"
    s, count = re.subn(pattern, "", s, count=1)
    assert count == 1, name
sql(s)
# Explicit reduced dependency schema for exact membership/polo readers.
# Signed identity and live session come from local Auth, not fixture settings.
sql("""
ALTER TABLE public.escola_users ADD COLUMN id uuid DEFAULT gen_random_uuid(),
 ADD COLUMN tenant_type text DEFAULT 'k12', ADD COLUMN created_at timestamptz DEFAULT now();
CREATE TABLE public.escolas(id uuid PRIMARY KEY,tenant_type text,status text);
CREATE TABLE public.profiles(user_id uuid PRIMARY KEY,role text,deleted_at timestamptz,
 current_escola_id uuid,escola_id uuid,created_at timestamptz DEFAULT now());
CREATE TABLE public.escola_usuarios(user_id uuid,escola_id uuid,created_at timestamptz);
CREATE TABLE klasse_presence_private.school_staff_suspensions(school_id uuid,user_id uuid);
CREATE SCHEMA klasse_identity;
CREATE TABLE klasse_identity.membership_state(membership_id uuid,legacy_blocked boolean);
CREATE FUNCTION public.safe_auth_uid() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT auth.uid()$$;
CREATE FUNCTION public.klasse_password_rotation_status() RETURNS jsonb LANGUAGE plpgsql STABLE AS $$ BEGIN RETURN jsonb_build_object('required',false,'session_stale',NOT public.klasse_auth_session_live()); END $$;
CREATE FUNCTION public.check_super_admin_role() RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS(SELECT 1 FROM public.profiles WHERE user_id=auth.uid() AND role IN ('super_admin','global_admin')) $$;
CREATE TABLE public.escola_polos(id uuid,escola_id uuid,ativo boolean);
CREATE TABLE public.escola_user_polos(escola_id uuid,user_id uuid,polo_id uuid);
CREATE TABLE public.escola_turma_polos(escola_id uuid,turma_id uuid,ano_letivo int,polo_id uuid);
CREATE TABLE cc_security.enforced_schools(escola_id uuid,enabled boolean);
""")
auth_source = read(suite + "class_organization_writer_http_authority.sql")
flags = sorted(set(re.findall(r"g\.(pedagogical_[a-z_]+)", auth_source)) - {"pedagogical_students_enabled"})
sql("\n".join("ALTER TABLE klasse_presence_private.institutional_staff_rollout ADD COLUMN " + f + " boolean NOT NULL DEFAULT true;" for f in flags))
sql(cut("supabase/migrations/20271022142000_cc003_canonical_polo_rls.sql",
        "CREATE OR REPLACE FUNCTION cc_security.is_school_admin", "CREATE OR REPLACE FUNCTION cc_security.allowed_turma"))
sql(auth_source)
# Hash the installed read-only definitions; prevent accidentally exercising
# a different authorization body from the one reviewed on stage/production.
hashes = re.findall(r"-- ([a-z_]+\.[a-z_]+): ([0-9a-f]{32})", auth_source)
assert len(hashes) == 8
for name, expected in hashes:
    got = sql("SELECT md5(pg_get_functiondef(p.oid)) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname||'.'||p.proname='" + name + "';")
    assert got == expected, (name, got, expected)
for path, start, end, inclusive in [
    ("supabase/migration_candidates/curriculum_assessment_impact_v1.sql","CREATE OR REPLACE FUNCTION internal.curriculum_assessment_scale_v1(","REVOKE ALL ON FUNCTION internal.curriculum_assessment_scale_v1",True),
    ("supabase/migration_candidates/raa_general_period_contract_v1.sql","CREATE FUNCTION internal.raa_general_period_components_v1(","REVOKE ALL ON FUNCTION internal.raa_general_period_components_v1",True),
    ("supabase/migration_candidates/raa_quarterly_instrument_contract_v1.sql","CREATE FUNCTION internal.raa_quarterly_instrument_codes_v1(","REVOKE ALL ON FUNCTION internal.raa_quarterly_instrument_codes_v1",True),
    (recon,"-- Begin isolated assessment preparation planner.","-- End isolated assessment preparation planner.",True),
    (grade,"CREATE OR REPLACE FUNCTION internal.course_transfer_grade_map_v1(","REVOKE ALL ON FUNCTION internal.course_transfer_grade_map_v1",True),
    (base_candidate,"ALTER TABLE klasse_presence_private.institutional_staff_rollout","CREATE OR REPLACE FUNCTION public.transferir_aluno_turma",False),
    (base_candidate,"CREATE OR REPLACE FUNCTION public.turma_transfer_academic_evidence_v1","CREATE OR REPLACE FUNCTION public.retificar_classe_matricula",False),
    (recon,"-- Begin exact isolated-test helper.","-- End exact isolated-test helper.",True),
    (grade,"CREATE OR REPLACE FUNCTION internal.course_transfer_actor_v1(","REVOKE ALL ON FUNCTION internal.course_transfer_actor_v1",True),
    (legacy,"CREATE TABLE IF NOT EXISTS internal.course_transfer_reviews_v1(","-- School management",False),
    (recon,"CREATE OR REPLACE FUNCTION internal.course_transfer_plan_v1(","COMMIT;",False),
]:
    sql(cut(path, start, end, inclusive))
# No fixture mutation endpoint or raw table privilege from Supabase defaults.
# The only exposed business RPCs are the intended authenticated candidates.
sql("""
REVOKE ALL ON ALL TABLES IN SCHEMA public,internal,klasse_private,klasse_presence_private FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public,internal,klasse_private,klasse_presence_private FROM PUBLIC,anon,authenticated,service_role;
""")
sql("""
GRANT USAGE ON SCHEMA klasse_private TO authenticated;
GRANT EXECUTE ON FUNCTION klasse_private.institutional_membership_context(uuid,boolean,text[]),
 klasse_private.institutional_membership_authority(uuid),public.klasse_institutional_membership_authority(uuid),
 public.klasse_auth_session_live(),public.klasse_class_organization_ready_v1(uuid),
 public.klasse_class_organization_preview_v1(uuid,uuid,uuid,uuid,uuid,text),
 public.klasse_class_organization_apply_v1(uuid,uuid,uuid,uuid,uuid,text,text,text,boolean),
 public.klasse_class_organization_history_v1(uuid,uuid,uuid),
 public.reconcile_course_transfer_v1(uuid,uuid,uuid,text,text) TO authenticated;
ALTER ROLE authenticator SET statement_timeout='8s';
ALTER ROLE authenticated SET statement_timeout='8s';
NOTIFY pgrst,'reload config';
NOTIFY pgrst,'reload schema';
""")
# The browser's destination list. Its writer has its own disposable suite.
sql("CREATE TABLE public.cursos(id uuid,escola_id uuid,nome text); REVOKE ALL ON public.cursos FROM PUBLIC,anon,authenticated,service_role;")
sql(cut("supabase/ops/candidates/class_correction_archive_v1.sql",
        "CREATE FUNCTION public.klasse_class_correction_preview_v1(", "-- Archive, clear, move"))
sql("NOTIFY pgrst,'reload schema';")
school, foreign, polo = [str(uuid.uuid4()) for _ in range(3)]
year, source, dest = [str(uuid.uuid4()) for _ in range(3)]
sql(f"INSERT INTO public.escolas VALUES('{school}','k12','ativa'),('{foreign}','k12','ativa');")
roles = ("admin_financeiro","diretor","diretor_pedagogico","secretaria","financeiro","professor","aluno","outside")
accounts = {}
login_sessions = {}
for role in roles:
    tenant = foreign if role == "outside" else school
    email = "class-qa-" + uuid.uuid4().hex + "@example.invalid"
    password = secrets.token_urlsafe(32) + "Aa!1"
    created = ok(http("/auth/v1/admin/users", service, {"email":email,"password":password,"email_confirm":True,
        "app_metadata":{"escola_id":tenant}}, key=service))
    uid = str(uuid.UUID((created.get("user") or created)["id"]))
    membership = "secretaria" if role=="outside" else role
    sql(f"INSERT INTO public.profiles(user_id,role,escola_id,current_escola_id) VALUES('{uid}','{membership}','{tenant}','{tenant}'); INSERT INTO public.escola_users(escola_id,user_id,papel) VALUES('{tenant}','{uid}','{membership}');")
    login = ok(http("/auth/v1/token?grant_type=password", anon, {"email":email,"password":password}))
    assert login["user"]["id"] == uid
    accounts[role] = (uid,login["access_token"])
    login_sessions[role] = login
actor = accounts["secretaria"][0]
# Reuse exact synthetic data setup, replacing only generated test IDs with
# local tenant/actor IDs. No direct business writes by owner after seed.
seed = read(suite + "class_organization_writer_regression.sql").split(" -- Exact scoped candidate authority is exercised")[0]
seed = seed.replace("school uuid:=gen_random_uuid()",f"school uuid:='{school}'").replace("yearid uuid:=gen_random_uuid()",f"yearid uuid:='{year}'").replace("source uuid:=gen_random_uuid()",f"source uuid:='{source}'").replace("dest uuid:=gen_random_uuid()",f"dest uuid:='{dest}'").replace("actor uuid:=gen_random_uuid()",f"actor uuid:='{actor}'")
seed = seed.replace(" INSERT INTO public.escola_users VALUES(school,actor,'secretaria');\n","")
seed = re.sub(r" PERFORM set_config\('qa\.actor'.*?\n","",seed)
sql(seed + "\nEND $test$;")
sql(f"""INSERT INTO cc_security.enforced_schools VALUES('{school}',true),('{foreign}',true);
INSERT INTO public.escola_polos VALUES('{polo}','{school}',true);
INSERT INTO public.escola_turma_polos SELECT escola_id,id,ano_letivo,'{polo}' FROM public.turmas WHERE escola_id='{school}';
INSERT INTO public.escola_user_polos SELECT escola_id,user_id,'{polo}' FROM public.escola_users WHERE escola_id='{school}';""")
ready = "klasse_class_organization_ready_v1"
preview = "klasse_class_organization_preview_v1"
apply = "klasse_class_organization_apply_v1"
history = "klasse_class_organization_history_v1"
for tries in range(30):
    result = rpc(ready, accounts["secretaria"][1], {"p_school":school})
    if result[0] == 200:
        break
    time.sleep(1)
assert result == (200, True), result
for role in roles:
    token = accounts[role][1]
    assert ok(rpc(ready, token, {"p_school":school})) == (role in roles[:4]), role
    assert ok(rpc(ready, token, {"p_school":foreign})) is False
print("PASS actual GoTrue login, exact authority: four permitted, finance/professor/aluno/external denied")
def plan(token, student=None, target=dest, source_class=source, school_id=school):
    return rpc(preview, token, {"p_school":school_id,"p_year":year,"p_student":student,
                                  "p_source":source_class if student is None else None,
                                  "p_target":target,"p_kind":"batch" if student is None else "individual"})
def apply_data(revision,student=None,source_class=source,target=dest,confirm=True):
    return {"p_school":school,"p_year":year,"p_student":student,"p_source":source_class,"p_target":target,
            "p_kind":"batch" if student is None else "individual","p_revision":revision,
            "p_reason":"QA transferência confirmada pelo actor","p_confirm":confirm}
def snapshot(table, remove=None):
    expr = "to_jsonb(t)" + ("-'"+remove+"'" if remove else "")
    return sql(f"SELECT coalesce(jsonb_agg({expr} ORDER BY t.id),'[]'::jsonb) FROM {table} t WHERE escola_id='{school}';")
notes_before = snapshot("public.notas","avaliacao_id")
fees_before = snapshot("public.mensalidades")
roster_before = snapshot("public.matriculas")
ledger_before = sql(f"SELECT jsonb_agg(to_jsonb(o) ORDER BY o.chave) FROM public.balcao_academic_operacoes o WHERE escola_id='{school}';")
artifact_before = sql("SELECT jsonb_agg(to_jsonb(i) ORDER BY i.id) FROM public.pautas_lote_itens i;")
token = accounts["secretaria"][1]
p = ok(plan(token))
assert p["allow"] is True and p["total"] == 62 and p["assessments_to_prepare"] == 18
assert p["academic_reconciliation"]["equivalent_count"] == 1116 and "member_revisions" not in p and "assessment_preparation" not in p
for role in roles[4:]:
    denied(plan(accounts[role][1]))
    denied(rpc(apply,accounts[role][1],apply_data(p["revision"])))
denied(plan(token,school_id=foreign))
# Same-tenant, different polo must not become eligible just because the
# actor has school-wide academic capability. No target row is writable.
offscope = str(uuid.uuid4())
offpolo = str(uuid.uuid4())
sql(f"""INSERT INTO public.turmas(id,escola_id,session_id,ano_letivo_id,ano_letivo,curso_id,classe_id,status_validacao,status_fecho)
 SELECT '{offscope}',escola_id,session_id,ano_letivo_id,ano_letivo,curso_id,classe_id,status_validacao,status_fecho FROM public.turmas WHERE id='{dest}';
 INSERT INTO public.escola_polos VALUES('{offpolo}','{school}',true);
 INSERT INTO public.escola_turma_polos VALUES('{school}','{offscope}',2026,'{offpolo}');""")
for role in ("diretor_pedagogico","secretaria","admin_financeiro"):
    denied(plan(accounts[role][1],target=offscope),expected_code="42501")

denied(rpc(apply,token,apply_data(p["revision"],confirm=False)))
member = sql(f"SELECT id FROM public.matriculas WHERE turma_id='{source}' ORDER BY id LIMIT 1;")
denied(rpc("reconcile_course_transfer_v1",token,{"p_escola_id":school,"p_matricula_id":member,
    "p_turma_destino_id":dest,"p_revision":"0"*32,"p_motivo":"QA chamada sem nonce de confirmação"}),expected_code="42501")
stale_started = time.monotonic()
denied(rpc(apply,token,apply_data("0"*32)),codes=(409,),expected_code="PT409")
print(f"PASS stale review returns HTTP 409 in {time.monotonic()-stale_started:.3f}s, no retry")
assert roster_before == snapshot("public.matriculas")
assert notes_before == snapshot("public.notas","avaliacao_id")
assert sql(f"SELECT count(*) FROM public.avaliacoes a JOIN public.turma_disciplinas td ON td.id=a.turma_disciplina_id WHERE td.turma_id='{dest}';") == "0"
started = time.monotonic()
result = ok(rpc(apply,token,apply_data(p["revision"])))
assert result["transferred"] == 62
assert sql(f"SELECT count(*) FROM public.matriculas WHERE turma_id='{dest}';") == "62"
assert sql(f"SELECT count(*) FROM public.avaliacoes a JOIN public.turma_disciplinas td ON td.id=a.turma_disciplina_id WHERE td.turma_id='{dest}';") == "18"
assert notes_before == snapshot("public.notas","avaliacao_id") and fees_before == snapshot("public.mensalidades")
assert sql(f"""SELECT count(*) FROM public.notas n JOIN public.matriculas m ON m.id=n.matricula_id JOIN public.avaliacoes a ON a.id=n.avaliacao_id JOIN public.turma_disciplinas td ON td.id=a.turma_disciplina_id
 WHERE m.turma_id='{dest}' AND td.turma_id=m.turma_id;""") == "1116"
print(f"PASS actual PostgREST batch 62/1116/18 in {time.monotonic()-started:.3f}s, note IDs/values and paid titles intact")
# Four subsequent individual moves; each new class has a real scoped polo
# relation and a published matching offer. All business writes remain HTTP.
curr, gradeid, course, period = sql(f"SELECT cc.id,c.id,t.curso_id,p.id FROM public.turmas t JOIN public.classes c ON c.id=t.classe_id JOIN public.curso_curriculos cc ON cc.ano_letivo_id=t.session_id JOIN public.periodos_letivos p ON p.ano_letivo_id=t.session_id WHERE t.id='{dest}';").split("|")
for role in roles[:4]:
    token = accounts[role][1]
    target = str(uuid.uuid4())
    student = sql(f"SELECT aluno_id FROM public.matriculas WHERE turma_id='{dest}' ORDER BY id LIMIT 1;")
    sql(f"""INSERT INTO public.turmas(id,escola_id,session_id,ano_letivo_id,ano_letivo,curso_id,classe_id,status_validacao,status_fecho)
 VALUES('{target}','{school}','{year}','{year}',2026,'{course}','{gradeid}','ativo','ABERTO');
 INSERT INTO public.escola_turma_polos VALUES('{school}','{target}',2026,'{polo}');
 INSERT INTO internal.qa_med VALUES('{target}','{period}',gen_random_uuid());
 INSERT INTO public.turma_disciplinas SELECT gen_random_uuid(),escola_id,'{target}',curso_matriz_id,avaliacao_modelo_snapshot,periodos_ativos FROM public.turma_disciplinas WHERE turma_id='{dest}';""")
    p = ok(plan(token,student,target,dest))
    assert p["allow"] and p["assessments_to_prepare"]==18
    result = ok(rpc(apply,token,apply_data(p["revision"],student,dest,target)))
    assert result["transferred"]==1
    assert sql(f"""SELECT count(*) FROM public.notas n JOIN public.matriculas m ON m.id=n.matricula_id JOIN public.avaliacoes a ON a.id=n.avaliacao_id JOIN public.turma_disciplinas td ON td.id=a.turma_disciplina_id
 WHERE m.aluno_id='{student}' AND m.turma_id='{target}' AND td.turma_id=m.turma_id;""") == "18"
    h = ok(rpc(history,token,{"p_school":school,"p_student":student,"p_year":year}))
    assert len(h["items"])==2 and all(x["note_count"]==18 for x in h["items"])
    assert all(set(x)<= {"id","created_at","source_name","target_name","note_count","notes"} for x in h["items"])
    print("PASS signed HTTP individual and archive",role)
assert notes_before == snapshot("public.notas","avaliacao_id") and fees_before == snapshot("public.mensalidades")
assert sql(f"SELECT count(*) FROM internal.course_transfer_reviews_v1 WHERE escola_id='{school}';") == "66"
assert ledger_before == sql(f"SELECT jsonb_agg(to_jsonb(o) ORDER BY o.chave) FROM public.balcao_academic_operacoes o WHERE escola_id='{school}';")
assert artifact_before == sql("SELECT jsonb_agg(to_jsonb(i) ORDER BY i.id) FROM public.pautas_lote_itens i;")
assert sql("SELECT (SELECT count(*) FROM klasse_private.class_organization_nonce_v1)+(SELECT count(*) FROM public.balcao_pauta_turma_correction_nonce);") == "0"
# Real browser of production components and Next handlers on the same
# disposable DB. The CI-only page is copied into the checkout at runtime,
# never included in or published by any product build. No API interception.
def browser_certify():
    # Middleware's own identity readers: only own membership/profile and
    # schools linked to that membership. No school or business-table writes.
    sql("""
    ALTER TABLE public.escolas ADD COLUMN slug text;
    UPDATE public.escolas SET slug='class-qa-'||right(id::text,12);
    ALTER TABLE public.escola_users ADD FOREIGN KEY(escola_id) REFERENCES public.escolas(id);
    ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.escola_users ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.escolas ENABLE ROW LEVEL SECURITY;
    CREATE POLICY qa_self_profile ON public.profiles FOR SELECT TO authenticated USING(user_id=auth.uid());
    CREATE POLICY qa_self_membership ON public.escola_users FOR SELECT TO authenticated USING(user_id=auth.uid());
    CREATE POLICY qa_linked_school ON public.escolas FOR SELECT TO authenticated USING(EXISTS(
      SELECT 1 FROM public.escola_users u WHERE u.escola_id=escolas.id AND u.user_id=auth.uid()));
    GRANT SELECT (user_id,current_escola_id,escola_id,created_at) ON public.profiles TO authenticated;
    GRANT SELECT (user_id,escola_id,papel,tenant_type,created_at) ON public.escola_users TO authenticated;
    GRANT SELECT (id,slug,tenant_type,status) ON public.escolas TO authenticated;
    """)
    base_sql = read("supabase/migrations/20260127020139_remote_schema.sql")
    for name in ("get_my_escola_id","has_access_to_escola_fast"):
        start = base_sql.index('CREATE OR REPLACE FUNCTION "public"."'+name+'"')
        sql(base_sql[start:base_sql.index("$$;",start)+3])
    sql("REVOKE ALL ON FUNCTION public.get_my_escola_id(),public.has_access_to_escola_fast(uuid) FROM PUBLIC,anon; GRANT EXECUTE ON FUNCTION public.get_my_escola_id(),public.has_access_to_escola_fast(uuid) TO authenticated;")
    rotation=read("supabase/migrations/20280111000000_password_rotation_authority.sql")
    sql(rotation.replace("create function public.klasse_password_rotation_status()", "create or replace function public.klasse_password_rotation_status()",1))
    guard=read("supabase/migrations/20280126000300_school_staff_session_guard.sql")
    sql(guard[guard.index("DO $patch$"):guard.index("-- Compose the single existing pre-request hook")])
    sql("NOTIFY pgrst,'reload schema';")
    app="http://localhost:3100"
    target_page=ROOT/"apps/web/src/app/qa-class-organization"
    assert not target_page.exists()
    target_page.mkdir()
    shutil.copyfile(ROOT/suite/"class_organization_browser_page.tsx",target_page/"page.tsx")
    env={**os.environ,"NEXT_PUBLIC_SUPABASE_URL":base,"SUPABASE_URL":base,
         "NEXT_PUBLIC_SUPABASE_ANON_KEY":anon,"SUPABASE_ANON_KEY":anon,
         "KLASSE_INSTITUTIONAL_PORTAL":"true","NEXT_PUBLIC_KLASSE_INSTITUTIONAL_STAFF":"true",
         "NEXT_TELEMETRY_DISABLED":"1"}
    with open(Path(os.environ["RUNNER_TEMP"])/"class-next.log","w") as log:
        server=subprocess.Popen(["pnpm","exec","next","dev","--hostname","localhost","--port","3100"],cwd=ROOT/"apps/web",env=env,stdout=log,stderr=subprocess.STDOUT)
        try:
            for attempt in range(90):
                try:
                    with request.urlopen(app+"/qa-class-organization",timeout=5): break
                except (OSError,error.HTTPError): time.sleep(2)
            else: raise AssertionError("Actual local Next portal did not start")
            def new_target():
                target=str(uuid.uuid4())
                sql(f"""INSERT INTO public.turmas(id,escola_id,session_id,ano_letivo_id,ano_letivo,curso_id,classe_id,status_validacao,status_fecho,nome,turma_codigo)
 VALUES('{target}','{school}','{year}','{year}',2026,'{course}','{gradeid}','ativo','ABERTO','Destino Browser QA','QA-BROWSER');
 INSERT INTO public.escola_turma_polos VALUES('{school}','{target}',2026,'{polo}');
 INSERT INTO internal.qa_med VALUES('{target}','{period}',gen_random_uuid());
 INSERT INTO public.turma_disciplinas SELECT gen_random_uuid(),escola_id,'{target}',curso_matriz_id,avaliacao_modelo_snapshot,periodos_ativos FROM public.turma_disciplinas WHERE turma_id='{dest}';""")
                return target
            def run_browser(role,kind,target,student=None,mid=None,count=18):
                login=login_sessions[role]
                encoded="base64-"+base64.urlsafe_b64encode(json.dumps(login,separators=(",",":")).encode()).decode().rstrip("=")
                key="sb-"+urlparse(base).hostname.split(".")[0]+"-auth-token"
                chunks=[encoded[i:i+3000] for i in range(0,len(encoded),3000)]
                cookie=key+"="+encoded if len(chunks)==1 else "; ".join(f"{key}.{i}={c}" for i,c in enumerate(chunks))
                subprocess.run(["node",str(ROOT/suite/"class_organization_writer_browser.mjs")],
                    input=json.dumps({"app":app,"school":school,"year":year,"source":dest,"dest":target,
                        "student":student,"matricula":mid,"cookie":cookie,"mode":kind,"role":role,"count":count}),
                    text=True,check=True)
            for role in roles[:4]:
                target=new_target()
                mid,student=sql(f"SELECT id,aluno_id FROM public.matriculas WHERE turma_id='{dest}' ORDER BY id LIMIT 1;").split("|")
                run_browser(role,"legacy" if role in ("admin_financeiro","secretaria") else "individual",target,student,mid)
                assert sql(f"SELECT turma_id FROM public.matriculas WHERE id='{mid}';")==target
                assert sql(f"SELECT count(*) FROM public.notas n JOIN public.avaliacoes a ON a.id=n.avaliacao_id JOIN public.turma_disciplinas td ON td.id=a.turma_disciplina_id WHERE n.matricula_id='{mid}' AND td.turma_id='{target}';")=="18"
            remaining=int(sql(f"SELECT count(*) FROM public.matriculas WHERE turma_id='{dest}';"))
            assert remaining==54
            target=new_target()
            run_browser("diretor_pedagogico","batch",target,count=remaining*18)
            assert sql(f"SELECT count(*) FROM public.matriculas WHERE turma_id='{dest}';")=="0"
            assert sql(f"SELECT count(*) FROM public.matriculas WHERE turma_id='{target}';")==str(remaining)
            assert notes_before==snapshot("public.notas","avaliacao_id") and fees_before==snapshot("public.mensalidades")
            assert sql(f"SELECT count(*) FROM internal.course_transfer_reviews_v1 WHERE escola_id='{school}';")==str(70+remaining)
            assert ledger_before==sql(f"SELECT jsonb_agg(to_jsonb(o) ORDER BY o.chave) FROM public.balcao_academic_operacoes o WHERE escola_id='{school}';")
            assert artifact_before==sql("SELECT jsonb_agg(to_jsonb(i) ORDER BY i.id) FROM public.pautas_lote_itens i;")
            assert sql("SELECT (SELECT count(*) FROM klasse_private.class_organization_nonce_v1)+(SELECT count(*) FROM public.balcao_pauta_turma_correction_nonce);")=="0"
            print("PASS browser four independent roles and full remaining batch, preserved notes, titles and audit invariants",flush=True)
        finally:
            server.terminate()
            try: server.wait(15)
            except subprocess.TimeoutExpired: server.kill(); server.wait()
            shutil.rmtree(target_page)
browser_certify()

# Actor with an otherwise valid signature must lose access when session is revoked.
dp_uid, dp_token = accounts["diretor_pedagogico"]
sql(f"UPDATE auth.sessions SET not_after=now()-interval '1 minute' WHERE user_id='{dp_uid}';")
assert ok(rpc(ready,dp_token,{"p_school":school})) is False
denied(rpc(history,dp_token,{"p_school":school,"p_student":student,"p_year":year}))
denied(rpc(history,accounts["professor"][1],{"p_school":school,"p_student":student,"p_year":year}))
print("PASS post-revocation, unauthorized history, note/fee/count and nonce parity")
