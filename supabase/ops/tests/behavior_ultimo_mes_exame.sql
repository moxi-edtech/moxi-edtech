\set ON_ERROR_STOP on
DO $$ BEGIN IF current_database()<>'assist_domain_fixture' THEN RAISE EXCEPTION 'Só numa base descartável'; END IF; END $$;
CREATE FUNCTION pg_temp.entrar(p text) RETURNS void LANGUAGE sql AS $$ SELECT set_config('t.user','10000000-0000-4000-8000-000000000001',true),set_config('t.escola','20000000-0000-4000-8000-000000000001',true),set_config('t.papel',p,true) $$;

-- 1. Escola que já cobra: Agosto deixa de se cobrar e volta com o preço e a bolsa de cada aluno.
BEGIN;
SELECT pg_temp.entrar('admin_financeiro');
-- Aluno 4: Agosto já tem um pagamento em curso.
INSERT INTO public.pagamentos(escola_id,mensalidade_id,status) SELECT escola_id,id,'pending' FROM public.mensalidades WHERE mes_referencia=8 AND matricula_id='80000000-0000-4000-8000-000000000004';
CREATE TEMP TABLE antes AS SELECT * FROM public.mensalidades;
SET LOCAL ROLE authenticated;
DO $$ DECLARE r jsonb; e uuid:='20000000-0000-4000-8000-000000000001'; BEGIN
 r:=public.financeiro_cobranca_escola(e);
 ASSERT r->>'ultimo'='2027-08-01' AND r->'ultimos'='["2027-07-01","2027-08-01"]' AND NOT r ? 'ultimo_escolhido',r::text;
 r:=public.financeiro_cobranca_escola(e,p_ultimo=>'2027-07-01');
 ASSERT (r->>'ultimo_deixam')::int=3 AND (r->>'ultimo_deixam_valor')::numeric=23000 AND (r->>'ultimo_mantidas')::int=1 AND (r->>'ultimo_voltam')::int=0 AND r->>'ultimo'='2027-08-01',r::text;
 BEGIN PERFORM public.financeiro_cobranca_escola(e,p_aplicar=>true,p_ultimo=>'2027-06-01'); RAISE 'Junho'; EXCEPTION WHEN datetime_field_overflow THEN NULL; END;
 BEGIN PERFORM public.financeiro_cobranca_escola(e,p_aplicar=>true,p_ultimo=>'2027-09-01'); RAISE 'Setembro'; EXCEPTION WHEN datetime_field_overflow THEN NULL; END;
 BEGIN PERFORM public.financeiro_cobranca_escola(e,p_aplicar=>true,p_ultimo=>'infinity'); RAISE 'infinito'; EXCEPTION WHEN datetime_field_overflow THEN NULL; END;
 BEGIN PERFORM public.financeiro_cobranca_escola(e,'2027-08-01',NULL,true,'2027-07-01'); RAISE 'início depois do fim'; EXCEPTION WHEN datetime_field_overflow THEN NULL; END;
 PERFORM set_config('t.papel','secretaria',true);
 BEGIN PERFORM public.financeiro_cobranca_escola(e,p_aplicar=>true,p_ultimo=>'2027-07-01'); RAISE 'secretaria'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('t.papel','admin_financeiro',true);
 BEGIN PERFORM public.financeiro_cobranca_escola('20000000-0000-4000-8000-000000000002',p_aplicar=>true,p_ultimo=>'2027-07-01'); RAISE 'outra escola'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN INSERT INTO public.turma_janelas_cobranca VALUES('60000000-0000-4000-8000-000000000002','2027-09-30'); RAISE 'período por turma'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN INSERT INTO public.financeiro_ultimo_mes_exame VALUES('30000000-0000-4000-8000-000000000001',e,'2027-07-01',auth.uid()); RAISE 'directo'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
DO $$ BEGIN ASSERT NOT EXISTS(SELECT * FROM public.mensalidades EXCEPT SELECT * FROM antes) AND NOT EXISTS(SELECT 1 FROM public.financeiro_ultimo_mes_exame),'contar não grava'; END $$;
SET LOCAL ROLE authenticated;
DO $$ DECLARE r jsonb; e uuid:='20000000-0000-4000-8000-000000000001'; BEGIN
 r:=public.financeiro_cobranca_escola(e,p_aplicar=>true,p_ultimo=>'2027-07-01');
 ASSERT (r->>'ultimo_deixam')::int=3 AND r->>'ultimo'='2027-07-01',r::text;
 ASSERT (SELECT ultimo FROM public.financeiro_ultimo_mes_exame)='2027-07-01','a Secretaria e o Financeiro lêem';
 BEGIN PERFORM public.financeiro_cobranca_escola(e,'2027-08-01'); RAISE 'só o início'; EXCEPTION WHEN datetime_field_overflow THEN NULL; END;
END $$;
RESET ROLE;
DO $$ BEGIN
 ASSERT (SELECT count(*)=3 AND bool_and(mes_referencia=8 AND antes_do_inicio AND status='isento' AND valor=0) FROM (SELECT * FROM public.mensalidades EXCEPT SELECT * FROM antes) x),'só Agosto muda';
 -- Quem entra depois também não paga Agosto; Julho sim.
 DELETE FROM public.mensalidades WHERE matricula_id='80000000-0000-4000-8000-000000000001' AND mes_referencia IN (7,8);
 PERFORM public.gerar('80000000-0000-4000-8000-000000000001','2027-07-01'); PERFORM public.gerar('80000000-0000-4000-8000-000000000001','2027-08-01');
 ASSERT (SELECT array_agg(status||antes_do_inicio ORDER BY mes_referencia)=ARRAY['pendentefalse','isentotrue'] FROM public.mensalidades WHERE matricula_id='80000000-0000-4000-8000-000000000001' AND mes_referencia IN (7,8));
 -- O pagamento em curso termina normalmente.
 UPDATE public.mensalidades SET status='pago',valor_pago_total=valor WHERE mes_referencia=8 AND matricula_id='80000000-0000-4000-8000-000000000004';
 -- O aluno 3 passou entretanto para uma classe que não paga Agosto.
 UPDATE public.matriculas SET turma_id='60000000-0000-4000-8000-000000000001' WHERE id='80000000-0000-4000-8000-000000000003';
END $$;
SET LOCAL ROLE authenticated;
DO $$ DECLARE r jsonb; e uuid:='20000000-0000-4000-8000-000000000001'; BEGIN
 r:=public.financeiro_cobranca_escola(e,p_ultimo=>'2027-08-01');
 ASSERT (r->>'ultimo_voltam')::int=2 AND (r->>'ultimo_deixam')::int=0,r::text;
 r:=public.financeiro_cobranca_escola(e,p_aplicar=>true,p_ultimo=>'2027-08-01');
 ASSERT (r->>'ultimo_voltam')::int=2 AND r->>'ultimo'='2027-08-01',r::text;
END $$;
RESET ROLE;
DO $$ BEGIN
 ASSERT (SELECT array_agg(valor||status ORDER BY matricula_id) FROM public.mensalidades WHERE mes_referencia=8)=(SELECT array_agg(v) FROM unnest(ARRAY['10000.00pendente','8000.00pendente','0isento','10000.00pago']) v),(SELECT array_agg(valor||status ORDER BY matricula_id)::text FROM public.mensalidades WHERE mes_referencia=8);
 ASSERT (SELECT count(*)=2 FROM public.audit_logs WHERE action='ULTIMO_MES_EXAME_DEFINIDO');
 ASSERT NOT EXISTS(SELECT * FROM public.mensalidades WHERE escola_id='20000000-0000-4000-8000-000000000002' EXCEPT SELECT * FROM antes),'a outra escola não muda';
END $$;
ROLLBACK;

-- 2. Escola por começar: escolhe o último mês antes, e ao começar Agosto já não entra.
BEGIN;
SELECT pg_temp.entrar('diretor');
SET LOCAL ROLE authenticated;
DO $$ DECLARE r jsonb; v jsonb; e uuid:='20000000-0000-4000-8000-000000000001'; BEGIN
 PERFORM public.financeiro_cobranca_escola(e,'infinity',NULL,true);
 r:=public.financeiro_cobranca_escola(e,p_aplicar=>true,p_ultimo=>'2027-07-01');
 ASSERT (r->>'ultimo_deixam')::int=0 AND (r->>'ultimo_voltam')::int=0 AND r->>'inicio'='infinity',r::text;
 -- Cinco alunos, de Fevereiro a Julho.
 v:=public.financeiro_cobranca_escola(e,'2027-02-01'); r:=public.financeiro_cobranca_escola(e,'2027-02-01',NULL,true);
 ASSERT (v->>'voltam')::int=30 AND (r->>'voltam')::int=30,v::text||r::text;
 PERFORM public.financeiro_cobranca_escola(e,'infinity',NULL,true);
 -- Mês e último mês na mesma decisão, a alargar: 30 pelo início, 4 por Agosto.
 v:=public.financeiro_cobranca_escola(e,'2027-02-01',NULL,false,'2027-08-01'); r:=public.financeiro_cobranca_escola(e,'2027-02-01',NULL,true,'2027-08-01');
 ASSERT (v->>'voltam')::int=30 AND (v->>'ultimo_voltam')::int=4 AND (r->>'voltam')::int=30 AND (r->>'ultimo_voltam')::int=4,v::text||r::text;
END $$;
RESET ROLE;
DO $$ BEGIN ASSERT (SELECT count(*)=34 FROM public.mensalidades WHERE escola_id='20000000-0000-4000-8000-000000000001' AND status='pendente'); END $$;
SET LOCAL ROLE authenticated;
DO $$ DECLARE r jsonb; v jsonb; e uuid:='20000000-0000-4000-8000-000000000001'; BEGIN
 PERFORM public.financeiro_cobranca_escola(e,'infinity',NULL,true);
 -- A encurtar: Agosto não aparece como propina que volta.
 v:=public.financeiro_cobranca_escola(e,'2027-02-01',NULL,false,'2027-07-01'); r:=public.financeiro_cobranca_escola(e,'2027-02-01',NULL,true,'2027-07-01');
 ASSERT (v->>'voltam')::int=30 AND (r->>'voltam')::int=30 AND (r->>'ultimo_deixam')::int=0,v::text||r::text;
 -- As duas a parar: cada propina conta-se uma vez.
 PERFORM public.financeiro_cobranca_escola(e,p_aplicar=>true,p_ultimo=>'2027-08-01');
 v:=public.financeiro_cobranca_escola(e,'2027-04-01',NULL,false,'2027-07-01'); r:=public.financeiro_cobranca_escola(e,'2027-04-01',NULL,true,'2027-07-01');
 ASSERT (v->>'deixam')::int=10 AND (v->>'ultimo_deixam')::int=4 AND (r->>'deixam')::int=10 AND (r->>'ultimo_deixam')::int=4,v::text||r::text;
END $$;
RESET ROLE;
DO $$ BEGIN
 ASSERT (SELECT count(*)=20 FROM public.mensalidades WHERE escola_id='20000000-0000-4000-8000-000000000001' AND status='pendente');
 ASSERT NOT has_function_privilege('anon','public.financeiro_cobranca_escola(uuid,date,integer,boolean,date)','EXECUTE') AND NOT has_function_privilege('service_role','public.financeiro_cobranca_escola(uuid,date,integer,boolean,date)','EXECUTE')
  AND NOT has_function_privilege('authenticated','internal.periodo_cobranca_plano_v1(uuid,uuid,date,date)','EXECUTE') AND NOT has_table_privilege('anon','public.financeiro_ultimo_mes_exame','SELECT');
END $$;
ROLLBACK;

-- 3. Sem classes de exame não há nada a escolher. O dia novo não conta as propinas que param na mesma decisão.
BEGIN;
SELECT pg_temp.entrar('admin_financeiro');
UPDATE public.anos_letivos SET data_inicio=data_inicio+interval '64 years',data_fim=data_fim+interval '64 years' WHERE ativo;
UPDATE public.matriculas SET bolsa_parcial_periodos='[]';
UPDATE public.mensalidades SET ano_referencia=ano_referencia+64,data_vencimento=data_vencimento+interval '64 years';
SET LOCAL ROLE authenticated;
DO $$ DECLARE r jsonb; e uuid:='20000000-0000-4000-8000-000000000001'; BEGIN
 r:=public.financeiro_cobranca_escola(e,NULL,15,true,'2091-07-01');
 ASSERT (r->>'dia_mudam')::int=55 AND (r->>'ultimo_deixam')::int=4,r::text;
 r:=public.financeiro_cobranca_escola(e,NULL,NULL,true,'2091-08-01');
 ASSERT (r->>'ultimo_voltam')::int=4,r::text;
END $$;
RESET ROLE;
DO $$ BEGIN ASSERT (SELECT count(*)=59 AND bool_and(extract(day FROM data_vencimento)=15) FROM public.mensalidades WHERE escola_id='20000000-0000-4000-8000-000000000001'),'Agosto volta já com o dia novo'; END $$;
UPDATE public.turmas SET status_validacao='arquivado' WHERE id='60000000-0000-4000-8000-000000000002';
SET LOCAL ROLE authenticated;
DO $$ BEGIN ASSERT public.financeiro_cobranca_escola('20000000-0000-4000-8000-000000000001')->'ultimos'='[]'; END $$;
RESET ROLE;
ROLLBACK;
