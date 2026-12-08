DO $$
DECLARE a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); sid uuid:=gen_random_uuid(); c uuid:=gen_random_uuid(); other_course uuid:=gen_random_uuid();
  l1 uuid:=gen_random_uuid(); l2 uuid:=gen_random_uuid(); l3 uuid:=gen_random_uuid(); l4 uuid:=gen_random_uuid(); l5 uuid:=gen_random_uuid();
  shared_rule uuid:=gen_random_uuid(); missing_due uuid:=gen_random_uuid(); zero_rule uuid:=gen_random_uuid(); free_rule uuid:=gen_random_uuid(); j jsonb; r jsonb;
BEGIN
 INSERT INTO public.escolas VALUES(a,'activa',true,false,true,'{"iban":"test"}'),(b,'activa',true,false,true,'{"iban":"test"}');
 INSERT INTO public.anos_letivos(id,escola_id,ano,ativo) VALUES(sid,a,2026,true),(gen_random_uuid(),b,2026,true);
 INSERT INTO public.cursos VALUES(c,a,'Informática'),(other_course,a,'Contabilidade');
 INSERT INTO public.classes VALUES(l1,a,c,'10',sid),(l2,a,c,'11',sid),(l3,a,c,'12',sid),(l4,a,c,'13',sid),(l5,a,other_course,'10',sid);
 -- No offers: price does not produce a spurious blocker.
 j:=klasse_private.school_operational_readiness_core(a,2026,true);
 IF jsonb_array_length(j->'resolution'->'prices')<>0 OR EXISTS(SELECT 1 FROM jsonb_array_elements(j->'blockers') x WHERE x->>'code'='FINANCE_PRICING_MISSING') THEN RAISE EXCEPTION 'no-offer false positive: %',j; END IF;
 INSERT INTO public.turmas VALUES
 (gen_random_uuid(),a,2026,sid,c,l1,'A'),(gen_random_uuid(),a,2026,sid,c,l1,'B'),
 (gen_random_uuid(),a,2026,sid,c,l2,'A'),(gen_random_uuid(),a,2026,sid,c,l3,'A'),
 (gen_random_uuid(),a,2026,sid,c,l4,'A'),(gen_random_uuid(),a,2026,sid,other_course,l5,'A');
 INSERT INTO public.financeiro_tabelas(id,escola_id,ano_letivo,session_id,curso_id,classe_id,valor_mensalidade,valor_matricula,dia_vencimento,propina_zero_confirmada)
 VALUES(shared_rule,a,2026,sid,c,NULL,10000,4000,10,false),
       (missing_due,a,2026,sid,c,l2,12000,5000,NULL,false),
       (zero_rule,a,2026,sid,c,l3,0,0,10,false),
       (free_rule,a,2026,sid,c,l4,0,0,10,true);
 j:=klasse_private.school_operational_readiness_core(a,2026,true);
 IF (j->'metrics'->>'ofertas_sem_preco')::int<>2 OR (j->'metrics'->>'ofertas_preco_zero_revisao')::int<>1 OR jsonb_array_length(j->'resolution'->'prices')<>3 THEN RAISE EXCEPTION 'classification: %',j; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(j->'resolution'->'prices') x WHERE x->>'classe_id' IN (l1::text,l4::text)) THEN RAISE EXCEPTION 'valid inherited/confirmed free should not appear'; END IF;
 SELECT x INTO r FROM jsonb_array_elements(j->'resolution'->'prices') x WHERE x->>'classe_id'=l2::text;
 IF r->>'missing_due'<>'true' OR r->>'missing_amount'<>'false' OR r->'rule'->>'id'<>missing_due::text OR (r->'rule'->>'valor_mensalidade')::numeric<>12000 THEN RAISE EXCEPTION 'due-only snapshot: %',r; END IF;
 SELECT x INTO r FROM jsonb_array_elements(j->'resolution'->'prices') x WHERE x->>'classe_id'=l5::text;
 IF r->'rule' IS DISTINCT FROM 'null'::jsonb OR r->>'missing_amount'<>'true' OR r->>'missing_due'<>'true' THEN RAISE EXCEPTION 'missing rule: %',r; END IF;
 IF klasse_private.school_operational_readiness_core(a,2026) ? 'resolution' THEN RAISE EXCEPTION 'summary wrapper leaked details'; END IF;
 IF has_function_privilege('authenticated','klasse_private.school_operational_readiness_core(uuid,integer,boolean)','EXECUTE') OR has_function_privilege('anon','public.get_school_setup_overview(uuid,integer)','EXECUTE') THEN RAISE EXCEPTION 'ACL regression'; END IF;
 PERFORM set_config('fixture.tenant',a::text,false);
 PERFORM set_config('fixture.other',b::text,false);
 PERFORM set_config('fixture.actor',gen_random_uuid()::text,false);
 PERFORM set_config('fixture.live','true',false);
 PERFORM set_config('fixture.role','admin_financeiro',false);
END;
$$;
SET ROLE authenticated;
DO $$
DECLARE a uuid:=current_setting('fixture.tenant')::uuid; b uuid:=current_setting('fixture.other')::uuid; j jsonb;
BEGIN
 j:=public.get_school_setup_overview(a,2026);
 IF jsonb_array_length(j->'operational_readiness'->'resolution'->'prices') IS DISTINCT FROM 3 THEN RAISE EXCEPTION 'authorized overview missing exact targets'; END IF;
 BEGIN PERFORM public.get_school_setup_overview(b,2026); RAISE EXCEPTION 'other tenant not denied'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('fixture.role','secretaria',false);
 j:=public.get_school_setup_overview(a,2026);
 IF j->'operational_readiness' ? 'resolution' THEN RAISE EXCEPTION 'read-only role received edit details'; END IF;
 PERFORM set_config('fixture.live','false',false);
 BEGIN PERFORM public.get_school_setup_overview(a,2026); RAISE EXCEPTION 'revoked session not denied'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END;
$$;
RESET ROLE;
SELECT 'school_setup_resolution_pg17_passed' AS result;
