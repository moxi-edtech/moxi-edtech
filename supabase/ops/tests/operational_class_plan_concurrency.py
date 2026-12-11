"""Disposable PG17 fixture only: two authenticated writers share revision 1."""
import subprocess

PREFIX = """
SELECT set_config('request.jwt.claim.sub','20000000-0000-0000-0000-000000000001',false);
SELECT set_config('request.jwt.claim.escola_id','10000000-0000-0000-0000-000000000001',false);
SELECT set_config('request.jwt.claim.live','yes',false);
SET ROLE authenticated;
"""
CALL = """
SELECT public.school_next_year_class_plan('10000000-0000-0000-0000-000000000001',2027,1,
 '[{"classe_id":"40000000-0000-0000-0000-000000000001","nome":"10 B","turno":"Manhã","sala":"","vagas":30}]'::jsonb);
"""
CMD = ["psql", "-XAtq", "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=verbose"]

# Keep a real row lock across two database connections.
with subprocess.Popen(CMD, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                      stderr=subprocess.PIPE, text=True) as first:
    first.stdin.write(PREFIX + "BEGIN;\n" + CALL + "SELECT 'LOCK_HELD';\n")
    first.stdin.flush()
    while True:
        line = first.stdout.readline()
        if not line:
            raise AssertionError(first.stderr.read())
        if line.strip() == "LOCK_HELD":
            break
    with subprocess.Popen(CMD, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                          stderr=subprocess.PIPE, text=True) as second:
        try:
            second.stdin.write(PREFIX + CALL + "\n")
            second.stdin.close()
            second.stdin = None
            # A live second connection attempts the update before first commits.
            import time
            time.sleep(0.2)
            assert second.poll() is None, "second writer did not wait for the row lock"
            first.stdin.write("COMMIT;\n")
            first.stdin.close()
            first.stdin = None
            out1, err1 = first.communicate(timeout=15)
            out2, err2 = second.communicate(timeout=15)
            assert first.returncode == 0, err1
            assert second.returncode != 0 and "40001" in err2 and "PLAN_STALE" in err2, (out2, err2)
        finally:
            if second.poll() is None:
                second.kill()
            if first.poll() is None:
                first.kill()
check = subprocess.run(CMD + ["-c", PREFIX + "SELECT public.school_next_year_class_plan('10000000-0000-0000-0000-000000000001',2027)->>'rev';"], capture_output=True, text=True, check=True)
assert check.stdout.strip().splitlines()[-1] == "2", check.stdout
print("PASS: concurrent authenticated writers; one commit, one stale conflict")
