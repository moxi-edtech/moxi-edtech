#!/usr/bin/env bash
set -euo pipefail
pgurl="$1"
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
# CI-only reduced fixture. The row mutation models the already-reviewed
# transfer's lock and append atomically; the attendance side is the exact
# installed evidence lock + new occurrence/closure trigger.
psql "$pgurl" -X -v ON_ERROR_STOP=1 <<'SQL'
INSERT INTO public.aulas VALUES('00000000-0000-4000-8000-000000000050','00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000013',(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date,NULL,time '10:00',NULL,NULL,'00000000-0000-4000-8000-000000000009');
SQL
psql "$pgurl" -X -v ON_ERROR_STOP=1 >"$dir/move.log" 2>&1 <<'SQL' &
BEGIN;
UPDATE public.matriculas SET turma_id='00000000-0000-4000-8000-000000000003' WHERE id='00000000-0000-4000-8000-000000000006';
INSERT INTO internal.academic_class_membership_events_v1(school_id,enrollment_id,student_id,academic_year_id,seq,source_class_id,target_class_id,effective_at,effective_local_date,event_kind,actor_id,confirmed_revision,tx)
SELECT escola_id,id,aluno_id,session_id,3,'00000000-0000-4000-8000-000000000004',turma_id,at,(at AT TIME ZONE 'Africa/Luanda')::date,'individual','00000000-0000-4000-8000-000000000009',repeat('c',32),4
FROM public.matriculas CROSS JOIN LATERAL (SELECT clock_timestamp() AS at) q
WHERE id='00000000-0000-4000-8000-000000000006';
\echo MOVE_LOCK_HELD
SELECT pg_sleep(5);
COMMIT;
SQL
move_pid=$!
for _ in $(seq 1 100); do
 if grep -q MOVE_LOCK_HELD "$dir/move.log"; then break; fi
 kill -0 "$move_pid" 2>/dev/null || { cat "$dir/move.log"; exit 1; }
 sleep .03
done
grep -q MOVE_LOCK_HELD "$dir/move.log"
psql "$pgurl" -X -v ON_ERROR_STOP=1 >"$dir/attendance.log" 2>&1 <<'SQL' &
BEGIN;
SET LOCAL statement_timeout='10s';
SET LOCAL application_name='qa_temporal_attendance_race';
SELECT set_config('qa.school','00000000-0000-4000-8000-000000000001',true);
SELECT set_config('qa.actor','00000000-0000-4000-8000-000000000009',true);
SELECT set_config('qa.role','admin_escola',true);
SELECT set_config('qa.live','true',true);
SET LOCAL ROLE authenticated;
INSERT INTO public.frequencias VALUES('00000000-0000-4000-8000-000000000051','00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000006','00000000-0000-4000-8000-000000000050',(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date,'00000000-0000-4000-8000-000000000010','presente');
COMMIT;
SQL
attendance_pid=$!
observed=0
for _ in $(seq 1 40); do
  if [[ $(psql "$pgurl" -XAt -c "SELECT count(*) FROM pg_stat_activity WHERE application_name='qa_temporal_attendance_race' AND wait_event_type='Lock'") == 1 ]]; then observed=1; break; fi
  sleep .04
done
wait "$move_pid"
if wait "$attendance_pid"; then cat "$dir/attendance.log"; echo "Unproven concurrent attendance accepted"; exit 1; fi
[[ "$observed" = 1 ]]
grep -q TEMPORAL_ATTENDANCE_MEMBERSHIP_UNPROVEN "$dir/attendance.log"
[[ $(psql "$pgurl" -XAt -c "SELECT count(*) FROM public.frequencias WHERE id='00000000-0000-4000-8000-000000000051'") == 0 ]]
[[ $(psql "$pgurl" -XAt -c "SELECT count(*) FROM internal.academic_class_membership_events_v1 WHERE enrollment_id='00000000-0000-4000-8000-000000000006'") == 3 ]]
echo 'PASS independent connections: attendance waited on matrícula lock and refused stale class/date'
