-- Runs after financeiro_ledger_estornos_assert.sql, on its database and helpers. Disposable only.
\set ON_ERROR_STOP on
\set s '10000000-0000-4000-8000-00000000000c'
\set st '30000000-0000-4000-8000-0000000000c1'
-- Effect of one payment on the student's balance, and its charge rows.
CREATE FUNCTION public.t_effect(p uuid) RETURNS text LANGUAGE sql AS $$
  SELECT count(*) FILTER (WHERE referencia_tabela='servicos')||'/'||coalesce(sum(CASE tipo WHEN 'debito' THEN valor ELSE -valor END),0)::numeric(14,2)
  FROM public.financeiro_ledger WHERE referencia_id=p AND referencia_tabela IN ('servicos','pagamentos') $$;
-- Every service paid earlier by the real writers (portal proof, admission cart) is neutral.
SELECT public.t_ok((SELECT count(*)=3 AND bool_and(public.t_effect(p.id)='1/0.00') FROM public.pagamentos p WHERE p.pagamento_intent_id IS NOT NULL AND p.escola_id=:'s' AND p.status='settled'),'portal documents pay down tuition');
SELECT public.t_ok((SELECT count(*)=2 AND bool_and(public.t_effect(id)='1/0.00') FROM public.pagamentos WHERE meta->>'batch_idempotency_key'='adm:1:pagamento'),'admission cart pays down tuition');
SELECT public.t_ok((SELECT count(DISTINCT descricao)=3 FROM public.financeiro_ledger l JOIN public.pagamentos p ON p.id=l.referencia_id WHERE l.referencia_tabela='servicos' AND p.pagamento_intent_id IS NOT NULL AND p.escola_id=:'s' AND descricao LIKE 'Serviço: %'),'service name for the family');

SELECT public.t_as('00000000-0000-4000-8000-0000000000d1');
-- Reversal leaves nothing behind, once.
SELECT public.t_pay('{"itens":[{"id":"70000000-0000-4000-8000-0000000000c1","tipo":"servico"}]}',25) AS p \gset
SELECT public.t_ok(public.t_effect(:'p')='1/0.00','paid service');
UPDATE public.pagamentos SET updated_at=now() WHERE id=:'p';
SET ROLE authenticated;
SELECT public.reverter_pagamento_realizado(:'p','Serviço cobrado por engano');
SELECT public.reverter_pagamento_realizado(:'p','Serviço cobrado por engano');
RESET ROLE;
SELECT public.t_ok(public.t_effect(:'p')='2/0.00','reversed service: '||public.t_effect(:'p'));

-- Money with no service, a tuition line, or a request of another student is not a service charge.
SELECT public.t_ok(public.t_effect(public.t_pay(m,10))='0/-10.00',n) FROM (VALUES
  ('advance payment','{}'::jsonb),
  ('malformed','{"pedido_id":"x","itens":"y","batch_index":"-1"}'),
  ('tuition line under a shared request','{"batch_index":"0","pedido_id":"71000000-0000-4000-8000-0000000000c1","itens":[{"tipo":"mensalidade"}]}'),
  ('tuition line of a mixed cart','{"batch_index":"1","itens":[{"id":"70000000-0000-4000-8000-0000000000c1","tipo":"servico"},{"tipo":"mensalidade"}]}')
) x(n,m);
INSERT INTO public.servico_pedidos(id,escola_id,aluno_id,servico_escola_id,status,servico_codigo,servico_nome)
  SELECT '71000000-0000-4000-8000-0000000000ff',:'s','30000000-0000-4000-8000-0000000000c2',id,'pending_payment',codigo,nome FROM public.servicos_escola WHERE escola_id=:'s' LIMIT 1;
SELECT public.t_ok(public.t_effect(public.t_pay('{"pedido_id":"71000000-0000-4000-8000-0000000000ff"}',10))='0/-10.00','request of another student');
SELECT public.t_ok(public.t_effect(public.t_pay('{"batch_index":"0","itens":[{"id":"70000000-0000-4000-8000-0000000000c1","tipo":"servico"},{"tipo":"mensalidade"}]}',10))='1/0.00','service line of a mixed cart');

-- Not charged before it is paid; charged when confirmed.
INSERT INTO public.pagamentos(escola_id,aluno_id,valor_pago,status,metodo,meta) VALUES(:'s',:'st',15,'pending','tpa','{"itens":[{"tipo":"servico"}]}') RETURNING id AS p \gset
SELECT public.t_ok(public.t_effect(:'p')='0/0.00','pending service charged');
UPDATE public.pagamentos SET status='settled',settled_at=now() WHERE id=:'p';
SELECT public.t_ok(public.t_effect(:'p')='1/0.00','confirmed service');

-- Cash flow and total paid read 'pagamentos' rows only; item sales keep their own single charge.
SELECT public.t_ok(NOT EXISTS(SELECT 1 FROM public.financeiro_ledger WHERE referencia_tabela='pagamentos' AND origem='servico_balcao')
  AND NOT EXISTS(SELECT 1 FROM public.financeiro_ledger l JOIN public.pagamentos p ON p.id=l.referencia_id WHERE l.referencia_tabela='servicos' AND p.meta->>'origem'='venda_avulsa'),'charge leaked into cash or sales');
