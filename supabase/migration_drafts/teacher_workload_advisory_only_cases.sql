\set ON_ERROR_STOP on
-- Disposable schema only: teacher_timetable_sync_fixture + workload,
-- timetable sync and pair-integrity migrations + advisory candidate.
-- Never run against a school or reuse a mutated fixture.
BEGIN;
SELECT set_config('app.test_uid',public.sync_fixture_id(100)::text,true),set_config('app.test_school',public.sync_fixture_id(1)::text,true),set_config('request.jwt.claim.role','authenticated',true);
SET LOCAL ROLE authenticated;
-- Teacher 92 has a legacy reference of 1 period. Full class has 4.
SELECT public.assign_teacher_regime_atomic(public.sync_fixture_id(1),public.sync_fixture_id(20),'monodocencia',public.sync_fixture_id(92),NULL);
COMMIT;
DO $$ BEGIN
 IF (SELECT count(*) FROM public.turma_disciplinas WHERE turma_id=public.sync_fixture_id(20) AND professor_id=public.sync_fixture_id(92))<>2
 OR (SELECT count(*) FROM public.turma_disciplinas_professores WHERE turma_id=public.sync_fixture_id(20) AND professor_id=public.sync_fixture_id(92))<>2
 OR NOT EXISTS(SELECT 1 FROM public.turmas WHERE id=public.sync_fixture_id(20) AND regime_docencia='monodocencia' AND professor_titular_id=public.sync_fixture_id(92))
 OR (SELECT count(*) FROM public.quadro_horarios q JOIN public.horario_versoes v ON v.id=q.versao_id WHERE q.turma_id=public.sync_fixture_id(20) AND v.status='publicada' AND q.professor_id=public.sync_fixture_id(92))<>2
 OR NOT EXISTS(SELECT 1 FROM public.teachers WHERE profile_id=public.sync_fixture_id(192) AND carga_horaria_maxima=1)
 THEN RAISE EXCEPTION 'ADVISORY_MONO_OR_SYNC_FAILED'; END IF;
END $$;
BEGIN;
SELECT set_config('app.test_uid',public.sync_fixture_id(100)::text,true),set_config('app.test_school',public.sync_fixture_id(1)::text,true),set_config('request.jwt.claim.role','authenticated',true);
SET LOCAL ROLE authenticated;
SELECT public.configure_teacher_workload_atomic(public.sync_fixture_id(1),public.sync_fixture_id(91),'minutos',45,1200);
SELECT public.replace_teacher_titular_atomic(public.sync_fixture_id(1),public.sync_fixture_id(20),public.sync_fixture_id(92),public.sync_fixture_id(91));
SELECT public.assign_professor_turmas_disciplina_batch(public.sync_fixture_id(1),public.sync_fixture_id(92),public.sync_fixture_id(60),jsonb_build_array(jsonb_build_object('turma_id',public.sync_fixture_id(25),'curso_matriz_id',public.sync_fixture_id(50)),jsonb_build_object('turma_id',public.sync_fixture_id(26),'curso_matriz_id',public.sync_fixture_id(50))));
-- A reference below the existing assignments is valid.
SELECT public.configure_teacher_workload_atomic(public.sync_fixture_id(1),public.sync_fixture_id(92),'tempos',1,NULL);
-- Repeated assignment remains idempotent.
SELECT * FROM public.assign_professor_turma_disciplina_atomic(public.sync_fixture_id(1),public.sync_fixture_id(26),public.sync_fixture_id(50),public.sync_fixture_id(92));
COMMIT;
DO $$ BEGIN
 IF (SELECT count(*) FROM public.turma_disciplinas WHERE turma_id=public.sync_fixture_id(20) AND professor_id=public.sync_fixture_id(91))<>2
 OR (SELECT count(*) FROM public.turma_disciplinas_professores WHERE turma_id=public.sync_fixture_id(20) AND professor_id=public.sync_fixture_id(91))<>2
 OR NOT EXISTS(SELECT 1 FROM public.teachers WHERE profile_id=public.sync_fixture_id(191) AND carga_lectiva_limite_minutos=45)
 OR (SELECT count(*) FROM public.quadro_horarios q JOIN public.horario_versoes v ON v.id=q.versao_id WHERE q.turma_id=public.sync_fixture_id(25) AND v.status='publicada' AND q.professor_id=public.sync_fixture_id(92))<>2
 OR (SELECT count(*) FROM public.turma_disciplinas_professores WHERE turma_id=public.sync_fixture_id(26) AND professor_id=public.sync_fixture_id(92))<>1
 THEN RAISE EXCEPTION 'ADVISORY_SWAP_OR_BATCH_FAILED'; END IF;
END $$;
BEGIN;
SELECT set_config('app.test_uid',public.sync_fixture_id(100)::text,true),set_config('app.test_school',public.sync_fixture_id(1)::text,true),set_config('request.jwt.claim.role','authenticated',true);
SET LOCAL ROLE authenticated;
-- Real overlap must not overwrite the official timetable.
SELECT * FROM public.assign_professor_turma_disciplina_atomic(public.sync_fixture_id(1),public.sync_fixture_id(21),public.sync_fixture_id(50),public.sync_fixture_id(91));
DO $$ BEGIN
 BEGIN
  PERFORM public.assign_professor_turma_disciplina_atomic(public.sync_fixture_id(2),public.sync_fixture_id(23),public.sync_fixture_id(52),public.sync_fixture_id(93));
  RAISE EXCEPTION 'CROSS_TENANT_ALLOWED';
 EXCEPTION WHEN OTHERS THEN IF SQLERRM NOT LIKE 'ASSIGN_PROF_FORBIDDEN%' THEN RAISE; END IF; END;
END $$;
COMMIT;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.audit_logs WHERE escola_id=public.sync_fixture_id(1) AND registro_id=public.sync_fixture_id(21)::text AND acao='HORARIO_DOCENTE_SYNC_PENDING' AND details->>'reason'='HORARIO_CONFLICT')
 OR NOT EXISTS(SELECT 1 FROM public.quadro_horarios WHERE versao_id=public.sync_fixture_id(83) AND professor_id IS NULL)
 OR EXISTS(SELECT 1 FROM public.turma_disciplinas WHERE turma_id=public.sync_fixture_id(23) AND professor_id IS NOT NULL)
 THEN RAISE EXCEPTION 'CONFLICT_OR_TENANT_GUARD_LOST'; END IF;
END $$;
