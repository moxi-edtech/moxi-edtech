"""Real two-connection CAS race; synthetic session fixture, no hosted database."""
import os
import subprocess
import time
assert os.environ["PGHOST"].startswith("/tmp/klasse-class-plan.")
assert os.environ["PGPORT"] == "55449"
PREFIX = """
SELECT set_config('test.actor','10000000-0000-4000-8000-000000000001',false);
SELECT set_config('test.sid','11000000-0000-4000-8000-000000000001',false);
SELECT set_config('test.school','00000000-0000-4000-8000-000000000001',false);
SET ROLE authenticated;
"""
CALL = """
SELECT public.school_next_year_class_plan('00000000-0000-4000-8000-000000000001',2027,1,
 '[{"classe_id":"40000000-0000-4000-8000-000000000001","nome":"10 B","turno":"Manhã","sala":"","vagas":30}]'::jsonb);
"""
CMD = ["psql","-XAtq","-v","ON_ERROR_STOP=1","-v","VERBOSITY=verbose"]
first = subprocess.Popen(CMD, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
second = None
try:
    first.stdin.write(PREFIX + "BEGIN;\n" + CALL + "SELECT 'LOCK_HELD';\n")
    first.stdin.flush()
    while True:
        line = first.stdout.readline()
        if not line:
            raise AssertionError(first.stderr.read())
        if line.strip() == "LOCK_HELD":
            break
    second = subprocess.Popen(CMD, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    second.stdin.write(PREFIX + CALL + "\n")
    second.stdin.close()
    second.stdin = None
    time.sleep(0.2)
    assert second.poll() is None, "second writer did not wait"
    first.stdin.write("COMMIT;\n")
    first.stdin.close()
    first.stdin = None
    out1, err1 = first.communicate(timeout=15)
    out2, err2 = second.communicate(timeout=15)
    assert first.returncode == 0, err1
    assert second.returncode != 0 and "40001" in err2 and "PLAN_STALE" in err2, (out2,err2)
finally:
    for process in (first,second):
        if process is not None and process.poll() is None:
            process.kill()
            process.wait()
print("PASS: two authenticated connections, one commit and one stale conflict")
