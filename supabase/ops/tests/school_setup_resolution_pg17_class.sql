\set ON_ERROR_STOP on
SELECT set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000051","escola_id":"00000000-0000-4000-8000-000000000001"}',false);
SELECT set_config('fixture.live','true',false);
SET ROLE authenticated;
DO $test$
DECLARE s uuid:='00000000-0000-4000-8000-000000000001';
 c uuid:='00000000-0000-4000-8000-000000000011';
 y uuid:='00000000-0000-4000-8000-000000000031';
 k uuid:='00000000-0000-4000-8000-000000000023';
 j jsonb;
BEGIN
 j:=public.curriculo_install_contextual_class(s,c,k,y,'esg_puniv_cej','fixture');
 IF j->>'ok'<>'true' OR j#>>'{applied,classe_id}'<>k::text OR j#>>'{applied,status}'<>'draft'
    OR (j#>>'{applied,matrix_count}')::int<>2 THEN RAISE EXCEPTION 'unexpected install %',j; END IF;
 BEGIN
   PERFORM public.curriculo_install_contextual_class(s,c,k,y,'esg_puniv_cej','retry');
   RAISE EXCEPTION 'DUPLICATE_ALLOWED';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'CURRICULO_CONTEXT_BASE_EXISTENTE' THEN RAISE; END IF; END;
 BEGIN
   PERFORM public.curriculo_install_contextual_class(s,c,'00000000-0000-4000-8000-000000000021',y,'esg_puniv_cej','published');
   RAISE EXCEPTION 'PUBLISHED_ALLOWED';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'CURRICULO_CONTEXT_BASE_EXISTENTE' THEN RAISE; END IF; END;
END $test$;
DO $invalid$
DECLARE s uuid:='00000000-0000-4000-8000-000000000001'; c uuid:='00000000-0000-4000-8000-000000000011'; y uuid:='00000000-0000-4000-8000-000000000031'; k uuid:='00000000-0000-4000-8000-000000000023';
BEGIN
 BEGIN
   PERFORM public.curriculo_install_contextual_class(s,c,'00000000-0000-4000-8000-000000000024',y,'esg_puniv_cej','invalid');
   RAISE EXCEPTION 'INVALID_MATRIX_ALLOWED';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'DATA: Carga horária inválida.' THEN RAISE; END IF; END;
 PERFORM set_config('fixture.live','false',true);
 BEGIN
   PERFORM public.curriculo_install_contextual_class(s,c,k,y,'esg_puniv_cej','revoked');
   RAISE EXCEPTION 'REVOKED_ALLOWED';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $invalid$;
RESET ROLE;
DO $assert$
DECLARE b public.fixture_before%ROWTYPE;
BEGIN
 SELECT * INTO b FROM public.fixture_before;
 IF b.courses IS DISTINCT FROM (SELECT jsonb_agg(to_jsonb(x) ORDER BY x.id) FROM public.cursos x)
 OR b.classes IS DISTINCT FROM (SELECT jsonb_agg(to_jsonb(x) ORDER BY x.id) FROM public.classes x)
 OR b.turmas IS DISTINCT FROM (SELECT jsonb_agg(to_jsonb(x) ORDER BY x.id) FROM public.turmas x)
 OR b.enrolments IS DISTINCT FROM (SELECT jsonb_agg(to_jsonb(x) ORDER BY x.id) FROM public.matriculas x)
 OR b.assignments IS DISTINCT FROM (SELECT jsonb_agg(to_jsonb(x) ORDER BY x.id) FROM public.turma_disciplinas x)
 OR b.curricula IS DISTINCT FROM (SELECT jsonb_agg(to_jsonb(x) ORDER BY x.id) FROM public.curso_curriculos x WHERE classe_id<>'00000000-0000-4000-8000-000000000023')
 OR b.matrices IS DISTINCT FROM (SELECT jsonb_agg(to_jsonb(x) ORDER BY x.id) FROM public.curso_matriz x WHERE classe_id<>'00000000-0000-4000-8000-000000000023')
 OR (SELECT count(*) FROM public.curso_curriculos WHERE classe_id='00000000-0000-4000-8000-000000000023')<>1
 THEN RAISE EXCEPTION 'Existing school data changed'; END IF;
END $assert$;
SELECT set_config('fixture.live','true',false);
SELECT set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000052","escola_id":"00000000-0000-4000-8000-000000000001"}',false);
SET ROLE authenticated;
DO $$ BEGIN
 BEGIN
  PERFORM public.curriculo_install_contextual_class('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000011','00000000-0000-4000-8000-000000000023','00000000-0000-4000-8000-000000000031','esg_puniv_cej','teacher');
  RAISE EXCEPTION 'TEACHER_ALLOWED';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
SELECT set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000053","escola_id":"00000000-0000-4000-8000-000000000002"}',false);
SET ROLE authenticated;
DO $$ BEGIN
 BEGIN
  PERFORM public.curriculo_install_contextual_class('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000011','00000000-0000-4000-8000-000000000023','00000000-0000-4000-8000-000000000031','esg_puniv_cej','foreign');
  RAISE EXCEPTION 'FOREIGN_ALLOWED';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
SELECT 'PASS: contextual class draft, exact preservation, rollback, repeat, live session and tenant denial';
