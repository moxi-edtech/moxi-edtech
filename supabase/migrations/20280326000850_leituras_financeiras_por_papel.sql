BEGIN;
SET LOCAL lock_timeout = '5s';

-- Leituras financeiras por papel.
--
-- Estas leituras filtravam só pela escola, por isso qualquer conta da escola, incluindo
-- professores e alunos, as lia pela Data API. Passam a ler os papéis que já lêem os
-- pagamentos (20280326000400) e os devedores (20280326000800). Ninguém ganha acesso.
CREATE FUNCTION public.pode_consultar_financeiro(p_escola_id uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path TO ''
AS $$
  SELECT public.user_has_role_in_school(
    p_escola_id,
    ARRAY['secretaria', 'financeiro', 'secretaria_financeiro', 'admin_financeiro', 'admin', 'admin_escola', 'staff_admin', 'diretor']
  )
$$;
REVOKE ALL ON FUNCTION public.pode_consultar_financeiro(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pode_consultar_financeiro(uuid) TO authenticated, service_role;

-- Carteira: nome, encarregado, telefone e dívida de cada aluno.
CREATE OR REPLACE FUNCTION public.get_financeiro_carteira_alunos_for_current_user()
RETURNS TABLE(escola_id uuid, matricula_id uuid, aluno_id uuid, numero_matricula text, nome_aluno text, responsavel text, telefone text, turma_id uuid, nome_turma text, classe_id uuid, nome_classe text, curso_id uuid, nome_curso text, ano_letivo integer, qtd_mensalidades bigint, qtd_mensalidades_pagas bigint, qtd_mensalidades_pendentes bigint, qtd_mensalidades_atrasadas bigint, valor_previsto_total numeric, valor_pago_total numeric, valor_em_aberto numeric, valor_em_atraso numeric, proximo_vencimento date, vencimento_mais_antigo date, dias_maximo_atraso integer, status_financeiro text, status_risco text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
  SELECT carteira.escola_id, carteira.matricula_id, carteira.aluno_id, carteira.numero_matricula, carteira.nome_aluno, carteira.responsavel, carteira.telefone, carteira.turma_id, carteira.nome_turma, carteira.classe_id, carteira.nome_classe, carteira.curso_id, carteira.nome_curso, carteira.ano_letivo, carteira.qtd_mensalidades, carteira.qtd_mensalidades_pagas, carteira.qtd_mensalidades_pendentes, carteira.qtd_mensalidades_atrasadas, carteira.valor_previsto_total, carteira.valor_pago_total, carteira.valor_em_aberto, carteira.valor_em_atraso, carteira.proximo_vencimento, carteira.vencimento_mais_antigo, carteira.dias_maximo_atraso, carteira.status_financeiro, carteira.status_risco
  FROM internal.mv_financeiro_carteira_alunos AS carteira
  WHERE auth.role() = 'service_role'
     OR carteira.escola_id IN (
       SELECT eu.escola_id FROM public.escola_users eu
       WHERE eu.user_id = (SELECT auth.uid()) AND public.pode_consultar_financeiro(eu.escola_id)
     );
$function$;

-- Totais da escola.
CREATE OR REPLACE VIEW public.vw_financeiro_caixa_mes WITH (security_invoker = true) AS
SELECT escola_id, mes_ref, recebido_total, mensalidades_total, dividas_anteriores_total, servicos_total, recebimentos_total
FROM internal.mv_financeiro_caixa_mes
WHERE escola_id = (SELECT public.current_tenant_escola_id())
  AND (SELECT public.pode_consultar_financeiro(public.current_tenant_escola_id()));

CREATE OR REPLACE VIEW public.vw_financeiro_dashboard_ano WITH (security_invoker = true) AS
SELECT escola_id, ano_letivo_id, ano_letivo, data_referencia, total_pendente, total_pago, total_inadimplente, mensalidades_inadimplentes, mensalidades_total, mensalidades_em_dia, mensalidades_pendentes, mensalidades_ativas, mensalidades_com_pagamento, alunos_inadimplentes, alunos_em_dia, sync_status, sync_updated_at
FROM internal.mv_financeiro_dashboard_ano
WHERE escola_id = (SELECT public.current_tenant_escola_id())
  AND (SELECT public.pode_consultar_financeiro(public.current_tenant_escola_id()));

CREATE OR REPLACE VIEW public.vw_financeiro_kpis_mes_ano WITH (security_invoker = true) AS
SELECT escola_id, ano_letivo_id, ano_letivo, mes_ref, previsto_total, pago_competencia_total, realizado_total, inadimplencia_total
FROM internal.mv_financeiro_kpis_mes_ano
WHERE escola_id = (SELECT public.current_tenant_escola_id())
  AND (SELECT public.pode_consultar_financeiro(public.current_tenant_escola_id()));

CREATE OR REPLACE VIEW public.vw_financeiro_escola_dia_ano WITH (security_invoker = true) AS
SELECT escola_id, ano_letivo, dia, qtd_pagos, qtd_total
FROM internal.mv_financeiro_escola_dia_ano
WHERE escola_id = (SELECT public.current_tenant_escola_id())
  AND (SELECT public.pode_consultar_financeiro(public.current_tenant_escola_id()));

CREATE OR REPLACE VIEW public.vw_pagamentos_status_ano WITH (security_invoker = true) AS
SELECT escola_id, ano_letivo_id, ano_letivo, status, total
FROM internal.mv_pagamentos_status_ano
WHERE escola_id = (SELECT public.current_tenant_escola_id())
  AND (SELECT public.pode_consultar_financeiro(public.current_tenant_escola_id()));

CREATE OR REPLACE VIEW public.vw_financeiro_dashboard WITH (security_invoker = true) AS
SELECT escola_id, data_referencia, total_pendente, total_pago, total_inadimplente, alunos_inadimplentes, alunos_em_dia, sync_status, sync_updated_at
FROM internal.mv_financeiro_dashboard
WHERE escola_id IN (
  SELECT eu.escola_id FROM public.escola_users eu
  WHERE eu.user_id = (SELECT auth.uid()) AND public.pode_consultar_financeiro(eu.escola_id)
)
  AND data_referencia = date_trunc('month', now())::date;

CREATE OR REPLACE VIEW public.vw_financeiro_cobrancas_diario WITH (security_invoker = true) AS
SELECT escola_id, dia, enviadas, respondidas, pagos, valor_recuperado
FROM internal.mv_financeiro_cobrancas_diario
WHERE escola_id IN (
  SELECT eu.escola_id FROM public.escola_users eu
  WHERE eu.user_id = (SELECT auth.uid()) AND public.pode_consultar_financeiro(eu.escola_id)
);

CREATE OR REPLACE VIEW public.pagamentos_status WITH (security_invoker = true) AS
SELECT escola_id, status, total
FROM internal.mv_pagamentos_status
WHERE escola_id IN (
  SELECT eu.escola_id FROM public.escola_users eu
  WHERE eu.user_id = (SELECT auth.uid()) AND public.pode_consultar_financeiro(eu.escola_id)
);

CREATE OR REPLACE VIEW public.vw_financeiro_propinas_mensal_escola WITH (security_invoker = true) AS
SELECT escola_id, ano_letivo, ano, mes, competencia_mes, qtd_mensalidades, qtd_em_atraso, qtd_pagas_adiantadas, qtd_parciais, total_previsto, total_pago, total_pago_adiantado, total_parcial_em_aberto, total_em_atraso, inadimplencia_pct
FROM internal.mv_financeiro_propinas_mensal_escola
WHERE public.pode_consultar_financeiro(escola_id);

CREATE OR REPLACE VIEW public.vw_financeiro_propinas_por_turma WITH (security_invoker = true) AS
SELECT escola_id, ano_letivo, turma_id, turma_nome, classe_label, turno, qtd_mensalidades, qtd_em_atraso, qtd_pagas_adiantadas, qtd_parciais, total_previsto, total_pago, total_pago_adiantado, total_parcial_em_aberto, total_em_atraso, inadimplencia_pct
FROM internal.mv_financeiro_propinas_por_turma
WHERE public.pode_consultar_financeiro(escola_id);

CREATE OR REPLACE VIEW public.vw_relatorio_financeiro_escolar_capitacao_mensal WITH (security_invoker = true) AS
SELECT escola_id, ano_letivo_id, ano_letivo, mes_ref, classe_id, classe_label, matriculas_qtd, confirmacoes_qtd, bolsistas_qtd, total_qtd
FROM internal.mv_relatorio_financeiro_escolar_capitacao_mensal
WHERE public.pode_consultar_financeiro(escola_id);

CREATE OR REPLACE VIEW public.vw_relatorio_financeiro_escolar_inadimplencia_classe WITH (security_invoker = true) AS
SELECT escola_id, ano_letivo_id, ano_letivo, mes_ref, classe_id, classe_label, qtd_em_atraso, valor_unitario_medio, total_em_atraso, qtd_parciais, total_parcial_em_aberto
FROM internal.mv_relatorio_financeiro_escolar_inadimplencia_classe
WHERE public.pode_consultar_financeiro(escola_id);

REVOKE ALL ON
  public.vw_financeiro_caixa_mes,
  public.vw_financeiro_dashboard_ano,
  public.vw_financeiro_kpis_mes_ano,
  public.vw_financeiro_escola_dia_ano,
  public.vw_pagamentos_status_ano,
  public.vw_financeiro_dashboard,
  public.vw_financeiro_cobrancas_diario,
  public.pagamentos_status,
  public.vw_financeiro_propinas_mensal_escola,
  public.vw_financeiro_propinas_por_turma,
  public.vw_relatorio_financeiro_escolar_capitacao_mensal,
  public.vw_relatorio_financeiro_escolar_inadimplencia_classe
FROM PUBLIC, anon, authenticated;
GRANT SELECT ON
  public.vw_financeiro_caixa_mes,
  public.vw_financeiro_dashboard_ano,
  public.vw_financeiro_kpis_mes_ano,
  public.vw_financeiro_escola_dia_ano,
  public.vw_pagamentos_status_ano,
  public.vw_financeiro_dashboard,
  public.vw_financeiro_cobrancas_diario,
  public.pagamentos_status,
  public.vw_financeiro_propinas_mensal_escola,
  public.vw_financeiro_propinas_por_turma,
  public.vw_relatorio_financeiro_escolar_capitacao_mensal,
  public.vw_relatorio_financeiro_escolar_inadimplencia_classe
TO authenticated;
REVOKE ALL ON
  internal.mv_financeiro_caixa_mes,
  internal.mv_financeiro_dashboard_ano,
  internal.mv_financeiro_kpis_mes_ano,
  internal.mv_financeiro_escola_dia_ano,
  internal.mv_pagamentos_status_ano,
  internal.mv_financeiro_dashboard,
  internal.mv_financeiro_cobrancas_diario,
  internal.mv_pagamentos_status,
  internal.mv_financeiro_propinas_mensal_escola,
  internal.mv_financeiro_propinas_por_turma,
  internal.mv_relatorio_financeiro_escolar_capitacao_mensal,
  internal.mv_relatorio_financeiro_escolar_inadimplencia_classe,
  internal.mv_financeiro_kpis_geral
FROM PUBLIC, anon;

-- Lançamentos e estornos: cada linha identifica o aluno ou a mensalidade. O aluno e o
-- encarregado continuam a ler os lançamentos que lhes dizem respeito.
DROP POLICY tenant_or_super_admin_select ON public.financeiro_lancamentos;
CREATE POLICY financeiro_lancamentos_select ON public.financeiro_lancamentos
FOR SELECT TO authenticated USING (
  (SELECT public.is_super_admin())
  OR (
    escola_id = (SELECT public.current_tenant_escola_id())
    AND (
      (SELECT public.pode_consultar_financeiro(public.current_tenant_escola_id()))
      OR public.portal_user_can_access_aluno(aluno_id)
    )
  )
);

DROP POLICY financeiro_estornos_select ON public.financeiro_estornos;
CREATE POLICY financeiro_estornos_select ON public.financeiro_estornos
FOR SELECT TO authenticated USING (
  (SELECT public.is_super_admin())
  OR escola_id IN (
    SELECT eu.escola_id FROM public.escola_users eu
    WHERE eu.user_id = (SELECT auth.uid()) AND public.pode_consultar_financeiro(eu.escola_id)
  )
);

COMMIT;
