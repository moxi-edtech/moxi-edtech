-- Acerto único dos estornos feitos antes de o livro-razão reconhecer 'voided' (corrigido em produção
-- depois de 2026-08-04). Correr com psql e só com autorização: a dívida destes alunos reabre.
--
-- 1. Pré-visualização (não grava):
--      psql -X -v ON_ERROR_STOP=1 -f supabase/ops/reconcile_ledger_estornos.sql
-- 2. Gravar exactamente o que foi revisto; se algo mudou entretanto, falha e nada fica gravado:
--      psql -X -v ON_ERROR_STOP=1 -v aplicar=1 -v esperado_linhas=N -v esperado_total=X -f ...
--
-- Só acrescenta linhas. Usa a mesma chave do trigger, por isso repetir não duplica. A saída fica
-- no dia em que o estorno foi feito, logo o fluxo de caixa de meses passados muda.
\set ON_ERROR_STOP on
\if :{?aplicar}
\else
  \set aplicar 0
\endif
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TEMP TABLE estornos_em_falta ON COMMIT DROP AS
SELECT c.escola_id, c.aluno_id, p.id AS pagamento_id, p.status, c.valor, c.data_competencia, p.metodo, p.reference,
  COALESCE((p.meta #>> '{reversao,reversed_at}')::timestamptz, (p.meta ->> 'voided_at')::timestamptz, p.updated_at, p.created_at) AS estornado_em,
  COALESCE(p.meta #>> '{reversao,reversed_at}', p.meta ->> 'voided_at') IS NOT NULL AS data_certa,
  c.valor IS DISTINCT FROM p.valor_pago AS valor_corrigido_depois
FROM public.pagamentos p
JOIN public.financeiro_ledger c ON c.event_key = 'pagamentos:' || p.id::text || ':liquidado:v1'
WHERE p.status IN ('voided', 'estornado', 'cancelado', 'rejeitado', 'rejected')
  AND NOT EXISTS (
    SELECT 1 FROM public.financeiro_ledger r
    WHERE r.referencia_tabela = 'pagamentos' AND r.referencia_id = p.id AND r.tipo = 'debito'
  );

SELECT escola_id, count(*) AS linhas, count(DISTINCT aluno_id) AS alunos, sum(valor) AS total,
  count(*) FILTER (WHERE NOT data_certa) AS data_aproximada, count(*) FILTER (WHERE valor_corrigido_depois) AS valor_corrigido_depois
FROM estornos_em_falta GROUP BY escola_id ORDER BY escola_id;
SELECT count(*) AS linhas, COALESCE(sum(valor), 0) AS total FROM estornos_em_falta;

\if :aplicar
SELECT count(*) = :esperado_linhas AND COALESCE(sum(valor), 0) = :esperado_total AS conforme FROM estornos_em_falta \gset
\if :conforme
INSERT INTO public.financeiro_ledger (
  escola_id, aluno_id, tipo, origem, referencia_tabela, referencia_id, tipo_evento, versao_evento, event_key,
  valor, data_competencia, data_movimento, descricao, metadata
)
SELECT escola_id, aluno_id, 'debito', 'estorno', 'pagamentos', pagamento_id, status, 1,
  'pagamentos:' || pagamento_id::text || ':' || status || ':v1', valor, data_competencia, estornado_em, 'Estorno de pagamento',
  jsonb_build_object('metodo', metodo, 'referencia', reference, 'status', status, 'acerto_historico', true, 'data_aproximada', NOT data_certa)
FROM estornos_em_falta
ON CONFLICT (event_key) DO NOTHING;
COMMIT;
\else
ROLLBACK;
DO $$ BEGIN RAISE EXCEPTION 'LEDGER_ESTORNOS_PREVIEW_CHANGED: reveja a pré-visualização'; END $$;
\endif
\else
ROLLBACK;
\echo 'Pré-visualização apenas: nada foi gravado.'
\endif
