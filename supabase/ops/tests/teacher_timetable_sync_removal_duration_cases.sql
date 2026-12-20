\set ON_ERROR_STOP on
-- Synthetic PostgreSQL 17 data only. Runs after teacher_timetable_sync_cases.
-- Every new mutation rolls back so the existing concurrency suite is unchanged.
BEGIN;
SELECT set_config('app.test_uid',public.sync_fixture_id(100)::text,true),
  set_config('app.test_school',public.sync_fixture_id(1)::text,true),
  set_config('request.jwt.claim.role','authenticated',true);
SET LOCAL ROLE authenticated;
DO $$
DECLARE s uuid:=public.sync_fixture_id(1); c uuid:=public.sync_fixture_id(20);
  d uuid:=public.sync_fixture_id(60); h uuid:=public.sync_fixture_id(61);
  a uuid:=public.sync_fixture_id(90); b uuid:=public.sync_fixture_id(91); r jsonb;
BEGIN
  BEGIN
    PERFORM public.remove_teacher_assignment_atomic(s,c,d,a);
    RAISE EXCEPTION 'STALE_REMOVAL_ALLOWED';
  EXCEPTION WHEN check_violation THEN IF SQLERRM<>'TEACHER_REMOVE_PREVIOUS_MISMATCH' THEN RAISE; END IF; END;
  BEGIN
    PERFORM public.remove_teacher_assignment_atomic(public.sync_fixture_id(2),public.sync_fixture_id(23),public.sync_fixture_id(62),public.sync_fixture_id(93));
    RAISE EXCEPTION 'CROSS_TENANT_REMOVAL_ALLOWED';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  r:=public.remove_teacher_assignment_atomic(s,c,d,b);
  IF NOT (r->>'removed')::boolean OR (r->>'count')::int<>1 THEN RAISE EXCEPTION 'REMOVE_FAILED'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.turma_disciplinas WHERE id=public.sync_fixture_id(220) AND professor_id IS NULL)
    OR EXISTS(SELECT 1 FROM public.turma_disciplinas_professores WHERE escola_id=s AND turma_id=c AND disciplina_id=d)
    OR NOT EXISTS(SELECT 1 FROM public.quadro_horarios q JOIN public.horario_versoes v ON v.id=q.versao_id AND v.status='publicada'
      WHERE q.escola_id=s AND q.turma_id=c AND q.disciplina_id=d AND q.professor_id IS NULL)
    OR NOT EXISTS(SELECT 1 FROM public.quadro_horarios q JOIN public.horario_versoes v ON v.id=q.versao_id AND v.status='arquivada'
      WHERE q.escola_id=s AND q.turma_id=c AND q.disciplina_id=d AND q.professor_id=b)
  THEN RAISE EXCEPTION 'REMOVAL_HISTORY_OR_SYNC_FAILED'; END IF;
  r:=public.remove_teacher_assignment_atomic(s,c,d,b);
  IF (r->>'removed')::boolean THEN RAISE EXCEPTION 'REMOVAL_NOT_IDEMPOTENT'; END IF;
  -- Move both subjects to the same explicit titular, then exercise all-or-none removal.
  PERFORM public.trocar_professor_turma_disciplina_atomic(s,c,public.sync_fixture_id(51),a,b);
  PERFORM public.assign_teacher_regime_atomic(s,c,'monodocencia',b,NULL);
  -- Drain scheduled assignment changes before testing removal.
END $$;
RESET ROLE;
SET CONSTRAINTS ALL IMMEDIATE;
SET CONSTRAINTS ALL DEFERRED;
SET LOCAL ROLE authenticated;
DO $$
DECLARE s uuid:=public.sync_fixture_id(1); c uuid:=public.sync_fixture_id(20);
  d uuid:=public.sync_fixture_id(60); b uuid:=public.sync_fixture_id(91); r jsonb;
BEGIN
  BEGIN
    PERFORM public.remove_teacher_assignment_atomic(s,c,d,b);
    RAISE EXCEPTION 'PARTIAL_MONODOCENCIA_REMOVAL_ALLOWED';
  EXCEPTION WHEN check_violation THEN IF SQLERRM<>'TEACHER_REMOVE_TITULAR' THEN RAISE; END IF; END;
  BEGIN
    PERFORM public.remove_teacher_assignment_atomic(s,c,d,b,'titular',ARRAY[public.sync_fixture_id(50)]);
    RAISE EXCEPTION 'STALE_TITULAR_SCOPE_ALLOWED';
  EXCEPTION WHEN check_violation THEN IF SQLERRM<>'TEACHER_REMOVE_PREVIOUS_MISMATCH' THEN RAISE; END IF; END;
  r:=public.remove_teacher_assignment_atomic(s,c,d,b,'titular',ARRAY[public.sync_fixture_id(50),public.sync_fixture_id(51)]);
  IF (r->>'count')::int<>2 THEN RAISE EXCEPTION 'TITULAR_NOT_ATOMIC'; END IF;
END $$;
RESET ROLE;
SET CONSTRAINTS ALL IMMEDIATE;
DO $$ BEGIN
  IF NOT EXISTS(SELECT 1 FROM public.turmas WHERE id=public.sync_fixture_id(20) AND regime_docencia='pluridocencia' AND professor_titular_id IS NULL)
    OR (SELECT count(*) FROM public.turma_disciplinas WHERE turma_id=public.sync_fixture_id(20) AND professor_id IS NULL)<>2
    OR EXISTS(SELECT 1 FROM public.turma_disciplinas_professores WHERE turma_id=public.sync_fixture_id(20))
    OR EXISTS(SELECT 1 FROM public.quadro_horarios q JOIN public.horario_versoes v ON v.id=q.versao_id AND v.status='publicada'
      WHERE q.turma_id=public.sync_fixture_id(20) AND q.professor_id IS NOT NULL)
  THEN RAISE EXCEPTION 'TITULAR_REMOVAL_FINAL_STATE_INVALID'; END IF;
END $$;
ROLLBACK;

-- Duration revalidation uses the final slot configuration in the same transaction.
BEGIN;
SELECT set_config('app.test_uid',public.sync_fixture_id(100)::text,true),
  set_config('app.test_school',public.sync_fixture_id(1)::text,true),
  set_config('request.jwt.claim.role','authenticated',true);
-- Isolated afternoon class, no official timetable referencing the new slots.
UPDATE public.turmas SET turno='T',tempo_lectivo_minutos=NULL WHERE id=public.sync_fixture_id(27);
INSERT INTO public.horario_slots(id,escola_id,dia_semana,inicio,fim,is_intervalo,turno_id)
VALUES(public.sync_fixture_id(470),public.sync_fixture_id(1),1,'13:00','13:45',false,'tarde'),
      (public.sync_fixture_id(471),public.sync_fixture_id(1),2,'13:00','13:45',false,'tarde');
SET LOCAL ROLE authenticated;
SELECT public.configure_teacher_workload_atomic(public.sync_fixture_id(1),public.sync_fixture_id(91),'minutos',180,NULL);
SELECT * FROM public.assign_professor_turma_disciplina_atomic(public.sync_fixture_id(1),public.sync_fixture_id(27),public.sync_fixture_id(50),public.sync_fixture_id(91));
RESET ROLE;
SET CONSTRAINTS ALL IMMEDIATE;
SET CONSTRAINTS ALL DEFERRED;
DO $$ BEGIN
  BEGIN
    UPDATE public.horario_slots SET fim='14:00' WHERE id IN (public.sync_fixture_id(470),public.sync_fixture_id(471));
    SET CONSTRAINTS ALL IMMEDIATE;
    RAISE EXCEPTION 'DURATION_OVERLOAD_ALLOWED';
  EXCEPTION WHEN check_violation THEN IF SQLERRM<>'TEACHER_DURATION_LOAD_EXCEEDED_OR_UNDEFINED' THEN RAISE; END IF; END;
  BEGIN
    UPDATE public.horario_slots SET fim='13:30' WHERE id=public.sync_fixture_id(470);
    SET CONSTRAINTS ALL IMMEDIATE;
    RAISE EXCEPTION 'MIXED_DURATION_ALLOWED';
  EXCEPTION WHEN check_violation THEN IF SQLERRM<>'TEACHER_DURATION_LOAD_EXCEEDED_OR_UNDEFINED' THEN RAISE; END IF; END;
  BEGIN
    UPDATE public.turmas SET tempo_lectivo_minutos=60 WHERE id=public.sync_fixture_id(27);
    SET CONSTRAINTS ALL IMMEDIATE;
    RAISE EXCEPTION 'EXPLICIT_DURATION_OVERLOAD_ALLOWED';
  EXCEPTION WHEN check_violation THEN IF SQLERRM<>'TEACHER_DURATION_LOAD_EXCEEDED_OR_UNDEFINED' THEN RAISE; END IF; END;
  -- Both slots change together; no transient mixed-duration failure.
  UPDATE public.horario_slots SET fim='13:30' WHERE id IN (public.sync_fixture_id(470),public.sync_fixture_id(471));
  SET CONSTRAINTS ALL IMMEDIATE;
  IF public.teacher_period_minutes(public.sync_fixture_id(1),public.sync_fixture_id(27))<>30 THEN RAISE EXCEPTION 'VALID_DURATION_REJECTED'; END IF;
END $$;
SET CONSTRAINTS ALL DEFERRED;
SET LOCAL ROLE authenticated;
DO $$ BEGIN
  BEGIN
    DELETE FROM public.turma_disciplinas_professores WHERE turma_id=public.sync_fixture_id(27) AND disciplina_id=public.sync_fixture_id(60);
    SET CONSTRAINTS ALL IMMEDIATE;
    RAISE EXCEPTION 'ONE_SIDED_REMOVAL_ALLOWED';
  EXCEPTION WHEN check_violation THEN IF SQLERRM<>'TEACHER_ASSIGNMENT_PAIR_DIVERGENT' THEN RAISE; END IF; END;
END $$;
ROLLBACK;
SELECT 'teacher_timetable_sync_removal_duration_cases: OK' AS result;
