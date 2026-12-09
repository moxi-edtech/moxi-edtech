\set ON_ERROR_STOP on
BEGIN;
SELECT set_config('klasse.fixture_actor','57400000-0000-4000-8000-000000000090',true),set_config('klasse.fixture_school','57400000-0000-4000-8000-000000000010',true),set_config('klasse.fixture_allowed','on',true);
DO $test$
DECLARE s uuid:='57400000-0000-4000-8000-000000000010'; y uuid:='57400000-0000-4000-8000-000000000020'; c uuid:='57400000-0000-4000-8000-000000000040'; cl uuid:='57400000-0000-4000-8000-000000000030'; t uuid:='57400000-0000-4000-8000-000000000050'; p uuid:='57400000-0000-4000-8000-000000000060';
 en uuid:=gen_random_uuid(); normal uuid:=gen_random_uuid(); scholarship uuid:=gen_random_uuid(); otherclass uuid:=gen_random_uuid(); otherturma uuid:=gen_random_uuid(); otheren uuid:=gen_random_uuid(); month date:=date_trunc('month',now() AT TIME ZONE 'Africa/Luanda')::date; v jsonb; result jsonb; price_before jsonb; bill_before jsonb;
BEGIN
 INSERT INTO public.classes VALUES(otherclass,s,c,y);
 INSERT INTO public.turmas(id,escola_id,classe_id,curso_id,ano_letivo,session_id,ano_letivo_id,status_validacao) VALUES(otherturma,s,otherclass,c,2026,y,y,'ativo');
 UPDATE public.financeiro_tabelas SET classe_id=NULL WHERE id=p; -- course-wide inherited price
 INSERT INTO public.matriculas(id,escola_id,aluno_id,turma_id,session_id,ano_letivo,ativo,status,import_id,data_inicio_financeiro,bolsa_integral)
 VALUES(en,s,gen_random_uuid(),t,y,2026,true,'ativo',gen_random_uuid(),NULL,false),
 (normal,s,gen_random_uuid(),t,y,2026,true,'ativo',NULL,month,false),
 (scholarship,s,gen_random_uuid(),t,y,2026,true,'ativo',gen_random_uuid(),NULL,true),
 (otheren,s,gen_random_uuid(),otherturma,y,2026,true,'ativo',gen_random_uuid(),NULL,false);
 SELECT to_jsonb(f) INTO price_before FROM public.financeiro_tabelas f WHERE id=p;
 SELECT jsonb_agg(to_jsonb(b) ORDER BY id) INTO bill_before FROM public.mensalidades b WHERE escola_id=s;
 v:=public.financeiro_reaplicar_preco_v1(s,y,p,4000,'future',NULL,NULL,month,true,c,cl);
 IF (v->>'generation_enrollments')::int<>1 OR (v->>'generation_protected')::int<>1 OR v->>'start_only'<>'true' OR (v->>'matched')::int<>0 THEN RAISE EXCEPTION 'wrong preview %',v; END IF;
 BEGIN
 PERFORM public.financeiro_reaplicar_preco_v1(s,y,p,4000,'future',v->>'token',NULL,month,true,c,otherclass);
 RAISE EXCEPTION 'CROSS_SCOPE_TOKEN_ACCEPTED'; EXCEPTION WHEN serialization_failure THEN NULL; END;
 BEGIN
 PERFORM public.financeiro_reaplicar_preco_v1(s,y,p,5000,'future',NULL,NULL,month,true,c,cl);
 RAISE EXCEPTION 'PRICE_CHANGE_ACCEPTED'; EXCEPTION WHEN serialization_failure THEN NULL; END;
 BEGIN
 PERFORM public.financeiro_reaplicar_preco_v1(s,y,p,4000,'future',NULL,NULL,(month-interval '1 month')::date,true,c,cl);
 RAISE EXCEPTION 'RETROACTIVE_ACCEPTED'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 result:=public.financeiro_reaplicar_preco_v1(s,y,p,4000,'future',v->>'token',NULL,month,true,c,cl);
 IF (result->>'confirmed_enrollments')::int<>1 OR (result->>'generated')::int<>5
 OR (SELECT data_inicio_financeiro FROM public.matriculas WHERE id=en) IS DISTINCT FROM month
 OR EXISTS(SELECT 1 FROM public.matriculas WHERE id IN(scholarship,otheren) AND data_inicio_financeiro IS NOT NULL)
 OR EXISTS(SELECT 1 FROM public.mensalidades WHERE matricula_id IN(normal,scholarship,otheren))
 OR price_before IS DISTINCT FROM (SELECT to_jsonb(f) FROM public.financeiro_tabelas f WHERE id=p)
 OR bill_before IS DISTINCT FROM (SELECT jsonb_agg(to_jsonb(b) ORDER BY id) FROM public.mensalidades b WHERE escola_id=s AND matricula_id<>en)
 THEN RAISE EXCEPTION 'existing records modified or incorrect obligations: %',result; END IF;
 BEGIN
 PERFORM public.financeiro_reaplicar_preco_v1(s,y,p,4000,'future',v->>'token',NULL,month,true,c,cl);
 RAISE EXCEPTION 'REPLAY_ACCEPTED'; EXCEPTION WHEN serialization_failure THEN NULL; END;
 -- Confirmed free rule must not emit a single title.
 UPDATE public.financeiro_tabelas SET valor_mensalidade=0,propina_zero_confirmada=true WHERE id=p;
 v:=public.financeiro_reaplicar_preco_v1(s,y,p,0,'future',NULL,NULL,month,true,c,otherclass);
 result:=public.financeiro_reaplicar_preco_v1(s,y,p,0,'future',v->>'token',NULL,month,true,c,otherclass);
 IF (result->>'confirmed_enrollments')::int<>1 OR (result->>'generated')::int<>0
 OR EXISTS(SELECT 1 FROM public.mensalidades WHERE matricula_id=otheren)
 OR (SELECT data_inicio_financeiro FROM public.matriculas WHERE id=otheren) IS DISTINCT FROM month
 THEN RAISE EXCEPTION 'FREE_TITLE_GENERATED %',result; END IF;
 PERFORM set_config('klasse.fixture_live','off',true);
 BEGIN
 PERFORM public.financeiro_reaplicar_preco_v1(s,y,p,0,'future',NULL,NULL,month,true,c,otherclass);
 RAISE EXCEPTION 'REVOKED_SESSION_ACCEPTED'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('klasse.fixture_live','on',true);
 PERFORM set_config('klasse.fixture_school',gen_random_uuid()::text,true);
 BEGIN
 PERFORM public.financeiro_reaplicar_preco_v1(s,y,p,0,'future',NULL,NULL,month,true,c,otherclass);
 RAISE EXCEPTION 'FOREIGN_TENANT_ACCEPTED'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $test$;
ROLLBACK;
SELECT 'PASS: start-only exact offer, inherited price, protected records, free price, stale token, no retroactivity, tenant/session';
