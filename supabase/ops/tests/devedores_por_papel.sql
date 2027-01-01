-- Regressão da leitura de devedores em base DESCARTÁVEL (nunca remota):
--   createdb dev_test && psql -d dev_test -v ON_ERROR_STOP=1 -f supabase/ops/tests/devedores_por_papel.sql
-- A função de papéis reproduz só a expansão de secretaria; escola activa e super admin são versões
-- reduzidas. As vistas materializadas são tabelas com as mesmas colunas.
\set ON_ERROR_STOP 1
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role; END IF;
END $$;
CREATE SCHEMA auth; CREATE SCHEMA internal;
GRANT USAGE ON SCHEMA auth, internal TO anon, authenticated, service_role;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.uid', true),'')::uuid $$;
CREATE TABLE escola_users (escola_id uuid, user_id uuid, papel text);
CREATE TABLE super_admins (user_id uuid);
CREATE FUNCTION public.current_tenant_escola_id() RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER AS
$$ SELECT coalesce(nullif(current_setting('test.escola', true),'')::uuid, (SELECT escola_id FROM public.escola_users WHERE user_id=auth.uid() ORDER BY escola_id LIMIT 1)) $$;
CREATE FUNCTION public.user_has_role_in_school(p_escola_id uuid, p_roles text[]) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS
$$ SELECT EXISTS (SELECT 1 FROM public.super_admins WHERE user_id=auth.uid()) OR EXISTS (SELECT 1 FROM public.escola_users WHERE escola_id=p_escola_id AND user_id=auth.uid()
   AND papel = ANY (p_roles || CASE WHEN 'secretaria'=ANY(p_roles) THEN ARRAY['admin_secretaria'] ELSE '{}' END)) $$;
CREATE TABLE internal.mv_financeiro_inadimplencia_top_ano (escola_id uuid, ano_letivo_id uuid, ano_letivo int, aluno_id uuid, aluno_nome text, valor_em_atraso numeric, dias_em_atraso int);
CREATE TABLE internal.mv_financeiro_inadimplencia_top (escola_id uuid, aluno_id uuid, aluno_nome text, valor_em_atraso numeric, dias_em_atraso int);
CREATE TABLE internal.mv_financeiro_kpis_mes (escola_id uuid, mes_ref date, previsto_total numeric, pago_competencia_total numeric, realizado_total numeric, inadimplencia_total numeric);
-- Definições instaladas antes da migração.
CREATE VIEW public.vw_financeiro_inadimplencia_top_ano WITH (security_invoker = true) AS SELECT * FROM internal.mv_financeiro_inadimplencia_top_ano WHERE escola_id = current_tenant_escola_id();
CREATE VIEW public.vw_financeiro_inadimplencia_top WITH (security_invoker = true) AS SELECT * FROM internal.mv_financeiro_inadimplencia_top WHERE escola_id IN (SELECT eu.escola_id FROM escola_users eu WHERE eu.user_id = auth.uid());
CREATE VIEW public.vw_financeiro_kpis_mes WITH (security_invoker = true) AS SELECT * FROM internal.mv_financeiro_kpis_mes m;
GRANT SELECT ON escola_users TO authenticated;
GRANT ALL ON ALL TABLES IN SCHEMA internal TO anon, authenticated, service_role;
GRANT ALL ON vw_financeiro_inadimplencia_top_ano, vw_financeiro_inadimplencia_top, vw_financeiro_kpis_mes TO anon, authenticated, service_role;

CREATE FUNCTION pg_temp.u(k int) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT ('00000000-0000-0000-0000-'||lpad(k::text,12,'0'))::uuid $$;
INSERT INTO super_admins VALUES (pg_temp.u(99));
INSERT INTO escola_users SELECT pg_temp.u(e),pg_temp.u(k),p FROM (VALUES
 (1,11,'aluno'),(1,13,'encarregado'),(1,14,'professor'),(1,15,'diretor_pedagogico'),
 (1,20,'secretaria'),(1,21,'financeiro'),(1,22,'admin_financeiro'),(1,23,'admin_escola'),(1,24,'diretor'),(1,25,'admin_secretaria'),(1,26,'secretaria_financeiro'),
 (1,31,'professor'),(2,31,'financeiro')) v(e,k,p);
-- Escola 1: 3 devedores. Escola 2: 5.
INSERT INTO internal.mv_financeiro_inadimplencia_top_ano SELECT pg_temp.u(e),pg_temp.u(500+e),2026,pg_temp.u(e*100+i),'Aluno',1000,10 FROM (VALUES (1,3),(2,5)) v(e,n), generate_series(1,n) i;
INSERT INTO internal.mv_financeiro_inadimplencia_top SELECT escola_id,aluno_id,aluno_nome,valor_em_atraso,dias_em_atraso FROM internal.mv_financeiro_inadimplencia_top_ano;
INSERT INTO internal.mv_financeiro_kpis_mes SELECT pg_temp.u(e),'2026-12-01',1,1,1,1 FROM generate_series(1,2) e;

-- Devolve «por ano/simples»; «recusado» quando o papel da base de dados não tem permissão.
CREATE FUNCTION pg_temp.le(papel text, vista text, k int, esc int DEFAULT 0) RETURNS text LANGUAGE plpgsql AS $$
DECLARE n int; BEGIN
  PERFORM set_config('test.uid', CASE WHEN k=0 THEN '' ELSE pg_temp.u(k)::text END, true), set_config('test.escola', CASE WHEN esc=0 THEN '' ELSE pg_temp.u(esc)::text END, true);
  EXECUTE format('SET LOCAL ROLE %I', papel);
  BEGIN EXECUTE format('SELECT count(*) FROM %s', vista) INTO n; EXCEPTION WHEN insufficient_privilege THEN RESET ROLE; RETURN 'recusado'; END;
  RESET ROLE; RETURN n::text; END $$;
CREATE FUNCTION pg_temp.dev(k int, esc int DEFAULT 0) RETURNS text LANGUAGE sql AS
$$ SELECT pg_temp.le('authenticated','public.vw_financeiro_inadimplencia_top_ano',k,esc)||'/'||pg_temp.le('authenticated','public.vw_financeiro_inadimplencia_top',k,esc) $$;
CREATE FUNCTION pg_temp.eq(got text, want text, msg text) RETURNS void LANGUAGE plpgsql AS
$$ BEGIN IF got IS DISTINCT FROM want THEN RAISE EXCEPTION 'FALHOU: % (obtido %, esperado %)', msg, got, want; END IF; RAISE NOTICE 'ok: %', msg; END $$;

SELECT pg_temp.eq(pg_temp.dev(14),'3/3','antes: professor lê os devedores (falha reproduzida)');
SELECT pg_temp.eq(pg_temp.dev(11),'3/3','antes: aluno lê os devedores (falha reproduzida)');
SELECT pg_temp.eq(pg_temp.le('anon','public.vw_financeiro_kpis_mes',0),'2','antes: sem sessão lê os totais de todas as escolas (falha reproduzida)');

\ir ../../migrations/20280326000800_devedores_por_papel.sql

SELECT pg_temp.eq(pg_temp.dev(k),'0/0',p||' não lê') FROM (VALUES (0,'sem utilizador'),(11,'aluno'),(13,'encarregado'),(14,'professor'),(15,'director pedagógico')) v(k,p);
SELECT pg_temp.eq(pg_temp.dev(k),'3/3',p||' lê a escola') FROM (VALUES (20,'secretaria'),(21,'financeiro'),(22,'admin_financeiro'),(23,'admin_escola'),(24,'director'),(25,'admin_secretaria'),(26,'secretaria_financeiro')) v(k,p);
SELECT pg_temp.eq(pg_temp.dev(21,2),'0/3','financeiro da escola 1 com a escola 2 activa não lê a 2');
SELECT pg_temp.eq(pg_temp.dev(31,1),'0/5','papel conta por escola: professor na 1 só lê a 2, onde é financeiro');
SELECT pg_temp.eq(pg_temp.dev(31,2),'5/5','papel conta por escola: financeiro na 2 lê a 2');
SELECT pg_temp.eq(pg_temp.dev(99,2),'5/0','super admin lê a escola activa, como antes');
SELECT pg_temp.eq(pg_temp.le('anon',v,0),'recusado','sem sessão: '||v) FROM unnest(ARRAY['public.vw_financeiro_inadimplencia_top_ano','public.vw_financeiro_inadimplencia_top','public.vw_financeiro_kpis_mes','internal.mv_financeiro_inadimplencia_top_ano','internal.mv_financeiro_inadimplencia_top','internal.mv_financeiro_kpis_mes']) v;
SELECT pg_temp.eq(pg_temp.le('authenticated','public.vw_financeiro_kpis_mes',21),'recusado','totais mensais fechados a contas de escola');
SELECT pg_temp.eq(pg_temp.le('service_role','public.vw_financeiro_kpis_mes',0),'2','o servidor continua a ler os totais mensais');
