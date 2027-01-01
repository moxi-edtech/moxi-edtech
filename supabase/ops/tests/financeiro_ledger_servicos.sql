-- Livro-razão: estornos e cobrança de serviços. Só numa base descartável e vazia, PostgreSQL 17:
--   psql -X -v ON_ERROR_STOP=1 -f supabase/ops/tests/financeiro_ledger_servicos.sql
-- Tabelas mínimas com os tipos de produção; funções e scripts são os ficheiros reais.
\set ON_ERROR_STOP on
SET client_min_messages = warning;
DO $$ DECLARE r text; BEGIN FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname=r) THEN EXECUTE 'CREATE ROLE '||r; END IF; END LOOP; END $$;
CREATE SCHEMA IF NOT EXISTS extensions;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS 'SELECT NULL::uuid';
CREATE TYPE financeiro_origem AS ENUM ('mensalidade','matricula','venda_avulsa','multa','taxa_extra');
CREATE TYPE financeiro_tipo_transacao AS ENUM ('debito','credito');
CREATE TABLE escolas (id uuid PRIMARY KEY, nome text);
CREATE TABLE escola_users (escola_id uuid, user_id uuid);
CREATE TABLE alunos (id uuid PRIMARY KEY, escola_id uuid, nome text);
CREATE TABLE mensalidades (id uuid PRIMARY KEY, escola_id uuid, aluno_id uuid, ano_referencia int, mes_referencia int, data_vencimento date,
  valor numeric, valor_previsto numeric, valor_pago_total numeric DEFAULT 0, status text DEFAULT 'pendente', data_pagamento_efetiva date, observacoes text);
CREATE TABLE servicos_escola (id uuid PRIMARY KEY, escola_id uuid, nome text);
CREATE TABLE servico_pedidos (id uuid PRIMARY KEY, escola_id uuid, aluno_id uuid, servico_nome text);
CREATE TABLE pagamento_intents (id uuid PRIMARY KEY, servico_pedido_id uuid);
CREATE TABLE financeiro_pagamento_alocacoes (pagamento_id uuid);
CREATE TABLE financeiro_lancamentos (id uuid PRIMARY KEY, escola_id uuid, aluno_id uuid, tipo financeiro_tipo_transacao, origem financeiro_origem,
  valor_total numeric, data_pagamento timestamptz, created_at timestamptz, descricao text);
CREATE TABLE pagamentos (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), escola_id uuid, aluno_id uuid, mensalidade_id uuid, valor_pago numeric(10,2),
  status text, metodo text DEFAULT 'cash', reference text, referencia text, data_pagamento date DEFAULT current_date, pagamento_intent_id uuid,
  meta jsonb NOT NULL DEFAULT '{}', created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now());
\ir ../../migrations/20260510000000_financeiro_ledger_foundation.sql
\ir ../../migrations/20260510000011_fix_ledger_trigger_signature.sql
\ir ../../../apps/web/tests/fixtures/financeiro-ledger-producao.sql
\ir ../../migrations/20261230173728_financeiro_ledger_cobranca_servico.sql

CREATE FUNCTION pg_temp.ok(c boolean, n text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF c IS NOT TRUE THEN RAISE EXCEPTION 'FAIL %', n; END IF; END $$;
CREATE FUNCTION pg_temp.saldo() RETURNS numeric LANGUAGE sql AS $$ SELECT COALESCE(sum(CASE tipo WHEN 'debito' THEN valor ELSE -valor END),0) FROM public.financeiro_ledger $$;
CREATE FUNCTION pg_temp.pagar(m jsonb, v numeric, st text DEFAULT 'settled', i uuid DEFAULT NULL) RETURNS uuid LANGUAGE sql AS $$
  INSERT INTO public.pagamentos(escola_id,aluno_id,valor_pago,status,meta,pagamento_intent_id)
  VALUES('10000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001',v,st,m,i) RETURNING id $$;
\set e '10000000-0000-4000-8000-000000000001'
\set a '30000000-0000-4000-8000-000000000001'
INSERT INTO escolas VALUES (:'e','Escola');
INSERT INTO alunos VALUES (:'a',:'e','Aluno'),('30000000-0000-4000-8000-000000000002',:'e','Outro');
INSERT INTO servicos_escola VALUES ('70000000-0000-4000-8000-000000000001',:'e','Cartão');
INSERT INTO servico_pedidos VALUES ('71000000-0000-4000-8000-000000000001',:'e',:'a','Boletim'),('71000000-0000-4000-8000-000000000002',:'e','30000000-0000-4000-8000-000000000002','Alheio');
INSERT INTO pagamento_intents VALUES ('72000000-0000-4000-8000-000000000001','71000000-0000-4000-8000-000000000001');

-- Um serviço pago é neutro na dívida, por qualquer das vias, e o estorno também.
SELECT pg_temp.pagar('{}',500,'settled','72000000-0000-4000-8000-000000000001');
SELECT pg_temp.pagar('{"batch_index":"1","itens":[{"tipo":"mensalidade"},{"id":"70000000-0000-4000-8000-000000000001","tipo":"servico"}]}',300) AS p \gset
SELECT pg_temp.pagar('{"itens":[{"tipo":"servico"}]}',200,'pending') AS q \gset
UPDATE pagamentos SET status='settled' WHERE id=:'q';
SELECT pg_temp.ok(pg_temp.saldo()=0 AND (SELECT array_agg(descricao ORDER BY valor)=ARRAY['Serviço escolar','Serviço: Cartão','Serviço: Boletim'] FROM financeiro_ledger WHERE referencia_tabela='servicos'),'serviços pagos');
UPDATE pagamentos SET status='voided' WHERE id=:'p';
UPDATE pagamentos SET updated_at=now();
SELECT pg_temp.ok(pg_temp.saldo()=0 AND (SELECT count(*)=4 FROM financeiro_ledger WHERE referencia_id=:'p'),'estorno de serviço');

-- Sem serviço identificado continua só a crédito.
SELECT pg_temp.pagar(m::jsonb,10) FROM (VALUES ('{}'),('{"pedido_id":"x","itens":"y","batch_index":"-1"}'),
  ('{"pedido_id":"71000000-0000-4000-8000-000000000002"}'),('{"batch_index":"0","pedido_id":"71000000-0000-4000-8000-000000000001","itens":[{"tipo":"mensalidade"}]}')) x(m);
SELECT pg_temp.ok(pg_temp.saldo()=-40,'adiantamento, dados malformados, pedido alheio e linha de propina');

-- Histórico: estorno sem débito, serviço sem cobrança e propina confirmada sem pagamento.
SELECT pg_temp.pagar('{"voided_at":"2026-06-05T10:00:00+01:00"}',70) AS h \gset
UPDATE pagamentos SET status='voided' WHERE id=:'h';
DELETE FROM financeiro_ledger WHERE referencia_id=:'h' AND tipo='debito';
ALTER TABLE pagamentos DISABLE TRIGGER trg_ledger_cobranca_servico;
SELECT pg_temp.pagar('{"itens":[{"tipo":"servico"}]}',2100);
ALTER TABLE pagamentos ENABLE TRIGGER trg_ledger_cobranca_servico;
INSERT INTO mensalidades(id,escola_id,aluno_id,ano_referencia,mes_referencia,valor_previsto) VALUES ('50000000-0000-4000-8000-000000000001',:'e',:'a',2026,9,3000);
UPDATE mensalidades SET status='pago',valor_pago_total=3000,data_pagamento_efetiva='2026-09-30',observacoes='[CURTUME_SET2026_CONFIRMADO_20261019] x';
SELECT pg_temp.saldo() AS antes \gset
\ir ../reconcile_ledger_estornos.sql
\ir ../reconcile_ledger_servicos_setembro.sql
SELECT pg_temp.ok(pg_temp.saldo()=:antes,'a pré-visualização gravou');
\set aplicar 1
\set servicos_linhas 9
\set servicos_total 9
\set setembro_linhas 9
\set setembro_total 9
\set ON_ERROR_STOP off
\ir ../reconcile_ledger_servicos_setembro.sql
\set ON_ERROR_STOP on
SELECT pg_temp.ok(pg_temp.saldo()=:antes,'gravou algo diferente do revisto');
\set esperado_linhas 1
\set esperado_total 70
\ir ../reconcile_ledger_estornos.sql
\set servicos_linhas 1
\set servicos_total 2100
\set setembro_linhas 1
\set setembro_total 3000
\ir ../reconcile_ledger_servicos_setembro.sql
SELECT pg_temp.ok(pg_temp.saldo()=-40,'acerto do histórico: '||pg_temp.saldo());
\set esperado_linhas 0
\set esperado_total 0
\set servicos_linhas 0
\set servicos_total 0
\set setembro_linhas 0
\set setembro_total 0
\ir ../reconcile_ledger_estornos.sql
\ir ../reconcile_ledger_servicos_setembro.sql
SELECT pg_temp.ok(pg_temp.saldo()=-40,'repetir duplicou');
\echo 'PASS: livro-razão, estornos e serviços'
