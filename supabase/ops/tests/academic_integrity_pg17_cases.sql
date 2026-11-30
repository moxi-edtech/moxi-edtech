\set ON_ERROR_STOP on
-- All records synthetic. Run after both candidate SQL files.
BEGIN;
SELECT set_config('app.school',aid(1)::text,true),set_config('app.uid',aid(1000)::text,true);
SET LOCAL ROLE authenticated;
DO $$
BEGIN
  BEGIN
    INSERT INTO public.avaliacoes(escola_id,turma_disciplina_id,periodo_letivo_id,ano_letivo,trimestre,tipo)
    VALUES(aid(1),aid(90),aid(41),2025,1,'NPP');
    RAISE EXCEPTION 'EXPECTED_YEAR_REJECTION';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM<>'ASSESSMENT_ACADEMIC_CONTEXT_INVALID' THEN RAISE; END IF;
  END;
  BEGIN
    INSERT INTO public.avaliacoes(escola_id,turma_disciplina_id,periodo_letivo_id,ano_letivo,trimestre,tipo)
    VALUES(aid(1),aid(90),aid(40),2026,2,'NPP');
    RAISE EXCEPTION 'EXPECTED_TERM_REJECTION';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM<>'ASSESSMENT_ACADEMIC_CONTEXT_INVALID' THEN RAISE; END IF;
  END;
  BEGIN
    INSERT INTO public.avaliacoes(escola_id,turma_disciplina_id,periodo_letivo_id,ano_letivo,trimestre,tipo)
    VALUES(aid(1),aid(90),aid(42),2026,1,'NPP');
    RAISE EXCEPTION 'EXPECTED_TENANT_REJECTION';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM<>'ASSESSMENT_ACADEMIC_CONTEXT_INVALID' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM public.curriculo_create_avaliacoes_for_turmas(aid(2),aid(30),aid(12),NULL);
    RAISE EXCEPTION 'EXPECTED_RPC_TENANT_REJECTION';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM public.curriculo_sync_published_offerings(aid(2),aid(30),aid(12),NULL);
    RAISE EXCEPTION 'EXPECTED_SYNC_TENANT_REJECTION';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    UPDATE public.periodos_letivos SET ano_letivo_id=aid(11) WHERE id=aid(40);
    RAISE EXCEPTION 'EXPECTED_PARENT_REJECTION';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM<>'ASSESSMENT_PARENT_IDENTITY_IN_USE' THEN RAISE; END IF;
  END;
  BEGIN
    UPDATE public.turmas SET ano_letivo_id=aid(11),session_id=aid(11),ano_letivo=2025 WHERE id=aid(20);
    RAISE EXCEPTION 'EXPECTED_CLASS_REJECTION';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM<>'ASSESSMENT_PARENT_IDENTITY_IN_USE' THEN RAISE; END IF;
  END;
  BEGIN
    UPDATE public.turma_disciplinas SET turma_id=aid(21) WHERE id=aid(90);
    RAISE EXCEPTION 'EXPECTED_OFFER_REJECTION';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM<>'ASSESSMENT_PARENT_IDENTITY_IN_USE' THEN RAISE; END IF;
  END;
  BEGIN
    UPDATE public.anos_letivos SET ano=2027 WHERE id=aid(10);
    RAISE EXCEPTION 'EXPECTED_YEAR_IDENTITY_REJECTION';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM<>'ASSESSMENT_PARENT_IDENTITY_IN_USE' THEN RAISE; END IF;
  END;
END $$;

-- Published-only generation, archived links are not used.
SELECT public.curriculo_create_avaliacoes_for_turmas(aid(1),aid(30),aid(10),aid(31));
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.avaliacoes WHERE turma_disciplina_id=aid(94))
 OR (SELECT count(*) FROM public.avaliacoes WHERE turma_disciplina_id=aid(90))<>9
 OR (SELECT count(*) FROM public.avaliacoes WHERE turma_disciplina_id=aid(91))<>1
 THEN RAISE EXCEPTION 'GENERATOR_SCOPE_INVALID'; END IF;
END $$;

-- Correct existing historical identity is possible without changing grade ids.
UPDATE public.avaliacoes SET ano_letivo=2025,periodo_letivo_id=aid(41) WHERE id=aid(201);

-- Existing links cannot be destroyed by rebuild. Publish equivalent and new
-- subjects in one transaction while preserving the old teacher/assessment IDs.
DO $$ DECLARE r record; BEGIN
 SELECT * INTO r FROM public.curriculo_publish(aid(1),aid(30),aid(10),2,true,aid(31));
 IF r.ok OR r.message<>'CURRICULUM_DESTRUCTIVE_REBUILD_FORBIDDEN' THEN RAISE EXCEPTION 'REBUILD_NOT_BLOCKED'; END IF;
 SELECT * INTO r FROM public.curriculo_publish_atomic_v2(aid(1),aid(30),aid(10),2,false,aid(31));
 IF NOT r.ok OR (r.sync_summary->>'updated')::integer<>2 OR (r.sync_summary->>'inserted')::integer<>2
 OR (r.sync_summary->>'archived_retained')::integer<>1 THEN RAISE EXCEPTION 'PUBLISH_OR_SUMMARY_FAILED'; END IF;
 IF (SELECT curso_matriz_id FROM public.turma_disciplinas WHERE id=aid(90))<>aid(61)
 OR (SELECT professor_id FROM public.turma_disciplinas WHERE id=aid(90))<>aid(100)
 OR (SELECT turma_disciplina_id FROM public.avaliacoes WHERE id=aid(200))<>aid(90)
 OR (SELECT count(*) FROM public.turma_disciplinas WHERE turma_id=aid(20) AND curso_matriz_id=aid(62))<>1
 OR (SELECT count(*) FROM public.avaliacoes WHERE turma_disciplina_id=(SELECT id FROM public.turma_disciplinas WHERE turma_id=aid(20) AND curso_matriz_id=aid(62)))<>9
 OR NOT EXISTS(SELECT 1 FROM public.turma_disciplinas WHERE id=aid(94))
 THEN RAISE EXCEPTION 'ATOMIC_MATERIALIZATION_FAILED'; END IF;
 SELECT * INTO r FROM public.curriculo_publish(aid(1),aid(30),aid(10),2,false,aid(31));
 IF NOT r.ok OR (SELECT count(*) FROM public.turma_disciplinas WHERE turma_id=aid(20))<>3 THEN RAISE EXCEPTION 'IDEMPOTENCY_FAILED'; END IF;
 SELECT * INTO r FROM public.curriculo_publish_single(aid(1),aid(30),aid(10),2,false,aid(31));
 IF NOT r.ok THEN RAISE EXCEPTION 'LEGACY_SINGLE_FAILED'; END IF;
 SELECT * INTO r FROM public.curriculo_publish_legacy(aid(1),aid(30),aid(10),2,false);
 IF NOT r.ok THEN RAISE EXCEPTION 'LEGACY_PUBLISH_FAILED'; END IF;
 SELECT * INTO r FROM public.curriculo_publish(aid(1),aid(30),aid(10),2,false);
 IF NOT r.ok THEN RAISE EXCEPTION 'FIVE_ARG_PUBLISH_FAILED'; END IF;
 PERFORM public.curriculo_rebuild_turma_disciplinas(aid(1),aid(30),aid(10),aid(31));
 PERFORM public.curriculo_rebuild_turma_disciplinas(aid(1),aid(30),aid(10));
 IF (SELECT professor_id FROM public.turma_disciplinas WHERE id=aid(90))<>aid(100)
 OR (SELECT count(*) FROM public.turma_disciplinas WHERE turma_id=aid(20))<>3
 THEN RAISE EXCEPTION 'LEGACY_REBUILD_DESTRUCTIVE'; END IF;
 -- Second class rejects publication; first class must roll back too.
 SELECT * INTO r FROM public.curriculo_publish(aid(1),aid(30),aid(10),3,false,NULL);
 IF r.ok OR r.message<>'synthetic validation failure' OR (SELECT status FROM public.curso_curriculos WHERE id=aid(51))<>'published'
 OR (SELECT status FROM public.curso_curriculos WHERE id=aid(52))<>'draft'
 OR (SELECT curso_matriz_id FROM public.turma_disciplinas WHERE id=aid(90))<>aid(61)
 THEN RAISE EXCEPTION 'BULK_PARTIAL_COMMIT'; END IF;
 BEGIN
  PERFORM public.curriculo_publish(aid(1),aid(30),aid(10),4,false,aid(31));
  RAISE EXCEPTION 'EXPECTED_CHANGED_SEMANTICS_REJECTION';
 EXCEPTION WHEN check_violation THEN
  IF SQLERRM<>'CURRICULUM_OFFERING_REVIEW_REQUIRED' THEN RAISE; END IF;
 END;
 IF (SELECT status FROM public.curso_curriculos WHERE id=aid(57))<>'draft'
 OR (SELECT curso_matriz_id FROM public.turma_disciplinas WHERE id=aid(90))<>aid(61)
 THEN RAISE EXCEPTION 'CHANGED_SEMANTICS_PARTIAL_COMMIT'; END IF;
END $$;
COMMIT;
DO $$ BEGIN
 IF (SELECT count(*) FROM public.notas WHERE avaliacao_id IN(aid(200),aid(201)))<>2
 OR (SELECT valor FROM public.notas WHERE avaliacao_id=aid(200))<>15
 OR (SELECT valor FROM public.notas WHERE avaliacao_id=aid(201))<>12
 OR (SELECT curso_matriz_id FROM public.turma_disciplinas WHERE id=aid(92))<>aid(68)
 OR has_function_privilege('authenticated','internal.guard_assessment_academic_context()','EXECUTE')
 OR has_function_privilege('anon','public.curriculo_sync_published_offerings(uuid,uuid,uuid,uuid)','EXECUTE')
 OR has_function_privilege('anon','public.curriculo_publish_atomic_v2(uuid,uuid,uuid,integer,boolean,uuid)','EXECUTE')
 OR has_function_privilege('anon','internal.curriculo_publish_single(uuid,uuid,uuid,integer,boolean,uuid)','EXECUTE')
 THEN RAISE EXCEPTION 'NOTES_OR_SECURITY_CHANGED'; END IF;
END $$;
-- Direct publication cannot skip the materializer. A forced constraint
-- check in a subtransaction verifies that the failed status update rolls back.
BEGIN;
SELECT set_config('app.school',aid(1)::text,true),set_config('app.uid',aid(1000)::text,true);
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 BEGIN
  UPDATE public.curso_curriculos SET status='archived' WHERE id=aid(51);
  UPDATE public.curso_curriculos SET status='published' WHERE id=aid(57);
  SET CONSTRAINTS ALL IMMEDIATE;
  RAISE EXCEPTION 'EXPECTED_DIRECT_PUBLICATION_REJECTION';
 EXCEPTION WHEN check_violation THEN
  IF SQLERRM<>'CURRICULUM_PUBLICATION_NOT_MATERIALIZED' THEN RAISE; END IF;
 END;
 IF (SELECT status FROM public.curso_curriculos WHERE id=aid(51))<>'published'
 OR (SELECT status FROM public.curso_curriculos WHERE id=aid(57))<>'draft'
 THEN RAISE EXCEPTION 'DIRECT_STATUS_PARTIAL_COMMIT'; END IF;
END $$;
COMMIT;
SELECT 'academic_integrity_cases OK' result;
