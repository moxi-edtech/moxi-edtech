"""Signed GoTrue sessions + PostgREST on local disposable Supabase, no replay."""
import json
import secrets
import subprocess
import time
import uuid
from pathlib import Path
from urllib import request, error
from urllib.parse import urlparse

root = Path(__file__).resolve().parents[2]
s = json.loads(subprocess.check_output(["supabase", "status", "-o", "json"], text=True))
base, db = s["API_URL"], s["DB_URL"]
for endpoint in (base, db):
    assert urlparse(endpoint).hostname in {"localhost", "127.0.0.1", "::1"}
anon, service = s["ANON_KEY"], s["SERVICE_ROLE_KEY"]

def sql(q):
    return subprocess.check_output(["psql", db, "-XAt", "-v", "ON_ERROR_STOP=1", "-c", q], text=True).strip()

def install(q):
    subprocess.run(["psql", db, "-X", "-v", "ON_ERROR_STOP=1"], input=q, text=True, check=True)

assert sql("select current_setting('server_version_num')::int / 10000") == "17"
fixture = (root / "ops/tests/class_direction_atomic_pg17.sql").read_text().split("\\ir ", 1)[0]
excluded = ("\\set", "CREATE SCHEMA auth;", "CREATE ROLE ", "CREATE TABLE auth.users", "CREATE FUNCTION auth.uid()", "CREATE FUNCTION public.current_tenant_escola_id()", "CREATE FUNCTION public.klasse_auth_session_live()")
fixture = "\n".join(line for line in fixture.splitlines() if not line.startswith(excluded))
fixture = fixture.replace("CREATE SCHEMA internal;", "CREATE SCHEMA IF NOT EXISTS internal;")
session = (root / "migrations/20280126000300_school_staff_session_guard.sql").read_text().split("-- Extend the existing middleware authority;", 1)[0]
install("""
CREATE FUNCTION public.current_tenant_escola_id() RETURNS uuid LANGUAGE sql STABLE
AS $$ SELECT nullif(auth.jwt()->'app_metadata'->>'escola_id','')::uuid $$;
""" + session + fixture + """
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.turmas,public.professores,public.escola_users,public.anos_letivos TO authenticated;
ALTER TABLE public.professores ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.anos_letivos ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_read ON public.professores FOR SELECT TO authenticated USING(escola_id=public.current_tenant_escola_id());
CREATE POLICY tenant_read ON public.anos_letivos FOR SELECT TO authenticated USING(escola_id=public.current_tenant_escola_id());
DO $$ DECLARE tbl text; BEGIN
FOREACH tbl IN ARRAY ARRAY['turmas','professores','escola_users','anos_letivos'] LOOP
EXECUTE format('CREATE POLICY live_session ON public.%I AS RESTRICTIVE FOR ALL TO authenticated USING ((SELECT public.klasse_auth_session_live())) WITH CHECK ((SELECT public.klasse_auth_session_live()))',tbl);
END LOOP; END $$;
""")
install((root / "migration_candidates/class_direction_atomic_v1.sql").read_text())
sql("NOTIFY pgrst,'reload schema'")

def http(path, token, body=None, method="POST", key=anon):
    req = request.Request(base + path, data=None if body is None else json.dumps(body).encode(), method=method,
                          headers={"apikey": key, "Authorization": "Bearer " + token, "Content-Type": "application/json", "Prefer": "return=representation"})
    try:
        with request.urlopen(req, timeout=30) as res:
            raw = res.read()
            return res.status, json.loads(raw) if raw else None
    except error.HTTPError as exc:
        raw = exc.read()
        return exc.code, json.loads(raw) if raw else None

def uid():
    return str(uuid.uuid4())

def user(school, role, teacher=False):
    email = uid() + "@example.invalid"
    pw = secrets.token_urlsafe(24) + "Aa1!"
    status, obj = http("/auth/v1/admin/users", service, {"email": email, "password": pw, "email_confirm": True, "app_metadata": {"escola_id": school}}, key=service)
    assert status in (200, 201), ("create synthetic user", status)
    actor = str(uuid.UUID((obj.get("user") or obj)["id"]))
    sql(f"INSERT INTO public.profiles(user_id) VALUES('{actor}'); INSERT INTO public.escola_users VALUES('{school}','{actor}','{role}');")
    p = uid() if teacher else None
    if p:
        sql(f"INSERT INTO public.professores VALUES('{p}','{school}','{actor}'); INSERT INTO public.teachers(id,escola_id,profile_id) VALUES('{p}','{school}','{actor}');")
    status, obj = http("/auth/v1/token?grant_type=password", anon, {"email": email, "password": pw})
    assert status == 200, ("login", status)
    return actor, p, obj["access_token"]

def rpc(name, token, args):
    return http("/rest/v1/rpc/" + name, token, args)

def ok(name, token, args):
    status, obj = rpc(name, token, args)
    assert status == 200, (name, status, obj)
    return obj

def deny(name, token, args):
    status, obj = rpc(name, token, args)
    assert status in (401, 403) and isinstance(obj, dict), (name, status, obj)

a, b, ya, yb, ta, tb, version, enrollment, student, term, discipline, matrix, offering = [uid() for _ in range(13)]
manager, _, mt = user(a, "admin_financeiro")
first, p, ft = user(a, "professor", True)
second, q, st = user(a, "professor", True)
foreign, _, xt = user(b, "professor", True)
sql(f"""
INSERT INTO public.anos_letivos VALUES ('{ya}','{a}',true,null),('{yb}','{b}',true,null);
INSERT INTO public.turmas(id,escola_id,ano_letivo_id,nome) VALUES('{ta}','{a}','{ya}','A'),('{tb}','{b}','{yb}','B');
INSERT INTO public.horario_versoes VALUES('{version}','{a}','{ta}','publicada','2026-12-01T10:00:00Z');
INSERT INTO public.matriculas VALUES('{enrollment}','{a}','{ta}','{student}',2026,'{ya}',true,'ativo');
INSERT INTO public.periodos_letivos VALUES('{term}','{a}','{ya}','TRIMESTRE',1);
INSERT INTO public.curso_matriz VALUES('{matrix}','{a}','{discipline}');
INSERT INTO public.disciplinas_catalogo VALUES('{discipline}','Matemática');
INSERT INTO public.turma_disciplinas(id,escola_id,turma_id,curso_matriz_id) VALUES('{offering}','{a}','{ta}','{matrix}');
INSERT INTO internal.mv_boletim_por_matricula(escola_id,matricula_id,turma_id,aluno_id,ano_letivo,disciplina_id,disciplina_nome,trimestre,nota_final,status,needs_config,has_missing) VALUES('{a}','{enrollment}','{ta}','{student}',2026,'{discipline}','Matemática',1,14,null,false,false);
""")
year = {"p_escola_id": a, "p_ano_letivo_id": ya}
scope = {**year, "p_turma_id": ta}
lookup = {"p_escola_id": a, "p_profile_id": first, "p_query": "", "p_offset": 0}
assignment = {**scope, "p_professor_id": p, "p_expected_professor_id": None}
grades = {**scope, "p_matricula_id": enrollment, "p_periodo_letivo_id": term}
overview = {**scope, "p_periodo_letivo_id": term}
proposal = {**scope, "p_action": "list"}
for _ in range(20):
    status, obj = rpc("read_my_directed_classes", ft, year)
    if status == 200:
        break
    assert status == 404 and obj.get("code") == "PGRST202", (status, obj)
    time.sleep(.5)
else:
    raise AssertionError("PostgREST schema cache not ready")
assert obj == []
deny("set_class_director_atomic", ft, assignment)
deny("list_teacher_class_direction", ft, lookup)
deny("set_class_director_atomic", anon, assignment)
deny("read_directed_student_grades", xt, grades)
assert ok("set_class_director_atomic", mt, assignment)["changed"]
assert ok("list_teacher_class_direction", mt, lookup)["items"][0]["assigned"]
assert [row["id"] for row in ok("read_my_directed_classes", ft, year)] == [ta]
assert ok("read_my_directed_classes", st, year) == []
assert ok("read_my_directed_classes", xt, year) == []
assert ok("read_directed_student_grades", ft, grades)[0]["nota_final"] == 14
assert ok("read_directed_class_overview", ft, overview)["alunos"] == 1
deny("read_directed_class_overview", st, overview)
request_id = uid()
submit = {**scope, "p_action": "submit", "p_request_id": request_id, "p_version_id": version,
          "p_message": "Trocar aula de terça para quinta.", "p_published_at": "2026-12-01T10:00:00Z"}
assert ok("class_timetable_proposals", ft, submit)["created"]
decision = {**scope, "p_action": "decide", "p_request_id": request_id, "p_decision": "accepted"}
deny("class_timetable_proposals", ft, decision)
for value in ("accepted", "rejected"):
    for reason in ("", " \t\n ", "ab"):
        status, obj = rpc("class_timetable_proposals", mt, {**decision, "p_decision": value, "p_message": reason})
        assert status == 400 and obj.get("code") == "22023", (status, obj)
decision["p_message"] = "Ajuste aprovado"
assert ok("class_timetable_proposals", mt, decision)["changed"]
assert not ok("class_timetable_proposals", mt, decision)["changed"]
print("PASS signed sessions: assignment, isolated grades and proposal permissions", flush=True)
assert ok("set_class_director_atomic", mt, {**assignment, "p_professor_id": q, "p_expected_professor_id": p})["changed"]
# Same access token, no re-login and no refresh.
assert ok("read_my_directed_classes", ft, year) == []
deny("read_directed_student_grades", ft, grades)
deny("read_directed_class_overview", ft, overview)
deny("class_timetable_proposals", ft, proposal)
assert ok("list_teacher_class_direction", mt, lookup)["items"][0]["assigned"] is False
assert ok("list_teacher_class_direction", mt, {**lookup, "p_profile_id": second})["items"][0]["assigned"]
assert [row["id"] for row in ok("read_my_directed_classes", st, year)] == [ta]
assert ok("read_directed_student_grades", st, grades)[0]["nota_final"] == 14
assert ok("class_timetable_proposals", st, proposal)["items"][0]["status"] == "accepted"
assert sql(f"select status from public.horario_versoes where id='{version}'") == "publicada"
print("PASS original signed token loses all direction RPC access immediately", flush=True)
sql(f"delete from auth.sessions where user_id='{second}'")
assert ok("read_my_directed_classes", st, year) == []
deny("read_directed_student_grades", st, grades)
deny("class_timetable_proposals", st, proposal)
assert ok("set_class_director_atomic", mt, {**assignment, "p_professor_id": None, "p_expected_professor_id": q})["changed"]
print("PASS session revocation and removal", flush=True)
