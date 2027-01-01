-- Propinas de um mês, por turma: previsto, pago e em atraso.
-- Mesmas regras de internal.mv_financeiro_kpis_mes_ano (mês de vencimento, sem
-- canceladas, ano lectivo da matrícula), para o total igualar o do painel.
BEGIN;

CREATE FUNCTION public.get_propinas_do_mes_por_turma(p_escola_id uuid, p_ano_letivo_id uuid, p_mes date)
RETURNS TABLE(
  turma_id uuid, turma_nome text, classe_nome text, alunos integer, alunos_em_atraso integer,
  previsto_total numeric, pago_total numeric, em_atraso_total numeric
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
  WITH base AS (
    SELECT
      m.turma_id,
      me.aluno_id,
      COALESCE(me.valor_previsto, me.valor, 0) AS previsto,
      COALESCE(me.valor_pago_total, 0) AS pago,
      CASE
        WHEN me.data_vencimento < CURRENT_DATE AND me.status IN ('pendente', 'atrasado', 'parcial', 'pago_parcial')
          THEN GREATEST(COALESCE(me.valor_previsto, me.valor, 0) - COALESCE(me.valor_pago_total, 0), 0)
        ELSE 0
      END AS em_atraso
    FROM public.mensalidades AS me
    JOIN public.matriculas AS m ON m.id = me.matricula_id AND m.escola_id = me.escola_id
    WHERE (SELECT auth.role() = 'service_role' OR public.pode_consultar_financeiro(p_escola_id))
      AND me.escola_id = p_escola_id
      AND m.session_id = p_ano_letivo_id
      AND me.data_vencimento >= date_trunc('month', p_mes::timestamp)::date
      AND me.data_vencimento < (date_trunc('month', p_mes::timestamp) + interval '1 month')::date
      AND me.status <> 'cancelado'
  )
  SELECT
    base.turma_id,
    COALESCE(NULLIF(t.nome, ''), 'Sem turma')::text,
    c.nome::text,
    COUNT(DISTINCT base.aluno_id)::integer,
    (COUNT(DISTINCT base.aluno_id) FILTER (WHERE base.em_atraso > 0))::integer,
    SUM(base.previsto)::numeric(14,2),
    SUM(base.pago)::numeric(14,2),
    SUM(base.em_atraso)::numeric(14,2)
  FROM base
  LEFT JOIN public.turmas AS t ON t.id = base.turma_id AND t.escola_id = p_escola_id
  LEFT JOIN public.classes AS c ON c.id = t.classe_id AND c.escola_id = p_escola_id
  GROUP BY base.turma_id, t.nome, c.nome
  ORDER BY SUM(base.em_atraso) DESC, t.nome, base.turma_id;
$function$;

REVOKE ALL ON FUNCTION public.get_propinas_do_mes_por_turma(uuid, uuid, date) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_propinas_do_mes_por_turma(uuid, uuid, date) TO authenticated, service_role;

COMMIT;
