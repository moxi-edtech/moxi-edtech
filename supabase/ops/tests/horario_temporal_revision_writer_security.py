"""PG17 acceptance for the actual #778 slot revision RPC, disposable setup fixture only.
Does not impersonate real users or contact hosted Supabase. Test claims are synthetic.
"""
import json
import os
import subprocess
import time
from pathlib import Path

assert os.environ.get("PGDATABASE") == "setup_resolution_fixture", "disposable only"
assert os.environ.get("PGHOST") in (None, "", "localhost", "127.0.0.1") or os.environ["PGHOST"].startswith("/tmp/"), "local PG only"
PSQL = ["psql", "-XqAt", "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=verbose"]

def row(n):
    return "a7000000-0000-4000-8000-" + str(n).zfill(12)

def invoke(sql, app=None):
    return subprocess.run(PSQL, input=sql, text=True, capture_output=True, timeout=15,
                          env=dict(os.environ, **({"PGAPPNAME": app} if app else {})))

def run(sql):
    r = invoke(sql)
    assert r.returncode == 0, r.stderr
    return r.stdout.strip().splitlines()[-1]

def denied(sql, state, message=None):
    r = invoke(sql)
    assert r.returncode and state in r.stderr and (message is None or message in r.stderr), r.stderr

school, foreign = row(1), row(2)
admin, dp, clerk, teacher = [row(n) for n in (781, 782, 783, 784)]
profiles = {admin: "diretor", dp: "diretor_pedagogico", clerk: "secretaria", teacher: "professor"}
session_ids = {uid: row(i) for uid, i in zip(profiles, range(790, 794))}

def as_actor(uid, *, tenant=school, live=True):
    role = profiles[uid]
    claims = json.dumps(dict(role="authenticated", sub=uid, session_id=session_ids[uid] if live else row(799)))
    return f"""SET ROLE authenticated;
    SELECT set_config('fixture.actor','{uid}',false),set_config('fixture.tenant','{tenant}',false),
      set_config('fixture.live','{str(live).lower()}',false),set_config('fixture.role','{role}',false),
      set_config('request.jwt.claim.sub','{uid}',false),set_config('request.jwt.claim.role','authenticated',false),
      set_config('request.jwt.claims','{claims}',false) \\gset
    """

def json_sql(value):
    return "'" + json.dumps(value).replace("'", "''") + "'::jsonb"

def rpc(payload, previous=None, target=school, *, append=False):
    prev = "NULL" if previous is None else json_sql(previous)
    return f"SELECT public.horario_slots_save_revision_v1('{target}',{json_sql(payload)},{prev},{str(append).lower()},false);"

def amendment(slot, start, end):
    return [dict(slot, inicio=start, fim=end)]

def hashes():
    return run("""SELECT jsonb_build_object(
     'slots',(SELECT md5(coalesce(jsonb_agg(to_jsonb(s) ORDER BY s.id)::text,'')) FROM public.horario_slots s),
     'quadro',(SELECT md5(coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.id)::text,'')) FROM public.quadro_horarios q),
     'versions',(SELECT md5(coalesce(jsonb_agg(to_jsonb(v) ORDER BY v.id)::text,'')) FROM public.horario_versoes v));""")

def day_slot(school_id, day, start, end):
    return dict(escola_id=school_id, turno_id="noite", dia_semana=day, ordem=1, inicio=start, fim=end, is_intervalo=False)

assert run("SELECT current_setting('server_version_num')::int BETWEEN 170000 AND 179999;") == "t"
members = ",".join(f"('{school}','{uid}','{role}')" for uid, role in profiles.items())
actors = ",".join(f"('{uid}','{role}')" for uid, role in profiles.items())
# Pick an unused synthetic day. Preserve other fixtures (they may have protected references).
day = int(run(f"""SELECT d FROM generate_series(7,1,-1) d
 WHERE NOT EXISTS (SELECT 1 FROM public.horario_slots
 WHERE escola_id IN ('{school}','{foreign}') AND turno_id='noite' AND dia_semana=d)
 LIMIT 1;"""))
# Use the actual active-session predicate. Minimal local auth tables model only
# its storage dependencies; this is not JWT transport or PostgREST coverage.
session_guard = (Path(__file__).resolve().parents[2] / "migrations" /
                 "20280126000300_school_staff_session_guard.sql").read_text().split("-- Extend the existing middleware authority")[0]
users = ",".join(f"('{uid}')" for uid in profiles)
sessions = ",".join(f"('{sid}','{uid}',now()+interval '1 hour')" for uid, sid in session_ids.items())
run(f"""CREATE TABLE IF NOT EXISTS auth.users(id uuid PRIMARY KEY, deleted_at timestamptz, banned_until timestamptz);
 CREATE TABLE IF NOT EXISTS auth.sessions(id uuid PRIMARY KEY, user_id uuid REFERENCES auth.users(id), not_after timestamptz);
 CREATE OR REPLACE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS
 $$ SELECT coalesce(nullif(current_setting('request.jwt.claims',true),''),'{{}}')::jsonb $$;
 {session_guard}
 INSERT INTO auth.users(id) VALUES {users} ON CONFLICT DO NOTHING;
 INSERT INTO auth.sessions(id,user_id,not_after) VALUES {sessions} ON CONFLICT(id) DO UPDATE SET not_after=excluded.not_after;
 INSERT INTO public.profiles(user_id,role) VALUES {actors} ON CONFLICT DO NOTHING;
 INSERT INTO public.escola_users(escola_id,user_id,papel) VALUES {members} ON CONFLICT DO NOTHING;
 UPDATE public.escola_polos SET ativo=false WHERE escola_id='{school}';
 UPDATE cc_security.enforced_schools SET enabled=false WHERE escola_id='{school}';
 UPDATE klasse_presence_private.institutional_staff_rollout
 SET enabled=true,pedagogical_timetables_enabled=true,pedagogical_timetable_editor_enabled=true
 WHERE school_id='{school}';
 SELECT 'fixture-ready';""")
assert run(as_actor(dp) + f"SELECT public.pedagogical_timetable_slots_can_manage_v1('{school}');") == "t", "DP fixture not scoped"
scope_payload = [day_slot(school, day, "19:00", "19:45")]
original = json.loads(run(as_actor(admin)+rpc(scope_payload, append=True)))["items"]
assert len(original) == 1 and original[0]["inicio"] == "19:00:00"
from_clerk = json.loads(run(as_actor(clerk)+rpc(amendment(original[0],"19:05","19:50"), original)))["items"]
assert len(from_clerk) == 1 and from_clerk[0]["inicio"] == "19:05:00"
from_dp = json.loads(run(as_actor(dp)+rpc(amendment(from_clerk[0],"19:10","19:55"), from_clerk)))["items"]
assert len(from_dp) == 1 and from_dp[0]["inicio"] == "19:10:00"
next_slot = amendment(from_dp[0],"19:15","20:00")
frozen = hashes()
denied(as_actor(teacher)+rpc(next_slot,from_dp), "42501")
denied(as_actor(admin, live=False)+rpc(next_slot,from_dp), "42501")
denied(as_actor(dp, live=False)+rpc(next_slot,from_dp), "42501")
run(f"UPDATE auth.sessions SET not_after=now()-interval '1 minute' WHERE id='{session_ids[dp]}'; SELECT 'session-expired';")
denied(as_actor(dp)+rpc(next_slot,from_dp), "42501")
run(f"UPDATE auth.sessions SET not_after=now()+interval '1 hour' WHERE id='{session_ids[dp]}'; SELECT 'session-restored';")
denied(as_actor(admin)+rpc([day_slot(foreign,day,"21:00","21:45")], target=foreign, append=True), "42501")
denied(as_actor(dp)+rpc([day_slot(foreign,day,"21:00","21:45")], target=foreign, append=True), "42501")
denied("SET ROLE anon;"+rpc(next_slot,from_dp), "42501")
denied("SET ROLE service_role;"+rpc(next_slot,from_dp), "42501")
denied(as_actor(admin)+f"UPDATE public.horario_slots SET inicio='11:11' WHERE id='{from_dp[0]['id']}';", "42501")
assert hashes()==frozen, "denied attempts changed database state"
# Active polo disallows DP's school-wide writer even with assigned capabilities.
run(f"""INSERT INTO public.escola_polos(id,escola_id,codigo,nome,ativo) VALUES('{row(785)}','{school}','fixture778','Polo de teste',true);
 SELECT 'scoped';""")
assert run(as_actor(dp)+f"SELECT public.pedagogical_timetable_slots_can_manage_v1('{school}');") == "f"
denied(as_actor(dp)+rpc(next_slot,from_dp), "42501")
run(f"DELETE FROM public.escola_polos WHERE id='{row(785)}';SELECT 'scope-restored';")
assert hashes()==frozen, "DP polo rejection changed database state"
run(f"UPDATE cc_security.enforced_schools SET enabled=true WHERE escola_id='{school}';SELECT 'enforced';")
assert run(f"SELECT cc_security.is_enforced('{school}');") == "t"
denied(as_actor(admin)+rpc(next_slot,from_dp), "42501")
denied(as_actor(clerk)+rpc(next_slot,from_dp), "42501")
run(f"UPDATE cc_security.enforced_schools SET enabled=false WHERE escola_id='{school}';SELECT 'unenforced';")
assert hashes()==frozen, "legacy enforcement rejection changed database state"

run(f"UPDATE klasse_presence_private.institutional_staff_rollout SET pedagogical_timetables_enabled=false,pedagogical_timetable_sync_enabled=false,pedagogical_timetable_editor_enabled=false WHERE school_id='{school}';SELECT 'cap-disabled';")
assert run(as_actor(dp)+f"SELECT public.pedagogical_timetable_slots_can_manage_v1('{school}');") == "f"
denied(as_actor(dp)+rpc(next_slot,from_dp), "42501")
run(f"UPDATE klasse_presence_private.institutional_staff_rollout SET pedagogical_timetables_enabled=true,pedagogical_timetable_sync_enabled=true,pedagogical_timetable_editor_enabled=true WHERE school_id='{school}';SELECT 'cap-restored';")
assert hashes()==frozen, "capability rejection changed database state"
print("PASS permitted DG, DP and Secretaria; denied professor, expired session, anon, worker, polo scope, direct DML and cross-school target; no changes on denial")

# Two independent processes choose two different values against the exact same predecessor.
# Wait for the winning PID to acquire the actual writer's transaction-level advisory lock.
hold = "klasse_temporal_race_winning"
advisory = f"""SELECT EXISTS(SELECT 1 FROM pg_locks l JOIN pg_stat_activity a ON a.pid=l.pid
 WHERE a.application_name='{hold}' AND l.locktype='advisory' AND l.granted);"""
with subprocess.Popen(PSQL, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                      text=True, env=dict(os.environ, PGAPPNAME=hold)) as winner:
    try:
        winner.stdin.write(as_actor(admin)+"BEGIN;"+rpc(next_slot,from_dp)+"SELECT pg_sleep(4);COMMIT;\n\\q\n")
        winner.stdin.flush()
        winner.stdin.close()
        for _ in range(80):
            if run(advisory) == "t":
                break
            assert winner.poll() is None, winner.stderr.read()
            time.sleep(.025)
        else:
            raise AssertionError("winner never acquired the writer lock")
        competing = amendment(from_dp[0],"19:20","20:05")
        denied(as_actor(dp)+rpc(competing,from_dp), "40001", "TEACHER_DURATION_RETRY")
        assert hashes()==frozen, "concurrent loser or uncommitted winner changed visible state"
        assert winner.wait(timeout=8) == 0, winner.stderr.read()
    finally:
        if winner.poll() is None:
            winner.kill()
            winner.wait()
retired_id=from_dp[0]["id"]
actual = json.loads(run(f"""SELECT coalesce(jsonb_agg(to_jsonb(s)),'[]') FROM public.horario_slots s
 WHERE s.escola_id='{school}' AND s.predecessor_id='{retired_id}';"""))
assert len(actual)==1 and actual[0]["inicio"]=="19:15:00" and actual[0]["retired_at"] is None, actual
after_winner=hashes()
denied(as_actor(dp)+rpc(competing,from_dp), "40001", "HORARIO_REVISION_STALE")
assert hashes()==after_winner, "stale retry changed database state"
print("PASS two independent authenticated sessions; lock rejection during winner, CAS rejection after commit; exact single successor")
