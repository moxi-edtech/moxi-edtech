"""Disposable PG17: race normal and grouped attendance for same offering/day."""
import json
import os
import subprocess
import time

DB = 'setup_resolution_attendance_group_write_fixture'
if os.environ.get('PGDATABASE') != DB:
    raise SystemExit(f'fixture database required: {DB}')

ROLE = """SET ROLE authenticated;
SET test.uid='10000000-0000-4000-8000-000000000002';
SET test.school='10000000-0000-4000-8000-000000000001';
SET test.role='professor'; SET test.live='yes'; SET test.polo='yes';
"""

def psql(sql):
    return subprocess.run(['psql', '-XqAt', '-v', 'ON_ERROR_STOP=1'], input=sql, text=True,
                          capture_output=True, check=True).stdout.strip()

def launch(sql, name):
    return subprocess.Popen(['psql', '-XqAt', '-v', 'ON_ERROR_STOP=1'], stdin=subprocess.PIPE,
                            stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
                            env={**os.environ, 'PGAPPNAME': name})

def wait_for(query, label):
    deadline = time.monotonic() + 8
    while time.monotonic() < deadline:
        if psql(query) == 't':
            return
        time.sleep(0.05)
    raise AssertionError(label)

# Only the test database's deliberately closed periods from the preceding test.
psql('DELETE FROM public.frequencia_status_periodo WHERE escola_id=fid(1) AND periodo_letivo_id=fid(20);')
ids = 'SELECT jsonb_agg(jsonb_build_array(id,matricula_id,aula_id) ORDER BY id) FROM public.frequencias;'
before = psql(ids)
pay = psql(ROLE + """WITH snapshot AS (SELECT public.shared_attendance_batch_v1(fid(101),NULL,public.shared_fixture_payload('snapshot'))->'members' AS members)
SELECT jsonb_object_agg(k,v||jsonb_build_object('base_version',members->k->>'base_version')) FROM snapshot,jsonb_each(public.shared_fixture_payload('write')) d(k,v);""")
# Hold the actual legacy writer's transaction open, then prove the independent
# grouped writer waits on its shared canonical offering/day advisory lock.
legacy = launch('', 'qa789-attendance-normal')
group = None
try:
    legacy.stdin.write(ROLE + "BEGIN; SELECT public.upsert_frequencias_batch(fid(1),fid(5),fid(10),'2026-12-17',test_batch('concurrent-normal')->'presencas'); SELECT pg_sleep(5); COMMIT;\n")
    legacy.stdin.close()
    legacy.stdin = None
    wait_for("SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE application_name='qa789-attendance-normal' AND wait_event='PgSleep');", 'normal writer did not reach write fence')
    group = launch('', 'qa789-attendance-group')
    group.stdin.write(ROLE + f"SELECT public.shared_attendance_batch_v1(fid(101),'concurrent-group',$payload${pay}$payload$::jsonb);\n")
    group.stdin.close()
    group.stdin = None
    wait_for("SELECT EXISTS(SELECT 1 FROM pg_locks l JOIN pg_stat_activity a ON a.pid=l.pid WHERE a.application_name='qa789-attendance-group' AND l.locktype='advisory' AND NOT l.granted);", 'grouped writer did not wait on canonical attendance lock')
    normal_out, normal_err = legacy.communicate(timeout=12)
    group_out, group_err = group.communicate(timeout=12)
    assert legacy.returncode == 0, normal_err
    assert group.returncode == 0, group_err
    normal = json.loads(normal_out.strip().splitlines()[0])
    result = json.loads(group_out.strip())['members']
    assert normal['inserted'] == 0 and normal['updated'] == 3, normal
    assert sum(m['inserted'] for m in result.values()) == 0, result
    assert sum(m['updated'] for m in result.values()) == 5, result
    assert psql(ids) == before, 'normal/group concurrent writes changed canonical IDs or duplicated rows'
    print('PASS: normal/group serialize, exact update counts and partition UUIDs unchanged')
finally:
    for proc in (legacy, group):
        if proc is not None and proc.poll() is None:
            proc.kill()
            proc.communicate()
