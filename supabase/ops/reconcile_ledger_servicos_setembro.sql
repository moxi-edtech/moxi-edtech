-- Acerto único do livro-razão. Gravado em produção em 2026-12-30; repetir não duplica. Só acrescenta linhas; o livro não as deixa apagar.
--   A. Serviços pagos antes de 20261230173728_financeiro_ledger_cobranca_servico.sql: cobrança em falta.
--   B. Propinas de Setembro de 2026 de Curtume, confirmadas em lote pela direcção, sem pagamento.
-- Os dois juntos, para cada família ver o saldo mudar uma só vez. Essa migração já está em produção.
--
-- 1. Pré-visualização (não grava); -v lista=1 junta o antes e depois de cada aluno e a lista B com nomes:
--      psql -X -v ON_ERROR_STOP=1 -f supabase/ops/reconcile_ledger_servicos_setembro.sql
-- 2. Gravar exactamente o que foi revisto; se algo mudou entretanto, falha e nada fica gravado:
--      ... -v aplicar=1 -v servicos_linhas=N -v servicos_total=X -v setembro_linhas=N -v setembro_total=X
--
-- B lança só no livro: não cria pagamentos, recibos nem documentos fiscais. Por isso esse dinheiro
-- continua fora do fluxo de caixa, do fecho de caixa e do «Total pago» do portal.
\set ON_ERROR_STOP on
\if :{?aplicar}
\else
  \set aplicar 0
\endif
\if :{?lista}
\else
  \set lista 0
\endif
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TEMP TABLE acerto ON COMMIT DROP AS
SELECT 'A'::text AS parte, c.escola_id, c.aluno_id, 'debito'::text AS tipo, 'servico_balcao'::text AS origem, 'servicos'::text AS tabela,
  p.id AS referencia_id, 'criado'::text AS evento, 'servicos:' || p.id::text || ':criado:v1' AS event_key,
  c.valor, c.data_competencia, c.data_movimento, s.servico AS descricao, jsonb_build_object('pagamento_id', p.id) AS extra
FROM public.pagamentos p
JOIN public.financeiro_ledger c ON c.event_key = 'pagamentos:' || p.id::text || ':liquidado:v1'
CROSS JOIN LATERAL (SELECT public.fn_ledger_servico_do_pagamento(p) AS servico) s
WHERE p.mensalidade_id IS NULL AND p.status IN ('settled', 'concluido', 'pago') AND s.servico IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM public.financeiro_ledger x WHERE x.event_key = 'servicos:' || p.id::text || ':criado:v1')
  AND NOT EXISTS (SELECT 1 FROM public.financeiro_pagamento_alocacoes a WHERE a.pagamento_id = p.id)
UNION ALL
SELECT 'B', m.escola_id, m.aluno_id, 'credito', 'mensalidade', 'mensalidades', m.id, 'recebimento_confirmado',
  'mensalidades:' || m.id::text || ':recebimento_confirmado:v1', m.valor_pago_total, m.data_pagamento_efetiva,
  (m.data_pagamento_efetiva + time '12:00') AT TIME ZONE 'Africa/Luanda', 'Recebimento confirmado pela direcção',
  jsonb_build_object('lote', 'CURTUME_SET2026_CONFIRMADO_20261019', 'sem_pagamento_registado', true)
FROM public.mensalidades m
WHERE m.observacoes LIKE '[CURTUME\_SET2026\_CONFIRMADO\_20261019]%' AND m.status = 'pago' AND m.valor_pago_total > 0
  AND m.data_pagamento_efetiva IS NOT NULL
  -- Nenhum pagamento, nem anulado, e o crédito fecha exactamente a cobrança.
  AND NOT EXISTS (SELECT 1 FROM public.pagamentos p WHERE p.mensalidade_id = m.id)
  AND m.valor_pago_total = (SELECT sum(CASE l.tipo WHEN 'debito' THEN l.valor ELSE -l.valor END)
    FROM public.financeiro_ledger l WHERE l.referencia_tabela = 'mensalidades' AND l.referencia_id = m.id);

CREATE TEMP TABLE acerto_alunos ON COMMIT DROP AS
SELECT a.escola_id, a.aluno_id, a.servicos, a.setembro, h.saldo AS antes, h.saldo + a.servicos - a.setembro AS depois,
  COALESCE((SELECT sum(COALESCE(m.valor_previsto, m.valor, 0) - COALESCE(m.valor_pago_total, 0)) FROM public.mensalidades m
    WHERE m.escola_id = a.escola_id AND m.aluno_id = a.aluno_id AND m.status NOT IN ('cancelado', 'isento')), 0) AS propinas_em_aberto
FROM (SELECT escola_id, aluno_id, COALESCE(sum(valor) FILTER (WHERE parte = 'A'), 0) AS servicos,
        COALESCE(sum(valor) FILTER (WHERE parte = 'B'), 0) AS setembro FROM acerto GROUP BY 1, 2) a
CROSS JOIN LATERAL (SELECT sum(CASE l.tipo WHEN 'debito' THEN l.valor ELSE -l.valor END) AS saldo
  FROM public.financeiro_ledger l WHERE l.escola_id = a.escola_id AND l.aluno_id = a.aluno_id) h;

SELECT parte, escola_id, count(*) AS linhas, count(DISTINCT aluno_id) AS alunos, sum(valor) AS total
FROM acerto GROUP BY 1, 2 ORDER BY 1, 2;
SELECT escola_id, count(*) AS alunos, sum(antes) AS divida_antes, sum(depois) AS divida_depois,
  count(*) FILTER (WHERE depois > antes) AS sobem, count(*) FILTER (WHERE depois < antes) AS descem, count(*) FILTER (WHERE depois = antes) AS iguais,
  max(depois - antes) AS maior_subida, max(antes - depois) AS maior_descida,
  count(*) FILTER (WHERE antes <= 0 AND depois > 0) AS passam_a_devedor, count(*) FILTER (WHERE antes > 0 AND depois <= 0) AS deixam_de_dever,
  count(*) FILTER (WHERE antes = propinas_em_aberto) AS certos_antes, count(*) FILTER (WHERE depois = propinas_em_aberto) AS certos_depois
FROM acerto_alunos GROUP BY 1 ORDER BY 1;
\if :lista
SELECT * FROM acerto_alunos ORDER BY escola_id, aluno_id;
SELECT al.nome, b.valor FROM acerto b JOIN public.alunos al ON al.id = b.aluno_id WHERE b.parte = 'B' ORDER BY al.nome, b.aluno_id;
\endif

\if :aplicar
SELECT count(*) FILTER (WHERE parte = 'A') = :servicos_linhas AND COALESCE(sum(valor) FILTER (WHERE parte = 'A'), 0) = :servicos_total
   AND count(*) FILTER (WHERE parte = 'B') = :setembro_linhas AND COALESCE(sum(valor) FILTER (WHERE parte = 'B'), 0) = :setembro_total AS conforme
FROM acerto \gset
\if :conforme
INSERT INTO public.financeiro_ledger (escola_id, aluno_id, tipo, origem, referencia_tabela, referencia_id, tipo_evento, versao_evento,
  event_key, valor, data_competencia, data_movimento, descricao, metadata)
SELECT escola_id, aluno_id, tipo::public.financeiro_tipo_transacao, origem::public.financeiro_origem, tabela, referencia_id, evento, 1,
  event_key, valor, data_competencia, data_movimento, descricao, extra || jsonb_build_object('acerto_historico', true)
FROM acerto;
COMMIT;
\else
ROLLBACK;
DO $$ BEGIN RAISE EXCEPTION 'LEDGER_ACERTO_PREVIEW_CHANGED: reveja a pré-visualização'; END $$;
\endif
\else
ROLLBACK;
\echo 'Pré-visualização apenas: nada foi gravado.'
\endif
