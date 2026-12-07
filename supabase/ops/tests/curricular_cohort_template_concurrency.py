"""PG17 only: run after curricular_cohort_template_integration_v1.sql.
Loads the exact existing cohort enrollment guard from the candidate. The
low-level publisher and authenticated identity remain synthetic fixtures.
"""
import os
import re
import subprocess
import time
from pathlib import Path

base = ["psql", "-X", "-Atq", "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=verbose"]
if os.getenv("PGURL"):
    base.append(os.environ["PGURL"])

def query(sql, app="cohort_observer", check=True):
    return subprocess.run(base, input=sql, env={**os.environ, "PGAPPNAME": app},
                          text=True, capture_output=True, check=check, timeout=15)

def session(app):
    return subprocess.Popen(base, env={**os.environ, "PGAPPNAME": app},
                            stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                            stderr=subprocess.PIPE, text=True, bufsize=1)

def send(p, sql):
    p.stdin.write(sql + "\n")
    p.stdin.flush()

def ready(p):
    while True:
        line = p.stdout.readline()
        if not line:
            raise RuntimeError(p.stderr.read())
        if line.strip() == "READY":
            return

def finish(p, command="COMMIT;"):
    send(p, command + "\n\\q")
    p.stdin.close()
    assert p.wait(timeout=10) == 0, p.stderr.read()

def cleanup(*ps):
    for p in ps:
        if p.poll() is None:
            p.kill()
            p.wait()

def assert_waiting(p, name):
    deadline = time.monotonic() + 5
    while time.monotonic() < deadline:
        if query(f"SELECT count(*) FROM pg_stat_activity WHERE application_name='{name}' AND wait_event_type='Lock';").stdout.strip() == "1":
            return
        if p.poll() is not None:
            raise RuntimeError(p.stderr.read())
        time.sleep(.05)
    raise AssertionError("Publication did not wait on the enrollment transaction")

# Never run this harness against a non-fixture database.
assert query("SELECT count(*) FROM public.curriculum_presets WHERE id='fixture_cohort' AND name='Synthetic model';").stdout.strip() == "1"
src = (Path(__file__).resolve().parents[2] / "migration_candidates" / "curricular_cohort_enrollment_v1.sql").read_text()
m = re.search(r"CREATE OR REPLACE FUNCTION public\.klasse_guard_matricula_turma_context_v1\(\)[\s\S]*?\$guard\$;", src)
assert m is not None
query("""
CREATE TABLE public.alunos(id uuid PRIMARY KEY,escola_id uuid NOT NULL);
CREATE TABLE public.matriculas(id uuid PRIMARY KEY,escola_id uuid NOT NULL,aluno_id uuid NOT NULL,turma_id uuid,session_id uuid,ano_letivo integer,status text);
ALTER TABLE public.matriculas ENABLE ROW LEVEL SECURITY;
CREATE POLICY fixture_enrollment_tenant ON public.matriculas TO authenticated
USING(escola_id=public.current_tenant_escola_id())
WITH CHECK(escola_id=public.current_tenant_escola_id());
GRANT SELECT,INSERT ON public.matriculas TO authenticated;
INSERT INTO public.alunos VALUES(aid(820),aid(1)),(aid(821),aid(1));
""" + m.group(0) + """
CREATE TRIGGER trg_klasse_guard_matricula_turma_context BEFORE INSERT OR UPDATE
ON public.matriculas FOR EACH ROW EXECUTE FUNCTION public.klasse_guard_matricula_turma_context_v1();
""")
ids = query("""SELECT c.id,cl.id,t.id FROM public.cursos c
JOIN public.classes cl ON cl.curso_id=c.id
JOIN public.turmas t ON t.curso_id=c.id AND t.classe_id=cl.id
WHERE c.curriculum_key='fixture_cohort' AND c.escola_id=aid(1)
ORDER BY t.nome LIMIT 1;""").stdout.strip().split("|")
assert len(ids) == 3 and all(re.fullmatch(r"[0-9a-f-]{36}", v) for v in ids)
c, cl, t = ids
actor = "SELECT set_config('app.school',aid(1)::text,true),set_config('app.uid',aid(1000)::text,true); SET LOCAL ROLE authenticated;"
draft = f"SELECT public.curriculo_ensure_editable_class(aid(1),'{c}','{cl}',aid(10));"
publish = f"""DO $$ DECLARE p record; BEGIN
SELECT * INTO p FROM public.curriculo_publish_atomic_v2(aid(1),'{c}',aid(10),3,false,'{cl}');
IF p.ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'publication failed: %',p; END IF;
END $$;"""
enroll = lambda n: f"INSERT INTO public.matriculas(id,escola_id,aluno_id,turma_id,status) VALUES(aid({n}),aid(1),aid({820 if n==830 else 821}),'{t}','ativo');"
query("BEGIN;" + actor + draft + "COMMIT;")

# Publication holds turma lock: enrollment must fail closed, then work on retry
# after the entire publication transaction has rolled back.
a = session("cohort_publish_holds_turma")
try:
    send(a, "BEGIN;" + actor + publish + "SELECT 'READY';")
    ready(a)
    blocked = query("BEGIN;" + actor + enroll(830) + "COMMIT;", check=False)
    assert blocked.returncode != 0 and "55P03" in blocked.stderr, blocked.stderr
    finish(a, "ROLLBACK;")
finally:
    cleanup(a)
assert query(f"SELECT version FROM public.curso_curriculos WHERE curso_id='{c}' AND status='published';").stdout.strip() == "2"
assert query("SELECT count(*) FROM public.matriculas;").stdout.strip() == "0"
query("BEGIN;" + actor + enroll(830) + "COMMIT;")
print("COHORT_PUBLICATION_LOCK_REJECTS_ENROLLMENT_ROLLBACK_RETRY_PASSED")

# Enrollment holds the turma share lock first: publication waits, then
# materializes the same effective identities without invalidating enrollment.
a = session("cohort_enrollment_holds_turma")
b = session("cohort_publish_waiting")
try:
    send(a, "BEGIN;" + actor + enroll(831) + "SELECT 'READY';")
    ready(a)
    send(b, "BEGIN;" + actor + publish + "COMMIT;\n\\q")
    assert_waiting(b, "cohort_publish_waiting")
    finish(a)
    b.stdin.close()
    assert b.wait(timeout=15) == 0, b.stderr.read()
finally:
    cleanup(a,b)
assert query("SELECT count(*) FROM public.matriculas;").stdout.strip() == "2"
assert query(f"SELECT version FROM public.curso_curriculos WHERE curso_id='{c}' AND status='published';").stdout.strip() == "3"
check = query(f"""SELECT count(*) FROM public.turma_disciplinas td
JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id
JOIN public.turmas t ON t.id=td.turma_id
WHERE t.curso_id='{c}' AND cm.grupo_opcao_turma IS NOT NULL
AND cm.disciplina_id::text IS DISTINCT FROM t.opcoes_curriculares_turma->>cm.grupo_opcao_turma;""").stdout.strip()
assert check == "0", check
print("COHORT_ENROLLMENT_WINS_PUBLICATION_WAITS_AND_PRESERVES_OFFERS_PASSED")
