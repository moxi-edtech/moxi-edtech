"""Independent PG17 transactions, disposable fixture only; no hosted credentials or migration replay.
The exact candidate settlement and approval functions and catalog allocator run against
the existing synthetic finance contract. Gateway traffic and complete hosted RLS are not simulated.
"""
import json, os, pathlib, re, subprocess, time

root = pathlib.Path(__file__).resolve().parents[3]
assert os.environ.get("PGDATABASE") == "klasse_finance_test"
assert os.environ.get("PGHOST", "").startswith(("/private/tmp/klasse-finance-convergence.", "/tmp/klasse-finance-convergence.")) or (os.environ.get("CI") == "true" and os.environ.get("PGHOST") == "127.0.0.1")
assert os.environ.get("PGPORT") == "55449"
psql = ["psql", "-XAtq", "-v", "ON_ERROR_STOP=1"]
def run(q, ok=True):
    p = subprocess.run(psql, input=q, capture_output=True, text=True, timeout=25)
    if ok:
        assert p.returncode == 0, p.stderr
    return p
def sql(q):
    return run(q).stdout.strip()
def file(path):
    subprocess.run(psql + ["-f", str(root / path)], check=True, capture_output=True, text=True)
assert sql("SELECT current_setting('server_version_num')::int BETWEEN 170000 AND 179999") == "t"
assert sql("SELECT to_regclass('public.pagamentos') IS NULL") == "t", "Empty fixture required"
file("supabase/ops/tests/finance_validator_targeted_bootstrap.sql")
file("supabase/ops/tests/finance_validator_production_contract.sql")
sql("""
CREATE ROLE anon NOLOGIN;
CREATE ROLE service_role NOLOGIN;
CREATE SCHEMA klasse_private;
CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'role','') $$;
CREATE FUNCTION public.is_super_admin() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE FUNCTION klasse_private.finance_radar_view_allowed(s uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT public.current_tenant_escola_id()=s AND public.user_has_role_in_school(s,ARRAY['secretaria','financeiro','admin_financeiro']) $$;
-- Gateway absent in the manual-receiving fixture. It cannot authorise anything.
CREATE TABLE public.finance_payment_intents(id uuid,escola_id uuid,dedupe_key text,mensalidade_id uuid,external_ref text,amount numeric,status text);
CREATE FUNCTION klasse_private.finance_gateway_evidence_allowed(uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE TABLE public.conciliacao_uploads(id uuid,escola_id uuid,uploaded_by uuid);
CREATE TABLE public.financeiro_transacoes_importadas(id uuid,import_id uuid,escola_id uuid,status text,tipo text,valor numeric,referencia text);
ALTER TABLE public.pagamentos ADD COLUMN idempotency_key text, ADD COLUMN reference text, ADD COLUMN gateway_ref text, ADD COLUMN evidence_url text;
ALTER TABLE public.mensalidades ADD COLUMN data_vencimento date DEFAULT CURRENT_DATE, ADD COLUMN created_at timestamptz DEFAULT now();
ALTER TABLE public.pagamento_intents ADD COLUMN created_by uuid;
ALTER TABLE public.servico_pedidos ADD COLUMN aluno_id uuid;
""")
file("supabase/ops/tests/finance_convergence_order_snapshot.sql")
candidate = (root / "supabase/ops/candidates/finance_writer_convergence.sql").read_text()
for name, tag in [("klasse_private.financeiro_settle_pagamento_core", "function"), ("public.financeiro_settle_pagamento", "settle"), ("public.validar_pagamento", "function")]:
    m = re.search(r"CREATE OR REPLACE FUNCTION " + re.escape(name) + r"\([^\n]*\n[\s\S]*?\$" + tag + r"\$;", candidate)
    assert m, name
    sql(m.group(0))
sql("REVOKE ALL ON FUNCTION klasse_private.financeiro_settle_pagamento_core(uuid,uuid,jsonb,uuid) FROM PUBLIC,anon,authenticated,service_role")
school = "00000000-0000-4000-8000-000000000a11"
operator = "00000000-0000-4000-8000-000000000a14"
reviewer = "00000000-0000-4000-8000-000000000a41"
student = "00000000-0000-4000-8000-000000000a42"
month = "00000000-0000-4000-8000-000000000a43"
p1 = "00000000-0000-4000-8000-000000000a44"
p2 = "00000000-0000-4000-8000-000000000a45"
month2 = "00000000-0000-4000-8000-000000000a46"
p3 = "00000000-0000-4000-8000-000000000a47"
p4 = "00000000-0000-4000-8000-000000000a48"
sql(f"""
INSERT INTO public.escola_users VALUES ('{school}','{reviewer}','financeiro');
INSERT INTO public.mensalidades(id,escola_id,aluno_id,valor,valor_previsto,ano_referencia,mes_referencia,data_vencimento) VALUES ('{month}','{school}','{student}',100,100,2026,9,'2026-09-05'), ('{month2}','{school}','{student}',200,200,2026,10,'2026-10-05');
INSERT INTO public.pagamentos(id,escola_id,aluno_id,mensalidade_id,valor_pago,created_by,metodo,reference) VALUES
('{p1}','{school}','{student}','{month}',100,'{operator}','tpa','ref-1'),
('{p2}','{school}','{student}','{month}',100,'{operator}','tpa','ref-2'),
('{p3}','{school}','{student}','{month2}',200,'{operator}','tpa','ref-3'),
('{p4}','{school}','{student}','{month2}',200,'{operator}','tpa','ref-4');
""")
def actor(uid):
    claims = json.dumps({"sub":uid,"role":"authenticated","escola_id":school})
    return f"SET request.jwt.claim.sub='{uid}'; SET request.jwt.claims='{claims}'; SET ROLE authenticated;"
def approve(pid):
    return f"SELECT public.validar_pagamento('{pid}',true,NULL);"
denied = run(actor(operator) + approve(p1), False)
assert denied.returncode != 0 and "self_approval_not_allowed" in denied.stderr, denied.stderr
print("PASS same actor cannot approve pending payment", flush=True)

def race(first, second, expect_idempotent):
    h = subprocess.Popen(psql, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, bufsize=1)
    contender = None
    try:
        h.stdin.write("BEGIN; " + actor(reviewer) + approve(first) + "\n\\echo HOLDER_READY\n")
        h.stdin.flush()
        while True:
            line = h.stdout.readline()
            assert line, h.stderr.read()
            if line.strip() == "HOLDER_READY":
                break
        contender = subprocess.Popen(psql + ["-c", actor(reviewer) + approve(second)], env=dict(os.environ, PGAPPNAME="finance-convergence-contender"), stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        for _ in range(150):
            if sql("SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE application_name='finance-convergence-contender' AND wait_event_type='Lock' AND wait_event='advisory')") == "t":
                break
            assert contender.poll() is None, "contender did not wait for student lock"
            time.sleep(.05)
        else:
            raise AssertionError("no actual lock wait observed")
        h.stdin.write("COMMIT;\n\\q\n")
        h.stdin.flush()
        h.wait(timeout=10)
        assert h.returncode == 0, h.stderr.read()
        out, err = contender.communicate(timeout=10)
        if expect_idempotent:
            assert contender.returncode == 0 and json.loads(out)["idempotent"] is True, (out,err)
        else:
            assert contender.returncode != 0 and "saldo por liquidar" in err, (out,err)
    finally:
        for proc in (contender,h):
            if proc is not None and proc.poll() is None:
                proc.kill()
                proc.communicate(timeout=5)

race(p1,p1,True)
assert sql(f"SELECT valor_pago_total=100 AND (SELECT count(*) FROM public.financeiro_pagamento_alocacoes WHERE mensalidade_id='{month}' AND natureza='aplicacao')=1 FROM public.mensalidades WHERE id='{month}'") == "t"
print("PASS real concurrent retry: observed advisory wait; exactly one allocation", flush=True)
race(p3,p4,False)
assert sql(f"SELECT valor_pago_total=200 AND (SELECT count(*) FROM public.financeiro_pagamento_alocacoes WHERE mensalidade_id='{month2}' AND natureza='aplicacao')=1 AND (SELECT status FROM public.pagamentos WHERE id='{p4}')='pending' FROM public.mensalidades WHERE id='{month2}'") == "t"
print("PASS two competing payments: observed advisory wait; second rolled back; no duplicate balance", flush=True)
