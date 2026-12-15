-- Run on an empty synthetic hosted schema with candidate installed; always rollback.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='25s';
DO $fixture$ DECLARE s uuid:='4089c237-b2f8-4317-b2d5-8a9db07284af'; y uuid; c uuid:=gen_random_uuid(); a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); BEGIN
 IF EXISTS(SELECT 1 FROM auth.users WHERE email IS NULL OR email NOT LIKE '%.invalid') OR EXISTS(SELECT 1 FROM public.financeiro_tabelas) OR EXISTS(SELECT 1 FROM public.alunos) THEN RAISE EXCEPTION 'NOT_EMPTY_SYNTHETIC'; END IF;
 SELECT id INTO STRICT y FROM public.anos_letivos WHERE escola_id=s AND ano=2026 AND ativo;
 INSERT INTO public.cursos(id,escola_id,codigo,course_code,nome,status_aprovacao) VALUES(c,s,'ONB-DUE-TEST','ONB-DUE-TEST','Curso sintético','aprovado');
 INSERT INTO public.classes(id,escola_id,nome,numero,curso_id,ano_letivo_id) VALUES(a,s,'11.ª classe',11,c,y),(b,s,'12.ª classe',12,c,y);
 PERFORM set_config('onb.due.fixture',jsonb_build_object('s',s,'y',y,'c',c,'a',a,'b',b)::text,true);
 PERFORM set_config('request.jwt.claims','{"role":"service_role"}',true);
END $fixture$;
SET LOCAL ROLE service_role;
DO $test$ DECLARE f jsonb:=current_setting('onb.due.fixture')::jsonb; s uuid:=(f->>'s')::uuid; y uuid:=(f->>'y')::uuid; c uuid:=(f->>'c')::uuid; a uuid:=(f->>'a')::uuid; b uuid:=(f->>'b')::uuid; rules jsonb; expected jsonb; r jsonb; BEGIN
 rules:=jsonb_build_array(jsonb_build_object('curso_id',c,'classe_id',a,'valor_matricula',1000,'valor_mensalidade',15000,'dia_vencimento',8),jsonb_build_object('curso_id',c,'classe_id',b,'valor_matricula',2000,'valor_mensalidade',20000,'dia_vencimento',21));
 BEGIN PERFORM public.klasse_onboarding_finance_v1(s,2026,NULL,0,10000,NULL,'[]'); RAISE EXCEPTION 'SILENT_DEFAULT_ACCEPTED'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 r:=public.klasse_onboarding_finance_v1(s,2026,NULL,0,10000,12,jsonb_build_object('due_mode','specific','expected_day',NULL,'expected_rules','[]'::jsonb,'rules',rules));
 IF r->>'ok'<>'true' OR (SELECT dia_vencimento FROM public.financeiro_tabelas WHERE escola_id=s AND classe_id=a)<>8 OR (SELECT dia_vencimento FROM public.financeiro_tabelas WHERE escola_id=s AND classe_id=b)<>21 THEN RAISE EXCEPTION 'SPECIFIC_DUE_WRONG'; END IF;
 SELECT jsonb_agg(jsonb_build_object('id',id,'updated_at',updated_at)) INTO expected FROM public.financeiro_tabelas WHERE escola_id=s AND ano_letivo=2026;
 BEGIN PERFORM public.klasse_onboarding_finance_v1(s,2026,NULL,0,10000,15,jsonb_build_object('due_mode','common','expected_day',NULL,'expected_rules','[]'::jsonb,'rules','[]'::jsonb)); RAISE EXCEPTION 'STALE_ACCEPTED'; EXCEPTION WHEN serialization_failure THEN NULL; END;
 BEGIN PERFORM public.klasse_onboarding_finance_v1(s,2026,NULL,0,10000,15,jsonb_build_object('due_mode','common','expected_day',NULL,'expected_rules',expected,'rules',jsonb_build_array(jsonb_build_object('curso_id',c,'classe_id',gen_random_uuid(),'valor_matricula',0,'valor_mensalidade',10)))); RAISE EXCEPTION 'INVALID_SCOPE_ACCEPTED'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 IF (SELECT dia_vencimento FROM public.financeiro_tabelas WHERE escola_id=s AND classe_id=a)<>8 THEN RAISE EXCEPTION 'ROLLBACK_FAILED'; END IF;
 r:=public.klasse_onboarding_finance_v1(s,2026,NULL,0,10000,15,jsonb_build_object('due_mode','common','expected_day',NULL,'expected_rules',expected,'rules','[]'::jsonb));
 IF r->>'common_day'<>'15' OR EXISTS(SELECT 1 FROM public.financeiro_tabelas WHERE escola_id=s AND dia_vencimento<>15) OR (SELECT sum(valor_mensalidade) FROM public.financeiro_tabelas WHERE escola_id=s)<>45000 THEN RAISE EXCEPTION 'COMMON_DUE_WRONG'; END IF;
 BEGIN PERFORM public.klasse_onboarding_finance_v1(s,2026,NULL,0,10000,18,jsonb_build_object('due_mode','specific','expected_day',NULL,'expected_rules',expected,'rules','[]'::jsonb)); RAISE EXCEPTION 'COMMON_BYPASS'; EXCEPTION WHEN serialization_failure THEN NULL; END;
END $test$;
RESET ROLE;
DO $check$ DECLARE f jsonb:=current_setting('onb.due.fixture')::jsonb; BEGIN
 IF (SELECT dia FROM klasse_private.school_tuition_due_policy WHERE escola_id=(f->>'s')::uuid AND ano_letivo=2026)<>15 THEN RAISE EXCEPTION 'POLICY_MISSING'; END IF;
 IF has_function_privilege('authenticated','public.klasse_onboarding_finance_v1(uuid,integer,text,numeric,numeric,integer,jsonb)','EXECUTE') OR has_function_privilege('service_role','klasse_private.apply_school_tuition_due_policy(uuid,uuid,integer,integer,integer,jsonb)','EXECUTE') OR has_function_privilege('anon','public.klasse_onboarding_finance_v1(uuid,integer,text,numeric,numeric,integer,jsonb)','EXECUTE') THEN RAISE EXCEPTION 'PRIVILEGE_LEAK'; END IF;
END $check$;
SELECT 'onboarding_due_atomic_rollback_pass' AS result;
ROLLBACK;
