\set ON_ERROR_STOP on
DO $$ BEGIN IF current_database()<>'assist_domain_fixture' THEN RAISE EXCEPTION 'Só numa base descartável'; END IF; END $$;

-- 1. Onboarding
BEGIN;
SELECT set_config('request.jwt.claims','{"role":"service_role"}',true);
CREATE FUNCTION pg_temp.fechar(p_finance jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE e uuid:='20000000-0000-4000-8000-000000000001'; y uuid:='30000000-0000-4000-8000-000000000001'; a uuid:='10000000-0000-4000-8000-000000000001'; t uuid:=gen_random_uuid(); h text:=repeat('a',64); BEGIN
 DELETE FROM public.idempotency_keys;
 PERFORM public.klasse_onboarding_finalize_v1(e,2026,y,a,t,h,'begin');
 RETURN public.klasse_onboarding_finalize_v1(e,2026,y,a,t,h,'commit','[{"curso_id":"40000000-0000-4000-8000-000000000001","classe_id":"50000000-0000-4000-8000-000000000001","turno":"M","quantidade":1,"choices":{}}]',p_finance,'{}');
END $$;
SET LOCAL ROLE service_role;
DO $$ DECLARE r jsonb; BEGIN
 r:=pg_temp.fechar('{}');
 ASSERT r->>'completed'='true' AND NOT (r->'summary') ? 'inicio_cobranca','um ecrã antigo continua a concluir';
 BEGIN PERFORM pg_temp.fechar('{"inicio":"2026-08-01"}'); RAISE 'fora do ano'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN PERFORM pg_temp.fechar('{"inicio":"-infinity"}'); RAISE 'infinito negativo'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 r:=pg_temp.fechar('{"inicio":"infinity"}');
 ASSERT r#>>'{summary,inicio_cobranca}'='infinity' AND r#>>'{summary,finance,ok}'='true',r::text;
 r:=pg_temp.fechar('{"inicio":"2026-10-01"}');
 ASSERT r#>>'{summary,inicio_cobranca}' IS NULL,'não passa por cima do que já está definido';
END $$;
RESET ROLE;
DO $$ BEGIN
 ASSERT (SELECT count(*)=1 AND bool_and(inicio='infinity' AND definido_por='10000000-0000-4000-8000-000000000001') FROM public.financeiro_inicio_cobranca);
 ASSERT (SELECT count(*)=55 AND bool_and(antes_do_inicio AND status='isento') FROM public.mensalidades WHERE escola_id='20000000-0000-4000-8000-000000000001');
 ASSERT (SELECT count(*)=1 FROM public.audit_logs WHERE action='INICIO_COBRANCA_DEFINIDO');
 ASSERT NOT has_function_privilege('authenticated','internal.onboarding_inicio_cobranca_v1(uuid,uuid,uuid,date)','EXECUTE');
END $$;
ROLLBACK;
BEGIN;
UPDATE public.mensalidades SET status='pago',valor_pago_total=valor WHERE mes_referencia=9 AND matricula_id='80000000-0000-4000-8000-000000000001';
SET LOCAL ROLE service_role;
DO $$ BEGIN ASSERT internal.onboarding_inicio_cobranca_v1('20000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','infinity') IS NULL,'já recebeu'; END $$;
RESET ROLE;
DO $$ BEGIN ASSERT NOT EXISTS(SELECT 1 FROM public.financeiro_inicio_cobranca); END $$;
ROLLBACK;

-- 2. Importação
BEGIN;
SELECT set_config('t.user','10000000-0000-4000-8000-000000000001',true),set_config('t.escola','20000000-0000-4000-8000-000000000001',true),set_config('t.papel','secretaria',true);
INSERT INTO public.import_migrations(id,escola_id,status,staging_revision,total_rows) SELECT ('b0000000-0000-4000-8000-00000000000'||n)::uuid,'20000000-0000-4000-8000-000000000001','validado','c0000000-0000-4000-8000-000000000001',1 FROM generate_series(1,5) n;
INSERT INTO public.staging_alunos SELECT id,escola_id,CASE WHEN right(id::text,1)='5' THEN 2030 ELSE 2026 END FROM public.import_migrations;
SET LOCAL ROLE authenticated;
DO $$ DECLARE e uuid:='20000000-0000-4000-8000-000000000001'; v uuid:='c0000000-0000-4000-8000-000000000001'; BEGIN
 PERFORM klasse_private.execute_student_staging('b0000000-0000-4000-8000-000000000001',e,v,'migracao',NULL);
 PERFORM klasse_private.execute_student_staging('b0000000-0000-4000-8000-000000000002',e,v,'migracao','2027-02-01');
 PERFORM klasse_private.execute_student_staging('b0000000-0000-4000-8000-000000000003',e,v,'onboarding',NULL);
 BEGIN PERFORM klasse_private.execute_student_staging('b0000000-0000-4000-8000-000000000004',e,v,'migracao','2026-08-01'); RAISE 'fora do ano'; EXCEPTION WHEN check_violation THEN ASSERT SQLERRM='FINANCIAL_START_OUTSIDE_ACADEMIC_YEAR'; END;
 BEGIN PERFORM klasse_private.execute_student_staging('b0000000-0000-4000-8000-000000000005',e,v,'migracao',NULL); RAISE 'sem ano activo'; EXCEPTION WHEN check_violation THEN ASSERT SQLERRM='FINANCIAL_START_REQUIRED'; END;
END $$;
RESET ROLE;
DO $$ BEGIN ASSERT (SELECT array_agg(inicio ORDER BY modo,inicio)=ARRAY['2026-09-01','2027-02-01',NULL]::date[] FROM public.importados),(SELECT json_agg(i)::text FROM public.importados i); END $$;
ROLLBACK;

-- 3. Dia de vencimento. O ano é passado para longe, para o teste não depender do dia em que corre.
BEGIN;
SELECT set_config('t.user','10000000-0000-4000-8000-000000000001',true),set_config('t.escola','20000000-0000-4000-8000-000000000001',true),set_config('t.papel','admin_financeiro',true);
UPDATE public.anos_letivos SET data_inicio=data_inicio+interval '64 years',data_fim=data_fim+interval '64 years' WHERE ativo;
UPDATE public.matriculas SET bolsa_parcial_periodos='[{"inicio":"2090-09-01","percentagem":50}]' WHERE bolsa_parcial_periodos<>'[]';
UPDATE public.mensalidades SET ano_referencia=ano_referencia+64,data_vencimento=data_vencimento+interval '64 years';
-- Aluno 1: Setembro venceu há muito; Outubro pago; Novembro com referência activa; Dezembro com pagamento por confirmar.
UPDATE public.mensalidades SET data_vencimento='2020-09-05' WHERE mes_referencia=9 AND matricula_id='80000000-0000-4000-8000-000000000001';
UPDATE public.mensalidades SET status='pago',valor_pago_total=valor WHERE mes_referencia=10 AND matricula_id='80000000-0000-4000-8000-000000000001';
INSERT INTO public.payment_references SELECT escola_id,id,'active' FROM public.mensalidades WHERE mes_referencia=11 AND matricula_id='80000000-0000-4000-8000-000000000001';
INSERT INTO public.pagamentos(escola_id,mensalidade_id,status) SELECT escola_id,id,'pending' FROM public.mensalidades WHERE mes_referencia=12 AND matricula_id='80000000-0000-4000-8000-000000000001';
INSERT INTO public.configuracoes_financeiro VALUES('20000000-0000-4000-8000-000000000001',10);
CREATE TEMP TABLE antes AS SELECT * FROM public.mensalidades;
SET LOCAL ROLE authenticated;
DO $$ DECLARE r jsonb; e uuid:='20000000-0000-4000-8000-000000000001'; BEGIN
 r:=public.financeiro_cobranca_escola(e);
 ASSERT r->'dias'='[5]' AND (r->>'pode_mudar_dia')::boolean AND r->>'inicio' IS NULL,r::text;
 r:=public.financeiro_cobranca_escola(e,NULL,15);
 ASSERT (r->>'dia_mudam')::int=51 AND (r->>'dia_mantidas')::int=2 AND r->'dias'='[5]',r::text;
 BEGIN PERFORM public.financeiro_cobranca_escola(e,NULL,29,true); RAISE 'dia 29'; EXCEPTION WHEN numeric_value_out_of_range THEN NULL; END;
 BEGIN PERFORM public.financeiro_cobranca_escola(e,NULL,NULL,true); RAISE 'nada a gravar'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 PERFORM set_config('t.papel','diretor',true);
 ASSERT NOT (public.financeiro_cobranca_escola(e)->>'pode_mudar_dia')::boolean;
 BEGIN PERFORM public.financeiro_cobranca_escola(e,NULL,15,true); RAISE 'diretor'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('t.papel','secretaria',true);
 BEGIN PERFORM public.financeiro_cobranca_escola(e); RAISE 'secretaria'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('t.papel','admin_financeiro',true);
 BEGIN PERFORM public.financeiro_cobranca_escola('20000000-0000-4000-8000-000000000002'); RAISE 'outra escola'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
DO $$ BEGIN ASSERT NOT EXISTS(SELECT * FROM public.mensalidades EXCEPT SELECT * FROM antes) AND (SELECT max(dia_vencimento) FROM public.financeiro_tabelas)=5,'contar não grava'; END $$;
SET LOCAL ROLE authenticated;
DO $$ DECLARE r jsonb; BEGIN
 r:=public.financeiro_cobranca_escola('20000000-0000-4000-8000-000000000001',NULL,15,true);
 ASSERT (r->>'dia_mudam')::int=51 AND r->'dias'='[15]',r::text;
END $$;
RESET ROLE;
DO $$ BEGIN
 ASSERT (SELECT count(*)=51 AND bool_and(extract(day FROM m.data_vencimento)=15 AND date_trunc('month',m.data_vencimento)=date_trunc('month',a.data_vencimento)
   AND (m.valor,m.valor_previsto,m.status,m.desconto_aplicado) IS NOT DISTINCT FROM (a.valor,a.valor_previsto,a.status,a.desconto_aplicado)) FROM public.mensalidades m JOIN antes a USING(id) WHERE m.data_vencimento<>a.data_vencimento),'só muda a data';
 ASSERT NOT EXISTS(SELECT * FROM public.mensalidades WHERE escola_id='20000000-0000-4000-8000-000000000002' EXCEPT SELECT * FROM antes),'a outra escola não muda';
 ASSERT (SELECT dia FROM klasse_private.school_tuition_due_policy)=15 AND (SELECT dia_vencimento_padrao FROM public.configuracoes_financeiro)=15;
 ASSERT EXISTS(SELECT 1 FROM public.audit_logs WHERE action='DIA_VENCIMENTO_DEFINIDO');
 -- Se o dia novo já passou neste mês, essa propina não fica vencida de repente.
 ASSERT (SELECT array_agg(DISTINCT accao)=ARRAY['manter'] FROM internal.vencimento_plano_v1('20000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001',5,NULL,'2091-01-10') p JOIN public.mensalidades m ON m.id=p.mensalidade_id WHERE m.mes_referencia=1);
 ASSERT (SELECT array_agg(DISTINCT accao)=ARRAY['mudar'] FROM internal.vencimento_plano_v1('20000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001',5,NULL,'2091-01-10') p JOIN public.mensalidades m ON m.id=p.mensalidade_id WHERE m.mes_referencia=2);
END $$;
-- Mês e dia na mesma decisão: as que voltam já nascem com o dia novo.
DELETE FROM public.pagamentos; DELETE FROM public.payment_references; UPDATE public.mensalidades SET status='pendente',valor_pago_total=0 WHERE status='pago';
SET LOCAL ROLE authenticated;
DO $$ DECLARE r jsonb; e uuid:='20000000-0000-4000-8000-000000000001'; BEGIN
 PERFORM public.financeiro_cobranca_escola(e,'infinity',NULL,true);
 r:=public.financeiro_cobranca_escola(e,'2091-02-01',20,true);
 ASSERT (r->>'voltam')::int=30 AND (r->>'dia_mudam')::int=0 AND r->>'inicio'='2091-02-01' AND r->'dias'='[20]',r::text;
 r:=public.financeiro_cobranca_escola(e,'2091-04-01',10);
 ASSERT (r->>'deixam')::int=10 AND (r->>'dia_mudam')::int=20,'as que deixam de se cobrar não contam duas vezes: '||r::text;
 -- Um mês recusado também não grava o dia.
 BEGIN PERFORM public.financeiro_cobranca_escola(e,'2090-01-01',8,true); RAISE 'aceitou'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 ASSERT public.financeiro_cobranca_escola(e)->'dias'='[20]';
END $$;
RESET ROLE;
DO $$ BEGIN
 ASSERT (SELECT count(*)=30 AND bool_and(extract(day FROM data_vencimento)=20) FROM public.mensalidades WHERE escola_id='20000000-0000-4000-8000-000000000001' AND status='pendente');
 -- Outra pessoa a mudar os preços ao mesmo tempo: recusa sem 40001, que faria o pedido repetir-se sozinho.
 UPDATE public.financeiro_tabelas SET session_id=NULL;
END $$;
SET LOCAL ROLE authenticated;
DO $$ BEGIN PERFORM public.financeiro_cobranca_escola('20000000-0000-4000-8000-000000000001',NULL,9,true); RAISE 'aceitou'; EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END $$;
RESET ROLE;
DO $$ BEGIN ASSERT NOT has_function_privilege('anon','public.financeiro_cobranca_escola(uuid,date,integer,boolean)','EXECUTE') AND NOT has_function_privilege('service_role','public.financeiro_cobranca_escola(uuid,date,integer,boolean)','EXECUTE'); END $$;
ROLLBACK;
