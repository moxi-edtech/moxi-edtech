#!/usr/bin/env python3
"""Real GoTrue JWTs and PostgREST against the fresh full replay (synthetic only)."""
import base64
import json
import os
import subprocess
import uuid
from urllib import error, request
from urllib.parse import urlparse

status = json.loads(subprocess.check_output(["supabase", "status", "-o", "json"], text=True))
base = status["API_URL"].rstrip("/")
anon, service = status["ANON_KEY"], status["SERVICE_ROLE_KEY"]
pgurl = os.environ["PGURL"]

def local_url(value, schemes):
    p = urlparse(value)
    assert p.scheme in schemes and p.hostname in {"127.0.0.1", "localhost", "::1"}
    assert not p.query and not p.fragment
    return p

local_url(base, {"http", "https"})
db = local_url(pgurl, {"postgres", "postgresql"})
reported = local_url(status["DB_URL"], {"postgres", "postgresql"})
assert (db.port, db.path, db.username) == (reported.port, reported.path, reported.username)
assert not any(os.environ.get(k) for k in ("PGHOSTADDR", "PGSERVICE", "PGOPTIONS"))
opener = request.build_opener(request.ProxyHandler({}))
password = "Replay-local-only-2026!fixture"

def http(path, key, token=None, body=None, method="POST"):
    headers = {"apikey": key, "Content-Type": "application/json", "Prefer": "return=representation"}
    if token:
        headers["Authorization"] = "Bearer " + token
    req = request.Request(base + path, headers=headers,
                          data=None if body is None else json.dumps(body).encode(), method=method)
    try:
        with opener.open(req, timeout=20) as response:
            data = response.read()
            return response.status, json.loads(data) if data else None
    except error.HTTPError as exc:
        try:
            data = json.loads(exc.read())
        except (ValueError, UnicodeError):
            data = {}
        # Never print credentials or full responses.
        return exc.code, {"code": data.get("code"), "error_code": data.get("error_code")}

def sql(statement, **params):
    args = ["psql", pgurl, "-XqAt", "-v", "ON_ERROR_STOP=1"]
    for name, value in params.items():
        args += ["-v", name + "=" + str(value)]
    return subprocess.check_output(args, input=statement, text=True).strip()

def rpc(token, name, body):
    return http("/rest/v1/rpc/" + name, anon, token, body)

def ok(result, label):
    code, body = result
    assert 200 <= code < 300, (label, code, body if code >= 400 else None)
    return body

def deny(result, label):
    code, body = result
    assert code in (401, 403), (label, code)
    assert isinstance(body, dict) and body.get("code") == "42501", (label, body)

# Refuse to provision outside an empty app schema. Earlier diagnostic
# signups may already exist, but no school may exist in the fresh replay.
assert sql("SELECT count(*) FROM public.escolas;") == "0", "fresh schema required"
a, b = str(uuid.uuid4()), str(uuid.uuid4())
sql("""
BEGIN;
INSERT INTO public.escolas(id,nome,status,onboarding_finalizado)
VALUES (:'a'::uuid,'Replay Auth Fixture Alpha','ativa',true),
       (:'b'::uuid,'Replay Auth Fixture Beta','ativa',true);
COMMIT;
""", a=a, b=b)

def create_user(label, tenant=None, role="secretaria"):
    email = "replay-" + label + "-" + uuid.uuid4().hex[:12] + "@example.test"
    # Provision normally, then simulate a real client modifying its own metadata.
    user = ok(http("/auth/v1/admin/users", service, service, {
        "email": email, "password": password, "email_confirm": True,
        "user_metadata": {"full_name": "Replay Auth Fixture " + label}
    }), "GoTrue create " + label)
    uid = str(uuid.UUID(user["id"]))
    school = tenant or ""
    # Profile provisioning is performed only as the disposable DB owner,
    # never using metadata claims as an authorization source.
    affected = sql("""
BEGIN;
UPDATE public.profiles
SET nome=:'label', role=:'role'::public.user_role,
    escola_id=NULLIF(:'school','')::uuid, current_escola_id=NULLIF(:'school','')::uuid,
    deleted_at=NULL
WHERE user_id=:'uid'::uuid
RETURNING user_id;
INSERT INTO public.escola_users(escola_id,user_id,role,papel)
SELECT NULLIF(:'school','')::uuid, :'uid'::uuid,'staff','secretaria'
WHERE NULLIF(:'school','') IS NOT NULL
ON CONFLICT DO NOTHING;
COMMIT;
""", label="Replay Auth Fixture " + label, role=role, school=school, uid=uid)
    assert affected == uid, ("real Auth profile missing", label)
    session = ok(http("/auth/v1/token?grant_type=password", anon, None, {
        "email": email, "password": password
    }), "GoTrue password session " + label)
    assert session["user"]["id"] == uid and session.get("access_token"), label
    if tenant:
        # Use the unprivileged user's real JWT, not a privileged admin call.
        ok(http("/auth/v1/user", anon, session["access_token"],
                {"data":{"role":"super_admin"}}, "PUT"), "client metadata update")
        session = ok(http("/auth/v1/token?grant_type=password", anon, None,
            {"email":email,"password":password}), "refresh forged metadata")
        raw = session["access_token"].split(".")[1]
        claims = json.loads(base64.urlsafe_b64decode(raw + "=" * (-len(raw) % 4)))
        assert claims.get("user_metadata", {}).get("role") == "super_admin", "metadata not exercised"
        assert claims["sub"] == uid and claims["role"] == "authenticated", "unexpected JWT identity"
        assert sql("SELECT role::text FROM public.profiles WHERE user_id=:'uid'::uuid;", uid=uid) == "secretaria"
    return uid, session["access_token"]

uid_a, token_a = create_user("alpha", a)
uid_b, token_b = create_user("beta", b)
uid_global, token_global = create_user("global", role="super_admin")
uid_revoked, token_revoked = create_user("revoked", role="super_admin")

# Positive controls prevent a broken API or empty RLS result passing.
for own, other, own_uid, other_uid, token in (
    (a,b,uid_a,uid_b,token_a), (b,a,uid_b,uid_a,token_b)
):
    schools = ok(http("/rest/v1/escolas?select=id&id=in.(" + own + "," + other + ")",
                      anon, token, method="GET"), "school RLS")
    assert {x["id"] for x in schools} == {own}, ("school RLS isolation", schools)
    rows = ok(rpc(token, "tenant_profiles_by_ids", {"p_user_ids":[own_uid,other_uid]}), "tenant RPC")
    assert {x["user_id"] for x in rows} == {own_uid}, ("tenant RPC isolation", own_uid)
    assert rows[0]["role"] == "secretaria", "trusted profile role"
    ok(rpc(token, "klasse_touch_presence", {}), "presence touch")

    # Both direct privilege escalation and cross-school writes must be denied
    # or update zero rows. Re-read with the owner to prove no effect.
    code, _ = http("/rest/v1/profiles?user_id=eq." + own_uid, anon, token,
                   {"role":"super_admin"}, "PATCH")
    assert code in (200,204,400,401,403), ("profile escalation response", code)
    assert sql("SELECT role::text FROM public.profiles WHERE user_id=:'uid'::uuid;", uid=own_uid) == "secretaria"
    code, _ = http("/rest/v1/escolas?id=eq." + other, anon, token, {"nome":"Forbidden mutation"}, "PATCH")
    assert code in (200,204,400,401,403), ("cross-school mutation response", code)
    assert sql("SELECT nome FROM public.escolas WHERE id=:'id'::uuid;", id=other) != "Forbidden mutation"

    deny(rpc(token,"klasse_admin_active_users",{"p_limit":0}), "tenant global presence")
    for section in ("billing","academic","usage","infra"):
        deny(rpc(token,"klasse_command_center_report",{"p_section":section}), "tenant global report")

active = ok(rpc(token_global, "klasse_admin_active_users", {"p_limit":50,"p_search":"Replay Auth Fixture"}), "global presence")
assert {uid_a,uid_b}.issubset({row["user_id"] for row in active["items"]}), "positive presence"
for section, required in (("billing","mrr"),("academic","items"),("usage","ranking"),("infra","dbBytes")):
    report = ok(rpc(token_global,"klasse_command_center_report",{"p_section":section}), "global " + section)
    assert isinstance(report,dict) and required in report, ("global report shape",section)

# A previously valid token must no longer authorize a soft-deleted profile.
ok(rpc(token_revoked,"klasse_command_center_report",{"p_section":"billing"}), "pre-revocation positive")
sql("UPDATE public.profiles SET deleted_at=now() WHERE user_id=:'uid'::uuid;", uid=uid_revoked)
deny(rpc(token_revoked,"klasse_admin_active_users",{"p_limit":0}), "revoked presence")
for section in ("billing","academic","usage","infra"):
    deny(rpc(token_revoked,"klasse_command_center_report",{"p_section":section}), "revoked report")

print("PASS: real GoTrue sessions, positive/negative tenant RLS, cross-tenant RPCs and writes, metadata escalation, global reports and revoked profile")


# Reproduce the two September finance incident invariants with new synthetic
# identities. Use genuine GoTrue tokens (SET ROLE under postgres is not enough
# for functions that explicitly allow the database session owner).
year, course, class_free, class_priced, turma_free, turma_priced, student_free, student_priced, enrol_free, enrol_priced = [
    str(uuid.uuid4()) for _ in range(10)
]
sql("""
BEGIN;
INSERT INTO public.anos_letivos(id,escola_id,ano,data_inicio,data_fim,ativo)
VALUES (:'year'::uuid,:'a'::uuid,2026,'2026-09-01','2027-08-31',true);
INSERT INTO public.cursos(id,escola_id,codigo,nome)
VALUES (:'course'::uuid,:'a'::uuid,'REPLAY-ESG','Replay synthetic course');
INSERT INTO public.classes(id,escola_id,nome,numero,curso_id,ano_letivo_id)
VALUES (:'cf'::uuid,:'a'::uuid,'7ª Classe',7,:'course'::uuid,:'year'::uuid),
       (:'cp'::uuid,:'a'::uuid,'8ª Classe',8,:'course'::uuid,:'year'::uuid);
INSERT INTO public.turmas(id,escola_id,nome,ano_letivo,ano_letivo_id,curso_id,classe_id,classe_num,turno,letra)
VALUES (:'tf'::uuid,:'a'::uuid,'Replay 7 M A',2026,:'year'::uuid,:'course'::uuid,:'cf'::uuid,7,'M','A'),
       (:'tp'::uuid,:'a'::uuid,'Replay 8 M A',2026,:'year'::uuid,:'course'::uuid,:'cp'::uuid,8,'M','A');
INSERT INTO public.alunos(id,escola_id,nome,status)
VALUES (:'sf'::uuid,:'a'::uuid,'Synthetic no tariff','ativo'),
       (:'sp'::uuid,:'a'::uuid,'Synthetic priced','ativo');
INSERT INTO public.matriculas(id,escola_id,aluno_id,turma_id,status,ativo,ano_letivo,session_id,numero_matricula,data_matricula,data_inicio_financeiro)
VALUES (:'ef'::uuid,:'a'::uuid,:'sf'::uuid,:'tf'::uuid,'ativo',true,2026,:'year'::uuid,'REPLAY-2026-01','2026-09-01','2026-09-01'),
       (:'ep'::uuid,:'a'::uuid,:'sp'::uuid,:'tp'::uuid,'ativo',true,2026,:'year'::uuid,'REPLAY-2026-02','2026-09-01','2026-09-01');
COMMIT;
""", year=year, a=a, course=course, cf=class_free, cp=class_priced, tf=turma_free,
     tp=turma_priced, sf=student_free, sp=student_priced, ef=enrol_free, ep=enrol_priced)

def fees(student):
    return json.loads(sql("""
SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'status',status,'paid',valor_pago_total,
  'price',valor_previsto,'month',mes_referencia,'year',ano_referencia) ORDER BY id),'[]'::jsonb)
FROM public.mensalidades WHERE aluno_id=:'id'::uuid;
""", id=student))

def generate(token, turma):
    return rpc(token,"gerar_mensalidades_lote",{"p_escola_id":a,"p_ano_letivo":2026,
        "p_mes_referencia":12,"p_dia_vencimento_default":10,"p_turma_id":turma})

assert fees(student_free) == [], "unpriced enrollment generated an obligation"
r = ok(generate(token_a,turma_free),"unpriced generation")
assert r.get("ok") is True and r.get("geradas") == 0 and r.get("sem_preco") == 1, "zero-price guard"
assert fees(student_free) == [], "unpriced obligation created"

sql("""
INSERT INTO public.financeiro_tabelas(escola_id,ano_letivo,curso_id,classe_id,session_id,valor_mensalidade)
VALUES (:'a'::uuid,2026,:'course'::uuid,:'cp'::uuid,:'year'::uuid,100);
""", a=a, course=course, cp=class_priced, year=year)
before = fees(student_priced)
code, result = generate(token_b,turma_priced)
assert code in (401,403) or (code == 200 and isinstance(result,dict) and result.get("ok") is False), "cross-school generator accepted"
assert fees(student_priced) == before, "cross-school generator changed obligations"
r = ok(generate(token_a,turma_priced),"priced generation")
assert r.get("ok") is True and r.get("sem_preco") == 0, "priced generation failed"
generated = fees(student_priced)
december = [row for row in generated if row["month"] == 12 and row["year"] == 2026]
assert len(december) == 1 and december[0]["price"] == 100 and december[0]["paid"] == 0 and december[0]["status"] == "pendente"
r = ok(generate(token_a,turma_priced),"repeat generation")
assert r.get("ok") is True and r.get("geradas") == 0 and fees(student_priced) == generated, "duplicate obligation"
assert fees(student_free) == [], "class-specific price leaked to other class"

# Create the historical trap without real data: ledger already marked paid,
# title still pending and no settled payment. Preserve ledger cardinality.
title = december[0]["id"]
sql("""
BEGIN;
INSERT INTO public.financeiro_lancamentos(escola_id,aluno_id,matricula_id,tipo,origem,descricao,valor_original,mes_referencia,ano_referencia,status)
SELECT :'a'::uuid,:'student'::uuid,:'enrol'::uuid,'debito','mensalidade','Synthetic paid-ledger trap',100,12,2026,'pago'
WHERE NOT EXISTS (SELECT FROM public.financeiro_lancamentos
 WHERE escola_id=:'a'::uuid AND aluno_id=:'student'::uuid AND origem='mensalidade'
 AND tipo='debito' AND mes_referencia=12 AND ano_referencia=2026);
UPDATE public.financeiro_lancamentos SET status='pago'
WHERE escola_id=:'a'::uuid AND aluno_id=:'student'::uuid AND origem='mensalidade'
 AND tipo='debito' AND mes_referencia=12 AND ano_referencia=2026;
COMMIT;
""", a=a, student=student_priced, enrol=enrol_priced)

def ledger_state():
    return json.loads(sql("""
SELECT jsonb_build_object('rows',count(*),'total',coalesce(sum(valor_total),0),
  'paid',count(*) FILTER (WHERE status='pago'))
FROM public.financeiro_lancamentos
WHERE escola_id=:'a'::uuid AND aluno_id=:'student'::uuid AND origem='mensalidade'
 AND tipo='debito' AND mes_referencia=12 AND ano_referencia=2026;
""", a=a, student=student_priced))

def settled():
    return json.loads(sql("""
SELECT jsonb_build_object('count',count(*),'amount',coalesce(sum(valor_pago),0))
FROM public.pagamentos WHERE mensalidade_id=:'title'::uuid AND status='settled';
""", title=title))

ledger_before = ledger_state()
assert ledger_before == {"rows":1,"total":100,"paid":1} and settled() == {"count":0,"amount":0}
payment_args = {"p_mensalidade_id":title,"p_metodo_pagamento":"cash","p_valor_pago":100}
code, result = rpc(token_b,"registrar_pagamento",payment_args)
assert code in (400,401,403) or (code == 200 and isinstance(result,dict) and result.get("ok") is False), "foreign payment accepted"
assert settled() == {"count":0,"amount":0} and ledger_state() == ledger_before and fees(student_priced) == generated
r = ok(rpc(token_a,"registrar_pagamento",payment_args),"authorized paid-ledger trap")
assert r.get("ok") is True, "already-paid ledger blocked legitimate outstanding title"
paid = [row for row in fees(student_priced) if row["id"] == title]
assert len(paid) == 1 and paid[0]["status"] == "pago" and paid[0]["paid"] == 100
assert settled() == {"count":1,"amount":100}, "authoritative settled payment missing or duplicated"
assert ledger_state() == ledger_before, "paid ledger duplicated or value changed"
code, result = rpc(token_a,"registrar_pagamento",payment_args)
assert code == 200 and result.get("ok") is False, "settled title accepted duplicate payment"
assert settled() == {"count":1,"amount":100} and ledger_state() == ledger_before
print("PASS: real HTTP unpriced and priced generation, cross-school denial, paid-ledger trap and payment conservation")
