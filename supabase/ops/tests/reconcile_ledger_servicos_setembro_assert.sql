-- Runs after financeiro_ledger_cobranca_servico_assert.sql, on its database and helpers. Disposable only.
\set ON_ERROR_STOP on
\set s '10000000-0000-4000-8000-00000000000c'
\set a '30000000-0000-4000-8000-0000000000e1'
\set m1 '50000000-0000-4000-8000-0000000000e1'
\set m2 '50000000-0000-4000-8000-0000000000e2'
\set m3 '50000000-0000-4000-8000-0000000000e3'
\set m4 '50000000-0000-4000-8000-0000000000e4'
-- Published columns this repair reads and the shared fixture does not have.
ALTER TABLE public.mensalidades ADD COLUMN observacoes text;
ALTER TABLE public.alunos ADD COLUMN nome text;
CREATE TABLE public.financeiro_pagamento_alocacoes(pagamento_id uuid);
CREATE FUNCTION public.t_saldo(p uuid) RETURNS numeric LANGUAGE sql AS $$ SELECT sum(CASE tipo WHEN 'debito' THEN valor ELSE -valor END) FROM public.financeiro_ledger WHERE aluno_id=p $$;
INSERT INTO public.alunos VALUES(:'a',:'s',NULL,NULL);
INSERT INTO public.mensalidades(id,escola_id,aluno_id,ano_referencia,mes_referencia,data_vencimento,valor,valor_previsto,status)
  VALUES(:'m1',:'s',:'a',2026,9,'2026-09-10',3000,3000,'pendente'),(:'m2',:'s',:'a',2026,10,'2026-10-10',3000,3000,'pendente'),
        (:'m3',:'s',:'a',2026,11,'2026-11-10',3000,3000,'pendente'),(:'m4',:'s',:'a',2026,12,'2026-12-10',3000,3000,'pendente');
-- m1: the confirmed batch. m2: paid with another note. m3: batch note, but a (voided) payment exists. m4: still owed.
UPDATE public.mensalidades SET status='pago',valor_pago_total=3000,data_pagamento_efetiva='2026-09-30',
  observacoes=CASE WHEN id=:'m2' THEN 'Outra nota' ELSE '[CURTUME_SET2026_CONFIRMADO_20261019] Recebimento em numerário' END WHERE id IN (:'m1',:'m2',:'m3');
INSERT INTO public.pagamentos(escola_id,aluno_id,mensalidade_id,valor_pago,status,metodo) VALUES(:'s',:'a',:'m3',3000,'voided','cash');
-- A service paid before the trigger existed, and a deposit that is not a service.
ALTER TABLE public.pagamentos DISABLE TRIGGER trg_ledger_cobranca_servico;
INSERT INTO public.pagamentos(escola_id,aluno_id,valor_pago,status,settled_at,metodo,meta) VALUES
 (:'s',:'a',2100,'settled',now(),'cash','{"itens":[{"id":"70000000-0000-4000-8000-0000000000c1","tipo":"servico"}]}'),(:'s',:'a',50,'settled',now(),'cash','{}');
ALTER TABLE public.pagamentos ENABLE TRIGGER trg_ledger_cobranca_servico;
SELECT public.t_ok(public.t_saldo(:'a')=9850,'fixture: '||public.t_saldo(:'a'));
SELECT count(*) AS total_linhas FROM public.financeiro_ledger \gset

\set aplicar 0
\set lista 1
\ir ../reconcile_ledger_servicos_setembro.sql
SELECT public.t_ok((SELECT count(*)=:total_linhas FROM public.financeiro_ledger),'preview wrote');
\set aplicar 1
\set lista 0
\set servicos_linhas 1
\set servicos_total 2100
\set setembro_linhas 2
\set setembro_total 6000
\set ON_ERROR_STOP off
\ir ../reconcile_ledger_servicos_setembro.sql
\set ON_ERROR_STOP on
SELECT public.t_ok((SELECT count(*)=:total_linhas FROM public.financeiro_ledger),'applied something other than what was reviewed');
\set setembro_linhas 1
\set setembro_total 3000
SELECT count(*) AS pagamentos_antes FROM public.pagamentos \gset
\ir ../reconcile_ledger_servicos_setembro.sql
SELECT public.t_ok((SELECT count(*)=:total_linhas+2 FROM public.financeiro_ledger) AND public.t_saldo(:'a')=9850+2100-3000,'balance after: '||public.t_saldo(:'a'));
SELECT public.t_ok((SELECT count(*)=:pagamentos_antes FROM public.pagamentos),'repair created payments');
SELECT public.t_ok((SELECT tipo='credito' AND valor=3000 AND (data_movimento AT TIME ZONE 'Africa/Luanda')::date='2026-09-30' FROM public.financeiro_ledger WHERE referencia_id=:'m1' AND tipo_evento='recebimento_confirmado'),'September credit');
\set servicos_linhas 0
\set servicos_total 0
\set setembro_linhas 0
\set setembro_total 0
\ir ../reconcile_ledger_servicos_setembro.sql
SELECT public.t_ok((SELECT count(*)=:total_linhas+2 FROM public.financeiro_ledger),'repair is not repeatable');
-- A repaired service is still cancelled by a later reversal.
UPDATE public.pagamentos SET status='voided' WHERE aluno_id=:'a' AND valor_pago=2100;
SELECT public.t_ok(public.t_saldo(:'a')=9850+2100-3000,'reversal after the repair');
