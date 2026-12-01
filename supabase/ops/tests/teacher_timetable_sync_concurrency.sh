#!/usr/bin/env bash
set -euo pipefail
# Disposable PostgreSQL database only.
PSQL=(psql -X -v ON_ERROR_STOP=1)
hold_lock() {
  PGAPPNAME=teacher-sync-hold "${PSQL[@]}" -c "BEGIN; SELECT pg_advisory_xact_lock(hashtextextended('$1:'||public.sync_fixture_id(1)::text,0)); SELECT pg_sleep(8); COMMIT;" > /tmp/teacher-sync-hold.log 2>&1 &
  holder=$!
  for i in $(seq 1 60); do
    if [[ "$("${PSQL[@]}" -Atc "SELECT EXISTS(SELECT 1 FROM pg_locks l JOIN pg_stat_activity a ON a.pid=l.pid WHERE a.application_name='teacher-sync-hold' AND l.locktype='advisory' AND l.granted)")" == t ]]; then return; fi
    sleep 0.1
  done
  cat /tmp/teacher-sync-hold.log
  return 1
}
auth_sql() {
  "${PSQL[@]}" -c "BEGIN; SELECT set_config('app.test_uid',public.sync_fixture_id($2)::text,true),set_config('app.test_school',public.sync_fixture_id($1)::text,true),set_config('request.jwt.claim.role','authenticated',true); SET LOCAL ROLE authenticated; $3 COMMIT;"
}
assign26="SELECT * FROM public.assign_professor_turma_disciplina_atomic(public.sync_fixture_id(1),public.sync_fixture_id(26),public.sync_fixture_id(50),public.sync_fixture_id(91));"
hold_lock horarios
if auth_sql 1 100 "$assign26" >/tmp/teacher-sync-blocked.log 2>&1; then
  echo 'Assignment unexpectedly committed during competing publication'; exit 1
fi
grep -q HORARIO_RETRY /tmp/teacher-sync-blocked.log
# Independent tenant must not be blocked by the school-1 lock.
auth_sql 2 101 "SELECT * FROM public.assign_professor_turma_disciplina_atomic(public.sync_fixture_id(2),public.sync_fixture_id(23),public.sync_fixture_id(52),public.sync_fixture_id(93));"
wait "$holder"
"${PSQL[@]}" -c "DO \$\$ BEGIN IF EXISTS(SELECT 1 FROM public.turma_disciplinas WHERE turma_id=public.sync_fixture_id(26) AND professor_id IS NOT NULL) THEN RAISE EXCEPTION 'CONCURRENT_ASSIGNMENT_PARTIALLY_COMMITTED'; END IF; END \$\$;"
auth_sql 1 100 "$assign26"
publish27="SELECT public.upsert_quadro_horarios_versao_atomic(public.sync_fixture_id(1),public.sync_fixture_id(27),public.sync_fixture_id(88),jsonb_build_array(jsonb_build_object('slot_id',public.sync_fixture_id(78),'disciplina_id',public.sync_fixture_id(60),'professor_id',NULL,'sala_id',NULL)),true);"
hold_lock klasse:teacher-assign
if auth_sql 1 100 "$publish27" >/tmp/teacher-sync-blocked.log 2>&1; then
  echo 'Publication unexpectedly committed during competing assignment'; exit 1
fi
grep -q HORARIO_RETRY /tmp/teacher-sync-blocked.log
wait "$holder"
"${PSQL[@]}" -c "DO \$\$ BEGIN IF (SELECT status FROM public.horario_versoes WHERE id=public.sync_fixture_id(88)) <> 'draft' OR EXISTS(SELECT 1 FROM public.quadro_horarios WHERE versao_id=public.sync_fixture_id(88)) THEN RAISE EXCEPTION 'CONCURRENT_PUBLICATION_PARTIALLY_COMMITTED'; END IF; END \$\$;"
auth_sql 1 100 "$publish27"
auth_sql 1 100 "SELECT * FROM public.assign_professor_turma_disciplina_atomic(public.sync_fixture_id(1),public.sync_fixture_id(27),public.sync_fixture_id(50),public.sync_fixture_id(91));"
"${PSQL[@]}" <<'SQL'
DO $$ BEGIN
 IF (SELECT count(*) FROM public.quadro_horarios q JOIN public.horario_versoes v ON v.id=q.versao_id WHERE v.status='publicada' AND q.escola_id=public.sync_fixture_id(1) AND q.turma_id IN(public.sync_fixture_id(26),public.sync_fixture_id(27)) AND q.professor_id=public.sync_fixture_id(91))<>2
 OR (SELECT count(*) FROM public.quadro_horarios q JOIN public.horario_versoes v ON v.id=q.versao_id WHERE v.status='publicada' AND q.escola_id=public.sync_fixture_id(2) AND q.turma_id=public.sync_fixture_id(23) AND q.professor_id=public.sync_fixture_id(93))<>1
 OR EXISTS(SELECT 1 FROM internal.teacher_timetable_sync_queue)
 THEN RAISE EXCEPTION 'CONCURRENT_RETRY_OR_TENANT_ISOLATION_FAILED'; END IF;
END $$;
SQL
# Assignment and duration writers must use the same lock, including slots
# that have never been published. A competing tenant can still edit.
hold_lock klasse:teacher-assign
if "${PSQL[@]}" -c "BEGIN; INSERT INTO public.horario_slots(id,escola_id,dia_semana,inicio,fim,is_intervalo,turno_id) VALUES(public.sync_fixture_id(480),public.sync_fixture_id(1),2,'13:00','13:45',false,'tarde'); ROLLBACK;" >/tmp/teacher-duration-blocked.log 2>&1; then
  echo 'Duration mutation bypassed competing assignment lock'; exit 1
fi
grep -q TEACHER_DURATION_RETRY /tmp/teacher-duration-blocked.log
"${PSQL[@]}" -c "BEGIN; INSERT INTO public.horario_slots(id,escola_id,dia_semana,inicio,fim,is_intervalo,turno_id) VALUES(public.sync_fixture_id(481),public.sync_fixture_id(2),2,'13:00','13:45',false,'tarde'); ROLLBACK;"
wait "$holder"
echo 'teacher_timetable_sync_concurrency: OK'
