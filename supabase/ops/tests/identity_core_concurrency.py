"""Disposable PG17 only; run after identity_core.sql in the fixture database."""
import os
import subprocess
import time

assert os.environ.get("PGHOST") in ("localhost", "127.0.0.1") or os.environ.get("PGHOST", "").startswith(("/private/tmp/klasse-identity-pg.", "/tmp/klasse-identity-pg."))
assert os.environ.get("PGPORT") == "55439"
psql = ["psql", "-XAtq", "-v", "ON_ERROR_STOP=1"]
def sql(q):
    return subprocess.check_output(psql + ["-c", q], text=True).strip()

# Teacher was revoked by suspension; actor still has a teacher delegation.
# Use a committed short deadline. The contender must be waiting before it expires.
deadline = sql("UPDATE klasse_identity.delegations SET valid_until=clock_timestamp()+interval '8 seconds' WHERE membership_id=public.test_id(101) AND role_code='teacher' RETURNING valid_until")
holder = subprocess.Popen(psql, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, bufsize=1)
contender = None
try:
    holder.stdin.write("BEGIN; SELECT pg_advisory_xact_lock(pg_catalog.hashtextextended('identity:'||public.test_id(100)::text,0));\n\\echo LOCKED\n")
    holder.stdin.flush()
    while True:
        line = holder.stdout.readline()
        if line.strip() == "LOCKED":
            break
        assert line, "holder exited before lock"
    env = dict(os.environ, PGAPPNAME="identity-expiry-contender")
    command = "SELECT set_config('test.uid',public.test_id(1)::text,false),set_config('test.sid',public.test_id(10)::text,false); SET ROLE authenticated; SELECT public.klasse_identity_change(public.test_id(100),public.test_id(2),'assign','teacher',NULL,public.test_id(1008),'concurrent expired delegation','" + deadline + "'::timestamptz);"
    contender = subprocess.Popen(psql + ["-c", command], stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, env=env)
    for _ in range(100):
        if sql("SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE application_name='identity-expiry-contender' AND wait_event_type='Lock' AND wait_event='advisory')") == "t":
            break
        assert contender.poll() is None, "contender exited before waiting"
        time.sleep(.05)
    else:
        raise AssertionError("contender never waited on advisory lock")
    assert sql("SELECT clock_timestamp() < '" + deadline + "'::timestamptz") == "t", "test failed to establish pre-expiry waiting"
    sql("SELECT pg_sleep(greatest(0,extract(epoch from ('" + deadline + "'::timestamptz-clock_timestamp())))+.1)")
    holder.stdin.write("COMMIT;\n\\q\n")
    holder.stdin.flush()
    stdout, stderr = contender.communicate(timeout=10)
    assert contender.returncode != 0 and "IDENTITY_DELEGATION_DENIED" in stderr, (stdout, stderr)
    assert sql("SELECT NOT EXISTS(SELECT 1 FROM klasse_identity.assignments WHERE operation_id=public.test_id(1008)) AND NOT EXISTS(SELECT 1 FROM klasse_identity.authority_events WHERE operation_id=public.test_id(1008))") == "t"
    print("PASS concurrency: waited before expiry, denied after lock, no assignment/event")
finally:
    if contender is not None and contender.poll() is None:
        contender.kill()
        contender.communicate()
    if holder.poll() is None:
        holder.terminate()
        holder.communicate(timeout=5)
