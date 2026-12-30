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
-- O primeiro e o último mês respeitam o dia em que o ano lectivo começa e acaba: o
-- que é anterior entra no saldo anterior e o que é posterior fica fora.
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
    al.data_inicio::date AS data_inicio,
    al.data_fim::date AS data_fim
  FROM public.anos_letivos al
  WHERE al.data_inicio IS NOT NULL
    AND al.data_fim IS NOT NULL
    AND public.user_has_role_in_school(
      al.escola_id,
      ARRAY['secretaria', 'financeiro', 'secretaria_financeiro', 'admin_financeiro', 'admin', 'admin_escola', 'staff_admin', 'diretor']
    )
),
caixa_dia AS (
  SELECT
    mov.escola_id,
    mov.dia,
    COALESCE(SUM(mov.valor) FILTER (WHERE mov.tipo = 'credito'), 0) AS entradas,
    COALESCE(SUM(mov.valor) FILTER (WHERE mov.tipo = 'debito'), 0) AS saidas
  FROM (
    SELECT
      fl.escola_id,
      fl.tipo,
      fl.valor,
      CASE
        WHEN fl.tipo = 'credito' THEN fl.data_competencia
        ELSE (fl.data_movimento AT TIME ZONE 'Africa/Luanda')::date
      END AS dia
    FROM public.financeiro_ledger fl
    WHERE fl.referencia_tabela = 'pagamentos'
      AND fl.escola_id IN (SELECT a.escola_id FROM anos a)
  ) mov
  GROUP BY mov.escola_id, mov.dia
),
meses AS (
  SELECT
    a.escola_id,
    a.ano_letivo_id,
    a.ano_letivo,
    gs::date AS mes_ref,
    GREATEST(gs::date, a.data_inicio) AS desde,
    LEAST((gs + interval '1 month')::date - 1, a.data_fim) AS ate
  FROM anos a
  CROSS JOIN LATERAL generate_series(
    date_trunc('month', a.data_inicio::timestamp),
    date_trunc('month', a.data_fim::timestamp),
    interval '1 month'
  ) AS gs
),
base AS (
  SELECT
    m.escola_id,
    m.ano_letivo_id,
    m.ano_letivo,
    m.mes_ref,
    COALESCE(SUM(cd.entradas) FILTER (WHERE cd.dia >= m.desde), 0) AS entradas,
    COALESCE(SUM(cd.saidas) FILTER (WHERE cd.dia >= m.desde), 0) AS saidas,
    COALESCE(SUM(cd.entradas - cd.saidas) FILTER (WHERE cd.dia < m.desde), 0) AS saldo_anterior
  FROM meses m
  LEFT JOIN caixa_dia cd
    ON cd.escola_id = m.escola_id
   AND cd.dia <= m.ate
  GROUP BY m.escola_id, m.ano_letivo_id, m.ano_letivo, m.mes_ref, m.desde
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
