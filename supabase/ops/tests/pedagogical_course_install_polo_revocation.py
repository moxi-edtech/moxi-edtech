"""Actual concurrent transactions on the disposable PG17 cluster only.
A waiting install must recheck authority after a committed polo revocation.
This does not establish serialization of topology changes after its final recheck.
"""
import os
import subprocess
import time

assert os.environ["PGHOST"].startswith("/tmp/klasse-class-plan.")
assert os.environ["PGPORT"] == "55449"
SCHOOL = "00000000-0000-4000-8000-000000000001"
ACTOR = "10000000-0000-4000-8000-000000000001"
SID = "11000000-0000-4000-8000-000000000001"
YEAR = "20000000-0000-4000-8000-000000000001"
POLO = "50000000-0000-4000-8000-000000000002"
PRESET = "test_polo_denied"
CMD = ["psql", "-XAtq", "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=verbose"]
PREFIX = f"""
SELECT set_config('test.actor','{ACTOR}',false);
SELECT set_config('test.sid','{SID}',false);
SELECT set_config('test.school','{SCHOOL}',false);
"""
CALL = f"""SELECT public.klasse_pedagogical_course_install_v1('{SCHOOL}','{PRESET}','{YEAR}','["10ª Classe"]');"""
def sql(statement):
    return subprocess.run(CMD + ["-c", statement], check=True, capture_output=True, text=True, timeout=10).stdout.strip()

sql(f"INSERT INTO auth.sessions(id,user_id) VALUES ('{SID}','{ACTOR}') ON CONFLICT(id) DO NOTHING;")
locker = subprocess.Popen(CMD, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
writer = None
try:
    locker.stdin.write(PREFIX + f"BEGIN; SELECT public.lock_curriculo_install('{SCHOOL}','{PRESET}','{YEAR}'); SELECT 'LOCK_HELD';\n")
    locker.stdin.flush()
    deadline = time.monotonic() + 10
    # Check real lock presence from another connection; no timing assumption
    # about when the writer has passed its initial authorization check.
    while time.monotonic() < deadline:
        held = sql("SELECT count(*) FROM pg_locks WHERE locktype='advisory' AND granted;")
        if int(held) >= 1:
            break
        time.sleep(.05)
    else:
        raise AssertionError("canonical installer lock not acquired")
    writer = subprocess.Popen(CMD, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
                              env={**os.environ, "PGAPPNAME": "p667_waiting_installer"})
    writer.stdin.write(PREFIX + "SET ROLE authenticated;\n" + CALL + "\n")
    writer.stdin.close()
    writer.stdin = None
    deadline = time.monotonic() + 10
    while time.monotonic() < deadline:
        waiting = sql("SELECT count(*) FROM pg_stat_activity WHERE application_name='p667_waiting_installer' AND wait_event_type='Lock' AND wait_event='advisory';")
        if waiting == "1":
            break
        if writer.poll() is not None:
            raise AssertionError("writer terminated before waiting: " + writer.stderr.read())
        time.sleep(.05)
    else:
        raise AssertionError("writer never reached canonical lock")
    # Commit the revocation in the very transaction holding the lock.
    locker.stdin.write(f"DELETE FROM public.escola_user_polos WHERE escola_id='{SCHOOL}' AND user_id='{ACTOR}' AND polo_id='{POLO}'; COMMIT;\n")
    locker.stdin.close()
    locker.stdin = None
    out1, err1 = locker.communicate(timeout=15)
    out2, err2 = writer.communicate(timeout=15)
    assert locker.returncode == 0, (out1, err1)
    assert writer.returncode != 0 and "42501" in err2 and "PEDAGOGICAL_INSTALL_FORBIDDEN" in err2, (out2,err2)
    assert sql(f"SELECT count(*) FROM public.cursos WHERE curriculum_key='{PRESET}';") == "0"
    assert sql("SELECT count(*) FROM klasse_private.pedagogical_course_install_context;") == "0"
    assert sql("SELECT count(*) FROM public.disciplinas_catalogo WHERE nome='Disciplina POLOC';") == "0"
finally:
    for process in (locker,writer):
        if process is not None and process.poll() is None:
            process.kill()
            process.wait()
    sql(f"INSERT INTO public.escola_user_polos(escola_id,user_id,polo_id) SELECT '{SCHOOL}','{ACTOR}','{POLO}' WHERE NOT EXISTS(SELECT 1 FROM public.escola_user_polos WHERE escola_id='{SCHOOL}' AND user_id='{ACTOR}' AND polo_id='{POLO}');")
print("PASS: p667 committed polo revocation while waiting on canonical installer lock; no mutations/context")
