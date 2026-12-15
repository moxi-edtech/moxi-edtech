"""Real PostgreSQL transaction, advisory lock, ACL and installed recipient body.
Readiness and identity/session fixture are deliberately synthetic. No hosted connection.
"""
import os
import subprocess
import time
assert os.environ.get("PGHOST") in ("127.0.0.1","localhost")
assert os.environ.get("PGDATABASE")=="assist_assignment_fixture"
assert os.environ.get("PGUSER")=="postgres"
assert not os.environ.get("PGHOSTADDR") and not os.environ.get("PGSERVICE")
args=["psql","-X","-qAt","-v","ON_ERROR_STOP=1"]
school="20000000-0000-4000-8000-000000000001"
year="30000000-0000-4000-8000-000000000001"
actor="10000000-0000-4000-8000-000000000001"
recipient="10000000-0000-4000-8000-000000000002"
def sql(query,app="assist-assign-monitor"):
    return subprocess.run(args,input=query,text=True,capture_output=True,check=True,timeout=30,
        env={**os.environ,"PGAPPNAME":app}).stdout.strip()
def claims(user=actor,scope=school,live="true"):
    return f"SET LOCAL ROLE authenticated; SELECT set_config('request.jwt.claim.sub','{user}',true); SELECT set_config('assist.school','{scope}',true); SELECT set_config('assist.live','{live}',true);\n"
def call(code="FINANCE_PRICING_MISSING",s=school,y=year):
    return f"SELECT public.assign_school_assist_finding('{s}','{y}','{code}');"
def run(code="FINANCE_PRICING_MISSING",user=actor,scope=school,live="true"):
    return sql("BEGIN;\n"+claims(user,scope,live)+call(code)+"\nCOMMIT;")
def denied(query,reason,setup=None):
    p=subprocess.run(args,input="BEGIN;\n"+(setup or claims())+query+"\nCOMMIT;",
        text=True,capture_output=True,timeout=20)
    assert p.returncode!=0 and reason in p.stderr,p.stderr
def launch(name,query):
    p=subprocess.Popen(args,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,
        text=True,env={**os.environ,"PGAPPNAME":name})
    p.stdin.write(query);p.stdin.close();p.stdin=None
    return p
assert sql("SELECT current_database()")=="assist_assignment_fixture"
first=launch("assist-assign-a","BEGIN;\n"+claims()+call()+"\nSELECT pg_sleep(5);\nCOMMIT;")
second=None
try:
    deadline=time.monotonic()+4
    while time.monotonic()<deadline:
        if sql("SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE application_name='assist-assign-a' AND wait_event='PgSleep')")=="t":break
        time.sleep(.1)
    else:raise AssertionError("First assignment did not reach lock hold")
    second=launch("assist-assign-b","BEGIN;\n"+claims()+call()+"\nCOMMIT;")
    deadline=time.monotonic()+3
    while time.monotonic()<deadline:
        if sql("SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE application_name='assist-assign-b' AND wait_event_type='Lock')")=="t":break
        time.sleep(.1)
    else:raise AssertionError("Concurrent writer did not wait")
    for p,expected in [(first,'"notified": 1'),(second,'"notified": 0')]:
        out,err=p.communicate(timeout=20)
        assert p.returncode==0 and expected in out,(out,err)
finally:
    for p in (first,second):
        if p is not None and p.poll() is None:p.kill();p.communicate()
assert sql("SELECT count(*) FROM public.eventos")=="1"
assert sql("SELECT count(*) FROM public.notificacoes")=="1"
assert sql("SELECT destinatario_id FROM public.notificacoes")==recipient
# Recipient can archive but cannot change grouping or event identity.
sql("BEGIN;"+claims(recipient)+"UPDATE public.notificacoes SET arquivada=true; COMMIT;")
assert '"notified": 0' in run()
denied("UPDATE public.notificacoes SET agrupamento_chave='forged';","ASSIST_NOTIFICATION_IMMUTABLE",claims(recipient))
denied(f"INSERT INTO public.eventos(escola_id,tipo,payload,entidade_tipo) VALUES('{school}','assist.pendencia.atribuida','{{}}','assist_pendencia');","row-level security")
denied(call("FINANCE_START_PENDING"),"ASSIST_ASSIGNMENT_NOT_PENDING")
denied(call("INVALID_CODE"),"ASSIST_ASSIGNMENT_UNSUPPORTED")
denied(call(s="20000000-0000-4000-8000-000000000002"),"ASSIST_ASSIGNMENT_FORBIDDEN")
denied(call(), "ASSIST_ASSIGNMENT_FORBIDDEN", claims("10000000-0000-4000-8000-000000000006"))
denied(call(), "ASSIST_ASSIGNMENT_FORBIDDEN", claims("10000000-0000-4000-8000-000000000007"))
denied(call(), "ASSIST_ASSIGNMENT_FORBIDDEN", claims(live="false"))
sql("INSERT INTO klasse_identity.membership_state SELECT id,'active',true FROM public.escola_users WHERE user_id='"+actor+"';")
denied(call(),"ASSIST_ASSIGNMENT_FORBIDDEN")
sql("DELETE FROM klasse_identity.membership_state WHERE membership_id IN (SELECT id FROM public.escola_users WHERE user_id='"+actor+"');")
# Force failure after event INSERT: no orphan event survives rollback.
sql("ALTER TABLE public.notificacoes ADD CONSTRAINT fixture_fail_notification CHECK (modal_id IS DISTINCT FROM 'assist:FINANCE_IBAN_MISSING');")
denied(call("FINANCE_IBAN_MISSING"),"fixture_fail_notification")
assert sql("SELECT count(*) FROM public.eventos")=="1"
assert sql("SELECT count(*) FROM public.notificacoes")=="1"
sql("ALTER TABLE public.notificacoes DROP CONSTRAINT fixture_fail_notification;")
assert '"notified": 1' in run("FINANCE_IBAN_MISSING")
assert sql("SELECT count(*) FROM public.eventos")=="2"
assert sql("SELECT count(*) FROM public.notificacoes")=="2"
assert sql("SELECT has_function_privilege('anon','public.assign_school_assist_finding(uuid,uuid,text)','EXECUTE') OR has_function_privilege('service_role','public.assign_school_assist_finding(uuid,uuid,text)','EXECUTE') OR has_table_privilege('authenticated','public.eventos','TRUNCATE')")=="f"
print("PASS: atomic event+notifications, 2 sessions, recipient exclusion, stale finding, tenant and identity guards, immutable dedupe, rollback")
