"""Real GoTrue -> PostgREST -> exact joint attendance candidates, disposable only.

Uses a reduced synthetic schema, genuine sessions, canonical role and polo
predicates, and mandatory curricular participation. Not the Next.js or hosted
browser lifecycle. The isolated calendar is real today in Africa/Luanda;
never changes system time or the shared homologacao/production calendar.
"""
import json
import secrets
import subprocess
import time
import uuid
from datetime import datetime
from pathlib import Path
from urllib import request, error
from urllib.parse import urlparse
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parents[3]
OPS = ROOT / "supabase/ops"
TESTS = OPS / "tests"
CANDIDATES = OPS / "candidates"
state = json.loads(subprocess.check_output(["supabase", "status", "-o", "json"], text=True))
base, db = state["API_URL"], state["DB_URL"]
assert Path.cwd().name == "shared-attendance-http"
assert all(urlparse(x).hostname in {"127.0.0.1", "localhost", "::1"} for x in (base, db))
anon, service = state["ANON_KEY"], state["SERVICE_ROLE_KEY"]
def sql(text):
    result=subprocess.run(["psql", db, "-XAtq", "-v", "ON_ERROR_STOP=1"], input=text, text=True, capture_output=True)
    if result.returncode:
        raise RuntimeError("DISPOSABLE_SQL_ERROR: "+result.stderr.strip())
    return result.stdout.strip()
def read(path):
    return path.read_text()
def section(text, first, end):
    assert text.count(first) == 1 and text.count(end) == 1
    return text[text.index(first):text.index(end)]
def fid(n):
    return "10000000-0000-4000-8000-" + str(n).zfill(12)
SCHOOL, FOREIGN = fid(1), fid(901)
def send(path, token, payload, key=None, method="POST"):
    assert path.startswith(("/auth/v1/", "/rest/v1/rpc/"))
    req = request.Request(base+path, data=json.dumps(payload).encode() if payload is not None else None,
        method=method, headers={"apikey":key or anon,"Authorization":"Bearer "+token,"Content-Type":"application/json"})
    try:
        with request.urlopen(req, timeout=30) as res:
            raw=res.read(); return res.status, json.loads(raw) if raw else None
    except error.HTTPError as exc:
        return exc.code, json.loads(exc.read())
def ok(response, phase):
    status, value = response
    assert 200 <= status < 300, (phase, status, value.get("code") if isinstance(value,dict) else "")
    return value
def deny(response, phase, code=None):
    status, body = response
    assert status in (400,401,403,404,409), (phase,status)
    if code:
        assert body.get("code") == code, (phase, status, body.get("code"))
def rpc(name, token, value):
    assert name in {"shared_attendance_capture_v1","shared_attendance_batch_v1","shared_attendance_recover_v1","shared_attendance_recover_list_v1"}
    return send("/rest/v1/rpc/"+name,token,value)
def account(school):
    address = "qa-joint-"+uuid.uuid4().hex+"@example.invalid"
    password = secrets.token_urlsafe(32)+"Aa!1"
    result = ok(send("/auth/v1/admin/users",service,{"email":address,"password":password,"email_confirm":True,
          "app_metadata":{"escola_id":school,"role":"professor"}},key=service),"AUTH_CREATE")
    actor = str(uuid.UUID((result.get("user") or result)["id"]))
    session=ok(send("/auth/v1/token?grant_type=password",anon,{"email":address,"password":password}),"AUTH_LOGIN")
    assert session["user"]["id"] == actor
    token=session["access_token"]
    assert len(token.split(".")) == 3
    return actor, token

assert sql("select to_regclass('public.turmas') is null and to_regclass('internal.shared_lesson_groups') is null;") == "t"
# Use the exact existing reduced attendance data fixture; remove ONLY its
# mocked auth/schema/session/scope helpers before adding actual counterparts.
fixture = read(TESTS/"professor_attendance_atomic_fixture.sql")
omit = ("CREATE SCHEMA auth;", "CREATE FUNCTION auth.uid()", "CREATE FUNCTION public.current_tenant_escola_id()",
        "CREATE FUNCTION public.klasse_auth_session_live()", "CREATE FUNCTION public.user_has_role_in_school(",
        "CREATE FUNCTION cc_security.allowed_turma(", "CREATE FUNCTION internal.matricula_curricular_eligible_v1(")
assert all(sum(l.startswith(prefix) for l in fixture.splitlines())==1 for prefix in omit)
policy_lines=[l for l in fixture.splitlines() if l.startswith("CREATE POLICY legacy ON public.idempotency_keys")]
assert len(policy_lines)==1
fixture=fixture.replace(policy_lines[0], "")
fixture="CREATE SCHEMA internal; CREATE SCHEMA cc_security;\n"+"\n".join(l for l in fixture.splitlines() if not l.startswith(omit))
fixture=fixture.replace('GRANT USAGE ON SCHEMA auth,internal,cc_security TO authenticated;', 'GRANT USAGE ON SCHEMA internal,cc_security TO authenticated;')
sql(fixture)
sql("""
CREATE TABLE public.profiles(user_id uuid,role text,escola_id uuid,current_escola_id uuid,created_at timestamptz DEFAULT now());
CREATE TABLE public.escola_users(escola_id uuid,user_id uuid,papel text,tenant_type text,created_at timestamptz DEFAULT now());
CREATE TABLE public.escola_usuarios(escola_id uuid,user_id uuid,created_at timestamptz DEFAULT now());
CREATE TABLE public.escola_polos(id uuid,escola_id uuid,ativo boolean);
CREATE TABLE public.escola_user_polos(escola_id uuid,user_id uuid,polo_id uuid);
CREATE TABLE public.escola_turma_polos(escola_id uuid,turma_id uuid,ano_letivo int,polo_id uuid);
CREATE TABLE cc_security.enforced_schools(escola_id uuid,enabled boolean);
ALTER TABLE public.curso_matriz ADD COLUMN obrigatoria boolean DEFAULT true, ADD COLUMN grupo_opcao_turma text;
CREATE TABLE internal.matricula_curricular_opcoes(matricula_id uuid,turma_disciplina_id uuid,escola_id uuid,turma_id uuid,session_id uuid,curso_matriz_id uuid,selected boolean);
CREATE FUNCTION internal.matricula_curricular_enabled_v1() RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path='' AS $$SELECT true$$;
ALTER TABLE public.aulas ADD COLUMN slot_id uuid;
ALTER TABLE public.turmas ADD COLUMN nome text NOT NULL DEFAULT 'Turma QA';
CREATE TABLE public.cursos(id uuid,escola_id uuid,nome text);
INSERT INTO public.cursos VALUES(fid(6),fid(1),'Curso QA');
CREATE TABLE public.alunos(id uuid,escola_id uuid,nome text);
INSERT INTO public.alunos SELECT fid(i),fid(1),'Aluno QA '||i FROM unnest(ARRAY[40,41,42,81,82]) i;
CREATE UNIQUE INDEX aulas_fixture_slot ON public.aulas(escola_id,turma_disciplina_id,data,slot_id) WHERE slot_id IS NOT NULL;
DROP TABLE public.frequencias;
CREATE TABLE public.frequencias(id uuid NOT NULL,escola_id uuid,matricula_id uuid,data date,aula_id uuid,status text,periodo_letivo_id uuid, UNIQUE(escola_id,matricula_id,data,aula_id)) PARTITION BY RANGE(data);
CREATE TABLE public.frequencias_fixture_default PARTITION OF public.frequencias DEFAULT;
""")
migration=ROOT/"supabase/migrations"
auth=read(migration/"20260310000024_update_safe_auth_uid.sql")
sql(section(auth,"CREATE OR REPLACE FUNCTION public.safe_auth_uid()","CREATE OR REPLACE FUNCTION public.user_has_role_in_school("))
sql(read(migration/"20260322000001_fix_current_tenant_escola_id_cast.sql"))
sql(policy_lines[0])
sql(read(migration/"20260325000003_fix_current_user_role_claims.sql"))
sql(read(migration/"20271112060000_balcao_secretaria_role_aliases.sql"))
s=read(migration/"20280126000300_school_staff_session_guard.sql")
sql(s[:s.index("-- Extend the existing middleware authority")])
polo=read(migration/"20271022142000_cc003_canonical_polo_rls.sql")
sql(section(polo,"CREATE OR REPLACE FUNCTION cc_security.is_school_admin","-- A student is visible"))
curricular=read(ROOT/"supabase/migration_candidates/curricular_cohort_enrollment_v1.sql")
sql(section(curricular,"CREATE OR REPLACE FUNCTION internal.matricula_curricular_offers_v1","CREATE OR REPLACE FUNCTION klasse_private.matricula_curricular_set_v1"))
sql(read(OPS/"patches/frequencias_uuid_default_contract.sql"))
# Real local accounts, independent JWTs; only synthetic fixture identity setup
# is privileged. Business writes are never issued with service role.
teacher, token=account(SCHOOL)
denied_teacher, denied_token=account(FOREIGN)
unlinked, unlinked_token=account(SCHOOL)
assert len({teacher,denied_teacher,unlinked})==3
sql(f"""
INSERT INTO public.profiles(user_id,role,escola_id,current_escola_id) VALUES('{teacher}','professor',fid(1),fid(1)),('{denied_teacher}','professor',fid(901),fid(901));
INSERT INTO public.escola_users(escola_id,user_id,papel,tenant_type) VALUES(fid(1),'{teacher}','professor','k12'),(fid(901),'{denied_teacher}','professor','k12');
UPDATE public.professores SET profile_id='{teacher}' WHERE id=fid(3);
UPDATE public.professores SET profile_id='{denied_teacher}',escola_id=fid(901) WHERE id=fid(13);
INSERT INTO cc_security.enforced_schools VALUES(fid(1),true),(fid(901),true);
INSERT INTO public.escola_polos VALUES(fid(902),fid(1),true);
INSERT INTO public.escola_user_polos VALUES(fid(1),'{teacher}',fid(902));
""")
# Fixture recurrence from the existing capture test, before its synthetic
# session/assertions. Install actual occurrence/capture/write functions, not
# copies. Use day-specific current synthetic dates with matching provenance.
capture=read(TESTS/"shared_attendance_capture_pg17.sql")
schema=section(capture,"CREATE TABLE internal.shared_lesson_groups(","\\ir ../candidates/shared_attendance_occurrence_identity_v1.sql")
sql(schema)
sql(read(TESTS/"shared_attendance_canonical_predecessor_fixture.sql"))
sql("REVOKE ALL ON FUNCTION public.upsert_frequencias_batch(uuid,uuid,uuid,date,jsonb) FROM PUBLIC,anon; GRANT EXECUTE ON FUNCTION public.upsert_frequencias_batch(uuid,uuid,uuid,date,jsonb) TO authenticated;")
for name in ("shared_attendance_occurrence_identity_v1.sql","shared_attendance_group_write_v1.sql","shared_attendance_capture_v1.sql"):
    sql(read(CANDIDATES/name))
sql("""
CREATE FUNCTION public.test_occ_day() RETURNS date LANGUAGE sql STABLE AS $$SELECT (now() AT TIME ZONE 'Africa/Luanda')::date$$;
UPDATE public.anos_letivos SET ano=extract(year from test_occ_day()),data_inicio=test_occ_day()-30,data_fim=test_occ_day()+30;
UPDATE public.turmas SET ano_letivo=extract(year from test_occ_day());
UPDATE public.calendario_templates SET ano_base=extract(year from test_occ_day()),calendario_canonico_ano=extract(year from test_occ_day()),data_inicio=test_occ_day()-30,data_fim=test_occ_day()+30;
UPDATE public.calendarios_oficiais_anos SET ano_base=extract(year from test_occ_day()),data_inicio=test_occ_day()-30,data_fim=test_occ_day()+30;
UPDATE public.calendario_template_items SET data_inicio=test_occ_day()-15,data_fim=test_occ_day()+15;
UPDATE public.periodos_letivos SET data_inicio=test_occ_day()-15,data_fim=test_occ_day()+15;
INSERT INTO public.turmas SELECT fid(n),escola_id,session_id,ano_letivo_id,curso_id,classe_id,status_fecho,status_validacao,ano_letivo,nome FROM public.turmas,generate_series(51,52) n WHERE id=fid(5);
INSERT INTO public.turma_disciplinas SELECT fid(n+10),fid(1),fid(n),fid(3),fid(9),now() FROM generate_series(51,52) n;
INSERT INTO public.matriculas SELECT fid(n+20),fid(1),fid(n),fid(4),fid(n+30),true,'ativo' FROM generate_series(51,52) n;
INSERT INTO public.escola_turma_polos SELECT escola_id,id,ano_letivo,fid(902) FROM public.turmas;
INSERT INTO internal.shared_lesson_groups VALUES(fid(99),fid(1),fid(4),fid(10),fid(3),NULL,fid(5),now()-interval '2 days',NULL);
INSERT INTO internal.shared_lesson_members SELECT fid(99),fid(t),fid(1),fid(4),fid(10),fid(9),t=5,now()-interval '1 day',NULL,NULL FROM (VALUES(5),(51),(52)) x(t);
INSERT INTO internal.shared_lesson_group_slots SELECT fid(99),fid(t),fid(n*1000+t),n FROM (VALUES(5),(51),(52)) x(t),generate_series(1,2) n;
INSERT INTO public.horario_slots(id,escola_id,inicio,fim,dia_semana,is_intervalo)
 SELECT slot_id,fid(1),make_time(0,0,0)+(occurrence_no-1)*interval '45 min',make_time(0,45,0)+(occurrence_no-1)*interval '45 min',extract(isodow FROM test_occ_day()),false FROM internal.shared_lesson_group_slots;
INSERT INTO public.horario_versoes SELECT fid(300+t),fid(1),fid(t),'publicada',now()-interval '1 day' FROM (VALUES(5),(51),(52)) x(t);
INSERT INTO public.quadro_horarios SELECT hv.id,fid(1),m.turma_id,m.slot_id,fid(10),fid(3),NULL,CASE WHEN m.turma_id=fid(5) THEN NULL ELSE fid(5) END FROM public.horario_versoes hv JOIN internal.shared_lesson_group_slots m USING(turma_id);
NOTIFY pgrst,'reload schema';
""")
day=sql("select public.test_occ_day();")
assert datetime.now(ZoneInfo("Africa/Luanda")).date().isoformat()==day
assert sql("select (now() at time zone 'Africa/Luanda')::time >= '00:45'::time")=="t", "RUN_AFTER_0045_LUANDA"
members={fid(5):[fid(40),fid(41),fid(42)],fid(51):[fid(81)],fid(52):[fid(82)]}
capture_ids=[]
def capture_body(number):
    return {"p_group":fid(99),"p_day":day,"p_number":number}
# Wait for schema cache only; not retrying mutations after an ambiguous response.
for _ in range(20):
    status, recovered=rpc("shared_attendance_recover_list_v1",token,{"p_day":day})
    if status==200:
        assert recovered["occurrences"]==[]
        break
    time.sleep(1)
else:
    raise AssertionError("RPC_SCHEMA_NOT_READY")
deny(rpc("shared_attendance_capture_v1",denied_token,capture_body(1)),"CROSS_SCHOOL","42501")
deny(rpc("shared_attendance_capture_v1",unlinked_token,capture_body(1)),"SIGNED_SCHOOL_WITHOUT_MEMBERSHIP","42501")
for number in (1,2):
    captured=ok(rpc("shared_attendance_capture_v1",token,capture_body(number)),"CAPTURE")
    occ=str(uuid.UUID(captured["occurrenceId"]))
    assert captured["day"]==day and set(m["turmaId"] for m in captured["members"])==set(members)
    capture_ids.append(occ)
    def batch(payload, mutation=None, actor=token):
        return rpc("shared_attendance_batch_v1",actor,{"p_occurrence":occ,"p_mutation":mutation,"p_members":payload})
    snap=ok(batch({t:{"mode":"snapshot"} for t in members}),"SNAPSHOT")["members"]
    assert set(snap)==set(members)
    for t, students in members.items():
        assert set(v["alunoId"] for v in snap[t]["students"])==set(students)
        assert not snap[t]["closed"] and snap[t]["marks"]=={}
    payload={t:{"mode":"write","base_version":snap[t]["base_version"],"presencas":[{"aluno_id":p,"status":"presente" if i==0 else "falta"} for i,p in enumerate(students)]} for t,students in members.items()}
    deny(batch(payload,"forbidden",denied_token),"FOREIGN_WRITE","42501")
    stale=json.loads(json.dumps(payload))
    stale[fid(52)]["base_version"]="0"*64
    deny(batch(stale,"stale"),"ATOMIC_STALE","PT409")
    assert ok(batch({t:{"mode":"snapshot"} for t in members}),"UNCHANGED")["members"]==snap
    receipt=ok(batch(payload,"confirmed"),"WRITE")
    before_ids=sql("select id from public.frequencias order by id;")
    replay=ok(batch(payload,"confirmed"),"REPLAY")
    assert set(replay["members"])==set(receipt["members"])
    assert all(v["replayed"] is True for v in replay["members"].values())
    assert {k:{x:y for x,y in v.items() if x!="replayed"} for k,v in replay["members"].items()}=={k:{x:y for x,y in v.items() if x!="replayed"} for k,v in receipt["members"].items()}
    assert sql("select id from public.frequencias order by id;")==before_ids
    assert len(set(sql("select id from public.frequencias order by id;").splitlines()))==5*number
    assert sql("select count(*) from public.frequencias;")==str(5*number)
    assert ok(rpc("shared_attendance_recover_v1",token,{"p_occurrence":occ}),"RECOVER")==captured
assert len(set(capture_ids))==2
assert len(ok(rpc("shared_attendance_recover_list_v1",token,{"p_day":day}),"RECOVER_LIST")["occurrences"])==2
assert sql("select count(distinct aula_id) from public.frequencias;")=="6"
assert sql("select count(*) from public.frequencias f join public.matriculas m on m.id=f.matricula_id join public.aulas a on a.id=f.aula_id join public.turma_disciplinas td on td.id=a.turma_disciplina_id where m.turma_id<>td.turma_id or f.escola_id<>m.escola_id;")=="0"
sql(f"delete from public.escola_user_polos where escola_id=public.fid(1) and user_id='{teacher}';")
deny(rpc("shared_attendance_recover_v1",token,{"p_occurrence":capture_ids[0]}),"POLO_REVOKED","42501")
assert send("/auth/v1/logout?scope=local",token,None)[0] in (200,204)
deny(rpc("shared_attendance_recover_list_v1",token,{"p_day":day}),"REVOKED_SESSION","42501")
print("PASS genuine GoTrue/PostgREST: two occurrences, three member classes, ten unique attendance rows, stale atomicity, cross-tenant denial, replay and recovery")
