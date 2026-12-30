"""Disposable PG17 test against the installed canonical writer, without pg_cron."""
import json
import os
import subprocess
import time
from pathlib import Path

assert os.environ["PGDATABASE"]=="setup_resolution_shared_scheduler_fixture"
assert os.environ["PGHOST"]=="127.0.0.1"
psql=["psql","-XqAt","-v","ON_ERROR_STOP=1"]
here=Path(__file__).parent
s="a7000000-0000-4000-8000-000000000001"
y="a7000000-0000-4000-8000-000000000003"
a="a7000000-0000-4000-8000-000000000005"
b="a7000000-0000-4000-8000-000000000096"
d="a7000000-0000-4000-8000-000000000013"
director="a7000000-0000-4000-8000-000000000020"
session="07790000-0000-4000-8000-000000000020"
claims=json.dumps({"role":"authenticated","sub":director,"session_id":session})
view=f"""SET ROLE authenticated;
SELECT set_config('request.jwt.claims','{claims}',false),
set_config('request.jwt.claim.sub','{director}',false),set_config('request.jwt.claim.role','authenticated',false),
set_config('fixture.actor','{director}',false),set_config('fixture.tenant','{s}',false),
set_config('fixture.role','diretor_pedagogico',false),set_config('fixture.live','true',false);
"""
def run(sql):
    return subprocess.run(psql,input=sql,text=True,capture_output=True,timeout=15)
def ok(sql):
    result=run(sql)
    assert result.returncode==0,result.stderr
    return result.stdout.strip().splitlines()[-1] if result.stdout.strip() else ""
def get_revisions():
    return json.loads(ok(view+f"""SELECT jsonb_build_array(
public.pedagogical_timetable_editor_v1('{s}','{a}','{y}')->>'revision',
public.pedagogical_timetable_editor_v1('{s}','{b}','{y}')->>'revision');"""))

for role in ("anon","authenticated","service_role"):
    r=run(f"SET ROLE {role}; SELECT internal.apply_due_shared_lesson_separations();")
    assert r.returncode and "permission denied" in r.stderr, r.stderr
    assert ok(f"""SELECT NOT (
      has_table_privilege('{role}','internal.shared_lesson_separation_approval','SELECT,INSERT,UPDATE,DELETE')
      OR has_table_privilege('{role}','internal.shared_lesson_separation_context','SELECT,INSERT,UPDATE,DELETE')
      OR has_function_privilege('{role}','internal.shared_lesson_scheduled_publish(uuid,uuid,uuid,text,jsonb,uuid)','EXECUTE')
    );""")=="t"

group=ok(f"SELECT id FROM internal.shared_lesson_groups WHERE school_id='{s}' AND subject_id='{d}' AND valid_until IS NULL;")
def schedule_at(effective):
    ra,rb=get_revisions()
    return json.loads(ok(view+f"""SELECT public.pedagogical_shared_lesson_write_v1(
    '{s}','{y}','{a}','{b}','{ra}','{rb}','{d}','[]','separate','{group}',{effective});"""))
def pending(delay):
    return schedule_at(f"clock_timestamp()+interval '{delay} seconds'")
def worker():
    # Exact pg_cron SQL entry point, fresh database session, no jwt claims.
    return json.loads(ok("SELECT internal.apply_due_shared_lesson_separations();"))
def cancel(tenant=s):
    return run(view+f"SELECT public.pedagogical_shared_lesson_cancel_separation_v1('{tenant}','{y}','{group}','{b}');")
def board(turma):
    return json.loads(ok(f"""SELECT jsonb_build_object('id',h.id,'items',
      (SELECT jsonb_agg(to_jsonb(q) ORDER BY q.id) FROM public.quadro_horarios q WHERE q.versao_id=h.id))
    FROM public.horario_versoes h WHERE (escola_id,turma_id)=('{s}','{turma}') AND status='publicada';"""))
old_a,old_b=board(a),board(b)
try:
    pending(5)
except AssertionError as e:
    assert "SHARED_LESSON_SCHEDULER_UNAVAILABLE" in str(e),e
else:
    raise AssertionError("new scheduling unexpectedly accepted an unavailable cron")
# DO NOT use this replacement outside disposable PG17. Only readiness is
# stubbed; all role, scope, timing, versioning and publication is real SQL.
ok("""CREATE OR REPLACE FUNCTION internal.shared_lesson_scheduler_ready() RETURNS boolean
 LANGUAGE sql STABLE SET search_path='' AS $$ SELECT true $$;""")
rec=pending(5)
assert rec["separation_pending"] is True and worker()["applied"]==0
ok("""CREATE OR REPLACE FUNCTION internal.shared_lesson_scheduler_ready() RETURNS boolean
 LANGUAGE sql STABLE SET search_path='' AS $$ SELECT false $$;""")
receipt=json.loads(ok(view+f"""SELECT public.pedagogical_shared_lesson_read_v1('{s}','{y}','{a}','{b}','{d}');"""))
assert next(m for m in receipt["group"]["members"] if m["turma_id"]==b)["separation_error"]=="SHARED_LESSON_SCHEDULER_UNAVAILABLE",receipt
ok("""CREATE OR REPLACE FUNCTION internal.shared_lesson_scheduler_ready() RETURNS boolean
 LANGUAGE sql STABLE SET search_path='' AS $$ SELECT true $$;""")
other=cancel("a7000000-0000-4000-8000-000000000002")
assert other.returncode and "SHARED_LESSON_FORBIDDEN" in other.stderr,other.stderr
assert cancel().stdout.strip().endswith("t")
assert cancel().stdout.strip().endswith("f")
assert worker()["applied"]==0
print("PASS: current actor may cancel once; another tenant may not")

rec=pending(3)
ok(f"""UPDATE public.escola_users SET papel='professor' WHERE escola_id='{s}' AND user_id='{director}';""")
time.sleep(3.2)
assert worker()["applied"]==0
err=ok(f"SELECT separation_error FROM internal.shared_lesson_members WHERE (group_id,turma_id)=('{group}','{b}');")
assert err=="SHARED_LESSON_SCHEDULE_AUTHORITY_CHANGED",err
assert board(a)==old_a and board(b)==old_b
ok(f"""UPDATE public.escola_users SET papel='diretor_pedagogico' WHERE escola_id='{s}' AND user_id='{director}';""")
ok(f"UPDATE internal.shared_lesson_members SET separation_attempted_at=clock_timestamp()-interval '10 minutes' WHERE (group_id,turma_id)=('{group}','{b}');")
assert worker()["applied"]==0  # terminal failure cannot silently replay once authority returns
assert cancel().stdout.strip().endswith("t")
print("PASS: revocation fails closed and cancellation is required before reapproval")

# Cutover comparisons use Luanda, including seconds, exact opening and end,
# and a destination which already ran before an overdue worker woke up.
assert ok("""SELECT
 internal.shared_lesson_slot_hits_cutover(1,'08:00','08:45','2026-12-21 07:00:00Z','2026-12-21 07:00:00Z')
 AND NOT internal.shared_lesson_slot_hits_cutover(1,'08:00','08:45','2026-12-21 06:58:00Z','2026-12-21 06:59:10Z')
 AND NOT internal.shared_lesson_slot_hits_cutover(1,'08:00','08:45','2026-12-21 07:45:00Z','2026-12-21 07:45:10Z')
 AND internal.shared_lesson_slot_hits_cutover(7,'23:45','23:59','2026-12-20 22:50:00Z','2026-12-21 00:00:00Z')
 AND internal.shared_lesson_slot_hits_cutover(1,'08:00','08:45','2026-12-21 07:00:00Z','2026-12-21 09:00:00Z');
""")=="t"

start_of_source=ok(f"""WITH w AS (SELECT clock_timestamp() AT TIME ZONE 'Africa/Luanda' AS wall),
 next AS (SELECT (date_trunc('week',wall)::date+(h.dia_semana::int-1)+h.inicio) AS time,wall
 FROM internal.shared_lesson_group_slots x JOIN public.horario_slots h ON h.id=x.slot_id CROSS JOIN w
 WHERE (x.group_id,x.turma_id)=('{group}','{b}'))
 SELECT min((CASE WHEN time<=wall+interval '5 seconds' THEN time+interval '7 days' ELSE time END)
     AT TIME ZONE 'Africa/Luanda') FROM next;""")
try:
    schedule_at(f"'{start_of_source}'::timestamptz")
except AssertionError as e:
    assert "SHARED_LESSON_CUTOVER_TOO_CLOSE" in str(e),e
else:
    raise AssertionError("an exact lesson start cannot be approved as a safe cutover")
assert board(a)==old_a and board(b)==old_b

# Backdate a genuinely authorised pilot request only inside this disposable DB.
# No board or slot is changed. This makes a late tick deterministic in CI.
assert pending(20)["separation_pending"]
ok(f"""WITH w AS (SELECT clock_timestamp() AT TIME ZONE 'Africa/Luanda' AS wall),
 s0 AS (SELECT (date_trunc('week',w.wall)::date+(h.dia_semana::int-1)+h.inicio) AS recent,w.wall
 FROM internal.shared_lesson_group_slots x
 JOIN public.horario_slots h ON h.id=x.slot_id CROSS JOIN w
 WHERE (x.group_id,x.turma_id)=('{group}','{b}') LIMIT 1),
 due AS (SELECT ((CASE WHEN recent>wall-interval '1 minute' THEN recent-interval '7 days' ELSE recent END)
     AT TIME ZONE 'Africa/Luanda') AS at FROM s0),
 changed AS (UPDATE internal.shared_lesson_separation_approval ap SET effective_at=due.at FROM due
 WHERE (ap.group_id,ap.turma_id)=('{group}','{b}') RETURNING ap.effective_at)
 UPDATE internal.shared_lesson_members mem SET left_at=changed.effective_at FROM changed
 WHERE (mem.group_id,mem.turma_id)=('{group}','{b}');""")
assert worker()["applied"]==0
assert board(a)==old_a and board(b)==old_b
assert ok(f"""SELECT separation_error||':'||attempts FROM internal.shared_lesson_members
 JOIN internal.shared_lesson_separation_approval USING(group_id,turma_id)
 WHERE (group_id,turma_id)=('{group}','{b}');""")=="SHARED_LESSON_CUTOVER_TOO_CLOSE:1"
assert worker()["applied"]==0
assert cancel().stdout.strip().endswith("t")
print("PASS: a late tick refuses the cutover and preserves both complete official boards")


rec=pending(3)
assert rec["separation_pending"] is True and worker()["applied"]==0
time.sleep(3.2)
result=worker()
if result["applied"]!=1:
    raise AssertionError((result,ok(f"SELECT separation_error FROM internal.shared_lesson_members WHERE (group_id,turma_id)=('{group}','{b}');")))
assert worker()["applied"]==0
assert board(a)==old_a and board(b)["id"]!=old_b["id"]
for before in (old_b,):
    assert json.loads(ok(f"""SELECT jsonb_build_object('id',h.id,'items',
      (SELECT jsonb_agg(to_jsonb(q) ORDER BY q.id) FROM public.quadro_horarios q WHERE q.versao_id=h.id))
      FROM public.horario_versoes h WHERE h.id='{before["id"]}' AND status='arquivada';"""))==before
assert ok(f"""SELECT count(*) FROM public.horario_eventos WHERE escola_id='{s}'
  AND payload->>'executor'='shared_lesson_scheduler' AND payload->>'authorized_by'='{director}' AND tipo='PUBLISH';""")=="1"
assert ok("SELECT count(*) FROM internal.shared_lesson_separation_context;")=="0"
print("PASS: independent no-JWT scheduled entry point publishes atomically, preserves original rows, is idempotent, and records the system and original approver separately")

# Add the third course to the group and remove the original anchor, so the
# actual trigger must accept only the exact approved peer link to the new anchor.
c="a7000000-0000-4000-8000-000000000113"
a_item=next(q for q in board(a)["items"] if q["disciplina_id"]==d)
b_item=next(q for q in board(b)["items"] if q["disciplina_id"]==d)
def schedule_join(primary,secondary,source,peer_from,g=None):
    rv=json.loads(ok(view+f"""SELECT jsonb_build_array(
 public.pedagogical_timetable_editor_v1('{s}','{primary}','{y}')->>'revision',
 public.pedagogical_timetable_editor_v1('{s}','{secondary}','{y}')->>'revision');"""))
    group_arg="NULL" if g is None else f"'{g}'"
    return json.loads(ok(view+f"""SELECT public.pedagogical_shared_lesson_write_v1(
 '{s}','{y}','{primary}','{secondary}','{rv[0]}','{rv[1]}','{d}',
 jsonb_build_array(jsonb_build_object('primary_slot_id','{source}','secondary_slot_id','{source}',
 'secondary_from_slot_id','{peer_from}')),'join',{group_arg});"""))
joined=schedule_join(a,b,a_item["slot_id"],b_item["slot_id"])
g2=joined["group_id"]
ok(view+f"""SELECT public.upsert_quadro_horarios_versao_atomic(
'{s}','{c}','{y}',public.pedagogical_timetable_editor_v1('{s}','{c}','{y}')->>'revision',
jsonb_build_array(jsonb_build_object('slot_id','{b_item["slot_id"]}','disciplina_id','{d}',
 'professor_id','{a_item["professor_id"]}','sala_id','{a_item["sala_id"]}','aula_conjunta_turma_id',NULL)),true);""")
assert len(schedule_join(a,c,a_item["slot_id"],b_item["slot_id"],g2)["members"])==3
before={t:board(t) for t in (a,b,c)}
ra,rb=get_revisions()
scheduled=json.loads(ok(view+f"""SELECT public.pedagogical_shared_lesson_write_v1(
 '{s}','{y}','{b}','{a}','{rb}','{ra}','{d}','[]','separate','{g2}',clock_timestamp()+interval '5 seconds');"""))
assert scheduled["separation_pending"] is True
time.sleep(5.2)
result=worker()
if result["applied"]!=1:
    raise AssertionError((result,ok(f"SELECT separation_error FROM internal.shared_lesson_members WHERE (group_id,turma_id)=('{g2}','{a}');")))
after={t:board(t) for t in (a,b,c)}
assert all(before[t]["id"]!=after[t]["id"] for t in (a,b,c))
assert next(q for q in after[b]["items"] if q["disciplina_id"]==d)["aula_conjunta_turma_id"] is None
assert next(q for q in after[c]["items"] if q["disciplina_id"]==d)["aula_conjunta_turma_id"]==b
for original in before.values():
    assert json.loads(ok(f"""SELECT jsonb_build_object('id',h.id,'items',
      (SELECT jsonb_agg(to_jsonb(q) ORDER BY q.id) FROM public.quadro_horarios q WHERE q.versao_id=h.id))
      FROM public.horario_versoes h WHERE h.id='{original["id"]}' AND status='arquivada';"""))==original
assert worker()["applied"]==0
print("PASS: 3 original boards preserved; scheduled anchor departure atomically promotes the approved peer and retains the exact remaining joint link")
