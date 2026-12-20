#!/usr/bin/env bash
set -euo pipefail
P=(psql -X -v ON_ERROR_STOP=1)
auth_sql() {
 "${P[@]}" -c "BEGIN; SELECT set_config('app.test_uid',sync_fixture_id($2)::text,true),set_config('app.test_school',sync_fixture_id($1)::text,true),set_config('request.jwt.claim.role','authenticated',true); SET LOCAL ROLE authenticated; $3 COMMIT;"
}
wait_ready() {
 for i in $(seq 1 100); do
  if [[ "$("${P[@]}" -Atc "SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE application_name='$1' AND wait_event='PgSleep')")" == t ]]; then return; fi
  sleep 0.1
 done
 echo "Transaction did not reach hold point"; exit 1
}
publish="DO \$\$ DECLARE r record; BEGIN SELECT * INTO r FROM public.curriculo_publish_atomic_v2(sync_fixture_id(1),sync_fixture_id(31),sync_fixture_id(10),2,false,sync_fixture_id(30)); IF r.ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'JOINT_PUBLICATION_FAILED'; END IF; END \$\$;"
assign="SELECT * FROM public.assign_professor_turma_disciplina_atomic(sync_fixture_id(1),sync_fixture_id(26),sync_fixture_id(50),sync_fixture_id(91));"
# First real assignment transaction holds the shared teacher lock. The
# publication must reject before changing official curriculum status.
PGAPPNAME=joint-assign auth_sql 1 100 "$assign SELECT pg_sleep(6);" >/tmp/joint-assign.log 2>&1 &
holder=$!
wait_ready joint-assign
if auth_sql 1 100 "$publish" >/tmp/joint-publish-retry.log 2>&1; then
 echo 'Publication committed despite active assignment'; exit 1
fi
grep -q ACADEMIC_CONTEXT_RETRY /tmp/joint-publish-retry.log
# Second tenant assignment is independent during that lock.
auth_sql 2 101 "SELECT * FROM public.assign_professor_turma_disciplina_atomic(sync_fixture_id(2),sync_fixture_id(23),sync_fixture_id(52),sync_fixture_id(93));"
wait "$holder"
"${P[@]}" -c "DO \$\$ BEGIN IF (SELECT status FROM public.curso_curriculos WHERE id=sync_fixture_id(40))<>'published' OR (SELECT status FROM public.curso_curriculos WHERE id=sync_fixture_id(440))<>'draft' THEN RAISE EXCEPTION 'CURRICULUM_PARTIALLY_PUBLISHED'; END IF; END \$\$;"
# Reverse race: real curriculum publication with rebind holds the teacher lock.
# A competing assignment using the old matrix must see the new committed state
# and fail, not overwrite it or create a duplicate.
PGAPPNAME=joint-publish auth_sql 1 100 "$publish SELECT pg_sleep(6);" >/tmp/joint-publish.log 2>&1 &
holder=$!
wait_ready joint-publish
if auth_sql 1 100 "SELECT * FROM public.assign_professor_turma_disciplina_atomic(sync_fixture_id(1),sync_fixture_id(27),sync_fixture_id(50),sync_fixture_id(91));" >/tmp/joint-stale-assignment.log 2>&1; then
 echo 'Stale matrix assignment unexpectedly committed'; exit 1
fi
grep -q ASSIGN_PROF_MATRIZ_ANO_INCOMPATIVEL /tmp/joint-stale-assignment.log
wait "$holder"
auth_sql 1 100 "SELECT * FROM public.assign_professor_turma_disciplina_atomic(sync_fixture_id(1),sync_fixture_id(27),sync_fixture_id(450),sync_fixture_id(91));"
"${P[@]}" <<'SQL'
DO $joint$
BEGIN
 IF (SELECT status FROM public.curso_curriculos WHERE id=sync_fixture_id(40))<>'archived'
 OR (SELECT status FROM public.curso_curriculos WHERE id=sync_fixture_id(440))<>'published'
 OR NOT EXISTS(SELECT 1 FROM public.turma_disciplinas WHERE id=sync_fixture_id(220) AND curso_matriz_id=sync_fixture_id(450) AND professor_id=sync_fixture_id(90))
 OR NOT EXISTS(SELECT 1 FROM public.turma_disciplinas WHERE id=sync_fixture_id(226) AND curso_matriz_id=sync_fixture_id(450) AND professor_id=sync_fixture_id(91))
 OR NOT EXISTS(SELECT 1 FROM public.turma_disciplinas WHERE id=sync_fixture_id(227) AND curso_matriz_id=sync_fixture_id(450) AND professor_id=sync_fixture_id(91))
 OR NOT EXISTS(SELECT 1 FROM public.turma_disciplinas WHERE id=sync_fixture_id(223) AND curso_matriz_id=sync_fixture_id(52) AND professor_id=sync_fixture_id(93))
 OR NOT EXISTS(SELECT 1 FROM public.avaliacoes WHERE id=sync_fixture_id(600) AND turma_disciplina_id=sync_fixture_id(220))
 OR (SELECT valor FROM public.notas WHERE avaliacao_id=sync_fixture_id(600)) IS DISTINCT FROM 15::numeric
 OR (SELECT count(*) FROM public.horario_versoes WHERE turma_id=sync_fixture_id(20))<>3
 OR (SELECT count(*) FROM public.horario_versoes WHERE turma_id=sync_fixture_id(26))<>2
 OR NOT EXISTS(SELECT 1 FROM public.quadro_horarios q JOIN public.horario_versoes v ON v.id=q.versao_id WHERE q.turma_id=sync_fixture_id(26) AND v.status='publicada' AND q.professor_id=sync_fixture_id(91))
 OR (SELECT count(*) FROM public.frequencias)<>3
 OR (SELECT count(*) FROM public.aulas)<>2
 OR EXISTS (
   SELECT aula_id,aula,frequencia FROM internal.joint_attendance_snapshot
   EXCEPT
   SELECT a.id,to_jsonb(a),to_jsonb(f)
   FROM public.aulas a JOIN public.frequencias f ON f.aula_id=a.id AND f.escola_id=a.escola_id
   JOIN public.turma_disciplinas td ON td.id=a.turma_disciplina_id AND td.escola_id=a.escola_id
 )
 OR NOT EXISTS(SELECT 1 FROM public.aulas a JOIN public.turma_disciplinas td
   ON td.id=a.turma_disciplina_id AND td.escola_id=a.escola_id
   WHERE a.id=sync_fixture_id(610) AND td.id=sync_fixture_id(220)
     AND td.curso_matriz_id=sync_fixture_id(450))
 OR EXISTS(SELECT 1 FROM internal.teacher_timetable_sync_queue)
 THEN RAISE EXCEPTION 'JOINT_INTEGRITY_OR_SNAPSHOT_FAILED'; END IF;
END $joint$;
SQL
echo 'academic_integrity_joint_concurrency OK'
