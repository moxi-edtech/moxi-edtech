"""Two independent authenticated sessions of the disposable PG17 fixture."""
import json
import os
import subprocess

assert os.environ.get("PGDATABASE") == "setup_resolution_fixture"
assert os.environ.get("PGHOST") in {"127.0.0.1", "localhost"}
psql = ["psql", "-XAt", "-v", "ON_ERROR_STOP=1"]
school = "a7000000-0000-4000-8000-000000000001"
uids = [f"a7000000-0000-4000-8000-0000000000{suffix}" for suffix in ["20", "22"]]
sessions = [f"07820000-0000-4000-8000-0000000000{suffix}" for suffix in ["21", "23"]]
slot = "07820000-0000-4000-8000-000000000025"

def run(sql):
    return subprocess.run(psql, input=sql, text=True, capture_output=True, timeout=10)

def ok(sql):
    result = run(sql)
    assert result.returncode == 0, result.stderr
    return result.stdout.strip().splitlines()[-1]

def auth(i):
    claims = json.dumps({"role": "authenticated", "sub": uids[i], "session_id": sessions[i]})
    return f"""
SET ROLE authenticated;
SELECT set_config('request.jwt.claims','{claims}',false),
  set_config('request.jwt.claim.sub','{uids[i]}',false),set_config('request.jwt.claim.role','authenticated',false),
  set_config('fixture.actor','{uids[i]}',false),set_config('fixture.tenant','{school}',false),
  set_config('fixture.role','admin_escola',false),set_config('fixture.live','true',false);
"""

def save(previous, end):
    proposed = previous | {"fim": end}
    return f"SELECT public.horario_slots_save_revision_v1('{school}', '{json.dumps([proposed])}', '{json.dumps([previous])}',false,false);"

for actor, session in zip(uids, sessions, strict=True):
    ok(f"""INSERT INTO auth.users(id) VALUES('{actor}') ON CONFLICT DO NOTHING;
INSERT INTO auth.sessions(id,user_id,not_after) VALUES('{session}','{actor}',now()+interval '1 hour');
UPDATE public.escola_users SET papel='admin_escola' WHERE escola_id='{school}' AND user_id='{actor}';
SELECT 'ready';""")
ok(f"""UPDATE cc_security.enforced_schools SET enabled=false WHERE escola_id='{school}';
INSERT INTO public.horario_slots(id,escola_id,turno_id,dia_semana,inicio,fim,is_intervalo,ordem)
VALUES('{slot}','{school}','noite',7,'23:00','23:45',false,9999);
SELECT 'ready';""")
previous = json.loads(ok(f"SELECT to_jsonb(s) FROM public.horario_slots s WHERE id='{slot}';"))
with subprocess.Popen(psql, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True) as first:
    try:
        first.stdin.write(auth(0) + "\nBEGIN;\n" + save(previous, "23:50:00") + "\nSELECT 'FIRST_SAVED';\n")
        first.stdin.flush()
        for line in first.stdout:
            if line.strip() == "FIRST_SAVED":
                break
        else:
            raise AssertionError(first.stderr.read())
        rejected = run(auth(1) + save(previous, "23:55:00"))
        assert rejected.returncode != 0 and "TEACHER_DURATION_RETRY" in rejected.stderr, rejected.stderr
        first.stdin.write("COMMIT;\n\\q\n")
        first.stdin.flush()
        assert first.wait(timeout=5) == 0, first.stderr.read()
    finally:
        if first.poll() is None:
            first.kill()
rejected = run(auth(1) + save(previous, "23:55:00"))
assert rejected.returncode != 0 and "HORARIO_REVISION_STALE" in rejected.stderr, rejected.stderr
assert ok(f"SELECT fim FROM public.horario_slots WHERE predecessor_id='{slot}' AND retired_at IS NULL;") == "23:50:00"
print("PASS: second authenticated session could not overwrite a concurrent or committed revision")
