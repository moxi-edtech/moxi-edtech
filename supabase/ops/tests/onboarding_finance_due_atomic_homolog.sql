-- Run with candidate installed within the same rolled-back transaction; synthetic only.
BEGIN;
SET LOCAL statement_timeout='20s';
DO $t$ DECLARE s uuid:='4089c237-b2f8-4317-b2d5-8a9db07284af'; a uuid:='9de986e9-b0e1-4ac6-b9f0-a10d84086dfc'; y uuid; c uuid:=gen_random_uuid(); g1 uuid:=gen_random_uuid(); g2 uuid:=gen_random_uuid(); BEGIN
 IF EXISTS(SELECT 1 FROM auth.users WHERE email IS NULL OR email NOT LIKE '%.invalid') OR EXISTS(SELECT 1 FROM public.financeiro_tabelas) OR EXISTS(SELECT 1 FROM klasse_private.school_tuition_due_policy) THEN RAISE EXCEPTION 'NOT_SYNTHETIC'; END IF;
 SELECT id INTO STRICT y FROM public.anos_letivos WHERE escola_id=s AND ano=2026 AND ativo;
 INSERT INTO public.cursos(id,escola_id,codigo,course_code,nome,status_aprovacao) VALUES(c,s,'DUE-ATOMIC','DUE-ATOMIC','Curso sintético','aprovado');
 INSERT INTO public.classes(id,escola_id,nome,numero,curso_id,ano_letivo_id) VALUES(g1,s,'11.ª classe',11,c,y),(g2,s,'12.ª classe',12,c,y);
 INSERT INTO public.financeiro_tabelas(escola_id,ano_letivo,session_id,valor_mensalidade,valor_matricula,dia_vencimento) VALUES(s,2026,y,15000,2000,10);
 PERFORM set_config('due.fixture',jsonb_build_object('s',s,'a',a,'y',y,'c',c,'g1',g1,'g2',g2)::text,true);
END $t$;
SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims','{"role":"service_role"}',true);
DO $t$ DECLARE f jsonb:=current_setting('due.fixture')::jsonb; s uuid:=(f->>'s')::uuid; a uuid:=(f->>'a')::uuid; y uuid:=(f->>'y')::uuid; c uuid:=(f->>'c')::uuid; g1 uuid:=(f->>'g1')::uuid; g2 uuid:=(f->>'g2')::uuid; expected jsonb; p jsonb; r jsonb; BEGIN
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'updated_at',updated_at)),'[]') INTO expected FROM public.financeiro_tabelas WHERE escola_id=s AND ano_letivo=2026;
 p:=jsonb_build_object('actor_id',a,'session_id',y,'due',jsonb_build_object('mode','common','common_day',15),'expected',jsonb_build_object('common_day',NULL,'rules',expected),'rules',jsonb_build_array(jsonb_build_object('curso_id',c,'classe_id',g1,'valor_matricula',3000,'valor_mensalidade',22000),jsonb_build_object('curso_id',c,'classe_id',g2,'valor_matricula',4000,'valor_mensalidade',25000)));
 r:=public.klasse_onboarding_finance_v1(s,2026,NULL,NULL,NULL,15,p);
 IF r->>'ok'<>'true' OR EXISTS(SELECT 1 FROM public.financeiro_tabelas WHERE escola_id=s AND dia_vencimento<>15) OR (SELECT count(*) FROM public.financeiro_tabelas WHERE escola_id=s)<>3 THEN RAISE EXCEPTION 'COMMON_FAILED %',r; END IF;
 BEGIN PERFORM public.klasse_onboarding_finance_v1(s,2026,NULL,NULL,NULL,15,p); RAISE EXCEPTION 'STALE_ACCEPTED'; EXCEPTION WHEN serialization_failure THEN NULL; END;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'updated_at',updated_at)),'[]') INTO expected FROM public.financeiro_tabelas WHERE escola_id=s AND ano_letivo=2026;
 p:=jsonb_build_object('actor_id',a,'session_id',y,'due',jsonb_build_object('mode','specific'),'expected',jsonb_build_object('common_day',15,'rules',expected),'rules',jsonb_build_array(jsonb_build_object('curso_id',c,'classe_id',g1,'valor_matricula',3000,'valor_mensalidade',22000,'dia_vencimento',5),jsonb_build_object('curso_id',c,'classe_id',g2,'valor_matricula',4000,'valor_mensalidade',25000,'dia_vencimento',20)));
 BEGIN PERFORM public.klasse_onboarding_finance_v1(s,2026,NULL,NULL,NULL,NULL,jsonb_set(p,'{rules,1,classe_id}',to_jsonb(gen_random_uuid()))); RAISE EXCEPTION 'INVALID_CLASS_ACCEPTED'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 IF EXISTS(SELECT 1 FROM public.financeiro_tabelas WHERE escola_id=s AND dia_vencimento<>15) THEN RAISE EXCEPTION 'PARTIAL_WRITE'; END IF;
 r:=public.klasse_onboarding_finance_v1(s,2026,NULL,NULL,NULL,NULL,p);
 IF r->>'ok'<>'true' OR NOT EXISTS(SELECT 1 FROM public.financeiro_tabelas WHERE escola_id=s AND classe_id=g1 AND dia_vencimento=5 AND valor_mensalidade=22000) OR NOT EXISTS(SELECT 1 FROM public.financeiro_tabelas WHERE escola_id=s AND classe_id=g2 AND dia_vencimento=20 AND valor_mensalidade=25000) OR NOT EXISTS(SELECT 1 FROM public.financeiro_tabelas WHERE escola_id=s AND classe_id IS NULL AND curso_id IS NULL AND dia_vencimento=15 AND valor_mensalidade=15000) THEN RAISE EXCEPTION 'SPECIFIC_FAILED %',r; END IF;
END $t$;
RESET ROLE;
DO $t$ BEGIN IF EXISTS(SELECT 1 FROM klasse_private.school_tuition_due_policy) THEN RAISE EXCEPTION 'POLICY_NOT_CLEARED'; END IF; END $t$;
SELECT 'onboarding_finance_atomic_common_specific_stale_rollback_pass' AS result;
ROLLBACK;
