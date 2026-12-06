"""Run against the disposable DB after matricula_curricular_selection_v1.sql only.
Uses libpq environment supplied by the local/CI test harness; no credentials here.
"""
import os
import subprocess
import time

def query(sql, app="curricular_observer", check=True):
    return subprocess.run(["psql", "-X", "-Atq", "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=verbose", "-c", sql],
                          env={**os.environ, "PGAPPNAME": app}, text=True, capture_output=True, check=check, timeout=10)

def session(app):
    return subprocess.Popen(["psql", "-X", "-Atq", "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=verbose"],
                            env={**os.environ, "PGAPPNAME": app}, stdin=subprocess.PIPE,
                            stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, bufsize=1)

def send(proc, sql):
    proc.stdin.write(sql + "\n")
    proc.stdin.flush()

def wait_ready(proc):
    while True:
        line = proc.stdout.readline()
        if not line:
            raise RuntimeError(proc.stderr.read())
        if line.strip() == "READY":
            return

def finish(proc, statement="COMMIT;"):
    send(proc, statement + "\n\\q")
    proc.stdin.close()
    assert proc.wait(timeout=10) == 0, proc.stderr.read()

actor = "SELECT set_config('request.test.actor',public.fid(1)::text,false);"
choice = lambda n: f"SELECT public.matricula_curricular_set_v1(public.fid(10),public.fid({n}),NULL,ARRAY[public.fid(72)]);"
publication = "INSERT INTO public.pautas_oficiais VALUES(public.fid(10),public.fid(40),public.fid(95),'PROCESSING');"
query("INSERT INTO public.matriculas VALUES(public.fid(23),public.fid(10),public.fid(40),public.fid(30),true,'ativo'),(public.fid(24),public.fid(10),public.fid(40),public.fid(30),true,'ativo');")
a=session("curricular_selection_lock")
try:
    send(a, "BEGIN;" + actor + choice(23) + "SELECT 'READY';")
    wait_ready(a)
    b=query(publication, check=False)
    assert b.returncode and "55P03" in b.stderr, b.stderr
    finish(a)
finally:
    if a.poll() is None:
        a.kill()
        a.wait()
print("CURRICULAR_SELECTION_WINS_PUBLICATION_LOCK_PASSED")

a=session("curricular_publication_lock")
b=session("curricular_selection_wait")
try:
    send(a, "BEGIN;" + publication + "SELECT 'READY';")
    wait_ready(a)
    send(b, actor + choice(24) + "\\q")
    deadline=time.monotonic()+5
    while time.monotonic()<deadline:
        if query("SELECT count(*) FROM pg_stat_activity WHERE application_name='curricular_selection_wait' AND wait_event_type='Lock';").stdout.strip()=="1":
            break
        if b.poll() is not None:
            raise RuntimeError(b.stderr.read())
        time.sleep(.05)
    else:
        raise AssertionError("Selection did not demonstrably wait on publication")
    finish(a)
    assert b.wait(timeout=10) != 0
    assert "CURRICULAR_EVIDENCE_EXISTS" in b.stderr.read()
    assert query("SELECT count(*) FROM internal.matricula_curricular_opcoes WHERE matricula_id=public.fid(24);").stdout.strip()=="0"
finally:
    for proc in (a,b):
        if proc.poll() is None:
            proc.kill()
            proc.wait()
print("CURRICULAR_PUBLICATION_WINS_SELECTION_LOCK_PASSED")
