-- Regressão em base DESCARTÁVEL (nunca remota). A partir da raiz do repositório:
--   createdb fin_test && psql -d fin_test -v ON_ERROR_STOP=1 -f supabase/ops/tests/financeiro_conciliacao_fluxo_caixa.sql
-- Fixture mínima: enums, tipos de coluna e corpo de papéis reduzidos ao que as migrações usam.
\set ON_ERROR_STOP 1
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role; END IF;
END $$;
CREATE SCHEMA auth;
GRANT USAGE ON SCHEMA auth TO authenticated, anon;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.uid', true),'')::uuid $$;
CREATE FUNCTION public.safe_auth_uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT auth.uid() $$;
CREATE TYPE financeiro_tipo_transacao AS ENUM ('debito','credito');
CREATE TYPE financeiro_origem AS ENUM ('mensalidade','matricula','venda_avulsa','multa','taxa_extra','estorno','ajuste','servico_balcao');
CREATE TYPE pagamento_metodo AS ENUM ('cash','tpa','transfer','mcx','kwik');
CREATE TABLE escola_users (escola_id uuid, user_id uuid, papel text);
CREATE FUNCTION public.user_has_role_in_school(p_escola_id uuid, p_roles text[]) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS
$$ SELECT EXISTS (SELECT 1 FROM public.escola_users WHERE escola_id=p_escola_id AND user_id=auth.uid() AND papel=ANY(p_roles)) $$;
CREATE TABLE alunos (id uuid, escola_id uuid);
CREATE TABLE matriculas (id uuid, aluno_id uuid, escola_id uuid, created_at timestamptz DEFAULT now());
CREATE TABLE mensalidades (id uuid, aluno_id uuid, escola_id uuid, matricula_id uuid, valor numeric, status text, valor_previsto numeric, valor_pago_total numeric, data_pagamento_efetiva date, metodo_pagamento text, updated_at timestamptz);
CREATE TABLE financeiro_transacoes_importadas (id uuid, escola_id uuid, data date, descricao text, referencia text, valor numeric, banco text, status text, aluno_match_details jsonb, updated_at timestamptz, tipo text DEFAULT 'credito');
CREATE TABLE pagamentos (id uuid DEFAULT gen_random_uuid(), escola_id uuid, aluno_id uuid, mensalidade_id uuid, valor_pago numeric, metodo pagamento_metodo, reference text, evidence_url text, meta jsonb, status text DEFAULT 'pending', data_pagamento date DEFAULT current_date, conciliado boolean DEFAULT false);
-- STUBS do escritor canónico: só provam a chamada e a transacção. O comportamento real
-- (ordem de dívida, alocação, ledger, triggers) tem de ser testado em homologação.
CREATE FUNCTION public.financeiro_registrar_pagamento_secretaria(p_escola_id uuid, p_aluno_id uuid, p_mensalidade_id uuid, p_valor numeric, p_metodo pagamento_metodo, p_reference text, p_evidence_url text, p_gateway_ref text, p_meta jsonb) RETURNS pagamentos LANGUAGE sql AS
$$ INSERT INTO public.pagamentos(escola_id,aluno_id,mensalidade_id,valor_pago,metodo,reference,evidence_url,meta) VALUES ($1,$2,$3,$4,$5,$6,$7,$9) RETURNING * $$;
CREATE FUNCTION public.financeiro_settle_pagamento(p_escola_id uuid, p_pagamento_id uuid, p_settle_meta jsonb) RETURNS pagamentos LANGUAGE sql AS
$$ UPDATE public.mensalidades SET status='pago' WHERE id=(SELECT mensalidade_id FROM public.pagamentos WHERE id=$2);
   UPDATE public.pagamentos SET status='settled' WHERE id=$2 RETURNING * $$;
CREATE TABLE audit_logs (escola_id uuid, actor_id uuid, action text, entity text, entity_id text, portal text, details jsonb);
CREATE TABLE anos_letivos (id uuid, escola_id uuid, ano int, data_inicio date, data_fim date);
CREATE TABLE financeiro_ledger (escola_id uuid, tipo financeiro_tipo_transacao, origem financeiro_origem, referencia_tabela text, valor numeric(14,2), data_competencia date, data_movimento timestamptz);
GRANT SELECT ON escola_users, anos_letivos, financeiro_ledger TO authenticated;

\ir ../../migrations/20280326000100_harden_confirmar_conciliacao_authz.sql
\ir ../../migrations/20280326000200_fluxo_mensal_caixa_canonica.sql
\ir ../../migrations/20280326000250_conciliacao_reabre_apos_estorno.sql
GRANT SELECT ON vw_relatorio_financeiro_escolar_fluxo_mensal TO authenticated;

-- Escola A = a..., escola B = b...; utilizadores: a1 financeiro A, a2 professor A, b1 financeiro B
\set A '''aaaaaaaa-0000-0000-0000-000000000000'''
\set B '''bbbbbbbb-0000-0000-0000-000000000000'''
\set A1 '''aaaaaaaa-0000-0000-0000-000000000001'''
\set A2 '''aaaaaaaa-0000-0000-0000-000000000002'''
\set B1 '''bbbbbbbb-0000-0000-0000-000000000001'''
\set AL '''aaaaaaaa-0000-0000-0000-0000000000a1'''
\set MS '''aaaaaaaa-0000-0000-0000-0000000000b1'''
\set T1 '''aaaaaaaa-0000-0000-0000-0000000000c1'''
\set T2 '''aaaaaaaa-0000-0000-0000-0000000000c2'''
INSERT INTO escola_users VALUES (:A,:A1,'financeiro'),(:A,:A2,'professor'),(:B,:B1,'financeiro');
INSERT INTO alunos VALUES (:AL,:A);
INSERT INTO matriculas VALUES (gen_random_uuid(),:AL,:A);
INSERT INTO mensalidades VALUES (:MS,:AL,:A,NULL,25000,'pendente');
INSERT INTO financeiro_transacoes_importadas VALUES (:T1,:A,'2026-10-05','TRF','R1',25000,'BAI','pendente'),(:T2,:A,'2026-10-06','TRF','R2',5000,'BAI','pendente');

CREATE FUNCTION pg_temp.check(ok boolean, msg text) RETURNS void LANGUAGE plpgsql AS
$$ BEGIN IF ok IS NOT TRUE THEN RAISE EXCEPTION 'FALHOU: %', msg; END IF; RAISE NOTICE 'ok: %', msg; END $$;

SET ROLE authenticated;
SELECT set_config('test.uid','',false);
SELECT pg_temp.check((confirmar_conciliacao_transacao(:A,:T1,:AL,:MS,:A1)->>'erro')='Não autenticado.','sem sessão é recusado, mesmo com p_user_id válido');
SELECT set_config('test.uid',:B1,false);
SELECT pg_temp.check((confirmar_conciliacao_transacao(:A,:T1,:AL,:MS,:A1)->>'erro') LIKE 'Sem permissão%','financeiro da escola B não concilia na escola A');
SELECT set_config('test.uid',:A2,false);
SELECT pg_temp.check((confirmar_conciliacao_transacao(:A,:T1,:AL,:MS)->>'erro') LIKE 'Sem permissão%','professor da própria escola é recusado');
RESET ROLE;
SELECT pg_temp.check((SELECT count(*) FROM pagamentos)=0 AND (SELECT count(*) FROM audit_logs)=0 AND (SELECT status FROM mensalidades)='pendente','recusas não escrevem nada');
SET ROLE authenticated;
SELECT set_config('test.uid',:A1,false);
SELECT pg_temp.check((confirmar_conciliacao_transacao(:A,:T1,:AL,:MS,:B1)->>'ok')::boolean,'financeiro da escola A concilia mensalidade');
SELECT pg_temp.check((confirmar_conciliacao_transacao(:A,:T1,:AL,:MS)->>'erro') LIKE '%já foi processada%','repetição não duplica');
SELECT pg_temp.check((confirmar_conciliacao_transacao(:A,:T2,:AL)->>'ok')::boolean,'conciliação sem mensalidade funciona');
RESET ROLE;
SELECT pg_temp.check((SELECT bool_and(actor_id=:A1) AND count(*)=2 FROM audit_logs),'auditoria usa auth.uid() e ignora p_user_id');
SELECT pg_temp.check((SELECT count(*)=2 AND bool_and(status='settled' AND metodo='transfer' AND conciliado) FROM pagamentos),'cada conciliação cria um pagamento liquidado');
SELECT pg_temp.check((SELECT data_pagamento FROM pagamentos WHERE mensalidade_id=:MS)='2026-10-05','data do pagamento é a do extracto');
SELECT pg_temp.check((SELECT aluno_match_details ? 'pagamentoId' FROM financeiro_transacoes_importadas WHERE id=:T1),'transacção aponta para o pagamento');
UPDATE financeiro_transacoes_importadas SET status='pendente', tipo='debito' WHERE id=:T2;
SET ROLE authenticated;
SELECT pg_temp.check((confirmar_conciliacao_transacao(:A,:T2,:AL)->>'erro') LIKE 'Só entradas%','débito do extracto é recusado');
RESET ROLE;
UPDATE financeiro_transacoes_importadas SET tipo='credito' WHERE id=:T2;
UPDATE mensalidades SET status='pendente';
SET ROLE authenticated;
SELECT pg_temp.check((confirmar_conciliacao_transacao(:A,:T2,:AL,:MS)->>'erro') LIKE '%diferente do saldo%','valor diferente do saldo é recusado');
RESET ROLE;
SELECT pg_temp.check((SELECT count(*) FROM pagamentos)=2,'recusas não criam pagamentos');
SELECT pg_temp.check(NOT has_function_privilege('anon','confirmar_conciliacao_transacao(uuid,uuid,uuid,uuid,uuid)','execute'),'anon sem EXECUTE');

-- Estorno reabre a linha do extracto
UPDATE financeiro_transacoes_importadas SET status='conciliado' WHERE id=:T2;
UPDATE pagamentos SET status='voided' WHERE mensalidade_id=:MS;
SELECT pg_temp.check((SELECT status='pendente' AND NOT aluno_match_details ? 'pagamentoId' FROM financeiro_transacoes_importadas WHERE id=:T1),'estorno reabre a linha do extracto');
SELECT pg_temp.check((SELECT status='conciliado' FROM financeiro_transacoes_importadas WHERE id=:T2),'estorno não toca noutras linhas');
SET ROLE authenticated;
SELECT pg_temp.check((confirmar_conciliacao_transacao(:A,:T1,:AL,:MS)->>'ok')::boolean,'linha reaberta volta a conciliar');
RESET ROLE;
SELECT pg_temp.check((SELECT count(DISTINCT meta->>'idempotency_key')=2 FROM pagamentos WHERE meta->>'transacao_importada_id'=:T1),'nova conciliação usa chave nova');
UPDATE pagamentos SET status=status WHERE status='voided';
SELECT pg_temp.check((SELECT status='conciliado' FROM financeiro_transacoes_importadas WHERE id=:T1),'pagamento já estornado não reabre a nova conciliação');
INSERT INTO financeiro_transacoes_importadas(id,escola_id,valor,status) VALUES ('aaaaaaaa-0000-0000-0000-0000000000c3',:A,10,'conciliado'),('bbbbbbbb-0000-0000-0000-0000000000c3',:B,10,'conciliado');
INSERT INTO pagamentos(escola_id,valor_pago,status,meta) VALUES (:A,10,'settled','{"transacao_id":"aaaaaaaa-0000-0000-0000-0000000000c3"}'),(:A,10,'settled','{"transacao_id":"bbbbbbbb-0000-0000-0000-0000000000c3"}');
UPDATE pagamentos SET status='voided' WHERE meta ? 'transacao_id';
SELECT pg_temp.check((SELECT status='pendente' FROM financeiro_transacoes_importadas WHERE id='aaaaaaaa-0000-0000-0000-0000000000c3'),'pagamento de /settle também reabre');
SELECT pg_temp.check((SELECT status='conciliado' FROM financeiro_transacoes_importadas WHERE id='bbbbbbbb-0000-0000-0000-0000000000c3'),'nunca reabre linha de outra escola');

-- Fluxo de caixa
INSERT INTO anos_letivos VALUES (gen_random_uuid(),:A,2026,'2026-09-01','2026-12-15'),(gen_random_uuid(),:B,2026,'2026-09-10','2026-12-15');
INSERT INTO financeiro_ledger VALUES
 (:A,'debito','mensalidade','mensalidades',25000,'2026-10-01','2026-10-01'),
 (:A,'debito','ajuste','mensalidades',700,'2026-10-01','2026-10-01'),
 (:A,'credito','ajuste','mensalidades',900,'2026-10-01','2026-10-01'),
 (:A,'credito','estorno','mensalidades',800,'2026-10-01','2026-10-01'),
 (:A,'credito','mensalidade','pagamentos',1000,'2026-08-20','2026-08-20'),
 (:A,'credito','mensalidade','pagamentos',20000,'2026-10-31','2026-11-02'),
 (:A,'debito','estorno','pagamentos',3000,'2026-10-31','2026-11-05'),
 (:A,'credito','mensalidade','pagamentos',4000,'2026-12-31','2026-12-31'),
 (:B,'credito','mensalidade','pagamentos',50,'2026-09-05','2026-09-05'),
 (:B,'credito','mensalidade','pagamentos',7,'2026-12-15','2026-12-15'),
 (:B,'credito','mensalidade','pagamentos',999,'2026-10-10','2026-10-10');
SET ROLE authenticated;
SELECT set_config('test.uid',:A1,false);
SELECT * FROM vw_relatorio_financeiro_escolar_fluxo_mensal ORDER BY mes_ref;
SELECT pg_temp.check((SELECT array_agg((saldo_anterior,entradas_total,saidas_total,diferenca,saldo_final)::text ORDER BY mes_ref) FROM vw_relatorio_financeiro_escolar_fluxo_mensal)
 = ARRAY['(1000.00,0.00,0.00,0.00,1000.00)','(1000.00,20000.00,0.00,20000.00,21000.00)','(21000.00,0.00,3000.00,-3000.00,18000.00)','(18000.00,0.00,0.00,0.00,18000.00)'],
 'só pagamentos e estornos movem caixa, no mês correcto');
SELECT pg_temp.check((SELECT count(*) FROM vw_relatorio_financeiro_escolar_fluxo_mensal WHERE escola_id=:B)=0,'escola A não vê a escola B');
SELECT set_config('test.uid',:B1,false);
SELECT pg_temp.check((SELECT array_agg((saldo_anterior,entradas_total)::text ORDER BY mes_ref) FROM vw_relatorio_financeiro_escolar_fluxo_mensal)
 = ARRAY['(50.00,0.00)','(50.00,999.00)','(1049.00,0.00)','(1049.00,7.00)'],
 'ano que começa e acaba a meio do mês respeita os dias exactos');
SELECT set_config('test.uid',:A2,false);
SELECT pg_temp.check((SELECT count(*) FROM vw_relatorio_financeiro_escolar_fluxo_mensal)=0,'professor não vê o fluxo de caixa');
RESET ROLE;
