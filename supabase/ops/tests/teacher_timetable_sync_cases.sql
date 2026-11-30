\set ON_ERROR_STOP on
-- Synthetic data only; run after teacher_timetable_sync_fixture and both migrations.
BEGIN;
SELECT set_config('app.test_uid',public.sync_fixture_id(100)::text,true),set_config('app.test_school',public.sync_fixture_id(1)::text,true),set_config('request.jwt.claim.role','authenticated',true);
SET LOCAL ROLE authenticated;
SELECT * FROM public.assign_professor_turma_disciplina_atomic(public.sync_fixture_id(1),public.sync_fixture_id(20),public.sync_fixture_id(50),public.sync_fixture_id(90));
SELECT * FROM public.assign_professor_turma_disciplina_atomic(public.sync_fixture_id(1),public.sync_fixture_id(20),public.sync_fixture_id(51),public.sync_fixture_id(90));
COMMIT;
DO $$ BEGIN IF NOT COALESCE(((SELECT count(*) FROM public.horario_versoes WHERE turma_id=public.sync_fixture_id(20))=3),false) THEN RAISE EXCEPTION 'BATCH_CREATED_MORE_THAN_ONE_VERSION'; END IF; END $$;
DO $$ BEGIN IF NOT COALESCE(((SELECT count(*) FROM public.quadro_horarios q JOIN public.horario_versoes v ON v.id=q.versao_id AND v.escola_id=q.escola_id WHERE q.turma_id=public.sync_fixture_id(20) AND v.status='publicada' AND q.professor_id=public.sync_fixture_id(90))=2),false) THEN RAISE EXCEPTION 'MISSING_OFFICIAL_OWNER'; END IF; END $$;
DO $$ BEGIN IF NOT COALESCE(((SELECT count(*) FROM public.quadro_horarios q JOIN public.horario_versoes v ON v.id=q.versao_id WHERE q.turma_id=public.sync_fixture_id(20) AND v.status='publicada' AND q.sala_id=public.sync_fixture_id(300))=2),false) THEN RAISE EXCEPTION 'ROOM_LOST'; END IF; END $$;
DO $$ BEGIN IF NOT COALESCE(((SELECT status FROM public.horario_versoes WHERE id=public.sync_fixture_id(80))='arquivada' AND (SELECT status FROM public.horario_versoes WHERE id=public.sync_fixture_id(81))='draft' AND (SELECT status FROM public.horario_versoes WHERE id=public.sync_fixture_id(82))='publicada'),false) THEN RAISE EXCEPTION 'HISTORY_OR_DRAFT_CHANGED'; END IF; END $$;
DO $$ BEGIN IF NOT COALESCE(((SELECT count(*) FROM public.quadro_horarios WHERE versao_id=public.sync_fixture_id(80) AND professor_id IS NULL)=2),false) THEN RAISE EXCEPTION 'ARCHIVED_ROWS_CHANGED'; END IF; END $$;
DO $$ BEGIN IF NOT COALESCE(((SELECT count(*) FROM public.audit_logs WHERE acao='HORARIO_DOCENTE_SYNC' AND registro_id=public.sync_fixture_id(20)::text)=1),false) THEN RAISE EXCEPTION 'BATCH_AUDIT_COUNT'; END IF; END $$;
BEGIN;
SELECT set_config('app.test_uid',public.sync_fixture_id(100)::text,true),set_config('app.test_school',public.sync_fixture_id(1)::text,true),set_config('request.jwt.claim.role','authenticated',true);
SET LOCAL ROLE authenticated;
SELECT * FROM public.assign_professor_turma_disciplina_atomic(public.sync_fixture_id(1),public.sync_fixture_id(20),public.sync_fixture_id(50),public.sync_fixture_id(90));
COMMIT;
DO $$ BEGIN IF NOT COALESCE(((SELECT count(*) FROM public.horario_versoes WHERE turma_id=public.sync_fixture_id(20))=3),false) THEN RAISE EXCEPTION 'IDEMPOTENCY_FAILED'; END IF; END $$;
BEGIN;
SELECT set_config('app.test_uid',public.sync_fixture_id(100)::text,true),set_config('app.test_school',public.sync_fixture_id(1)::text,true),set_config('request.jwt.claim.role','authenticated',true);
SET LOCAL ROLE authenticated;
SELECT * FROM public.assign_professor_turma_disciplina_atomic(public.sync_fixture_id(1),public.sync_fixture_id(21),public.sync_fixture_id(50),public.sync_fixture_id(90));
COMMIT;
DO $$ BEGIN IF NOT COALESCE((EXISTS(SELECT 1 FROM public.audit_logs WHERE escola_id=public.sync_fixture_id(1) AND registro_id=public.sync_fixture_id(21)::text AND acao='HORARIO_DOCENTE_SYNC_PENDING' AND details->>'reason'='HORARIO_CONFLICT')),false) THEN RAISE EXCEPTION 'CONFLICT_NOT_RECORDED'; END IF; END $$;
DO $$ BEGIN IF NOT COALESCE(((SELECT count(*) FROM public.horario_versoes WHERE turma_id=public.sync_fixture_id(21))=1),false) THEN RAISE EXCEPTION 'CONFLICT_LEFT_ORPHAN_VERSION'; END IF; END $$;
DO $$ BEGIN IF NOT COALESCE(((SELECT count(*) FROM public.quadro_horarios q JOIN public.horario_versoes v ON v.id=q.versao_id AND v.escola_id=q.escola_id WHERE q.turma_id=public.sync_fixture_id(21) AND v.status='publicada' AND q.professor_id IS NULL)=1),false) THEN RAISE EXCEPTION 'CONFLICT_CHANGED_OFFICIAL'; END IF; END $$;
DO $$ BEGIN IF NOT COALESCE(((SELECT count(*) FROM public.turma_disciplinas WHERE turma_id=public.sync_fixture_id(21) AND professor_id=public.sync_fixture_id(90))=1),false) THEN RAISE EXCEPTION 'CONFLICT_LOST_ACADEMIC_ASSIGNMENT'; END IF; END $$;
BEGIN;
SELECT set_config('app.test_uid',public.sync_fixture_id(100)::text,true),set_config('app.test_school',public.sync_fixture_id(1)::text,true),set_config('request.jwt.claim.role','authenticated',true);
SET LOCAL ROLE authenticated;
SELECT * FROM public.trocar_professor_turma_disciplina_atomic(public.sync_fixture_id(1),public.sync_fixture_id(20),public.sync_fixture_id(50),public.sync_fixture_id(90),public.sync_fixture_id(91));
COMMIT;
DO $$ BEGIN IF NOT COALESCE(((SELECT count(*) FROM public.horario_versoes WHERE turma_id=public.sync_fixture_id(20))=4),false) THEN RAISE EXCEPTION 'SWAP_VERSION_COUNT'; END IF; END $$;
DO $$ BEGIN IF NOT COALESCE(((SELECT count(*) FROM public.quadro_horarios q JOIN public.horario_versoes v ON v.id=q.versao_id AND v.escola_id=q.escola_id WHERE q.turma_id=public.sync_fixture_id(20) AND v.status='publicada' AND q.professor_id=public.sync_fixture_id(91))=1 AND (SELECT count(*) FROM public.quadro_horarios q JOIN public.horario_versoes v ON v.id=q.versao_id AND v.escola_id=q.escola_id WHERE q.turma_id=public.sync_fixture_id(20) AND v.status='publicada' AND q.professor_id=public.sync_fixture_id(90))=1),false) THEN RAISE EXCEPTION 'SWAP_WRONG_OWNER'; END IF; END $$;
BEGIN;
SELECT set_config('app.test_uid',public.sync_fixture_id(100)::text,true),set_config('app.test_school',public.sync_fixture_id(1)::text,true),set_config('request.jwt.claim.role','authenticated',true);
SET LOCAL ROLE authenticated;
DO $$ BEGIN BEGIN PERFORM public.upsert_quadro_horarios_versao_atomic(public.sync_fixture_id(1),public.sync_fixture_id(20),public.sync_fixture_id(81),jsonb_build_array(jsonb_build_object('slot_id',public.sync_fixture_id(70),'disciplina_id',public.sync_fixture_id(60),'professor_id',public.sync_fixture_id(90),'sala_id',public.sync_fixture_id(300)),jsonb_build_object('slot_id',public.sync_fixture_id(71),'disciplina_id',public.sync_fixture_id(61),'professor_id',public.sync_fixture_id(90),'sala_id',public.sync_fixture_id(300))),true); RAISE EXCEPTION 'EXPECTED_ERROR_NOT_RAISED'; EXCEPTION WHEN OTHERS THEN IF SQLERRM NOT LIKE 'HORARIO_DOCENTE_DIVERGENTE%' THEN RAISE; END IF; END; END $$;
COMMIT;
DO $$ BEGIN IF NOT COALESCE(((SELECT status FROM public.horario_versoes WHERE id=public.sync_fixture_id(81))='draft' AND (SELECT count(*) FROM public.horario_versoes WHERE turma_id=public.sync_fixture_id(20))=4),false) THEN RAISE EXCEPTION 'STALE_DRAFT_OVERWROTE_OFFICIAL'; END IF; END $$;
BEGIN;
SELECT set_config('app.test_uid',public.sync_fixture_id(100)::text,true),set_config('app.test_school',public.sync_fixture_id(1)::text,true),set_config('request.jwt.claim.role','authenticated',true);
SET LOCAL ROLE authenticated;
SELECT * FROM public.assign_professor_turma_disciplina_atomic(public.sync_fixture_id(1),public.sync_fixture_id(24),public.sync_fixture_id(50),public.sync_fixture_id(90));
COMMIT;
DO $$ BEGIN IF NOT COALESCE((EXISTS(SELECT 1 FROM public.audit_logs WHERE escola_id=public.sync_fixture_id(1) AND registro_id=public.sync_fixture_id(24)::text AND acao='HORARIO_DOCENTE_SYNC_PENDING' AND details->>'reason'='HORARIO_DOCENTE_DIVERGENTE') AND (SELECT count(*) FROM public.quadro_horarios q JOIN public.horario_versoes v ON v.id=q.versao_id AND v.escola_id=q.escola_id WHERE q.turma_id=public.sync_fixture_id(24) AND v.status='publicada' AND q.professor_id=public.sync_fixture_id(91))=1 AND (SELECT count(*) FROM public.horario_versoes WHERE turma_id=public.sync_fixture_id(24))=1),false) THEN RAISE EXCEPTION 'THIRD_OWNER_OVERWRITTEN'; END IF; END $$;
BEGIN;
SELECT set_config('app.test_uid',public.sync_fixture_id(100)::text,true),set_config('app.test_school',public.sync_fixture_id(1)::text,true),set_config('request.jwt.claim.role','authenticated',true);
SET LOCAL ROLE authenticated;
SELECT * FROM public.assign_professor_turma_disciplina_atomic(public.sync_fixture_id(1),public.sync_fixture_id(25),public.sync_fixture_id(50),public.sync_fixture_id(92));
COMMIT;
DO $$ BEGIN IF NOT COALESCE((EXISTS(SELECT 1 FROM public.audit_logs WHERE escola_id=public.sync_fixture_id(1) AND registro_id=public.sync_fixture_id(25)::text AND acao='HORARIO_DOCENTE_SYNC_PENDING' AND details->>'reason'='HORARIO_DOCENTE_CARGA_EXCEDIDA') AND (SELECT count(*) FROM public.quadro_horarios q JOIN public.horario_versoes v ON v.id=q.versao_id AND v.escola_id=q.escola_id WHERE q.turma_id=public.sync_fixture_id(25) AND v.status='publicada' AND q.professor_id IS NULL)=2 AND (SELECT count(*) FROM public.horario_versoes WHERE turma_id=public.sync_fixture_id(25))=1),false) THEN RAISE EXCEPTION 'PROJECTED_LOAD_NOT_ENFORCED'; END IF; END $$;
BEGIN;
SELECT set_config('app.test_uid',public.sync_fixture_id(100)::text,true),set_config('app.test_school',public.sync_fixture_id(1)::text,true),set_config('request.jwt.claim.role','authenticated',true);
SET LOCAL ROLE authenticated;
DO $$ BEGIN BEGIN PERFORM public.assign_professor_turma_disciplina_atomic(public.sync_fixture_id(1),public.sync_fixture_id(26),public.sync_fixture_id(50),public.sync_fixture_id(92)); RAISE EXCEPTION 'EXPECTED_ERROR_NOT_RAISED'; EXCEPTION WHEN OTHERS THEN IF SQLERRM NOT LIKE 'ASSIGN_PROF_CARGA_EXCEEDED%' THEN RAISE; END IF; END; END $$;
COMMIT;
DO $$ BEGIN IF NOT COALESCE(((SELECT count(*) FROM public.turma_disciplinas WHERE turma_id=public.sync_fixture_id(26) AND professor_id IS NULL)=1),false) THEN RAISE EXCEPTION 'OVERLOAD_COMMITTED'; END IF; END $$;
BEGIN;
SELECT set_config('app.test_uid',public.sync_fixture_id(100)::text,true),set_config('app.test_school',public.sync_fixture_id(1)::text,true),set_config('request.jwt.claim.role','authenticated',true);
SET LOCAL ROLE authenticated;
DO $$ BEGIN BEGIN PERFORM public.assign_professor_turma_disciplina_atomic(public.sync_fixture_id(2),public.sync_fixture_id(23),public.sync_fixture_id(52),public.sync_fixture_id(93)); RAISE EXCEPTION 'EXPECTED_ERROR_NOT_RAISED'; EXCEPTION WHEN OTHERS THEN IF SQLERRM NOT LIKE 'ASSIGN_PROF_FORBIDDEN%' THEN RAISE; END IF; END; END $$;
DO $$ DECLARE n integer; BEGIN UPDATE public.turma_disciplinas SET professor_id=public.sync_fixture_id(93) WHERE turma_id=public.sync_fixture_id(23); GET DIAGNOSTICS n=ROW_COUNT; IF n<>0 THEN RAISE EXCEPTION 'CROSS_TENANT_DML'; END IF; END $$;
COMMIT;
DO $$ BEGIN IF NOT COALESCE(((SELECT count(*) FROM public.quadro_horarios q JOIN public.horario_versoes v ON v.id=q.versao_id AND v.escola_id=q.escola_id WHERE q.turma_id=public.sync_fixture_id(23) AND v.status='publicada' AND q.professor_id IS NULL)=1),false) THEN RAISE EXCEPTION 'CROSS_TENANT_OFFICIAL_CHANGED'; END IF; END $$;
DO $$ BEGIN IF NOT COALESCE((NOT has_table_privilege('authenticated','internal.teacher_timetable_sync_queue','SELECT') AND NOT has_table_privilege('anon','internal.teacher_timetable_sync_queue','INSERT') AND NOT has_function_privilege('authenticated','internal.flush_teacher_timetable_sync()','EXECUTE')),false) THEN RAISE EXCEPTION 'INTERNAL_QUEUE_EXPOSED'; END IF; END $$;
DO $$ BEGIN IF NOT COALESCE(((SELECT count(*) FROM internal.teacher_timetable_sync_queue)=0),false) THEN RAISE EXCEPTION 'QUEUE_NOT_DRAINED'; END IF; END $$;
-- Equivalent matrix rebind: keep the old link, teacher, version and slots.
-- Roll back the fixture's new curriculum afterwards for concurrency tests.
BEGIN;
INSERT INTO public.curso_curriculos(id,escola_id,ano_letivo_id,curso_id,classe_id,status,version)
SELECT public.sync_fixture_id(440),escola_id,ano_letivo_id,curso_id,classe_id,'published',2 FROM public.curso_curriculos WHERE id=public.sync_fixture_id(40);
UPDATE public.curso_curriculos SET status='archived' WHERE id=public.sync_fixture_id(40);
INSERT INTO public.curso_matriz(id,escola_id,curso_id,classe_id,disciplina_id,curso_curriculo_id,carga_horaria_semanal,ativo,entra_no_horario)
SELECT public.sync_fixture_id(451),escola_id,curso_id,classe_id,disciplina_id,public.sync_fixture_id(440),carga_horaria_semanal+1,ativo,entra_no_horario FROM public.curso_matriz WHERE id=public.sync_fixture_id(50);
SELECT set_config('app.test_uid',public.sync_fixture_id(100)::text,true),set_config('app.test_school',public.sync_fixture_id(1)::text,true),set_config('request.jwt.claim.role','authenticated',true);
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 BEGIN
  UPDATE public.turma_disciplinas SET curso_matriz_id=public.sync_fixture_id(451) WHERE turma_id=public.sync_fixture_id(20) AND curso_matriz_id=public.sync_fixture_id(50);
  RAISE EXCEPTION 'EXPECTED_NON_EQUIVALENT_REJECTION';
 EXCEPTION WHEN check_violation THEN IF SQLERRM<>'HORARIO_DOCENTE_IDENTIDADE' THEN RAISE; END IF; END;
END $$;
RESET ROLE;
DELETE FROM public.curso_matriz WHERE id=public.sync_fixture_id(451);
INSERT INTO public.curso_matriz(id,escola_id,curso_id,classe_id,disciplina_id,curso_curriculo_id,carga_horaria_semanal,ativo,entra_no_horario)
SELECT public.sync_fixture_id(450),escola_id,curso_id,classe_id,disciplina_id,public.sync_fixture_id(440),carga_horaria_semanal,ativo,entra_no_horario FROM public.curso_matriz WHERE id=public.sync_fixture_id(50);
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 UPDATE public.turma_disciplinas SET curso_matriz_id=public.sync_fixture_id(450) WHERE turma_id=public.sync_fixture_id(20) AND curso_matriz_id=public.sync_fixture_id(50);
 IF NOT EXISTS(SELECT 1 FROM public.turma_disciplinas WHERE id=public.sync_fixture_id(220) AND curso_matriz_id=public.sync_fixture_id(450) AND professor_id=public.sync_fixture_id(91))
 OR (SELECT count(*) FROM public.horario_versoes WHERE turma_id=public.sync_fixture_id(20))<>4
 THEN RAISE EXCEPTION 'EQUIVALENT_REBIND_FAILED'; END IF;
END $$;
RESET ROLE;
SET CONSTRAINTS ALL IMMEDIATE;
DO $$ BEGIN IF EXISTS(SELECT 1 FROM internal.teacher_timetable_sync_queue) THEN RAISE EXCEPTION 'EQUIVALENT_REBIND_QUEUED'; END IF; END $$;
ROLLBACK;
SELECT 'teacher_timetable_sync_cases: OK' AS result;
