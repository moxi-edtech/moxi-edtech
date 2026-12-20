"""Native PG17 fixture. Never apply these test-only activations to a shared database."""
import os
from pathlib import Path
import subprocess
import time
from urllib.parse import urlparse

URL = os.environ["PGURL"]
p = urlparse(URL)
assert p.hostname in {"localhost", "127.0.0.1"} and p.path == "/raa_pap_fixture", "local disposable database required"
BASE = "00000000-0000-4000-8000-000000000"
E, U1, U2, T, M, S, O, TD, MATRIX, DISC = [BASE+x for x in ("010","011","012","081","080","098","099","083","048","049")]
HERE = Path(__file__).resolve().parent
CMD = ["psql", URL, "-X", "-qAt", "-v", "ON_ERROR_STOP=1"]

def run(sql, app="raa-pap-check"):
    return subprocess.run(CMD+["-c",sql],check=True,text=True,capture_output=True,env={**os.environ,"PGAPPNAME":app}).stdout.strip()

def auth(actor):
    return f"SELECT set_config('fixture.school','{E}',false),set_config('fixture.actor','{actor}',false);"

def act(actor, value, hold=False):
    tail = " SELECT pg_sleep(4);" if hold else ""
    sql = auth(actor)+f""" BEGIN;
    SELECT internal.raa_publish_pap_act_v1('{E}','{M}','{S}','{O}','v1',repeat('b',64),'Acta PAP 001',
      (now() AT TIME ZONE 'Africa/Luanda')::date-2,'aprovado',{value});{tail} COMMIT;"""
    return subprocess.Popen(CMD+["-c",sql],env={**os.environ,"PGAPPNAME":"raa-pap-first" if hold else "raa-pap-retry"},
                            text=True,stdout=subprocess.PIPE,stderr=subprocess.PIPE)

def wait_event(app, event):
    for _ in range(80):
        if run(f"SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE application_name='{app}' AND wait_event_type='{event}')")=="t":
            return
        time.sleep(.075)
    raise AssertionError(f"{app}: no {event} wait")

assert run("SELECT to_regclass('public.matriculas') IS NULL AND to_regclass('auth.users') IS NULL")=="t", "fresh synthetic fixture required"
subprocess.run(CMD+["-f",str(HERE/"raa_professional_assessment_v1.sql")],check=True,stdout=subprocess.DEVNULL)
assert run("SELECT pg_get_functiondef('auth.uid()'::regprocedure) LIKE '%fixture.actor%'")=="t"
# The actual product uses the canonical writer. Here seed a synthetic saved
# curricular result and verify the reader distinguishes it from stage and PAP.
marker=run(auth(U1)+f"""
INSERT INTO public.turma_disciplinas VALUES ('{TD}','{E}','{T}','{MATRIX}','{DISC}');
INSERT INTO public.avaliacoes VALUES ('{BASE}084','{E}','{TD}',2026,20);
INSERT INTO public.notas VALUES ('{BASE}085','{E}','{BASE}084','{M}',15,false);
SELECT (count(*)=1)::text FROM jsonb_array_elements(
  internal.raa_professional_curricular_review_v1('{E}','{M}')->'componentes'
) x WHERE x->>'tipo'='projeto' AND x->>'estado'='registos_disponiveis' AND x->>'notas_registadas'='1';
""").splitlines()[-1]
assert marker=="true",marker
print("RAA_PROJECT_EVIDENCE_READBACK_PASSED")
run(f"""INSERT INTO public.escola_users VALUES ('{E}','{U2}','diretor');
ALTER TABLE public.exame_sessoes DROP CONSTRAINT raa_pap_activation_gate_v1;
ALTER TABLE public.exame_resultados DROP CONSTRAINT raa_pap_result_activation_gate_v1;""")
procs=[]
try:
    first=act(U1,15,True); procs.append(first)
    wait_event("raa-pap-first","Timeout")
    retry=act(U2,15); procs.append(retry)
    wait_event("raa-pap-retry","Lock")
    first_out,first_err=first.communicate(timeout=12)
    retry_out,retry_err=retry.communicate(timeout=12)
    assert first.returncode==0 and '"estado": "publicada"' in first_out,(first_out,first_err)
    assert retry.returncode==0 and '"reused": true' in retry_out,(retry_out,retry_err)
    assert run("SELECT count(*)||':'||min(nota) FROM public.exame_resultados WHERE alvo_pap")=="1:15"
    assert run(f"SELECT count(*) FROM public.notas WHERE id='{BASE}085' AND valor=15")=="1"
    print("RAA_PAP_CONCURRENT_RETRY_PASSED")
    changed=act(U2,16); procs.append(changed)
    out,err=changed.communicate(timeout=12)
    assert changed.returncode and "FORMAL_CORRECTION_REQUIRED" in err,(out,err)
    print("RAA_PAP_ALTERED_RETRY_REJECTED")
finally:
    for proc in procs:
        if proc.poll() is None:
            proc.kill()
            proc.communicate()
