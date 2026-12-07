"""Provisioning integration contract on a disposable, current LOCAL Supabase only.
No historical replay. Apply the PR candidate to the disposable schema first.
Requires an existing, authorized synthetic Super Admin:
KLASSE_TEST_ADMIN_EMAIL / KLASSE_TEST_ADMIN_PASSWORD. Never use production.
The test intentionally leaves synthetic records in the disposable database.
"""
import concurrent.futures
import json
import os
import secrets
import subprocess
import uuid
from urllib import error, request
from urllib.parse import urlparse

status = json.loads(subprocess.check_output(["supabase", "status", "-o", "json"], text=True))
base, db = status["API_URL"], status["DB_URL"]
assert urlparse(base).hostname in {"localhost", "127.0.0.1", "::1"}
assert urlparse(db).hostname in {"localhost", "127.0.0.1", "::1"}
anon, service = status["ANON_KEY"], status["SERVICE_ROLE_KEY"]

def http(path, token, body=None, method="POST", key=anon):
    req = request.Request(base + path, data=None if body is None else json.dumps(body).encode(),
                          headers={"apikey": key, "Authorization": "Bearer " + token,
                                   "Content-Type": "application/json"}, method=method)
    try:
        with request.urlopen(req, timeout=90) as response:
            raw = response.read()
            return response.status, json.loads(raw) if raw else None
    except error.HTTPError as exc:
        raw = exc.read()
        return exc.code, json.loads(raw) if raw else None

def login(email, password):
    code, result = http("/auth/v1/token?grant_type=password", anon,
                        {"email": email, "password": password})
    assert code == 200, f"GoTrue login failed: {code}"
    return result["access_token"], str(uuid.UUID(result["user"]["id"]))

def rpc(name, token, body=None):
    return http("/rest/v1/rpc/" + name, token, body or {})

def ok(name, token, body=None):
    code, result = rpc(name, token, body)
    assert code == 200, (name, code, result)
    return result

def rejected(name, token, body, expected):
    code, result = rpc(name, token, body)
    assert 400 <= code < 500 and result.get("code") in expected, (name, code, result)

def sql(query):
    return subprocess.check_output(["psql", db, "-XAt", "-v", "ON_ERROR_STOP=1", "-c", query],
                                   text=True).strip()

def literal(value):
    return "'" + value.replace("'", "''") + "'"

def json_literal(value):
    return literal(json.dumps(value, ensure_ascii=False)) + "::jsonb"

admin, admin_id = login(os.environ["KLASSE_TEST_ADMIN_EMAIL"], os.environ["KLASSE_TEST_ADMIN_PASSWORD"])
assert ok("crm_internal_access", admin) == "admin", "Synthetic operator must be authorized"
assert sql("SELECT to_regprocedure('public.school_provisioning_begin(uuid,uuid,text,text,text,text,text,text,text,text)') IS NOT NULL") == "t", "Install candidate first"
suffix = uuid.uuid4().hex[:12]
email = f"school-{suffix}@example.test"
name = f"CI school {suffix}"
nif = str(100000000 + secrets.randbelow(900000000))
request_id = str(uuid.uuid4())
# Real declared preset subjects, not a stub curriculum.
catalog = json.loads(sql("""SELECT jsonb_agg(jsonb_build_object('classe', grade_level, 'disciplinas', subjects))
 FROM (SELECT grade_level,jsonb_agg(DISTINCT name ORDER BY name) AS subjects
 FROM public.curriculum_preset_subjects WHERE preset_id='pre_escolar' AND is_active GROUP BY grade_level) s"""))
assert catalog, "Missing published preset"
courses = [{"nome": "Pré-Escolar", "preset_id": "pre_escolar", "classes": catalog}]
financial = {"plano_interesse": "essencial", "mensalidade_kz": 80000, "trial_days": 15, "taxa_ativacao": 50000}
terms = {"plano": "profissional", "mensalidade_kz": 40000, "dias_teste": 0, "taxa_ativacao_kz": 0}
sql(f"""INSERT INTO public.onboarding_requests(id,escola_nome,escola_nif,ano_letivo,classes,turmas,financeiro,cursos_curriculares)
 VALUES('{request_id}',{literal(name)},{literal(nif)},'2026','[]','{{}}',{json_literal(financial)},{json_literal(courses)});
 UPDATE public.onboarding_steps SET status='concluido',completed_at=now() WHERE onboarding_id='{request_id}';""")
code, _ = http("/rest/v1/onboarding_requests?id=eq." + request_id, admin,
               {"condicoes_publicadas": terms, "estrutura_conferida_em": "2026-12-01T12:00:00Z"}, method="PATCH")
assert code in {200, 204}, ("approve/publish", code)
assert sql(f"SELECT (estrutura_conferida_em IS NOT NULL AND condicoes_publicadas->>'mensalidade_kz'='40000') FROM public.onboarding_requests WHERE id='{request_id}'") == "t"
body = {"p_operation_id": request_id, "p_request_id": request_id, "p_nome": name, "p_nif": nif,
        "p_endereco": None, "p_plano": "premium", "p_email": email,
        "p_admin_nome": "Synthetic principal", "p_telefone": None, "p_papel": "admin"}
rejected("school_provisioning_begin", anon, body, {"42501", "PGRST202"})
# Two actual PostgREST sessions contend for the same operation.
with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
    results = list(pool.map(lambda _: ok("school_provisioning_begin", admin, body), range(2)))
school = str(uuid.UUID(results[0]["escolaId"]))
assert all(item["escolaId"] == school and item["plano"] == "profissional" for item in results)
year = str(uuid.UUID(results[0]["provision"]["ano_letivo_id"]))
assert sql(f"SELECT count(*) FROM public.escolas WHERE nif='{nif}'") == "1"
assert sql(f"""SELECT count(*) FROM public.assinaturas WHERE escola_id='{school}'""") == "1"
assert sql(f"""SELECT count(*) FROM public.assinaturas WHERE escola_id='{school}' AND plano='profissional'
 AND valor_kz=40000 AND status='pendente' AND data_inicio=data_renovacao""") == "1"
assert sql(f"SELECT count(*) FROM public.partner_commissions WHERE escola_id='{school}' AND tipo='ativacao'") == "0"
assert sql(f"""SELECT count(*) FROM public.periodos_letivos WHERE escola_id='{school}' AND ano_letivo_id='{year}'
 AND tipo='TRIMESTRE' AND source_template_id IS NOT NULL AND source_item_id IS NOT NULL""") == "3"
assert sql(f"""SELECT count(*) FROM public.anos_letivos y JOIN public.calendarios_oficiais_anos c ON c.ano_base=y.ano
 WHERE y.id='{year}' AND y.data_inicio=c.data_inicio AND y.data_fim=c.data_fim AND y.ativo""") == "1"
print("PASS commercial precedence, single subscription, zero trial, waiver, canonical terms, concurrent retry")

# Simulate a response lost AFTER actual GoTrue creation but BEFORE SQL binding.
step = {"p_operation_id": request_id, "p_finalize": False}
assert ok("school_provisioning_admin_step", admin, step)["userId"] is None
password = secrets.token_urlsafe(32)
rotation = str(uuid.uuid4())
code, created = http("/auth/v1/admin/users", service, {
    "email": email, "password": password, "email_confirm": True,
    "user_metadata": {"nome": "Synthetic principal", "must_change_password": True},
    "app_metadata": {"role": "encarregado", "school_provisioning_id": request_id,
                     "school_provisioning_school_id": school, "password_rotation_id": rotation},
}, key=service)
assert code in {200, 201}, f"GoTrue creation failed: {code}"
uid = str(uuid.UUID(created["id"]))
pending, pending_id = login(email, password)
assert pending_id == uid
assert ok("current_tenant_escola_id", pending) is None
assert ok("klasse_password_rotation_status", pending)["required"] is True
assert ok("school_provisioning_admin_step", admin, step)["userId"] == uid
rejected("school_provisioning_admin_step", pending, step, {"42501"})
step["p_finalize"] = True
with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
    finalized = list(pool.map(lambda _: ok("school_provisioning_admin_step", admin, step), range(2)))
assert all(x["complete"] and x["userId"] == uid for x in finalized)
assert sql(f"SELECT count(*) FROM public.escola_users WHERE escola_id='{school}' AND user_id='{uid}' AND papel='admin'") == "1"
assert sql(f"SELECT count(*) FROM public.escola_administradores WHERE escola_id='{school}' AND user_id='{uid}'") == "1"
fresh, _ = login(email, password)
assert ok("klasse_password_rotation_status", fresh)["required"] is True
code, rows = http("/rest/v1/idempotency_keys?scope=eq.school_provisioning_v1&select=key", fresh, method="GET")
assert code in {401, 403} or (code == 200 and rows == []), ("reserved ledger RLS", code, rows)
print("PASS real GoTrue recovery, no premature tenant claim, atomic admin retry, mandatory rotation, reserved-ledger RLS")

args = {"p_request_id": request_id, "p_escola_id": school, "p_ano_letivo_id": year, "p_preset_id": "pre_escolar"}
installed = ok("super_admin_install_onboarding_curriculum", admin, args)
assert installed["ok"] and installed["status"] == "published", installed
count = sql(f"SELECT count(*) FROM public.curso_curriculos WHERE escola_id='{school}' AND ano_letivo_id='{year}' AND status='published'")
assert int(count) > 0
assert ok("super_admin_install_onboarding_curriculum", admin, args)["status"] == "already_published"
assert sql(f"SELECT count(*) FROM public.curso_curriculos WHERE escola_id='{school}' AND ano_letivo_id='{year}' AND status='published'") == count
assert sql(f"""SELECT count(*) FROM public.school_education_offerings o
 JOIN public.school_offering_med_year_profiles y ON y.escola_id=o.escola_id AND y.offering_id=o.id
 JOIN public.calendario_templates t ON t.id=y.calendar_profile_id
 WHERE o.escola_id='{school}' AND y.ano_letivo_id='{year}' AND o.curriculum_preset_id='pre_escolar'
 AND t.subsistema='PRE_ESCOLAR' AND t.estado='PUBLICADO' AND t.ano_base=2026""") == "1"
print("PASS canonical curricular publication, immutable retry and annual MED profile")
print("NOTE: application login redirect, actual password rotation completion, and scoped calendar events require authenticated web E2E; not asserted here.")
