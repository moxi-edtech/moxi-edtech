"""Real concurrent calls to the exact patched canonical writer on disposable PG17.
The fixture stubs identity/session membership only; actual installed SQL, locks,
classification and reconciliation run unchanged. Hosted identity import is
validated separately with the real schema and rollback.
"""
import os
import subprocess
import time

assert os.environ.get("PGHOST") in ("127.0.0.1", "localhost")
assert os.environ.get("PGDATABASE") == "assist_domain_fixture"
assert os.environ.get("PGUSER") == "postgres"
assert not os.environ.get("PGHOSTADDR") and not os.environ.get("PGSERVICE")
args = ["psql", "-X", "-qAt", "-v", "ON_ERROR_STOP=1"]
def sql(query, app="assist-monitor"):
    p=subprocess.run(args,input=query,text=True,capture_output=True,check=True,
                     timeout=30,env={**os.environ,"PGAPPNAME":app})
    return p.stdout.strip()
assert sql("SELECT current_database()")=="assist_domain_fixture"
actor="""SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',true);
SELECT set_config('assist.school','20000000-0000-4000-8000-000000000001',true);
SELECT set_config('assist.live','true',true);
"""
call="""SELECT * FROM public.execute_student_staging('a0000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','b0000000-0000-4000-8000-000000000001','reconcile_finance',NULL);"""
def launch(app, query):
    p=subprocess.Popen(args,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True,env={**os.environ,"PGAPPNAME":app})
    p.stdin.write(query);p.stdin.close();p.stdin=None
    return p
first=launch("assist-reconcile-a","BEGIN;\n"+actor+call+"\nSELECT pg_sleep(5);\nCOMMIT;\n")
second=None
try:
    deadline=time.monotonic()+4
    while time.monotonic()<deadline:
        if sql("SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE application_name='assist-reconcile-a' AND wait_event='PgSleep')")=="t":
            break
        time.sleep(.1)
    else: raise AssertionError("First writer did not retain the batch lock")
    second=launch("assist-reconcile-b","BEGIN;\n"+actor+call+"\nCOMMIT;\n")
    deadline=time.monotonic()+3
    while time.monotonic()<deadline:
        if sql("SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE application_name='assist-reconcile-b' AND wait_event_type='Lock')")=="t":
            break
        time.sleep(.1)
    else: raise AssertionError("Second writer did not wait for the locked batch")
    for proc in (first,second):
        out,err=proc.communicate(timeout=20)
        assert proc.returncode==0,(out,err)
        assert "t|1|0|0|0" in out,out
finally:
    for proc in (first,second):
        if proc is not None and proc.poll() is None:proc.kill();proc.communicate()
assert sql("SELECT count(*) FROM public.import_financeiro_pendencias WHERE NOT resolvido")=="1"
assert sql("SELECT finance_report->>'pending' FROM public.import_migrations")=="1"
# Force an error after the old row is closed but before its replacement can be
# written. A failed transaction must preserve both the finding and marker.
version=sql("SELECT finance_report->>'version' FROM public.import_migrations")
sql("UPDATE public.matriculas SET ativo=false,status='pendente'; ALTER TABLE public.import_financeiro_pendencias ADD CONSTRAINT fixture_fail_insert CHECK (resolvido IS TRUE) NOT VALID;")
failed=subprocess.run(args,input="BEGIN;\n"+actor+call+"\nCOMMIT;\n",text=True,capture_output=True,timeout=20)
assert failed.returncode!=0 and "fixture_fail_insert" in failed.stderr,failed.stderr
assert sql("SELECT count(*) FROM public.import_financeiro_pendencias WHERE NOT resolvido AND detalhes->>'codigo'='pricing_ausente'")=="1"
assert sql("SELECT finance_report->>'version' FROM public.import_migrations")==version
sql("ALTER TABLE public.import_financeiro_pendencias DROP CONSTRAINT fixture_fail_insert; UPDATE public.matriculas SET ativo=true,status='ativo'; UPDATE public.financeiro_tabelas SET propina_zero_confirmada=true;")
for _ in range(2):sql("BEGIN;\n"+actor+call+"\nCOMMIT;")
assert sql("SELECT count(*) FROM public.import_financeiro_pendencias WHERE resolvido AND resolved_by='10000000-0000-4000-8000-000000000001'")=="1"
assert sql("SELECT count(*) FROM public.import_financeiro_pendencias")=="1"
assert sql("SELECT finance_report->>'pending' FROM public.import_migrations")=="0"
assert sql("SELECT has_table_privilege('authenticated','public.import_financeiro_pendencias','INSERT') OR has_column_privilege('authenticated','public.import_migrations','finance_report','UPDATE')")=="f"
print("PASS: concurrent canonical writer, lock wait, no duplicates, failed replacement rollback, resolution audit and ACL")

# Prospective exact scope outranks inherited course price; no write is made.
preview=sql("BEGIN;\n"+actor+"SELECT public.get_school_new_price_rule_impact('20000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001','50000000-0000-4000-8000-000000000001');\nROLLBACK;")
assert '"covered_pairs": 1' in preview and '"active_enrollments": 1' in preview,preview
# Historical adoption never reimports and rejects missing provenance.
sql("UPDATE public.import_migrations SET finance_report=NULL; UPDATE public.matriculas SET import_id=NULL;")
adopt=call.replace("'reconcile_finance'","'adopt_finance'")
failed=subprocess.run(args,input="BEGIN;\n"+actor+adopt+"\nCOMMIT;",text=True,capture_output=True,timeout=20)
assert failed.returncode!=0 and "HISTORIC_IMPORT_PROVENANCE_UNAVAILABLE" in failed.stderr,failed.stderr
assert sql("SELECT finance_report IS NULL FROM public.import_migrations")=="t"
sql("UPDATE public.matriculas SET import_id='a0000000-0000-4000-8000-000000000001';")
for _ in range(2):sql("BEGIN;\n"+actor+adopt+"\nCOMMIT;")
assert sql("SELECT count(*) FROM public.alunos")=="1"
assert sql("SELECT count(*) FROM public.import_financeiro_pendencias")=="1"
assert sql("SELECT finance_report->>'pending' FROM public.import_migrations")=="0"
print("PASS: prospective impact and explicit historic adoption with provenance")
