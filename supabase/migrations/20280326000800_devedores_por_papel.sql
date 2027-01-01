BEGIN;
SET LOCAL lock_timeout = '5s';

-- Lista de devedores: leitura por papel.
--
-- As vistas filtravam só pela escola, por isso qualquer conta da escola, incluindo professores
-- e alunos, lia pela Data API o nome e a dívida de todos. Passam a ler os papéis que já lêem
-- os pagamentos (20280326000400). O filtro da escola mantém-se: ninguém ganha acesso.
CREATE OR REPLACE VIEW public.vw_financeiro_inadimplencia_top_ano WITH (security_invoker = true) AS
SELECT escola_id, ano_letivo_id, ano_letivo, aluno_id, aluno_nome, valor_em_atraso, dias_em_atraso
FROM internal.mv_financeiro_inadimplencia_top_ano
WHERE escola_id = (SELECT public.current_tenant_escola_id())
  AND (SELECT public.user_has_role_in_school(
    public.current_tenant_escola_id(),
    ARRAY['secretaria', 'financeiro', 'secretaria_financeiro', 'admin_financeiro', 'admin', 'admin_escola', 'staff_admin', 'diretor']
  ));

CREATE OR REPLACE VIEW public.vw_financeiro_inadimplencia_top WITH (security_invoker = true) AS
SELECT escola_id, aluno_id, aluno_nome, valor_em_atraso, dias_em_atraso
FROM internal.mv_financeiro_inadimplencia_top
WHERE escola_id IN (
  SELECT eu.escola_id FROM public.escola_users eu
  WHERE eu.user_id = (SELECT auth.uid())
    AND public.user_has_role_in_school(
      eu.escola_id,
      ARRAY['secretaria', 'financeiro', 'secretaria_financeiro', 'admin_financeiro', 'admin', 'admin_escola', 'staff_admin', 'diretor']
    )
);

REVOKE ALL ON public.vw_financeiro_inadimplencia_top_ano, public.vw_financeiro_inadimplencia_top FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.vw_financeiro_inadimplencia_top_ano, public.vw_financeiro_inadimplencia_top TO authenticated;
REVOKE ALL ON internal.mv_financeiro_inadimplencia_top_ano, internal.mv_financeiro_inadimplencia_top FROM PUBLIC, anon;

-- Totais mensais: a vista não filtrava a escola e estava aberta sem sessão. O produto usa
-- vw_financeiro_kpis_mes_ano, por isso esta fica só para o servidor.
REVOKE ALL ON public.vw_financeiro_kpis_mes, internal.mv_financeiro_kpis_mes FROM PUBLIC, anon, authenticated;

COMMIT;
