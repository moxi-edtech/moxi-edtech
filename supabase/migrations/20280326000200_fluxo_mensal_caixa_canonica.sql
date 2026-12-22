BEGIN;

-- Fluxo mensal de caixa: contas a receber não são tesouraria.
--
-- financeiro_ledger é a conta corrente do aluno. Só os movimentos com
-- referencia_tabela = 'pagamentos' correspondem a dinheiro:
--   credito => recebimento liquidado (entrada)
--   debito  => reversão de um pagamento liquidado (saída)
-- Propinas criadas, ajustes de valor e cancelamentos de mensalidades alteram a
-- dívida do aluno e ficam fora, tanto a débito como a crédito.
--
-- O mês da entrada é a data do pagamento (data_competencia); data_movimento é a
-- data de registo. O mês da reversão é a data em que foi registada, porque aí
-- data_competencia repete a data do pagamento original.
--
-- A vista passa a agregar em tempo real, com as mesmas colunas, e deixa de estar
-- aberta a qualquer membro da escola: exige papel financeiro ou de direcção. A MV
-- internal.mv_relatorio_financeiro_escolar_fluxo_mensal deixa de ser lida; não é
-- removida aqui.
CREATE OR REPLACE VIEW public.vw_relatorio_financeiro_escolar_fluxo_mensal
WITH (security_invoker = true) AS
WITH anos AS (
  SELECT
    al.escola_id,
    al.id AS ano_letivo_id,
    al.ano AS ano_letivo,
    date_trunc('month', al.data_inicio::timestamp)::date AS inicio_mes,
    date_trunc('month', al.data_fim::timestamp)::date AS fim_mes
  FROM public.anos_letivos al
  WHERE al.data_inicio IS NOT NULL
    AND al.data_fim IS NOT NULL
    AND public.user_has_role_in_school(
      al.escola_id,
      ARRAY['secretaria', 'financeiro', 'secretaria_financeiro', 'admin_financeiro', 'admin', 'admin_escola', 'staff_admin', 'diretor']
    )
),
caixa_mes AS (
  SELECT
    mov.escola_id,
    mov.mes_ref,
    COALESCE(SUM(mov.valor) FILTER (WHERE mov.tipo = 'credito'), 0) AS entradas,
    COALESCE(SUM(mov.valor) FILTER (WHERE mov.tipo = 'debito'), 0) AS saidas
  FROM (
    SELECT
      fl.escola_id,
      fl.tipo,
      fl.valor,
      date_trunc('month', CASE
        WHEN fl.tipo = 'credito' THEN fl.data_competencia::timestamp
        ELSE fl.data_movimento AT TIME ZONE 'Africa/Luanda'
      END)::date AS mes_ref
    FROM public.financeiro_ledger fl
    WHERE fl.referencia_tabela = 'pagamentos'
      AND fl.escola_id IN (SELECT a.escola_id FROM anos a)
  ) mov
  GROUP BY mov.escola_id, mov.mes_ref
),
base AS (
  SELECT
    a.escola_id,
    a.ano_letivo_id,
    a.ano_letivo,
    gs::date AS mes_ref,
    COALESCE(cm.entradas, 0) AS entradas,
    COALESCE(cm.saidas, 0) AS saidas,
    COALESCE((
      SELECT SUM(ant.entradas - ant.saidas)
      FROM caixa_mes ant
      WHERE ant.escola_id = a.escola_id
        AND ant.mes_ref < gs::date
    ), 0) AS saldo_anterior
  FROM anos a
  CROSS JOIN LATERAL generate_series(a.inicio_mes::timestamp, a.fim_mes::timestamp, interval '1 month') AS gs
  LEFT JOIN caixa_mes cm
    ON cm.escola_id = a.escola_id
   AND cm.mes_ref = gs::date
)
SELECT
  b.escola_id,
  b.ano_letivo_id,
  b.ano_letivo,
  b.mes_ref,
  b.saldo_anterior::numeric(14,2) AS saldo_anterior,
  b.entradas::numeric(14,2) AS entradas_total,
  b.saidas::numeric(14,2) AS saidas_total,
  (b.entradas - b.saidas)::numeric(14,2) AS diferenca,
  (b.saldo_anterior + b.entradas - b.saidas)::numeric(14,2) AS saldo_final
FROM base b;

COMMIT;
