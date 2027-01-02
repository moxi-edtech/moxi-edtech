\set ON_ERROR_STOP on
DO $$ BEGIN IF current_database()<>'assist_domain_fixture' THEN RAISE EXCEPTION 'Só numa base descartável'; END IF; END $$;
BEGIN;
SELECT set_config('t.user','10000000-0000-4000-8000-000000000001',true),set_config('t.escola','20000000-0000-4000-8000-000000000001',true),set_config('t.papel','admin_financeiro',true);
CREATE TEMP TABLE antes AS SELECT * FROM public.mensalidades;
SET LOCAL ROLE authenticated;
DO $$ DECLARE r jsonb; erro text; e uuid:='20000000-0000-4000-8000-000000000001'; BEGIN
 r:=public.financeiro_inicio_cobranca(e);
 ASSERT r->>'inicio' IS NULL AND r->>'de'='2026-09-01' AND r->>'ate'='2027-08-01',r::text;
 -- Contar não grava. 5 alunos × 5 meses; 10000×3 + 8000 + 5000 por mês.
 r:=public.financeiro_inicio_cobranca(e,'2027-02-01');
 ASSERT (r->>'deixam')::int=25 AND (r->>'deixam_valor')::numeric=215000 AND (r->>'voltam')::int=0 AND (r->>'mantidas')::int=0,r::text;
 ASSERT NOT EXISTS(SELECT 1 FROM public.financeiro_inicio_cobranca);
 -- Meses inválidos.
 FOREACH erro IN ARRAY ARRAY['2026-08-01','2027-09-01','2027-02-15','-infinity'] LOOP
  BEGIN PERFORM public.financeiro_inicio_cobranca(e,erro::date,true); RAISE 'aceitou %',erro; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 END LOOP;
 BEGIN PERFORM public.financeiro_inicio_cobranca(e,NULL,true); RAISE 'aceitou vazio'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 -- Outra escola e Secretaria não definem.
 BEGIN PERFORM public.financeiro_inicio_cobranca('20000000-0000-4000-8000-000000000002','2027-02-01',true); RAISE 'outra escola'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('t.papel','secretaria',true);
 BEGIN PERFORM public.financeiro_inicio_cobranca(e,'2027-02-01',true); RAISE 'secretaria'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('t.papel','admin_financeiro',true);
 BEGIN INSERT INTO public.financeiro_inicio_cobranca VALUES('30000000-0000-4000-8000-000000000001',e,'2027-02-01',auth.uid()); RAISE 'escrita directa'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
DO $$ BEGIN ASSERT NOT EXISTS(SELECT * FROM public.mensalidades EXCEPT SELECT * FROM antes),'contar alterou propinas'; END $$;

-- O aluno 4 tem um comprovativo à espera; o aluno 5 teve um pagamento anulado.
INSERT INTO public.pagamentos(escola_id,mensalidade_id,status) SELECT escola_id,id,CASE WHEN right(aluno_id::text,1)='4' THEN 'pending' ELSE 'voided' END
 FROM public.mensalidades WHERE mes_referencia=9 AND right(aluno_id::text,1) IN ('4','5');
SELECT set_config('t.falhar','sim',true);
SET LOCAL ROLE authenticated;
DO $$ DECLARE r jsonb; BEGIN
 r:=public.financeiro_inicio_cobranca('20000000-0000-4000-8000-000000000001','2027-02-01',true);
 ASSERT (r->>'deixam')::int=24 AND (r->>'mantidas')::int=1 AND r->>'inicio'='2027-02-01',r::text;
 ASSERT (SELECT inicio FROM public.financeiro_inicio_cobranca)='2027-02-01';
END $$;
RESET ROLE;
DO $$ BEGIN
 ASSERT (SELECT count(*)=24 AND bool_and(status='isento' AND valor=0 AND valor_previsto=0 AND valor_original=10000) FROM public.mensalidades WHERE antes_do_inicio);
 ASSERT (SELECT count(*) FROM public.mensalidades WHERE escola_id='20000000-0000-4000-8000-000000000001' AND status='pendente' AND data_vencimento<'2027-02-01')=1,'só fica o que tem comprovativo';
 ASSERT (SELECT count(*) FROM public.mensalidades WHERE status='pendente' AND data_vencimento>='2027-02-01' AND escola_id='20000000-0000-4000-8000-000000000001')=30;
 ASSERT (SELECT count(*) FROM public.mensalidades WHERE escola_id='20000000-0000-4000-8000-000000000002' AND status='pendente')=11,'a outra escola não muda';
 ASSERT (SELECT count(*) FROM public.audit_logs WHERE action='INICIO_COBRANCA_DEFINIDO')=1;
END $$;
SELECT set_config('t.falhar','',true);

-- Quem se matricula depois segue a mesma regra, sem ninguém fazer nada.
INSERT INTO public.alunos VALUES('70000000-0000-4000-8000-000000000006','20000000-0000-4000-8000-000000000001');
INSERT INTO public.matriculas(id,escola_id,aluno_id,turma_id,ano_letivo) VALUES('80000000-0000-4000-8000-000000000006','20000000-0000-4000-8000-000000000001','70000000-0000-4000-8000-000000000006','60000000-0000-4000-8000-000000000001',2026);
SELECT public.gerar('80000000-0000-4000-8000-000000000006',d::date) FROM generate_series('2026-12-01'::date,'2027-03-01','1 month') d;
DO $$ BEGIN ASSERT (SELECT array_agg(status||antes_do_inicio::text ORDER BY data_vencimento) FROM public.mensalidades WHERE matricula_id='80000000-0000-4000-8000-000000000006')=ARRAY['isentotrue','isentotrue','pendentefalse','pendentefalse']; END $$;
-- Uma dívida antiga confirmada pela escola continua a cobrar-se.
INSERT INTO public.financeiro_reconciliacoes_mensalidades VALUES('20000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000001','DIVIDA_LEGADA_CONFIRMADA');
INSERT INTO public.mensalidades(id,escola_id,aluno_id,matricula_id,turma_id,ano_letivo,ano_referencia,mes_referencia,valor,valor_previsto,valor_original,desconto_aplicado,data_vencimento,status)
 SELECT 'a0000000-0000-4000-8000-000000000001',escola_id,aluno_id,id,turma_id,'2026',2026,10,7000,7000,7000,0,'2027-01-20','pendente' FROM public.matriculas WHERE id='80000000-0000-4000-8000-000000000006';
DO $$ BEGIN ASSERT (SELECT status='pendente' AND valor=7000 FROM public.mensalidades WHERE id='a0000000-0000-4000-8000-000000000001'); END $$;
-- Ninguém marca à mão uma propina que o início não abrange.
DO $$ BEGIN
 BEGIN UPDATE public.mensalidades SET antes_do_inicio=true WHERE mes_referencia=3; RAISE 'aceitou'; EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN UPDATE public.mensalidades SET antes_do_inicio=false WHERE antes_do_inicio; RAISE 'aceitou'; EXCEPTION WHEN check_violation THEN NULL; END;
END $$;

-- Entretanto muda o preço, um aluno muda de turma, outro ganha bolsa e outro sai.
UPDATE public.financeiro_tabelas SET valor_mensalidade=12000,dia_vencimento=10;
UPDATE public.matriculas SET turma_id='60000000-0000-4000-8000-000000000002' WHERE id='80000000-0000-4000-8000-000000000001';
UPDATE public.matriculas SET bolsa_integral=true,bolsa_integral_inicio='2027-01-01' WHERE id='80000000-0000-4000-8000-000000000004';
UPDATE public.matriculas SET ativo=false,status='transferido' WHERE id='80000000-0000-4000-8000-000000000005';
SET LOCAL ROLE authenticated;
DO $$ DECLARE r jsonb; BEGIN
 r:=public.financeiro_inicio_cobranca('20000000-0000-4000-8000-000000000001','2026-12-01',true);
 -- Dezembro e Janeiro dos alunos 1, 2, 3, 4 e 6.
 ASSERT (r->>'voltam')::int=10 AND (r->>'deixam')::int=0 AND (r->>'mantidas')::int=2,r::text;
END $$;
RESET ROLE;
DO $$ DECLARE v text; BEGIN
 SELECT string_agg(right(matricula_id::text,1)||':'||mes_referencia||':'||status||':'||valor::float8||':'||desconto_aplicado::float8,' ' ORDER BY matricula_id,data_vencimento) INTO v
  FROM public.mensalidades WHERE mes_referencia IN (12,1) AND escola_id='20000000-0000-4000-8000-000000000001';
 ASSERT v='1:12:pendente:12000:0 1:1:pendente:12000:0 2:12:pendente:9600:2400 2:1:pendente:9600:2400 3:12:pendente:6000:6000 3:1:pendente:6000:6000 4:12:pendente:12000:0 4:1:isento:0:12000 5:12:isento:0:0 5:1:isento:0:0 6:12:pendente:12000:0 6:1:pendente:12000:0',v;
 ASSERT (SELECT bool_and(turma_id='60000000-0000-4000-8000-000000000002' AND extract(day FROM data_vencimento)=10) FROM public.mensalidades WHERE mes_referencia IN (12,1) AND matricula_id='80000000-0000-4000-8000-000000000001');
END $$;
-- Preço por confirmar a zero repõe o valor antigo; gratuidade confirmada não cobra nada.
SAVEPOINT gratuita;
UPDATE public.financeiro_tabelas SET valor_mensalidade=0;
UPDATE public.financeiro_inicio_cobranca SET inicio='2026-11-01';
UPDATE public.mensalidades SET antes_do_inicio=false WHERE antes_do_inicio AND mes_referencia=11 AND matricula_id='80000000-0000-4000-8000-000000000001';
UPDATE public.financeiro_tabelas SET propina_zero_confirmada=true;
UPDATE public.mensalidades SET antes_do_inicio=false WHERE antes_do_inicio AND mes_referencia=11 AND matricula_id='80000000-0000-4000-8000-000000000002';
DO $$ BEGIN
 ASSERT (SELECT status='pendente' AND valor=10000 FROM public.mensalidades WHERE mes_referencia=11 AND matricula_id='80000000-0000-4000-8000-000000000001');
 ASSERT (SELECT status='isento' AND valor=0 AND NOT antes_do_inicio FROM public.mensalidades WHERE mes_referencia=11 AND matricula_id='80000000-0000-4000-8000-000000000002');
END $$;
ROLLBACK TO gratuita;
-- Recebida a propina de Dezembro, o início já não pode passar para depois.
UPDATE public.mensalidades SET status='pago',valor_pago_total=12000 WHERE mes_referencia=12 AND matricula_id='80000000-0000-4000-8000-000000000001';
SET LOCAL ROLE authenticated;
DO $$ DECLARE r jsonb; e uuid:='20000000-0000-4000-8000-000000000001'; BEGIN
 ASSERT public.financeiro_inicio_cobranca(e)->>'ate'='2026-12-01';
 BEGIN PERFORM public.financeiro_inicio_cobranca(e,'2027-01-01',true); RAISE 'aceitou'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 -- Repetir o mesmo mês não muda nada; voltar ao início do ano repõe o resto.
 r:=public.financeiro_inicio_cobranca(e,'2026-12-01',true); ASSERT (r->>'deixam')::int=0 AND (r->>'voltam')::int=0,r::text;
 r:=public.financeiro_inicio_cobranca(e,'2026-09-01',true); ASSERT (r->>'voltam')::int=11 AND r->>'inicio'='2026-09-01',r::text;
END $$;
RESET ROLE;
DO $$ BEGIN
 ASSERT NOT EXISTS(SELECT 1 FROM public.mensalidades WHERE antes_do_inicio AND matricula_id<>'80000000-0000-4000-8000-000000000005');
 ASSERT NOT has_function_privilege('anon','public.financeiro_inicio_cobranca(uuid,date,boolean)','EXECUTE') AND NOT has_function_privilege('service_role','public.financeiro_inicio_cobranca(uuid,date,boolean)','EXECUTE')
  AND NOT has_function_privilege('authenticated','internal.inicio_cobranca_plano_v1(uuid,uuid,date)','EXECUTE')
  AND NOT has_table_privilege('authenticated','public.financeiro_inicio_cobranca','INSERT,UPDATE,DELETE') AND NOT has_table_privilege('anon','public.financeiro_inicio_cobranca','SELECT');
END $$;
ROLLBACK;
