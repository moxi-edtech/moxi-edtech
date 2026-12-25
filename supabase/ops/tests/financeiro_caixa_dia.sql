-- Regressão em base DESCARTÁVEL (nunca remota). A partir da raiz do repositório:
--   createdb caixa_test && psql -d caixa_test -v ON_ERROR_STOP=1 -f supabase/ops/tests/financeiro_caixa_dia.sql
\set ON_ERROR_STOP 1
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role; END IF;
END $$;
CREATE TYPE financeiro_tipo_transacao AS ENUM ('debito','credito');
CREATE TYPE financeiro_origem AS ENUM ('mensalidade','estorno');
CREATE FUNCTION current_tenant_escola_id() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.escola',true),'')::uuid $$;
CREATE FUNCTION user_has_role_in_school(e uuid, p text[]) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT e=public.current_tenant_escola_id() AND current_setting('test.papel',true)=ANY(p) $$;
CREATE FUNCTION klasse_auth_session_live() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT coalesce(current_setting('test.sessao',true),'')<>'morta' $$;
CREATE SCHEMA klasse_private; GRANT USAGE ON SCHEMA klasse_private TO authenticated;
CREATE FUNCTION klasse_private.is_pedagogical_principal() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT coalesce(current_setting('test.pedagogico',true),'')='sim' $$;
CREATE FUNCTION klasse_private.pedagogical_domain_restricted(uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT true $$;
CREATE TABLE matriculas (id uuid PRIMARY KEY, escola_id uuid, session_id uuid);
CREATE TABLE mensalidades (id uuid PRIMARY KEY, escola_id uuid, matricula_id uuid);
CREATE TABLE pagamentos (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), escola_id uuid, aluno_id uuid DEFAULT gen_random_uuid(), mensalidade_id uuid, valor_pago numeric, metodo text DEFAULT 'cash', status text, day_key date, evidence_url text, data_pagamento date, created_at timestamptz DEFAULT now());
CREATE TABLE financeiro_ledger (id uuid DEFAULT gen_random_uuid(), escola_id uuid, aluno_id uuid, tipo financeiro_tipo_transacao, origem financeiro_origem, referencia_tabela text, referencia_id uuid, tipo_evento text, versao_evento int, event_key text UNIQUE, valor numeric, data_competencia date, descricao text, metadata jsonb, data_movimento timestamptz DEFAULT now());
CREATE TABLE audit_logs (escola_id uuid, action text, entity text, entity_id text, portal text, details jsonb);
CREATE FUNCTION fn_ledger_insert_once(uuid,uuid,financeiro_tipo_transacao,financeiro_origem,text,uuid,text,int,text,numeric,date,text,jsonb DEFAULT '{}') RETURNS void LANGUAGE sql AS
$$ INSERT INTO public.financeiro_ledger(escola_id,aluno_id,tipo,origem,referencia_tabela,referencia_id,tipo_evento,versao_evento,event_key,valor,data_competencia,descricao,metadata) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) ON CONFLICT(event_key) DO NOTHING $$;
ALTER TABLE mensalidades ENABLE ROW LEVEL SECURITY;
CREATE POLICY m ON mensalidades TO authenticated USING (current_setting('test.papel',true)<>'diretor');
ALTER TABLE pagamentos ENABLE ROW LEVEL SECURITY;
CREATE POLICY p ON pagamentos TO authenticated USING (evidence_url IS NULL OR current_setting('test.papel',true)<>'diretor');
GRANT SELECT ON ALL TABLES IN SCHEMA public TO authenticated;

\ir ../../migrations/20280326000800_financeiro_caixa_dia.sql

\set A '''aaaaaaaa-0000-0000-0000-000000000000'''
\set B '''bbbbbbbb-0000-0000-0000-000000000000'''
\set ANO '''11111111-0000-0000-0000-000000000000'''
CREATE FUNCTION pg_temp.check(ok boolean, msg text) RETURNS void LANGUAGE plpgsql AS
$$ BEGIN IF ok IS NOT TRUE THEN RAISE EXCEPTION 'FALHOU: %', msg; END IF; RAISE NOTICE 'ok: %', msg; END $$;
CREATE FUNCTION pg_temp.c(d date, e uuid DEFAULT 'aaaaaaaa-0000-0000-0000-000000000000') RETURNS jsonb LANGUAGE sql AS
$$ SELECT public.financeiro_caixa_dia(e, d, '11111111-0000-0000-0000-000000000000') $$;
-- Paga n vezes v no dia d.
CREATE FUNCTION pg_temp.paga(n int, v numeric, d date, mens uuid DEFAULT NULL, st text DEFAULT 'settled', e uuid DEFAULT 'aaaaaaaa-0000-0000-0000-000000000000') RETURNS void LANGUAGE sql SECURITY DEFINER AS
$$ INSERT INTO public.pagamentos(escola_id,mensalidade_id,valor_pago,status,day_key,data_pagamento) SELECT e,mens,v,st,d,d-1 FROM generate_series(1,n) $$;
CREATE FUNCTION pg_temp.estorna(d date, quando timestamptz) RETURNS void LANGUAGE sql SECURITY DEFINER AS
$$ WITH x AS (UPDATE public.pagamentos SET status='voided' WHERE id=(SELECT id FROM public.pagamentos WHERE day_key=d AND status='settled' AND escola_id='aaaaaaaa-0000-0000-0000-000000000000' LIMIT 1) RETURNING *)
   INSERT INTO public.financeiro_ledger(escola_id,aluno_id,tipo,referencia_tabela,referencia_id,valor,data_movimento,event_key) SELECT escola_id,aluno_id,'debito','pagamentos',id,valor_pago,quando,id::text FROM x $$;

INSERT INTO matriculas VALUES ('00000000-0000-0000-0000-0000000000a1',:A,:ANO),('00000000-0000-0000-0000-0000000000a2',:A,'22222222-0000-0000-0000-000000000000');
INSERT INTO mensalidades VALUES ('00000000-0000-0000-0000-0000000000b1',:A,'00000000-0000-0000-0000-0000000000a1'),('00000000-0000-0000-0000-0000000000b2',:A,'00000000-0000-0000-0000-0000000000a2');
SELECT pg_temp.paga(20,1000,'2026-11-20'), pg_temp.paga(21,1000,'2026-11-21'), pg_temp.paga(75,1000.10,'2026-11-22');
SELECT pg_temp.paga(1,3000,'2026-08-31','00000000-0000-0000-0000-0000000000b2'), pg_temp.paga(2,1500,'2026-09-01','00000000-0000-0000-0000-0000000000b1'), pg_temp.paga(1,500,'2026-09-01','00000000-0000-0000-0000-0000000000b2'), pg_temp.paga(1,200,'2026-09-01');
SELECT pg_temp.paga(1,9999,'2026-11-20',NULL,'settled',:B), pg_temp.paga(2,700,'2026-11-20',NULL,'pending'), pg_temp.paga(1,800,'2026-11-20',NULL,'rejected');

UPDATE pagamentos SET evidence_url='x' WHERE day_key='2026-09-01' AND valor_pago=500;

SET ROLE authenticated;
SELECT set_config('test.escola',:A,false), set_config('test.papel','secretaria',false);
SELECT pg_temp.check(pg_temp.c('2026-11-19') @> '{"recebido":0,"recebimentos":0,"estornado":0,"liquido":0}','0 pagamentos: zero verdadeiro');
SELECT pg_temp.check(pg_temp.c('2026-11-20') @> '{"recebido":20000,"recebimentos":20}','20 pagamentos; outra escola, pendentes e rejeitados ficam fora');
SELECT pg_temp.check(pg_temp.c('2026-11-21') @> '{"recebido":21000,"recebimentos":21}','21 pagamentos');
SELECT pg_temp.check(pg_temp.c('2026-11-22') @> '{"recebido":75007.5,"recebimentos":75}','75 pagamentos com cêntimos');
SELECT pg_temp.check(pg_temp.c('2026-11-20')->'por_confirmar'='{"quantidade":2,"valor":1400}','por confirmar: quantidade e valor separados');
SELECT pg_temp.check(pg_temp.c('2026-08-31') @> '{"recebido":3000}' AND pg_temp.c('2026-09-01') @> '{"recebido":3700,"origem":{"propinas_do_ano":3000,"propinas_de_outros_anos":500,"servicos":200}}','mudança de mês e de ano lectivo, com dívida antiga e serviços');
SELECT pg_temp.check(pg_temp.c('2026-08-30') @> '{"recebido":0}','conta o dia de caixa, não a data do pagamento');
SELECT pg_temp.estorna('2026-11-22','2026-11-22 10:00+01');
SELECT pg_temp.check(pg_temp.c('2026-11-22') @> '{"recebido":75007.5,"recebimentos":75,"estornado":1000.1,"liquido":74007.4,"conferencia":74007.4}','estorno no próprio dia: líquido igual ao fecho');
SELECT pg_temp.estorna('2026-11-20','2026-11-21 23:30+00');
SELECT pg_temp.check(pg_temp.c('2026-11-21') @> '{"estornado":0}' AND pg_temp.c('2026-11-22') @> '{"estornado":2000.1,"estornado_de_outros_dias":1000,"liquido":73007.4,"conferencia":74007.4}','estorno de outro dia conta no dia de Luanda em que foi feito');
SELECT pg_temp.check(pg_temp.c('2026-11-20') @> '{"recebido":20000,"recebimentos":20,"estornado":0,"conferencia":19000}','o dia original mantém o recebido');
SELECT set_config('test.papel','diretor',false);
SELECT pg_temp.check(pg_temp.c('2026-09-01') @> '{"recebido":3700,"recebimentos":4,"origem":{"propinas_do_ano":3000,"propinas_de_outros_anos":500,"servicos":200}}','Director vê o mesmo total, com comprovativos e propinas');
SELECT set_config('test.papel','professor',false);
DO $$ BEGIN PERFORM pg_temp.c('2026-11-20'); RAISE EXCEPTION 'aceitou'; EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'ok: professor é recusado'; END $$;
SELECT set_config('test.papel','secretaria',false);
DO $$ BEGIN PERFORM pg_temp.c('2026-11-20','bbbbbbbb-0000-0000-0000-000000000000'); RAISE EXCEPTION 'aceitou'; EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'ok: outra escola é recusada, não zero'; END $$;
SELECT set_config('test.sessao','morta',false);
DO $$ BEGIN PERFORM pg_temp.c('2026-11-20'); RAISE EXCEPTION 'aceitou'; EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'ok: sessão terminada é recusada'; END $$;
SELECT set_config('test.sessao','',false), set_config('test.pedagogico','sim',false);
DO $$ BEGIN PERFORM pg_temp.c('2026-11-20'); RAISE EXCEPTION 'aceitou'; EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'ok: Direcção Pedagógica é recusada'; END $$;
RESET ROLE;
SELECT pg_temp.check(NOT has_function_privilege('anon','public.financeiro_caixa_dia(uuid,date,uuid)','execute'),'sem sessão não executa');

-- Regularização dos 11 estornos: cópia sintética do conjunto real.
INSERT INTO pagamentos(id,escola_id,aluno_id,valor_pago,status,day_key,data_pagamento)
SELECT i::uuid,'3744879f-2e19-4671-8995-78604302d8c5','d86b7465-ab64-4517-ade9-13df6e0ebfe9',v,'voided','2026-06-05','2026-06-05' FROM (VALUES
('1af3e6b2-3370-4103-8ec2-bcb8477f8cf0',4000),('36c32a0b-18c7-4637-a14b-e1d68ab9e149',4000),('39ba7765-8550-4019-90bf-6a8cea8d1781',4000),('57b63a3a-7b8f-48a3-a616-fcac7841e9b3',4000),('e409d103-c9a4-46af-a274-5a1edad30b85',4000),('f67a904e-3f04-4bd0-a143-8cd43b746c2c',4000),('fc01cf48-cd74-4626-ac9b-df6d1a4f4d4b',4000),('97dceed3-b59f-4c66-a804-a0da66c7491a',4000),('61376fa8-6326-418f-b75b-469c9d888fa6',3000),('fae4e5e9-cc67-4e70-a256-47dec0f0a062',2000),('87893cdd-f561-43cc-8d9e-556ba03c707f',2000)) x(i,v);
INSERT INTO financeiro_ledger(escola_id,aluno_id,tipo,referencia_tabela,referencia_id,valor,event_key) SELECT escola_id,aluno_id,'credito','pagamentos',id,valor_pago,'c'||id FROM pagamentos WHERE escola_id='3744879f-2e19-4671-8995-78604302d8c5';
CREATE FUNCTION pg_temp.deb() RETURNS text LANGUAGE sql AS $$ SELECT count(*)||'/'||coalesce(sum(valor),0) FROM public.financeiro_ledger WHERE event_key LIKE 'pagamentos:%:voided:v1' $$;
\ir ../financeiro_estornos_em_falta_curtume_20261223.sql
SELECT pg_temp.check(pg_temp.deb()='0/0','ensaio não grava');
\set gravar 1
\ir ../financeiro_estornos_em_falta_curtume_20261223.sql
SELECT pg_temp.check(pg_temp.deb()='11/39000' AND (SELECT count(*) FROM audit_logs)=11,'11 estornos, 39.000 Kz, com registo');
\ir ../financeiro_estornos_em_falta_curtume_20261223.sql
SELECT pg_temp.check(pg_temp.deb()='11/39000' AND (SELECT count(*) FROM audit_logs)=11,'repetir não acrescenta');
