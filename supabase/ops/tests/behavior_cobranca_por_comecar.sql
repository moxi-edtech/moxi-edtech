\set ON_ERROR_STOP on
DO $$ BEGIN IF current_database()<>'assist_domain_fixture' THEN RAISE EXCEPTION 'Só numa base descartável'; END IF; END $$;
BEGIN;
SELECT set_config('t.user','10000000-0000-4000-8000-000000000001',true),set_config('t.escola','20000000-0000-4000-8000-000000000001',true),set_config('t.papel','admin_financeiro',true);
CREATE TEMP TABLE antes AS SELECT * FROM public.mensalidades;
SET LOCAL ROLE authenticated;
DO $$ DECLARE r jsonb; e uuid:='20000000-0000-4000-8000-000000000001'; BEGIN
 ASSERT (public.financeiro_inicio_cobranca(e)->>'pode_esperar')::boolean;
 -- Contar não grava: 5 alunos × 11 meses.
 r:=public.financeiro_inicio_cobranca(e,'infinity');
 ASSERT (r->>'deixam')::int=55 AND (r->>'voltam')::int=0 AND (r->>'deixam_valor')::numeric=473000,r::text;
 ASSERT NOT EXISTS(SELECT 1 FROM public.financeiro_inicio_cobranca);
 BEGIN PERFORM public.financeiro_inicio_cobranca(e,'-infinity',true); RAISE 'aceitou'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 r:=public.financeiro_inicio_cobranca(e,'infinity',true);
 ASSERT r->>'inicio'='infinity' AND (r->>'deixam')::int=55,r::text;
 PERFORM set_config('t.papel','secretaria',true);
 ASSERT (SELECT inicio FROM public.financeiro_inicio_cobranca)='infinity','a Secretaria lê';
 BEGIN PERFORM public.financeiro_inicio_cobranca(e,'2027-02-01',true); RAISE 'secretaria'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('t.papel','aluno',true);
 ASSERT NOT EXISTS(SELECT 1 FROM public.financeiro_inicio_cobranca),'o aluno não lê';
 PERFORM set_config('t.papel','admin_financeiro',true);
END $$;
RESET ROLE;
DO $$ BEGIN
 ASSERT (SELECT count(*)=55 AND bool_and(antes_do_inicio AND status='isento' AND valor=0 AND valor_previsto=0) FROM public.mensalidades WHERE escola_id='20000000-0000-4000-8000-000000000001');
 ASSERT NOT EXISTS(SELECT * FROM public.mensalidades WHERE escola_id='20000000-0000-4000-8000-000000000002' EXCEPT SELECT * FROM antes),'a outra escola não muda';
END $$;
-- Quem se matricula entretanto também não fica a dever nada, em mês nenhum.
INSERT INTO public.alunos VALUES('70000000-0000-4000-8000-000000000006','20000000-0000-4000-8000-000000000001');
INSERT INTO public.matriculas(id,escola_id,aluno_id,turma_id,ano_letivo) VALUES('80000000-0000-4000-8000-000000000006','20000000-0000-4000-8000-000000000001','70000000-0000-4000-8000-000000000006','60000000-0000-4000-8000-000000000001',2026);
SELECT public.gerar('80000000-0000-4000-8000-000000000006',d::date) FROM generate_series('2026-12-01'::date,'2027-07-01','1 month') d;
DO $$ BEGIN ASSERT (SELECT count(*)=63 AND bool_and(antes_do_inicio AND status='isento') FROM public.mensalidades WHERE escola_id='20000000-0000-4000-8000-000000000001'); END $$;
-- A escola acerta o dia de vencimento e depois começa: todos ao mesmo tempo, com o dia e o preço actuais.
UPDATE public.financeiro_tabelas SET dia_vencimento=15;
SET LOCAL ROLE authenticated;
DO $$ DECLARE r jsonb; BEGIN
 r:=public.financeiro_inicio_cobranca('20000000-0000-4000-8000-000000000001','2027-02-01',true);
 ASSERT (r->>'voltam')::int=36 AND (r->>'deixam')::int=0,r::text;
END $$;
RESET ROLE;
DO $$ BEGIN
 ASSERT (SELECT count(*)=36 AND bool_and(extract(day FROM data_vencimento)=15 AND make_date(ano_referencia,mes_referencia,1)>='2027-02-01' AND valor>0) FROM public.mensalidades WHERE escola_id='20000000-0000-4000-8000-000000000001' AND status='pendente');
 ASSERT (SELECT count(*)=27 AND bool_and(make_date(ano_referencia,mes_referencia,1)<'2027-02-01') FROM public.mensalidades WHERE antes_do_inicio);
END $$;
-- Recebida a primeira propina, já não se volta a "ainda não começou".
UPDATE public.mensalidades SET status='pago',valor_pago_total=valor WHERE mes_referencia=2 AND matricula_id='80000000-0000-4000-8000-000000000001';
SET LOCAL ROLE authenticated;
DO $$ DECLARE e uuid:='20000000-0000-4000-8000-000000000001'; BEGIN
 ASSERT NOT (public.financeiro_inicio_cobranca(e)->>'pode_esperar')::boolean;
 BEGIN PERFORM public.financeiro_inicio_cobranca(e,'infinity',true); RAISE 'aceitou'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
END $$;
RESET ROLE;
DO $$ BEGIN ASSERT NOT has_function_privilege('anon','public.financeiro_inicio_cobranca(uuid,date,boolean)','EXECUTE') AND NOT has_function_privilege('service_role','public.financeiro_inicio_cobranca(uuid,date,boolean)','EXECUTE'); END $$;
ROLLBACK;
