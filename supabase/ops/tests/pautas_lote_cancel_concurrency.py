"""PG17 disposable fixture. Real concurrent DB transactions; auth claims are fixture stubs."""
import concurrent.futures
import os
import subprocess
import time
import uuid

def sql(q, app="batch_observer", check=True):
    return subprocess.run(["psql","-XAtq","-v","ON_ERROR_STOP=1","-c",q], env={**os.environ,"PGAPPNAME":app},
                          capture_output=True,text=True,check=check,timeout=20)
def value(q, app="batch_observer"):
    return sql(q,app).stdout.strip().splitlines()[-1]
def session(app):
    return subprocess.Popen(["psql","-XAtq","-v","ON_ERROR_STOP=1"],env={**os.environ,"PGAPPNAME":app},
                            stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True,bufsize=1)
def send(proc,q):
    proc.stdin.write(q+"\n"); proc.stdin.flush()
def ready(proc):
    while True:
        line=proc.stdout.readline()
        if not line: raise RuntimeError(proc.stderr.read())
        if line.strip()=="READY": return
def wait_lock(app):
    for _ in range(100):
        if value(f"SELECT count(*) FROM pg_stat_activity WHERE application_name='{app}' AND wait_event_type='Lock';")=="1": return
        time.sleep(.05)
    raise AssertionError("no actual competing lock observed")
def uid(): return str(uuid.uuid4())

assert value("SELECT current_setting('server_version_num')::int/10000")=="17"
a,b,t,actor=uid(),uid(),uid(),uid()
sql(f"INSERT INTO public.turmas VALUES('{t}','{a}')")
def fixture(cancelled=False):
    j=uid()
    sql(f"INSERT INTO public.pautas_lote_jobs(id,escola_id,tipo,cancel_requested_at) VALUES('{j}','{a}','trimestral',{'now()' if cancelled else 'NULL'}); INSERT INTO public.pautas_lote_itens(job_id,turma_id) VALUES('{j}','{t}')")
    return j
def auth(role="secretaria", school=a, live=True):
    return f"SET ROLE authenticated; SET fixture.actor='{actor}'; SET fixture.school='{school}'; SET fixture.role='{role}'; SET fixture.live='{str(live).lower()}';"
def claim(j, run):
    return f"SET ROLE service_role; SELECT public.pautas_lote_claim_item_v1('{j}','{a}','{t}','trimestral','{run}')->>'status';"
def cancel(j, role="secretaria"):
    return auth(role)+f"SELECT public.pautas_lote_cancel_v1('{j}','{a}',true)->>'status';"
def finalize(j):
    return f"SET ROLE service_role; SELECT public.pautas_lote_cancel_v1('{j}','{a}',false)->>'status';"
def finish(j, run):
    return f"SET ROLE service_role; SELECT public.pautas_lote_finish_item_v1('{j}','{a}','{t}','{run}',false,NULL,NULL,NULL,'failure');"
def race(first, second, expected, app):
    proc=session("batch_holder")
    try:
        send(proc,"BEGIN; "+first+" SELECT 'READY';"); ready(proc)
        with concurrent.futures.ThreadPoolExecutor(max_workers=1) as pool:
            pending=pool.submit(value,second,app)
            wait_lock(app)
            send(proc,"COMMIT;"); send(proc,"\\q")
            proc.stdin.close()
            assert proc.wait(timeout=15)==0,proc.stderr.read()
            assert pending.result(timeout=15)==expected
    finally:
        if proc.poll() is None: proc.kill(); proc.wait()

j=fixture()
race(claim(j,"run-a"),cancel(j),"CANCEL_REQUESTED","cancel_waiter")
assert value(claim(j,"run-b"))=="SKIPPED"
assert value(finish(j,"run-b"))=="f"
assert value(finish(j,"run-a"))=="t"
assert value(finish(j,"run-a"))=="f"
assert value(finalize(j))=="CANCELLED"
assert value(f"SELECT status||':'||processed||':'||failed_count FROM public.pautas_lote_jobs WHERE id='{j}'")=="FAILED:1:1"
assert value(cancel(j))=="CANCELLED"
print("PASS claim first, actual blocking cancellation, stale run rejected, atomic item accounting")

j=fixture()
race(cancel(j,"admin_financeiro"),claim(j,"late"),"SKIPPED","claim_waiter")
assert value(f"SELECT status FROM public.pautas_lote_itens WHERE job_id='{j}'")=="FAILED"
print("PASS cancel first, actual blocking claim, financial admin cancels idle batch")

j=fixture(True)
assert value(finalize(j))=="CANCELLED"
assert value(f"SELECT count(*) FROM public.audit_logs WHERE entity_id='{j}' AND action='DOCUMENT_BATCH_CANCELLED'")=="1"
j=fixture()
race(claim(j,"owner"),claim(j,"intruder"),"BUSY","claim_competitor")
assert value(finalize(j))=="NOT_REQUESTED"
assert value(claim(j,"owner"))=="CLAIMED"
assert sql(auth()+f"UPDATE public.pautas_lote_itens SET worker_claim_id='forged' WHERE job_id='{j}';",check=False).returncode!=0
assert sql(auth()+f"UPDATE public.pautas_lote_itens SET status='FAILED' WHERE job_id='{j}';",check=False).returncode!=0
assert value(cancel(j))=="CANCEL_REQUESTED"
assert sql(auth()+f"UPDATE public.pautas_lote_jobs SET cancel_requested_at=NULL WHERE id='{j}';",check=False).returncode!=0
assert sql("SET ROLE service_role; "+f"UPDATE public.pautas_lote_jobs SET status='SUCCESS' WHERE id='{j}';",check=False).returncode!=0
assert sql(auth("professor")+f"SELECT public.pautas_lote_cancel_v1('{j}','{a}',true);",check=False).returncode!=0
assert sql(auth("secretaria",b)+f"SELECT public.pautas_lote_cancel_v1('{j}','{a}',true);",check=False).returncode!=0
assert sql(auth(live=False)+f"SELECT public.pautas_lote_cancel_v1('{j}','{a}',true);",check=False).returncode!=0
assert sql(auth()+f"SELECT public.pautas_lote_claim_item_v1('{j}','{a}','{t}','trimestral','forged');",check=False).returncode!=0
print("PASS orphan queued recovery, two competing claims, live session, role and tenant negatives")
