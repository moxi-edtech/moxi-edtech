-- Runs after fiscal_module_pg17_sources_assert.sql, on its database and helpers. Disposable only.
\set ON_ERROR_STOP on
\set s '10000000-0000-4000-8000-00000000000c'
CREATE FUNCTION public.t_balance(p uuid) RETURNS text LANGUAGE sql AS $$
  SELECT count(*) FILTER (WHERE tipo='credito')||'/'||count(*) FILTER (WHERE tipo='debito')||'/'||coalesce(sum(CASE tipo WHEN 'debito' THEN valor ELSE -valor END),0)::numeric(14,2)
  FROM public.financeiro_ledger WHERE referencia_tabela='pagamentos' AND referencia_id=p $$;
SELECT public.t_as('00000000-0000-4000-8000-0000000000d1');

-- Real reversal, run by the school: the credit is cancelled once, dated on the day of the reversal.
SELECT public.t_pay('{}',40) AS p \gset
SELECT public.t_ok(public.t_balance(:'p')='1/0/-40.00','settled payment is one credit');
SET ROLE authenticated;
SELECT public.reverter_pagamento_realizado(:'p','Pagamento no aluno errado');
SELECT public.reverter_pagamento_realizado(:'p','Pagamento no aluno errado');
RESET ROLE;
SELECT public.t_ok(public.t_balance(:'p')='1/1/0.00','reversal must cancel the credit exactly once: '||public.t_balance(:'p'));
SELECT public.t_ok((SELECT origem='estorno' AND tipo_evento='voided' AND data_movimento::date=current_date FROM public.financeiro_ledger WHERE referencia_id=:'p' AND tipo='debito'),'reversal row');
UPDATE public.pagamentos SET status='cancelado' WHERE id=:'p';
UPDATE public.pagamentos SET updated_at=now() WHERE id=:'p';
SELECT public.t_ok(public.t_balance(:'p')='1/1/0.00','second terminal status reversed twice');

-- Amount corrected after settlement: undo what the ledger credited, not the new amount.
SELECT public.t_pay('{}',40) AS p \gset
UPDATE public.pagamentos SET valor_pago=55 WHERE id=:'p';
UPDATE public.pagamentos SET status='voided' WHERE id=:'p';
SELECT public.t_ok(public.t_balance(:'p')='1/1/0.00','corrected amount: '||public.t_balance(:'p'));

-- Never credited: nothing to undo.
INSERT INTO public.pagamentos(escola_id,aluno_id,valor_pago,status,metodo) SELECT escola_id,aluno_id,12,'pending',metodo FROM public.pagamentos WHERE id=:'p' RETURNING id AS p \gset
UPDATE public.pagamentos SET status='voided' WHERE id=:'p';
SELECT public.t_ok(public.t_balance(:'p')='0/0/0.00','pending payment created a debt');

-- History: a reversal from before the fix (its debit is missing).
SELECT public.t_pay('{}',30) AS p \gset
SET ROLE authenticated; SELECT public.reverter_pagamento_realizado(:'p','Estorno antigo'); RESET ROLE;
DELETE FROM public.financeiro_ledger WHERE referencia_id=:'p' AND tipo='debito';
UPDATE public.pagamentos SET meta=jsonb_set(meta,'{reversao,reversed_at}','"2026-11-05T10:00:00+01:00"') WHERE id=:'p';
SELECT public.t_ok(public.t_balance(:'p')='1/0/-30.00','history fixture');
\ir ../reconcile_ledger_estornos.sql
SELECT public.t_ok(public.t_balance(:'p')='1/0/-30.00','preview wrote');
\set aplicar 1
\set esperado_linhas 2
\set esperado_total 30
\set ON_ERROR_STOP off
\ir ../reconcile_ledger_estornos.sql
\set ON_ERROR_STOP on
SELECT public.t_ok(public.t_balance(:'p')='1/0/-30.00','applied something other than what was reviewed');
\set esperado_linhas 1
\ir ../reconcile_ledger_estornos.sql
SELECT public.t_ok(public.t_balance(:'p')='1/1/0.00' AND (SELECT data_movimento='2026-11-05T10:00:00+01:00' FROM public.financeiro_ledger WHERE referencia_id=:'p' AND tipo='debito'),'history not repaired on its own date');
\set esperado_linhas 0
\set esperado_total 0
\ir ../reconcile_ledger_estornos.sql
SELECT public.t_ok(public.t_balance(:'p')='1/1/0.00','repair is not repeatable');
SELECT public.t_ok(NOT EXISTS(SELECT 1 FROM public.pagamentos p WHERE p.status='voided' AND public.t_balance(p.id) NOT IN ('0/0/0.00','1/1/0.00')),'some reversed payment is still credited');
