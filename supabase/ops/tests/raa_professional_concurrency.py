"""Run only against a fresh, disposable PG17 instance with the synthetic fixture.
PGURL is supplied by the caller; never point this fixture at a shared database.
"""
import os
import subprocess
import time
from pathlib import Path

PSQL = os.environ.get("PSQL", "psql")
PGURL = os.environ["PGURL"]
HERE = Path(__file__).resolve().parent
BASE = "00000000-0000-4000-8000-000000000"
E, U, T, M, P, TD, LEGACY, NEW = (BASE + x for x in ("010","011","052","085","053","081","080","087"))
AUTH = f"SELECT set_config('fixture.school','{E}',false),set_config('fixture.actor','{U}',false);"
def run(sql, app="raa-check", check=True):
    return subprocess.run([PSQL,PGURL,"-X","-At","-v","ON_ERROR_STOP=1","-c",sql],env={**os.environ,"PGAPPNAME":app},text=True,capture_output=True,check=check)
def start(sql, app):
    return subprocess.Popen([PSQL,PGURL,"-X","-At","-v","ON_ERROR_STOP=1","-c",sql],env={**os.environ,"PGAPPNAME":app},text=True,stdout=subprocess.PIPE,stderr=subprocess.PIPE)
def wait_for(app, event, timeout=8):
    deadline=time.monotonic()+timeout
    while time.monotonic()<deadline:
        if run(f"SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE application_name='{app}' AND wait_event_type='{event}')").stdout.strip()=="t":
            return
        time.sleep(.1)
    raise AssertionError(f"{app} did not enter {event}")
def finish(proc, expected=None):
    out,err=proc.communicate(timeout=15)
    if expected:
        assert proc.returncode!=0 and expected in err,(out,err)
    else:
        assert proc.returncode==0,(out,err)
    return out

def prep(td):
    return f"SELECT public.raa_prepare_stage_v1('{E}','{M}','{td}','{P}')"
def grade(td, code="RELATORIO"):
    return f"""SELECT public.lancar_notas_batch('{E}','{T}','{BASE}061','{td}',1,'{code}',jsonb_build_array(jsonb_build_object('aluno_id','{BASE}086','matricula_id','{M}','valor',8,'expected',NULL)),false)"""

# Refuse an existing application database before running any DDL.
assert run("SELECT to_regclass('public.escolas') IS NULL AND to_regclass('public.avaliacoes') IS NULL").stdout.strip()=="t", "disposable empty database required"
# The fixture deliberately commits only in this fresh test database.
subprocess.run([PSQL,PGURL,"-X","-v","ON_ERROR_STOP=1","-v","raa_disposable_concurrency=1","-f",str(HERE/"raa_professional_model_execution_v1.sql")],check=True,stdout=subprocess.DEVNULL)
run(AUTH+f"INSERT INTO public.turma_disciplinas(id,escola_id,turma_id,curso_matriz_id,periodos_ativos) VALUES('{NEW}','{E}','{T}','{BASE}071',ARRAY[1]);")
# Real transactions: first prepares and holds locks; retry and batch wait.
procs=[]
try:
    first=start(AUTH+"BEGIN; SET LOCAL ROLE authenticated; "+prep(NEW)+"; SELECT pg_sleep(5); COMMIT;","raa-prep-holder")
    procs.append(first); wait_for("raa-prep-holder","Timeout")
    retry=start(AUTH+"BEGIN; SET LOCAL ROLE authenticated; "+prep(NEW)+"; COMMIT;","raa-prep-retry")
    procs.append(retry); wait_for("raa-prep-retry","Lock")
    batch=start(AUTH+"BEGIN; SET LOCAL ROLE authenticated; "+grade(NEW)+"; COMMIT;","raa-grade-waiter")
    procs.append(batch); wait_for("raa-grade-waiter","Lock")
    assert '"instrumentos_criados": 2' in finish(first)
    assert '"instrumentos_criados": 0' in finish(retry)
    assert '"inserted": 1' in finish(batch)
    assert run(f"SELECT count(*)||':'||sum(peso) FROM public.avaliacoes WHERE turma_disciplina_id='{NEW}'").stdout.strip()=="2:100"
    assert run(f"SELECT count(*) FROM public.notas n JOIN public.avaliacoes a ON a.id=n.avaliacao_id WHERE a.turma_disciplina_id='{NEW}' AND n.valor=8").stdout.strip()=="1"
    print("RAA_CONCURRENT_PREPARATION_AND_GRADE_PASSED")
    # Existing staged legacy import must wait on the same offering and fail,
    # while legacy preparation remains a no-op; no deletion or note occurs.
    holder=start(AUTH+"BEGIN; SET LOCAL ROLE authenticated; "+prep(LEGACY)+"; SELECT pg_sleep(4); COMMIT;","raa-legacy-holder")
    procs.append(holder); wait_for("raa-legacy-holder","Timeout")
    imp=start(AUTH+f"BEGIN; SET LOCAL ROLE authenticated; SELECT public.aplicar_virada_importacao('{BASE}099'); COMMIT;","raa-import-waiter")
    procs.append(imp); wait_for("raa-import-waiter","Lock")
    assert "RAA_STAGE_REVIEW_EXISTING_EVIDENCE" in finish(holder)
    finish(imp,"RAA_STAGE_IMPORT_NOT_SUPPORTED")
    assert run(f"SELECT status FROM public.virada_importacoes WHERE id='{BASE}099'").stdout.strip()=="APROVADO"
    assert run(f"SELECT count(*) FROM public.notas n JOIN public.avaliacoes a ON a.id=n.avaliacao_id WHERE a.turma_disciplina_id='{LEGACY}'").stdout.strip()=="0"
    print("RAA_CONCURRENT_LEGACY_IMPORT_BLOCKED_PASSED")
finally:
    for proc in procs:
        if proc.poll() is None:
            proc.kill()
            proc.communicate()
