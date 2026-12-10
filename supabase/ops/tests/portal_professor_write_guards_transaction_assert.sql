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
 IF result->'versions'->'00000000-0000-4000-8000-000000000041'->>'valor' IS DISTINCT FROM '0' THEN RAISE EXCEPTION 'zero not preserved'; END IF;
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
 UPDATE public.turma_disciplinas SET professor_id='00000000-0000-4000-8000-000000000006' WHERE id='00000000-0000-4000-8000-000000000032';
 BEGIN
  PERFORM public.fixture_grade_transaction('zero',payload);
  RAISE EXCEPTION 'revoked teacher replayed result';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 UPDATE public.turma_disciplinas SET professor_id='00000000-0000-4000-8000-000000000005' WHERE id='00000000-0000-4000-8000-000000000032';
END $$;
SET ROLE authenticated;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.idempotency_keys WHERE scope='professor_grade_save_v1') THEN RAISE EXCEPTION 'protected results visible'; END IF;
 BEGIN
  INSERT INTO public.idempotency_keys VALUES('00000000-0000-4000-8000-000000000001','professor_grade_save_v1','forged','{}');
  RAISE EXCEPTION 'protected scope writable';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
