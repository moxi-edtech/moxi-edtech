"""Full local Supabase only: real Auth, PostgREST, RLS and onboarding RPCs."""
import json
import subprocess
import uuid
import time
from urllib import request, error
from urllib.parse import urlparse

status = json.loads(subprocess.check_output(["supabase", "status", "-o", "json"], text=True))
base = status["API_URL"]
db = status["DB_URL"]
assert urlparse(base).hostname in {"localhost", "127.0.0.1"}
assert urlparse(db).hostname in {"localhost", "127.0.0.1"}
anon, service = status["ANON_KEY"], status["SERVICE_ROLE_KEY"]

def post(path, key, token, body):
    req = request.Request(base + path, data=json.dumps(body).encode(),
        headers={"apikey": key, "Authorization": "Bearer " + token, "Content-Type": "application/json"}, method="POST")
    try:
        with request.urlopen(req, timeout=40) as r:
            return r.status, json.loads(r.read())
    except error.HTTPError as e:
        return e.code, json.loads(e.read())

def sql(query):
    return subprocess.check_output(["psql", db, "-XAt", "-v", "ON_ERROR_STOP=1", "-c", query], text=True).strip()

def create_user(label, trusted=False):
    email = "integrity-" + label + "@example.test"
    password = "Synthetic-only-test-password-2026"
    code, value = post("/auth/v1/admin/users", service, service, {
        "email": email, "password": password, "email_confirm": True,
        "user_metadata": {"role": "super_admin", "nome": "Synthetic " + label}})
    assert code in {200, 201}, (label, code, value)
    uid = str(uuid.UUID(value["id"]))
    # Trusted role is explicitly persisted in a local synthetic profile.
    sql(f"""INSERT INTO public.profiles(user_id,nome,role) VALUES('{uid}','Synthetic actor','{"super_admin" if trusted else "aluno"}') ON CONFLICT(user_id) DO UPDATE SET role=EXCLUDED.role,escola_id=NULL,current_escola_id=NULL;""")
    code, value = post("/auth/v1/token?grant_type=password", anon, anon, {"email": email, "password": password})
    assert code == 200, (label, code, value)
    return uid, value["access_token"]

def rpc(name, token, body):
    return post("/rest/v1/rpc/" + name, anon, token, body)

def expect_error(name, token, body, expected):
    code, value = rpc(name, token, body)
    assert code in {400, 401, 403, 404, 409, 422} and expected in json.dumps(value), (name, code, value)

# Local actors deliberately supply hostile user_metadata. Only the database
# profile distinguishes the allowed actor. No user from production is used.
bad_id, bad = create_user("ordinary")
good_id, good = create_user("global", True)
a, b, ya, yb, req = (str(uuid.uuid4()) for _ in range(5))
sql(f"""
INSERT INTO public.escolas(id,nome,slug,login_sigla) VALUES
('{a}','CI Academic A','ci-academic-a','CIAA'),
('{b}','CI Academic B','ci-academic-b','CIAB');
INSERT INTO public.anos_letivos(id,escola_id,ano,data_inicio,data_fim,ativo) VALUES
('{ya}','{a}',2026,'2026-09-01','2027-08-31',true),
('{yb}','{b}',2026,'2026-09-01','2027-08-31',true);
INSERT INTO public.onboarding_requests(id,escola_id,escola_nome,status,ano_letivo,tracking_token,curriculum_preset,financeiro,classes,turmas,acceptance_validated_at,acceptance_validated_by,implantation_status)
VALUES('{req}',NULL,'CI Academic A','em_configuracao','2026','ci-{req}',NULL,'{{}}','[]','{{}}',now(),'{good_id}','aceite_validado');
INSERT INTO public.onboarding_steps(onboarding_id,step_code,title,status,owner_type)
SELECT '{req}','ci-fixture','Synthetic completed step','concluido','klasse'
WHERE NOT EXISTS(SELECT 1 FROM public.onboarding_steps WHERE onboarding_id='{req}');
UPDATE public.onboarding_steps SET status='concluido' WHERE onboarding_id='{req}';
NOTIFY pgrst,'reload schema';
""")
time.sleep(2)
args = {"p_request_id": req, "p_escola_id": a, "p_ano_letivo_id": ya}
expect_error("super_admin_install_onboarding_curriculum", bad, args, "ONBOARDING_FORBIDDEN")
expect_error("provisionar_escola_from_onboarding", bad, {"p_request_id": req, "p_escola_id": a, "p_actor_id": good_id}, "ONBOARDING_FORBIDDEN")
expect_error("create_and_provision_escola_from_onboarding", bad, {"p_request_id": req, "p_nome": "Forbidden synthetic school", "p_actor_id": good_id}, "ONBOARDING_FORBIDDEN")
expect_error("create_escola_with_admin", bad, {"p_nome": "Forbidden synthetic school"}, "ONBOARDING_FORBIDDEN")
expect_error("provisionar_escola_from_onboarding", good, {"p_request_id": req, "p_escola_id": a, "p_actor_id": bad_id}, "ONBOARDING_ACTOR_MISMATCH")
code, value = rpc("provisionar_escola_from_onboarding", good, {"p_request_id": req, "p_escola_id": a, "p_actor_id": good_id})
assert code == 200 and value["ok"] and value["ano_letivo_id"] == ya, (code,value)
code, value = rpc("provisionar_escola_from_onboarding", good, {"p_request_id": req, "p_escola_id": a, "p_actor_id": good_id})
assert code == 200 and value["ok"] and value["already_provisioned"] and value["ano_letivo_id"] == ya, (code,value)
schools_before = sql("SELECT count(*) FROM public.escolas")
code, value = rpc("create_and_provision_escola_from_onboarding", good, {"p_request_id": req, "p_nome": "CI Academic A", "p_actor_id": good_id})
assert code == 200 and value["ok"] and value["escola_id"] == a, (code,value)
assert sql("SELECT count(*) FROM public.escolas") == schools_before, "Retry created a duplicate tenant"

expect_error("super_admin_install_onboarding_curriculum", good, {**args, "p_escola_id": b, "p_ano_letivo_id": yb}, "ONBOARDING_SCHOOL_MISMATCH")
expect_error("super_admin_install_onboarding_curriculum", good, {**args, "p_ano_letivo_id": yb}, "ONBOARDING_YEAR_MISMATCH")
code, value = rpc("super_admin_install_onboarding_curriculum", good, args)
assert code == 200 and value["ok"] and value["status"] == "not_requested", (code,value)

# Verify an explicit tenant is transaction-scoped even inside one DB session.
# The full catalog function (not a stub) must return null afterwards.
sql(f"""
BEGIN;
SELECT set_config('request.jwt.claims','{{"sub":"{good_id}","role":"authenticated"}}',true);
SET LOCAL ROLE authenticated;
DO $scope_test$ BEGIN
 IF public.current_tenant_escola_id() IS NOT NULL THEN RAISE EXCEPTION 'GLOBAL_ALREADY_BOUND'; END IF;
 PERFORM public.super_admin_install_onboarding_curriculum('{req}','{a}','{ya}');
 IF public.current_tenant_escola_id() IS NOT NULL THEN RAISE EXCEPTION 'TENANT_CONTEXT_LEAK'; END IF;
END $scope_test$;
ROLLBACK;
""")
# Use actual production-style preset and existing publication validators.
assert sql("SELECT count(*) FROM public.curriculum_presets WHERE id='pre_escolar'") == "1", "Preset must be seeded by full replay"
sql(f"UPDATE public.onboarding_requests SET curriculum_preset='pre_escolar' WHERE id='{req}'")
code, value = rpc("super_admin_install_onboarding_curriculum", good, args)
assert code == 200 and value["ok"] and value["status"] == "published", (code,value)
before = sql(f"SELECT count(*) FROM public.curso_curriculos WHERE escola_id='{a}' AND status='published'")
assert int(before) > 0
code, value = rpc("super_admin_install_onboarding_curriculum", good, args)
assert code == 200 and value["ok"] and value["status"] == "already_published", (code,value)
assert sql(f"SELECT count(*) FROM public.curso_curriculos WHERE escola_id='{a}' AND status='published'") == before
assert sql(f"SELECT count(*) FROM public.curso_curriculos WHERE escola_id='{b}'") == "0"
assert sql(f"SELECT count(*) FROM public.profiles WHERE user_id='{good_id}' AND (escola_id IS NOT NULL OR current_escola_id IS NOT NULL)") == "0"
assert sql("SELECT count(*) FROM public.escolas WHERE nome='Forbidden synthetic school'") == "0"
print("PASS: actual GoTrue + PostgREST, explicit tenant, role spoofing denial, true preset publication and idempotency")
