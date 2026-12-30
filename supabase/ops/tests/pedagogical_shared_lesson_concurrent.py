"""Two independent sessions attempt to create the same shared group."""
import json
import os
import subprocess
from pathlib import Path

assert os.environ.get("PGDATABASE") in ("setup_resolution_fixture", "setup_resolution_shared_draft_fixture")
assert os.environ.get("PGHOST") in {"127.0.0.1", "localhost"}
psql = ["psql", "-XqAt", "-v", "ON_ERROR_STOP=1"]
s = "a7000000-0000-4000-8000-000000000001"
y = "a7000000-0000-4000-8000-000000000003"
a = "a7000000-0000-4000-8000-000000000005"
b = "a7000000-0000-4000-8000-000000000096"
subject = "a7000000-0000-4000-8000-000000000013"
anchor = "a7000000-0000-4000-8000-000000000030"
separate = "a7000000-0000-4000-8000-000000000092"
director = "a7000000-0000-4000-8000-000000000020"
administrator = "a7000000-0000-4000-8000-000000000022"
director_session = "07790000-0000-4000-8000-000000000020"
admin_session = "a7000000-0000-4000-8000-000000000099"


def run(sql):
    return subprocess.run(psql, input=sql, text=True, capture_output=True, timeout=15)


def ok(sql):
    result = run(sql)
    assert result.returncode == 0, result.stderr
    return result.stdout.strip().splitlines()[-1]


def auth(actor, session, role):
    claims = json.dumps({"role": "authenticated", "sub": actor, "session_id": session})
    return f"""SET ROLE authenticated;
SELECT set_config('request.jwt.claims','{claims}',false),
set_config('request.jwt.claim.sub','{actor}',false),set_config('request.jwt.claim.role','authenticated',false),
set_config('fixture.actor','{actor}',false),set_config('fixture.tenant','{s}',false),
set_config('fixture.role','{role}',false),set_config('fixture.live','true',false);
"""


fixture = Path(__file__).with_name("pedagogical_shared_lesson_write_assert.sql").read_text()
setup = Path(__file__).with_name("pedagogical_shared_lesson_setup.sql").read_text()
assert fixture.count("\\ir pedagogical_shared_lesson_setup.sql") == 1, "test setup include changed"
fixture = fixture.replace("\\ir pedagogical_shared_lesson_setup.sql", setup)
prefix, marker, _ = fixture.partition(" plan:=jsonb_build_array(")
assert marker, "test fixture changed"
ok(f"""{prefix}
END $assert$;
RESET ROLE;
INSERT INTO auth.users(id) VALUES('{director}') ON CONFLICT DO NOTHING;
INSERT INTO auth.sessions(id,user_id,not_after) VALUES('{director_session}','{director}',now()+interval '1 hour');
UPDATE public.escola_users SET papel='diretor_pedagogico' WHERE escola_id='{s}' AND user_id='{director}';
UPDATE klasse_presence_private.institutional_staff_rollout SET enabled=true WHERE school_id='{s}';
COMMIT;
SELECT 'fixture ready';
""")
actor_a = auth(administrator, admin_session, "admin_escola")
actor_b = auth(director, director_session, "diretor_pedagogico")


def revisions(actor):
    return json.loads(ok(actor+f"""SELECT jsonb_build_array(
public.pedagogical_timetable_editor_v1('{s}','{a}','{y}')->>'revision',
public.pedagogical_timetable_editor_v1('{s}','{b}','{y}')->>'revision');"""))


def join(rev):
    assert len(rev) == 2 and all(isinstance(v,str) and len(v) == 32 for v in rev)
    return f"""SELECT public.pedagogical_shared_lesson_write_v1(
'{s}','{y}','{a}','{b}','{rev[0]}','{rev[1]}','{subject}',
jsonb_build_array(jsonb_build_object('primary_slot_id','{anchor}','secondary_slot_id','{anchor}','secondary_from_slot_id','{separate}')),'join')->>'group_id';"""


rev_a, rev_b = revisions(actor_a), revisions(actor_b)
before = json.loads(ok(actor_b+f"""SELECT public.pedagogical_shared_lesson_read_v1('{s}','{y}','{a}','{b}','{subject}');"""))
assert before.get("group") is None
with subprocess.Popen(psql,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True) as first:
    try:
        first.stdin.write(actor_b+"\nBEGIN;\n"+join(rev_b)+"\nSELECT 'FIRST_JOINED';\n")
        first.stdin.flush()
        for line in first.stdout:
            if line.strip() == "FIRST_JOINED":
                break
        else:
            raise AssertionError(first.stderr.read())
        rejected = run(actor_a + join(rev_a))
        assert rejected.returncode != 0 and "SHARED_LESSON_RETRY" in rejected.stderr, rejected.stderr
        first.stdin.write("COMMIT;\n\\q\n")
        first.stdin.flush()
        assert first.wait(timeout=7) == 0, first.stderr.read()
    finally:
        if first.poll() is None:
            first.kill()
rejected = run(actor_a + join(rev_a))
assert rejected.returncode != 0 and "SHARED_LESSON_STALE" in rejected.stderr, rejected.stderr
result = json.loads(ok(actor_a+f"""SELECT public.pedagogical_shared_lesson_read_v1('{s}','{y}','{a}','{b}','{subject}');"""))
assert len(result["group"]["members"]) == 2
assert ok(f"""SELECT count(*) FROM internal.shared_lesson_groups
WHERE school_id='{s}' AND year_id='{y}' AND subject_id='{subject}' AND valid_until IS NULL;""") == "1"
print("PASS: Pedagogical join wins, parallel and stale admin submissions cannot create a competing group")
