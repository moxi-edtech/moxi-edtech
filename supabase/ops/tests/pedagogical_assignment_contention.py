"""Two independent sessions using the installed canonical writer in disposable PG17."""
import os
import subprocess

assert os.environ.get("PGDATABASE") == "setup_resolution_fixture", "disposable fixture only"
school = "a7000000-0000-4000-8000-000000000001"
turma = "a7000000-0000-4000-8000-000000000005"
matrix = "a7000000-0000-4000-8000-000000000014"
discipline = "a7000000-0000-4000-8000-000000000013"
teacher = "a7000000-0000-4000-8000-000000000024"
dp = "a7000000-0000-4000-8000-000000000020"
session = "a7000000-0000-4000-8000-000000000997"
psql = ["psql", "-XAtq", "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=verbose"]
auth = f"""SET ROLE authenticated;
SELECT set_config('fixture.actor','{dp}',false), set_config('fixture.tenant','{school}',false),
       set_config('fixture.live','true',false), set_config('fixture.role','diretor_pedagogico',false),
       set_config('request.jwt.claim.sub','{dp}',false),
       set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub','{dp}','session_id','{session}')::text,false);"""

def sql(cmd):
    return subprocess.run(psql, input=cmd, text=True, capture_output=True, timeout=10)

def ok(cmd):
    result = sql(cmd)
    assert result.returncode == 0, result.stderr
    return result.stdout.strip().splitlines()[-1]

def rejected(cmd, message):
    result = sql(cmd)
    assert result.returncode != 0 and ("PT409: " + message) in result.stderr, result.stderr

def assign(prof=teacher):
    return auth + f"""
SELECT mode FROM public.assign_professor_turma_disciplina_atomic('{school}','{turma}','{matrix}','{prof}',NULL,NULL);
"""

if os.environ.get("ORLANDO_LEGACY")=="1":
    # Disposable baseline: match the verified production grants. The candidate
    # must preserve them and never grant execution to anon or PUBLIC.
    ok("""REVOKE EXECUTE ON FUNCTION public.assign_professor_turma_disciplina_atomic(uuid,uuid,uuid,uuid,jsonb,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.assign_professor_turma_disciplina_atomic(uuid,uuid,uuid,uuid,jsonb,jsonb) TO authenticated,service_role;
SELECT 'acl-ready';""")

acl = """SELECT concat_ws(',',has_function_privilege('anon',fn,'EXECUTE')::text,
  has_function_privilege('authenticated',fn,'EXECUTE')::text,has_function_privilege('service_role',fn,'EXECUTE')::text)
  FROM (SELECT 'public.assign_professor_turma_disciplina_atomic(uuid,uuid,uuid,uuid,jsonb,jsonb)'::regprocedure AS fn) q;"""
assert ok(acl) == "false,true,true"

ok(f"""
UPDATE klasse_presence_private.institutional_staff_rollout SET enabled=true,pedagogical_assignments_enabled=true,pedagogical_assignment_changes_enabled=true,pedagogical_timetables_enabled=true,pedagogical_timetable_sync_enabled=true,pedagogical_timetable_editor_enabled=true WHERE school_id='{school}';
UPDATE public.escola_users SET papel='diretor_pedagogico' WHERE escola_id='{school}' AND user_id='{dp}';
INSERT INTO public.escola_turma_polos(escola_id,turma_id,ano_letivo,polo_id)
SELECT '{school}','{turma}',2026,polo_id FROM public.escola_turma_polos
 WHERE escola_id='{school}' AND turma_id='a7000000-0000-4000-8000-000000000006' ON CONFLICT DO NOTHING;
INSERT INTO public.escola_user_polos(escola_id,user_id,polo_id)
SELECT '{school}','{dp}',polo_id FROM public.escola_turma_polos
 WHERE escola_id='{school}' AND turma_id='{turma}' ON CONFLICT DO NOTHING;
DO $fixture$
BEGIN
  -- The CI fixture has a session stub; the stricter local fixture uses a real
  -- auth.sessions record with the same synthetic actor and session id.
  IF to_regclass('auth.users') IS NOT NULL AND to_regclass('auth.sessions') IS NOT NULL THEN
    INSERT INTO auth.users(id) VALUES('{dp}') ON CONFLICT DO NOTHING;
    INSERT INTO auth.sessions(id,user_id,not_after) VALUES('{session}','{dp}',now()+interval '1 hour')
      ON CONFLICT (id) DO UPDATE SET not_after=excluded.not_after;
  END IF;
END $fixture$;
SELECT 'ready';
""")
canonical = f"SELECT count(*) FROM public.turma_disciplinas WHERE escola_id='{school}' AND turma_id='{turma}' AND curso_matriz_id='{matrix}' AND professor_id IS NOT NULL;"
links = f"SELECT count(*) FROM public.turma_disciplinas_professores WHERE escola_id='{school}' AND turma_id='{turma}' AND disciplina_id='{discipline}';"
assert ok(canonical) == ok(links) == "0"
with subprocess.Popen(psql, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True) as holder:
    try:
        holder.stdin.write(f"""BEGIN;
SELECT pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('klasse:teacher-assign:{school}',0));
SELECT 'held';
""")
        holder.stdin.flush()
        while True:
            line = holder.stdout.readline()
            assert line, holder.stderr.read()
            if line.strip() == "held":
                break
        for _ in range(3):
            rejected(assign(), "TEACHER_PROPOSAL_CHANGED" if os.environ.get("ORLANDO_LEGACY")=="1" else "TEACHER_ASSIGNMENT_BUSY")
        assert ok(canonical) == ok(links) == "0"
        holder.stdin.write("COMMIT;\n\\q\n")
        holder.stdin.flush()
        assert holder.wait(timeout=5) == 0, holder.stderr.read()
    finally:
        if holder.poll() is None:
            holder.kill()
if os.environ.get("ORLANDO_LEGACY")=="1":
    print("PASS baseline: school lock reported as stale, no write.")
    raise SystemExit(0)
# A distinct stale condition remains non-retryable after the school lock is released.
rejected(assign("a7000000-0000-4000-8000-000000000099"), "TEACHER_PROPOSAL_CHANGED")
assert ok(canonical) == ok(links) == "0"
assert ok(assign()) == "created"
assert ok(canonical) == ok(links) == "1"
print("PASS: restrictive ACL preserved; three lock misses with no write; stale stays distinct; release permits one link.")
