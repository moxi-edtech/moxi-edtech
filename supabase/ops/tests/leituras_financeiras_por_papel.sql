-- Regressão das leituras financeiras em base DESCARTÁVEL (nunca remota):
--   createdb leituras_test && psql -d leituras_test -v ON_ERROR_STOP=1 -f supabase/ops/tests/leituras_financeiras_por_papel.sql
-- A função de papéis reproduz só a expansão de secretaria; escola activa, super admin, portal e
-- acesso à escola são versões reduzidas. As vistas materializadas são tabelas com as mesmas colunas.
\set ON_ERROR_STOP 1
DO $$ DECLARE r text; BEGIN
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname=r) THEN EXECUTE format('CREATE ROLE %I', r); END IF;
  END LOOP;
END $$;
CREATE SCHEMA auth; CREATE SCHEMA internal;
GRANT USAGE ON SCHEMA auth, internal TO anon, authenticated, service_role;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.uid', true),'')::uuid $$;
CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT current_setting('test.role', true) $$;
CREATE TABLE escola_users (escola_id uuid, user_id uuid, papel text);
CREATE TABLE super_admins (user_id uuid);
CREATE TABLE alunos (id uuid, profile_id uuid);
CREATE FUNCTION public.is_super_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT EXISTS (SELECT 1 FROM public.super_admins WHERE user_id=auth.uid()) $$;
CREATE FUNCTION public.current_tenant_escola_id() RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER AS
$$ SELECT coalesce(nullif(current_setting('test.escola', true),'')::uuid, (SELECT escola_id FROM public.escola_users WHERE user_id=auth.uid() ORDER BY escola_id LIMIT 1)) $$;
CREATE FUNCTION public.has_access_to_escola(e uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS
$$ SELECT public.is_super_admin() OR EXISTS (SELECT 1 FROM public.escola_users WHERE escola_id=e AND user_id=auth.uid()) $$;
CREATE FUNCTION public.portal_user_can_access_aluno(a uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS
$$ SELECT EXISTS (SELECT 1 FROM public.alunos WHERE id=a AND profile_id=auth.uid()) $$;
CREATE FUNCTION public.user_has_role_in_school(p_escola_id uuid, p_roles text[]) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS
$$ SELECT public.is_super_admin() OR EXISTS (SELECT 1 FROM public.escola_users WHERE escola_id=p_escola_id AND user_id=auth.uid()
   AND papel = ANY (p_roles || CASE WHEN 'secretaria'=ANY(p_roles) THEN ARRAY['admin_secretaria'] ELSE '{}' END)) $$;

-- Estado instalado antes da migração.
CREATE TABLE internal.mv_financeiro_caixa_mes (escola_id uuid, mes_ref text, recebido_total text, mensalidades_total text, dividas_anteriores_total text, servicos_total text, recebimentos_total text);
CREATE VIEW public.vw_financeiro_caixa_mes WITH (security_invoker = true) AS SELECT * FROM internal.mv_financeiro_caixa_mes WHERE escola_id = current_tenant_escola_id();
CREATE TABLE internal.mv_financeiro_dashboard_ano (escola_id uuid, ano_letivo_id text, ano_letivo text, data_referencia date DEFAULT date_trunc('month', now())::date, total_pendente text, total_pago text, total_inadimplente text, mensalidades_inadimplentes text, mensalidades_total text, mensalidades_em_dia text, mensalidades_pendentes text, mensalidades_ativas text, mensalidades_com_pagamento text, alunos_inadimplentes text, alunos_em_dia text, sync_status text, sync_updated_at text);
CREATE VIEW public.vw_financeiro_dashboard_ano WITH (security_invoker = true) AS SELECT * FROM internal.mv_financeiro_dashboard_ano WHERE escola_id = current_tenant_escola_id();
CREATE TABLE internal.mv_financeiro_kpis_mes_ano (escola_id uuid, ano_letivo_id text, ano_letivo text, mes_ref text, previsto_total text, pago_competencia_total text, realizado_total text, inadimplencia_total text);
CREATE VIEW public.vw_financeiro_kpis_mes_ano WITH (security_invoker = true) AS SELECT * FROM internal.mv_financeiro_kpis_mes_ano WHERE escola_id = current_tenant_escola_id();
CREATE TABLE internal.mv_financeiro_escola_dia_ano (escola_id uuid, ano_letivo text, dia text, qtd_pagos text, qtd_total text);
CREATE VIEW public.vw_financeiro_escola_dia_ano WITH (security_invoker = true) AS SELECT * FROM internal.mv_financeiro_escola_dia_ano WHERE escola_id = current_tenant_escola_id();
CREATE TABLE internal.mv_pagamentos_status_ano (escola_id uuid, ano_letivo_id text, ano_letivo text, status text, total text);
CREATE VIEW public.vw_pagamentos_status_ano WITH (security_invoker = true) AS SELECT * FROM internal.mv_pagamentos_status_ano WHERE escola_id = current_tenant_escola_id();
CREATE TABLE internal.mv_financeiro_dashboard (escola_id uuid, data_referencia date DEFAULT date_trunc('month', now())::date, total_pendente text, total_pago text, total_inadimplente text, alunos_inadimplentes text, alunos_em_dia text, sync_status text, sync_updated_at text);
CREATE VIEW public.vw_financeiro_dashboard WITH (security_invoker = true) AS SELECT * FROM internal.mv_financeiro_dashboard WHERE escola_id IN (SELECT eu.escola_id FROM escola_users eu WHERE eu.user_id = auth.uid()) AND data_referencia = date_trunc('month', now())::date;
CREATE TABLE internal.mv_financeiro_cobrancas_diario (escola_id uuid, dia text, enviadas text, respondidas text, pagos text, valor_recuperado text);
CREATE VIEW public.vw_financeiro_cobrancas_diario WITH (security_invoker = true) AS SELECT * FROM internal.mv_financeiro_cobrancas_diario WHERE escola_id IN (SELECT eu.escola_id FROM escola_users eu WHERE eu.user_id = auth.uid());
CREATE TABLE internal.mv_pagamentos_status (escola_id uuid, status text, total text);
CREATE VIEW public.pagamentos_status WITH (security_invoker = true) AS SELECT * FROM internal.mv_pagamentos_status WHERE escola_id IN (SELECT eu.escola_id FROM escola_users eu WHERE eu.user_id = auth.uid());
CREATE TABLE internal.mv_financeiro_propinas_mensal_escola (escola_id uuid, ano_letivo text, ano text, mes text, competencia_mes text, qtd_mensalidades text, qtd_em_atraso text, qtd_pagas_adiantadas text, qtd_parciais text, total_previsto text, total_pago text, total_pago_adiantado text, total_parcial_em_aberto text, total_em_atraso text, inadimplencia_pct text);
CREATE VIEW public.vw_financeiro_propinas_mensal_escola WITH (security_invoker = true) AS SELECT * FROM internal.mv_financeiro_propinas_mensal_escola WHERE has_access_to_escola(escola_id);
CREATE TABLE internal.mv_financeiro_propinas_por_turma (escola_id uuid, ano_letivo text, turma_id text, turma_nome text, classe_label text, turno text, qtd_mensalidades text, qtd_em_atraso text, qtd_pagas_adiantadas text, qtd_parciais text, total_previsto text, total_pago text, total_pago_adiantado text, total_parcial_em_aberto text, total_em_atraso text, inadimplencia_pct text);
CREATE VIEW public.vw_financeiro_propinas_por_turma WITH (security_invoker = true) AS SELECT * FROM internal.mv_financeiro_propinas_por_turma WHERE has_access_to_escola(escola_id);
CREATE TABLE internal.mv_relatorio_financeiro_escolar_capitacao_mensal (escola_id uuid, ano_letivo_id text, ano_letivo text, mes_ref text, classe_id text, classe_label text, matriculas_qtd text, confirmacoes_qtd text, bolsistas_qtd text, total_qtd text);
CREATE VIEW public.vw_relatorio_financeiro_escolar_capitacao_mensal WITH (security_invoker = true) AS SELECT * FROM internal.mv_relatorio_financeiro_escolar_capitacao_mensal WHERE has_access_to_escola(escola_id);
CREATE TABLE internal.mv_relatorio_financeiro_escolar_inadimplencia_classe (escola_id uuid, ano_letivo_id text, ano_letivo text, mes_ref text, classe_id text, classe_label text, qtd_em_atraso text, valor_unitario_medio text, total_em_atraso text, qtd_parciais text, total_parcial_em_aberto text);
CREATE VIEW public.vw_relatorio_financeiro_escolar_inadimplencia_classe WITH (security_invoker = true) AS SELECT * FROM internal.mv_relatorio_financeiro_escolar_inadimplencia_classe WHERE has_access_to_escola(escola_id);
CREATE TABLE internal.mv_financeiro_kpis_geral (escola_id uuid);
CREATE TABLE internal.mv_financeiro_carteira_alunos (escola_id uuid, matricula_id uuid, aluno_id uuid, numero_matricula text, nome_aluno text, responsavel text, telefone text, turma_id uuid, nome_turma text, classe_id uuid, nome_classe text, curso_id uuid, nome_curso text, ano_letivo integer, qtd_mensalidades bigint, qtd_mensalidades_pagas bigint, qtd_mensalidades_pendentes bigint, qtd_mensalidades_atrasadas bigint, valor_previsto_total numeric, valor_pago_total numeric, valor_em_aberto numeric, valor_em_atraso numeric, proximo_vencimento date, vencimento_mais_antigo date, dias_maximo_atraso integer, status_financeiro text, status_risco text);
CREATE OR REPLACE FUNCTION public.get_financeiro_carteira_alunos_for_current_user()
RETURNS TABLE(escola_id uuid, matricula_id uuid, aluno_id uuid, numero_matricula text, nome_aluno text, responsavel text, telefone text, turma_id uuid, nome_turma text, classe_id uuid, nome_classe text, curso_id uuid, nome_curso text, ano_letivo integer, qtd_mensalidades bigint, qtd_mensalidades_pagas bigint, qtd_mensalidades_pendentes bigint, qtd_mensalidades_atrasadas bigint, valor_previsto_total numeric, valor_pago_total numeric, valor_em_aberto numeric, valor_em_atraso numeric, proximo_vencimento date, vencimento_mais_antigo date, dias_maximo_atraso integer, status_financeiro text, status_risco text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
  SELECT carteira.escola_id, carteira.matricula_id, carteira.aluno_id, carteira.numero_matricula, carteira.nome_aluno, carteira.responsavel, carteira.telefone, carteira.turma_id, carteira.nome_turma, carteira.classe_id, carteira.nome_classe, carteira.curso_id, carteira.nome_curso, carteira.ano_letivo, carteira.qtd_mensalidades, carteira.qtd_mensalidades_pagas, carteira.qtd_mensalidades_pendentes, carteira.qtd_mensalidades_atrasadas, carteira.valor_previsto_total, carteira.valor_pago_total, carteira.valor_em_aberto, carteira.valor_em_atraso, carteira.proximo_vencimento, carteira.vencimento_mais_antigo, carteira.dias_maximo_atraso, carteira.status_financeiro, carteira.status_risco
  FROM internal.mv_financeiro_carteira_alunos AS carteira
  WHERE auth.role() = 'service_role'
     OR EXISTS (SELECT 1 FROM public.escola_users e WHERE e.escola_id = carteira.escola_id AND e.user_id = auth.uid());
$function$;
CREATE VIEW public.vw_financeiro_carteira_alunos WITH (security_invoker = true) AS SELECT * FROM public.get_financeiro_carteira_alunos_for_current_user();
REVOKE ALL ON FUNCTION public.get_financeiro_carteira_alunos_for_current_user() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_financeiro_carteira_alunos_for_current_user() TO authenticated, service_role;
CREATE TABLE financeiro_lancamentos (escola_id uuid, aluno_id uuid);
CREATE TABLE financeiro_estornos (escola_id uuid);
ALTER TABLE financeiro_lancamentos ENABLE ROW LEVEL SECURITY;
ALTER TABLE financeiro_estornos ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_or_super_admin_select ON financeiro_lancamentos FOR SELECT TO authenticated USING (escola_id = current_tenant_escola_id() OR is_super_admin());
CREATE POLICY financeiro_estornos_select ON financeiro_estornos FOR SELECT TO authenticated USING (is_super_admin() OR escola_id = current_tenant_escola_id());
GRANT SELECT ON ALL TABLES IN SCHEMA public TO authenticated;
GRANT ALL ON ALL TABLES IN SCHEMA internal TO anon, authenticated, service_role;
REVOKE ALL ON internal.mv_financeiro_carteira_alunos FROM anon, authenticated;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO service_role;

CREATE FUNCTION pg_temp.u(k int) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT ('00000000-0000-0000-0000-'||lpad(k::text,12,'0'))::uuid $$;
CREATE TEMP TABLE vistas (v text, tenant boolean);
INSERT INTO vistas VALUES ('vw_financeiro_caixa_mes', true), ('vw_financeiro_dashboard_ano', true), ('vw_financeiro_kpis_mes_ano', true), ('vw_financeiro_escola_dia_ano', true), ('vw_pagamentos_status_ano', true), ('vw_financeiro_dashboard', false), ('vw_financeiro_cobrancas_diario', false), ('pagamentos_status', false), ('vw_financeiro_propinas_mensal_escola', false), ('vw_financeiro_propinas_por_turma', false), ('vw_relatorio_financeiro_escolar_capitacao_mensal', false), ('vw_relatorio_financeiro_escolar_inadimplencia_classe', false), ('vw_financeiro_carteira_alunos', false);
INSERT INTO super_admins VALUES (pg_temp.u(99));
INSERT INTO alunos VALUES (pg_temp.u(101), pg_temp.u(11));
INSERT INTO escola_users SELECT pg_temp.u(e),pg_temp.u(k),p FROM (VALUES
 (1,11,'aluno'),(1,13,'encarregado'),(1,14,'professor'),(1,15,'diretor_pedagogico'),
 (1,20,'secretaria'),(1,21,'financeiro'),(1,22,'admin_financeiro'),(1,23,'admin_escola'),(1,24,'diretor'),(1,25,'admin_secretaria'),(1,26,'secretaria_financeiro'),
 (1,31,'professor'),(2,31,'financeiro')) v(e,k,p);
-- Escola 1: 3 linhas por leitura. Escola 2: 5.
DO $$ DECLARE r text; BEGIN
  FOR r IN SELECT format('%I.%I', schemaname, tablename) FROM pg_tables WHERE schemaname='internal' OR tablename LIKE 'financeiro_%' LOOP
    EXECUTE format('INSERT INTO %s (escola_id) SELECT pg_temp.u(e) FROM (VALUES (1,3),(2,5)) v(e,n), generate_series(1,n)', r);
  END LOOP;
END $$;
UPDATE financeiro_lancamentos SET aluno_id=pg_temp.u(101) WHERE ctid=(SELECT min(ctid) FROM financeiro_lancamentos WHERE escola_id=pg_temp.u(1));

CREATE FUNCTION pg_temp.le(papel text, rel text, k int, esc int DEFAULT 0) RETURNS text LANGUAGE plpgsql AS $$
DECLARE n int; BEGIN
  PERFORM set_config('test.uid', CASE WHEN k=0 THEN '' ELSE pg_temp.u(k)::text END, true), set_config('test.role', papel, true),
    set_config('test.escola', CASE WHEN esc=0 THEN '' ELSE pg_temp.u(esc)::text END, true);
  EXECUTE format('SET LOCAL ROLE %I', papel);
  BEGIN EXECUTE format('SELECT count(*) FROM %s', rel) INTO n; EXCEPTION WHEN insufficient_privilege THEN RESET ROLE; RETURN 'recusado'; END;
  RESET ROLE; RETURN n::text; END $$;
-- Resultado comum a todas as leituras pedidas; mostra as divergentes.
CREATE FUNCTION pg_temp.todas(k int, esc int DEFAULT 0, so_tenant boolean DEFAULT NULL) RETURNS text LANGUAGE sql AS
$$ SELECT string_agg(DISTINCT pg_temp.le('authenticated','public.'||v,k,esc), ',') FROM vistas WHERE so_tenant IS NULL OR tenant=so_tenant $$;
CREATE FUNCTION pg_temp.eq(got text, want text, msg text) RETURNS void LANGUAGE plpgsql AS
$$ BEGIN IF got IS DISTINCT FROM want THEN RAISE EXCEPTION 'FALHOU: % (obtido %, esperado %)', msg, got, want; END IF; RAISE NOTICE 'ok: %', msg; END $$;
CREATE TEMP TABLE antes AS SELECT v, (SELECT string_agg(a.attname||' '||a.atttypid::regtype, ',' ORDER BY a.attnum) FROM pg_attribute a WHERE a.attrelid=('public.'||v)::regclass AND a.attnum>0) cols FROM vistas;

SELECT pg_temp.eq(pg_temp.todas(14),'3','antes: professor lê tudo (falha reproduzida)');
SELECT pg_temp.eq(pg_temp.todas(11),'3','antes: aluno lê tudo (falha reproduzida)');
SELECT pg_temp.eq(pg_temp.le('authenticated','financeiro_lancamentos',14)||pg_temp.le('authenticated','financeiro_estornos',14),'33','antes: professor lê lançamentos e estornos (falha reproduzida)');

\ir ../../migrations/20280326000850_leituras_financeiras_por_papel.sql

SELECT pg_temp.eq(pg_temp.todas(k),'0',p||' não lê nenhuma') FROM (VALUES (0,'sem utilizador'),(11,'aluno'),(13,'encarregado'),(14,'professor'),(15,'director pedagógico')) v(k,p);
SELECT pg_temp.eq(pg_temp.todas(k),'3',p||' lê todas, só da sua escola') FROM (VALUES (20,'secretaria'),(21,'financeiro'),(22,'admin_financeiro'),(23,'admin_escola'),(24,'director'),(25,'admin_secretaria'),(26,'secretaria_financeiro')) v(k,p);
SELECT pg_temp.eq(pg_temp.todas(21,2,true),'0','financeiro da escola 1 com a escola 2 activa não lê a 2');
SELECT pg_temp.eq(pg_temp.todas(31,1,true)||'/'||pg_temp.todas(31,1,false),'0/5','papel conta por escola: professor na 1 só lê a 2, onde é financeiro');
SELECT pg_temp.eq(pg_temp.todas(99,2,true),'5','super admin lê a escola activa, como antes');
SELECT pg_temp.eq((SELECT string_agg(DISTINCT pg_temp.le('anon','public.'||v,0),',') FROM vistas),'recusado','sem sessão: vistas');
SELECT pg_temp.eq((SELECT string_agg(DISTINCT pg_temp.le('anon','internal.'||tablename,0),',') FROM pg_tables WHERE schemaname='internal'),'recusado','sem sessão: fontes');
SELECT pg_temp.eq(pg_temp.le('service_role','public.vw_financeiro_carteira_alunos',0),'8','o servidor continua a ler a carteira');
SELECT pg_temp.eq(pg_temp.le('authenticated','financeiro_lancamentos',11),'1','aluno lê só os seus lançamentos');
SELECT pg_temp.eq(pg_temp.le('authenticated','financeiro_lancamentos',k)||pg_temp.le('authenticated','financeiro_estornos',k),'00',p||' não lê lançamentos nem estornos') FROM (VALUES (14,'professor'),(15,'director pedagógico')) v(k,p);
SELECT pg_temp.eq(pg_temp.le('authenticated','financeiro_estornos',11),'0','aluno não lê estornos');
SELECT pg_temp.eq(pg_temp.le('authenticated','financeiro_lancamentos',k)||pg_temp.le('authenticated','financeiro_estornos',k),'33',p||' lê lançamentos e estornos') FROM (VALUES (20,'secretaria'),(21,'financeiro'),(22,'admin_financeiro'),(23,'admin_escola'),(24,'director'),(25,'admin_secretaria')) v(k,p);
SELECT pg_temp.eq((SELECT count(*)::text FROM antes WHERE cols IS DISTINCT FROM (SELECT string_agg(a.attname||' '||a.atttypid::regtype, ',' ORDER BY a.attnum) FROM pg_attribute a WHERE a.attrelid=('public.'||v)::regclass AND a.attnum>0)),'0','nenhuma vista mudou de colunas');
