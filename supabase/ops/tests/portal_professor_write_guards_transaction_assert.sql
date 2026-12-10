CREATE FUNCTION public.fixture_grade_transaction(p_key text,p_notas jsonb) RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.klasse_professor_grade_save_v1('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000020','00000000-0000-4000-8000-000000000030','00000000-0000-4000-8000-000000000032',1,'MAC',p_notas,p_key)
$$;
SELECT public.fixture_professor_claims();
SELECT set_config('fixture.session_live','true',false);
DO $$
DECLARE rev jsonb; payload jsonb; result jsonb; cleared jsonb; audits bigint; prior bigint;
BEGIN
 SELECT jsonb_build_object('id',id,'updated_at',updated_at,'valor',valor,'is_isento',is_isento) INTO rev FROM public.notas;
 payload:=jsonb_build_array(public.fixture_note(0,rev));
 result:=public.fixture_grade_transaction('zero',payload);
 IF (result->'versions'->'00000000-0000-4000-8000-000000000041'->>'valor')::numeric IS DISTINCT FROM 0 THEN RAISE EXCEPTION 'zero not preserved'; END IF;
 -- The numerical zero must remain a real grade in each projection.
 REFRESH MATERIALIZED VIEW internal.mv_admin_dashboard_counts;
 REFRESH MATERIALIZED VIEW internal.mv_professor_pendencias;
 REFRESH MATERIALIZED VIEW internal.mv_risco_pedagogico_aluno;
 IF (SELECT avaliacoes_total FROM internal.mv_admin_dashboard_counts)<>1
    OR (SELECT avaliacoes_total FROM public.vw_admin_dashboard_counts)<>1
    OR (SELECT notas_lancadas FROM internal.mv_professor_pendencias WHERE turma_disciplina_id='00000000-0000-4000-8000-000000000032' AND tipo='MAC' AND trimestre=1)<>1
    OR (SELECT terms_with_grades FROM internal.mv_risco_pedagogico_aluno WHERE matricula_id='00000000-0000-4000-8000-000000000041')<>1
    OR (SELECT media_notas FROM public.klasse_student_academic_status('00000000-0000-4000-8000-000000000040')) IS DISTINCT FROM 0::numeric
 THEN RAISE EXCEPTION 'numeric zero lost from a projection'; END IF;
 SELECT count(*) INTO audits FROM public.audit_logs;
 IF public.fixture_grade_transaction('zero',payload) IS DISTINCT FROM result OR (SELECT count(*) FROM public.audit_logs)<>audits THEN RAISE EXCEPTION 'replay mutated the grade or audit'; END IF;
 BEGIN
  PERFORM public.fixture_grade_transaction('zero',jsonb_build_array(public.fixture_note(1,rev)));
  RAISE EXCEPTION 'changed payload accepted';
 EXCEPTION WHEN serialization_failure THEN IF SQLERRM NOT LIKE 'GRADE_REQUEST_CONFLICT:%' THEN RAISE; END IF; END;
 prior:=(SELECT count(*) FROM public.idempotency_keys);
 BEGIN
  PERFORM public.fixture_grade_transaction('stale',jsonb_build_array(public.fixture_note(2,rev)));
  RAISE EXCEPTION 'stale revision accepted';
 EXCEPTION WHEN serialization_failure THEN IF SQLERRM NOT LIKE 'GRADE_CONFLICT:%' THEN RAISE; END IF; END;
 IF (SELECT count(*) FROM public.idempotency_keys)<>prior THEN RAISE EXCEPTION 'failed reservation persisted'; END IF;
 cleared:=public.fixture_grade_transaction('clear',jsonb_build_array(public.fixture_note(NULL,result->'versions'->'00000000-0000-4000-8000-000000000041')));
 IF cleared->'versions'->'00000000-0000-4000-8000-000000000041'->'valor' IS DISTINCT FROM 'null'::jsonb
    OR (SELECT valor FROM public.notas) IS NOT NULL OR (SELECT is_isento FROM public.notas) IS DISTINCT FROM false THEN
  RAISE EXCEPTION 'clear changed null into zero or exemption';
 END IF;
 BEGIN
  PERFORM public.fixture_grade_transaction('empty',jsonb_build_array(public.fixture_note(NULL,'null',true)));
  RAISE EXCEPTION 'empty grade created';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 -- All projection consumers must exclude a cleared (non-exempt) revision.
 REFRESH MATERIALIZED VIEW internal.mv_admin_dashboard_counts;
 REFRESH MATERIALIZED VIEW internal.mv_professor_pendencias;
 REFRESH MATERIALIZED VIEW internal.mv_risco_pedagogico_aluno;
 IF (SELECT avaliacoes_total FROM internal.mv_admin_dashboard_counts)<>0
    OR (SELECT avaliacoes_total FROM public.vw_admin_dashboard_counts)<>0
    OR (SELECT notas_lancadas FROM public.vw_professor_pendencias WHERE turma_disciplina_id='00000000-0000-4000-8000-000000000032' AND tipo='MAC' AND trimestre=1)<>0
    OR (SELECT pendentes FROM internal.mv_professor_pendencias WHERE turma_disciplina_id='00000000-0000-4000-8000-000000000032' AND tipo='MAC' AND trimestre=1)<>2
    OR (SELECT terms_with_grades FROM internal.mv_risco_pedagogico_aluno WHERE matricula_id='00000000-0000-4000-8000-000000000041')<>0
    OR (SELECT media_notas FROM public.klasse_student_academic_status('00000000-0000-4000-8000-000000000040')) IS NOT NULL
    OR (SELECT total_avaliacoes FROM public.klasse_student_academic_status('00000000-0000-4000-8000-000000000040'))<>0
    OR EXISTS(SELECT 1 FROM public.klasse_teachers_with_grades(current_date-1,current_date+1))
 THEN RAISE EXCEPTION 'cleared revision falsely counted as a grade'; END IF;
 IF (SELECT count(*) FROM public.outbox_events WHERE dedupe_key LIKE 'nota:revision:%')<>1 THEN
  RAISE EXCEPTION 'one grade aggregate refresh was not queued';
 END IF;
 PERFORM public.update_pedagogico_from_nota(jsonb_build_object('escola_id',e.escola_id,'payload',e.payload))
 FROM public.outbox_events e WHERE e.dedupe_key LIKE 'nota:revision:%';
 IF NOT EXISTS(SELECT 1 FROM public.aggregates_pedagogico WHERE total_lancamentos=0 AND media_geral IS NULL AND maior_nota IS NULL AND menor_nota IS NULL)
 THEN RAISE EXCEPTION 'aggregate did not distinguish no grade from zero'; END IF;
 -- No empty row may be inserted through an older/direct writer either.
 BEGIN
  INSERT INTO public.notas(escola_id,avaliacao_id,matricula_id,valor,is_isento)
   SELECT escola_id,avaliacao_id,'00000000-0000-4000-8000-000000000043',NULL,false FROM public.notas LIMIT 1;
  RAISE EXCEPTION 'direct empty grade insert accepted';
 EXCEPTION WHEN check_violation THEN IF SQLERRM NOT LIKE 'GRADE_EMPTY_INSERT:%' THEN RAISE; END IF; END;
 -- Test revoked session and foreign tenant before a successful replay.
 PERFORM set_config('fixture.session_live','false',true);
 BEGIN
  PERFORM public.fixture_grade_transaction('zero',payload);
  RAISE EXCEPTION 'revoked session replay accepted';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('fixture.session_live','true',true);
 PERFORM set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000002","escola_id":"00000000-0000-4000-8000-000000000099","role":"authenticated"}',true);
 BEGIN
  PERFORM public.fixture_grade_transaction('zero',payload);
  RAISE EXCEPTION 'foreign tenant replay accepted';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM public.fixture_professor_claims();
 PERFORM set_config('fixture.replay_payload',payload::text,true);
 PERFORM set_config('fixture.replay_result',result::text,true);
 UPDATE public.turma_disciplinas SET professor_id='00000000-0000-4000-8000-000000000006' WHERE id='00000000-0000-4000-8000-000000000032';
 BEGIN
  PERFORM public.fixture_grade_transaction('zero',payload);
  RAISE EXCEPTION 'revoked teacher replayed result';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 UPDATE public.turma_disciplinas SET professor_id='00000000-0000-4000-8000-000000000005' WHERE id='00000000-0000-4000-8000-000000000032';
END $$;
SET ROLE authenticated;
DO $$ BEGIN
 IF public.fixture_grade_transaction('zero',current_setting('fixture.replay_payload')::jsonb) IS DISTINCT FROM current_setting('fixture.replay_result')::jsonb THEN RAISE EXCEPTION 'authenticated replay failed'; END IF;
 IF EXISTS(SELECT 1 FROM public.idempotency_keys WHERE scope='professor_grade_save_v1') THEN RAISE EXCEPTION 'protected results visible'; END IF;
 BEGIN
  INSERT INTO public.idempotency_keys VALUES('00000000-0000-4000-8000-000000000001','professor_grade_save_v1','forged','{}');
  RAISE EXCEPTION 'protected scope writable';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;

-- Prepare an independent-session same-key test, not a same-transaction replay.
CREATE TABLE public.fixture_transaction_payload(payload jsonb NOT NULL);
INSERT INTO public.fixture_transaction_payload
 SELECT jsonb_build_array(public.fixture_note(11,jsonb_build_object('id',id,'updated_at',updated_at,'valor',valor,'is_isento',is_isento))) FROM public.notas;
GRANT SELECT ON public.fixture_transaction_payload TO authenticated;
