\set ON_ERROR_STOP on
BEGIN;
\ir curriculum_load_offering_closed_read_fixture.sql
-- Capture the complete evidence rows as the fixture owner, then run the
-- actual writer with a synthetic authenticated institutional session.
CREATE TEMP TABLE evidence_before AS SELECT
 (SELECT to_jsonb(x) FROM public.turma_disciplinas x WHERE id=batch_id(703)) AS offer,
 (SELECT to_jsonb(x) FROM public.avaliacoes x WHERE id=batch_id(704)) AS assessment,
 (SELECT to_jsonb(x) FROM public.notas x WHERE id=batch_id(701)) AS grade,
 (SELECT to_jsonb(x) FROM public.aulas x WHERE id=batch_id(705)) AS lesson,
 (SELECT to_jsonb(x) FROM public.frequencias x WHERE id=batch_id(702)) AS attendance,
 (SELECT to_jsonb(x) FROM public.curso_matriz x WHERE id=batch_id(361)) AS matrix;
SELECT set_config('request.jwt.claims',jsonb_build_object('sub',batch_id(55),'escola_id',batch_id(1))::text,true);
SET LOCAL ROLE authenticated;
DO $test$
DECLARE r jsonb; official uuid; target uuid; matrix_id uuid; current_load integer;
BEGIN
 -- Preserve live session and school boundaries.
 BEGIN
  PERFORM public.curriculo_atomic_edit_v1(batch_id(2),batch_id(31),batch_id(301),batch_id(311),batch_id(361),batch_id(341),4,NULL,NULL,NULL,NULL,'load',jsonb_build_object('actorId',batch_id(55)));
  RAISE EXCEPTION 'CROSS_TENANT_LOAD_ACCEPTED';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 -- The existing fixture is an inherited 3-period subject with academic
 -- evidence. 3 -> 4 keeps the same RAA threshold and must preserve IDs.
 r:=public.curriculo_atomic_edit_v1(batch_id(1),batch_id(31),batch_id(301),batch_id(311),batch_id(361),batch_id(341),4,NULL,NULL,NULL,NULL,'load',jsonb_build_object('actorId',batch_id(55)));
 official:=(r->>'publishedId')::uuid;
 IF r->>'ok' IS DISTINCT FROM 'true' OR official IS NULL THEN RAISE EXCEPTION 'LOAD_NOT_APPLIED %',r; END IF;
 SELECT id INTO STRICT target FROM public.curso_matriz WHERE curso_curriculo_id=official AND disciplina_id=batch_id(320);
 IF NOT EXISTS(SELECT 1 FROM public.turma_disciplinas WHERE id=batch_id(703) AND curso_matriz_id=target AND professor_id=batch_id(780) AND carga_horaria_semanal=4)
 OR (SELECT count(*) FROM public.turma_disciplinas WHERE turma_id=(SELECT turma_id FROM public.turma_disciplinas WHERE id=batch_id(703)))<>1
 THEN RAISE EXCEPTION 'OFFER_NOT_REBOUND_IN_PLACE'; END IF;
 -- A legitimate correction across the RAA threshold must now succeed.
 r:=public.curriculo_atomic_edit_v1(batch_id(1),batch_id(31),batch_id(301),batch_id(311),target,official,2,NULL,NULL,NULL,NULL,'load',jsonb_build_object('actorId',batch_id(55)));
 official:=(r->>'publishedId')::uuid;
 IF r->>'ok' IS DISTINCT FROM 'true' OR official IS NULL THEN RAISE EXCEPTION 'THRESHOLD_LOAD_NOT_APPLIED %',r; END IF;
 SELECT id INTO STRICT target FROM public.curso_matriz WHERE curso_curriculo_id=official AND disciplina_id=batch_id(320);
 IF NOT EXISTS(SELECT 1 FROM public.turma_disciplinas WHERE id=batch_id(703) AND curso_matriz_id=target AND professor_id=batch_id(780) AND carga_horaria_semanal=2)
 OR (SELECT CASE WHEN carga_horaria_semanal<=1 THEN 3 WHEN carga_horaria_semanal=2 THEN 4 ELSE 5 END FROM public.turma_disciplinas WHERE id=batch_id(703)) IS DISTINCT FROM 4
 THEN RAISE EXCEPTION 'CORRECTED_ATTENDANCE_THRESHOLD_NOT_APPLIED'; END IF;
 -- The generic edit may not smuggle a change in academic semantics.
 BEGIN
  PERFORM public.curriculo_atomic_edit_v1(batch_id(1),batch_id(31),batch_id(301),batch_id(311),target,official,5,ARRAY[1,2],true,true,'core','edit','{}');
  RAISE EXCEPTION 'SEMANTIC_CHANGE_ACCEPTED';
 EXCEPTION WHEN check_violation THEN NULL; END;
END $test$;
RESET ROLE;
DO $evidence$
DECLARE b record;
BEGIN
 SELECT * INTO STRICT b FROM evidence_before;
 IF (SELECT to_jsonb(x)-ARRAY['curso_matriz_id','carga_horaria_semanal'] FROM public.turma_disciplinas x WHERE id=batch_id(703))
 IS DISTINCT FROM (b.offer-ARRAY['curso_matriz_id','carga_horaria_semanal'])
 OR (SELECT to_jsonb(x) FROM public.avaliacoes x WHERE id=batch_id(704)) IS DISTINCT FROM b.assessment
 OR (SELECT to_jsonb(x) FROM public.notas x WHERE id=batch_id(701)) IS DISTINCT FROM b.grade
 OR (SELECT to_jsonb(x) FROM public.aulas x WHERE id=batch_id(705)) IS DISTINCT FROM b.lesson
 OR (SELECT to_jsonb(x) FROM public.frequencias x WHERE id=batch_id(702)) IS DISTINCT FROM b.attendance
 OR (SELECT to_jsonb(x) FROM public.curso_matriz x WHERE id=batch_id(361)) IS DISTINCT FROM b.matrix
 THEN RAISE EXCEPTION 'ACADEMIC_EVIDENCE_CHANGED'; END IF;
END $evidence$;
-- After the real writer changes the live load and threshold, the official
-- individual read is unchanged for closed students in the same open turma.
DO $frozen$
DECLARE b record;
BEGIN
 SELECT * INTO STRICT b FROM closed_evidence_before;
 IF (SELECT jsonb_agg(to_jsonb(h) ORDER BY h.id) FROM public.historico_anos h) IS DISTINCT FROM b.history
 OR (SELECT jsonb_agg(to_jsonb(l) ORDER BY l.id) FROM public.historico_snapshot_locks l) IS DISTINCT FROM b.locks
 OR (SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id) FROM public.matriculas m) IS DISTINCT FROM b.enrollments
 OR EXISTS(SELECT result FROM closed_read_before EXCEPT SELECT to_jsonb(v) FROM public.v_student_lifecycle_status_v2 v WHERE matricula_id IN(batch_id(982),batch_id(983),batch_id(984),batch_id(985)))
 THEN RAISE EXCEPTION 'CLOSED_INDIVIDUAL_RESULT_CHANGED'; END IF;
END $frozen$;
SELECT set_config('request.jwt.claims',jsonb_build_object('sub',batch_id(980),'escola_id',batch_id(1))::text,true);
SET LOCAL ROLE authenticated;
DO $read$
BEGIN
 IF (SELECT resultado_oficial FROM public.v_student_lifecycle_status_v2 WHERE matricula_id=batch_id(982)) IS DISTINCT FROM 'aprovado'
 OR (SELECT resultado_oficial FROM public.v_student_lifecycle_status_v2 WHERE matricula_id=batch_id(983)) IS DISTINCT FROM 'reprovado'
 OR EXISTS(SELECT 1 FROM public.v_student_lifecycle_status_v2 WHERE matricula_id IN(batch_id(984),batch_id(985)) AND resultado_oficial IS NOT NULL)
 OR EXISTS(SELECT 1 FROM public.v_student_lifecycle_status_v2 WHERE matricula_id=batch_id(986))
 THEN RAISE EXCEPTION 'CLOSED_READ_AFTER_LOAD_INVALID'; END IF;
END $read$;
RESET ROLE;
SET CONSTRAINTS ALL IMMEDIATE;
ROLLBACK;
SELECT 'PASS: in-place load rebind, full academic evidence and assessment snapshot preserved, threshold change allowed, closed individual reads unchanged, semantic change rollback';
