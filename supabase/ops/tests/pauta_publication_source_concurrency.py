"""Disposable PG17 after pauta_publication_source_fence_v1.sql. No real data."""
import json
import os
import subprocess
import time

def sql(statement, app="pauta_observer", check=True):
    return subprocess.run(["psql","-X","-Atq","-v","ON_ERROR_STOP=1","-v","VERBOSITY=verbose","-c",statement],env={**os.environ,"PGAPPNAME":app},text=True,capture_output=True,timeout=15,check=check)

def session(app):
    return subprocess.Popen(["psql","-X","-Atq","-v","ON_ERROR_STOP=1","-v","VERBOSITY=verbose"],env={**os.environ,"PGAPPNAME":app},stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True,bufsize=1)

def send(proc, statement):
    proc.stdin.write(statement+"\n")
    proc.stdin.flush()

def ready(proc):
    while True:
        line=proc.stdout.readline()
        if not line:
            raise RuntimeError(proc.stderr.read())
        if line.strip()=="READY":
            return

school="20000000-0000-4000-8000-000000000001"
enrollment="60000000-0000-4000-8000-000000000001"
period="90000000-0000-4000-8000-000000000002"
actor="10000000-0000-4000-8000-000000000001"
key="a0000000-0000-4000-8000-000000000010"
auth=f"SET ROLE authenticated; SELECT set_config('request.jwt.claim.sub','{actor}',false);"
sql(f"INSERT INTO public.periodos_letivos VALUES('{period}','{school}','30000000-0000-4000-8000-000000000001','TRIMESTRE',2,'2026-05-01','2026-08-01');")
payload=json.dumps({"motivo":"Emissão oficial da pauta da turma","periodo_id":period,"tipo":"trimestral","reuse_existing":True})
claim=json.loads(sql(auth+f"SELECT public.balcao_resolver_academico('{school}','{enrollment}','preparar_publicacao','{payload}','{key}');").stdout.strip().splitlines()[-1])
path=claim["pdf_path"]
sql(f"INSERT INTO storage.objects VALUES('pautas_oficiais_fechadas','{path}','{{\"size\":1200,\"mimetype\":\"application/pdf\"}}');")
a=session("pauta_source_writer")
b=session("pauta_complete_wait")
try:
    send(a,"BEGIN; INSERT INTO public.notas VALUES(gen_random_uuid(),17); SELECT 'READY';")
    ready(a)
    send(b,auth+f"SELECT public.balcao_concluir_publicacao('{school}','{enrollment}','{key}','{claim['token']}',true);\n\\q")
    deadline=time.monotonic()+8
    while time.monotonic()<deadline:
        if sql("SELECT count(*) FROM pg_stat_activity WHERE application_name='pauta_complete_wait' AND wait_event_type='Lock';").stdout.strip()=="1":
            break
        if b.poll() is not None:
            raise RuntimeError(b.stderr.read())
        time.sleep(.05)
    else:
        raise AssertionError("Confirmation did not demonstrably wait on source mutation")
    send(a,"COMMIT;\n\\q")
    a.stdin.close()
    assert a.wait(timeout=15)==0,a.stderr.read()
    assert b.wait(timeout=15)!=0
    assert "PAUTA_SOURCE_CHANGED" in b.stderr.read()
    assert sql(f"SELECT status FROM public.pautas_oficiais WHERE id='{claim['id']}';").stdout.strip()=="PROCESSING"
finally:
    for proc in (a,b):
        if proc.poll() is None:
            proc.kill()
            proc.wait()
print("PAUTA_CONCURRENT_SOURCE_CHANGE_REJECTED")
# A new reservation is only possible after owner records failed attempt.
sql(auth+f"SELECT public.balcao_concluir_publicacao('{school}','{enrollment}','{key}','{claim['token']}',false);")
