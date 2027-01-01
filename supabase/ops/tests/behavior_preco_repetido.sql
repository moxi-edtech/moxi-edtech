\set ON_ERROR_STOP on
-- Base descartável criada por assist_domain_concurrency_fixture.sql.
DO $$ BEGIN IF current_database()<>'assist_domain_fixture' THEN RAISE EXCEPTION 'Só numa base descartável'; END IF; END $$;
BEGIN;
SELECT set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',true),
 set_config('assist.school','20000000-0000-4000-8000-000000000001',true),set_config('assist.live','true',true);
SET LOCAL ROLE authenticated;
DO $$
DECLARE escola uuid:='20000000-0000-4000-8000-000000000001'; ano uuid:='30000000-0000-4000-8000-000000000001';
 curso uuid:='40000000-0000-4000-8000-000000000001'; classe uuid:='50000000-0000-4000-8000-000000000001';
 regra uuid:='90000000-0000-4000-8000-000000000001'; r jsonb; erro text;
BEGIN
 -- Um preço novo continua a mostrar quem abrange.
 r:=public.get_school_new_price_rule_impact(escola,ano,curso,classe);
 ASSERT (r->>'covered_pairs')::int=1 AND (r->>'active_enrollments')::int=1,r::text;

 BEGIN PERFORM public.get_school_new_price_rule_impact(escola,ano,curso,NULL); erro:='nenhum';
 EXCEPTION WHEN OTHERS THEN erro:=SQLSTATE||' '||SQLERRM; END;
 ASSERT erro='PT409 PRICE_RULE_ALREADY_EXISTS',erro;

 BEGIN PERFORM public.get_school_price_rule_impact(escola,ano,regra,'2000-01-01'); erro:='nenhum';
 EXCEPTION WHEN OTHERS THEN erro:=SQLSTATE||' '||SQLERRM; END;
 ASSERT erro='PT409 STALE_PRICE_RULE',erro;

 -- Os outros erros ficam como estavam.
 BEGIN PERFORM public.get_school_new_price_rule_impact(escola,ano,gen_random_uuid(),NULL); erro:='nenhum';
 EXCEPTION WHEN OTHERS THEN erro:=SQLSTATE; END;
 ASSERT erro='22023',erro;
 BEGIN PERFORM public.get_school_new_price_rule_impact(gen_random_uuid(),ano,curso,classe); erro:='nenhum';
 EXCEPTION WHEN OTHERS THEN erro:=SQLSTATE; END;
 ASSERT erro='42501',erro;
END $$;
RESET ROLE;
SELECT set_config('t.v',updated_at::text,true) FROM public.financeiro_tabelas;
SET LOCAL ROLE authenticated;
DO $$ DECLARE r jsonb; BEGIN
 r:=public.get_school_price_rule_impact('20000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001','90000000-0000-4000-8000-000000000001',current_setting('t.v')::timestamptz);
 ASSERT (r->>'active_enrollments')::int=1,r::text;
END $$;
RESET ROLE;
-- Preço que não abrange ninguém.
UPDATE public.turmas SET curso_id=NULL;
SET LOCAL ROLE authenticated;
DO $$ DECLARE erro text; BEGIN
 BEGIN PERFORM public.get_school_price_rule_impact('20000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001','90000000-0000-4000-8000-000000000001',current_setting('t.v')::timestamptz); erro:='nenhum';
 EXCEPTION WHEN OTHERS THEN erro:=SQLSTATE||' '||SQLERRM; END;
 ASSERT erro='PT409 PRICE_RULE_SCOPE_UNAVAILABLE',erro;
END $$;
RESET ROLE;
-- Permissões e forma iguais; nenhuma das duas volta a pedir repetição.
DO $$ BEGIN
 ASSERT (SELECT count(*)=2 AND bool_and(prosecdef AND provolatile='s' AND proconfig=ARRAY['search_path=""'] AND prosrc !~ '40001'
   AND has_function_privilege('authenticated',oid,'EXECUTE') AND NOT has_function_privilege('anon',oid,'EXECUTE')
   AND NOT has_function_privilege('service_role',oid,'EXECUTE'))
  FROM pg_proc WHERE proname IN ('get_school_new_price_rule_impact','get_school_price_rule_impact'));
END $$;
ROLLBACK;
