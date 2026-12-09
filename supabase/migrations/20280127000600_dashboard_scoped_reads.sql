-- Preserve existing row visibility and status semantics. No financial writes.
BEGIN;
SET LOCAL lock_timeout = '3s';
-- current_tenant_escola_id and the role check are STABLE. Since the existing
-- role predicate is already guarded by equality to that tenant, it can be
-- evaluated once per statement, rather than once per mensalidade.
ALTER POLICY mensalidades_select ON public.mensalidades USING (
  (
    escola_id = (SELECT public.current_tenant_escola_id())
    AND (
      (SELECT public.user_has_role_in_school(
        public.current_tenant_escola_id(),
        ARRAY['admin_escola','secretaria','financeiro','secretaria_financeiro','admin_financeiro','admin','staff_admin']::text[]
      ))
      OR EXISTS (
        SELECT 1 FROM public.alunos a
        WHERE a.id = mensalidades.aluno_id AND a.escola_id = mensalidades.escola_id
          AND (a.usuario_auth_id = (SELECT auth.uid()) OR a.profile_id = (SELECT auth.uid()))
      )
    )
  ) OR (SELECT public.is_super_admin())
);
-- Keep the restrictive live-session policy and all write policies unchanged.
CREATE INDEX idx_mensalidades_school_year_operational_v1
 ON public.mensalidades(escola_id,ano_letivo) INCLUDE (status,data_vencimento,aluno_id);

-- Scope aggregation to the requested school and its active academic year.
-- Preserve existing counts (including all professor membership rows and
-- distinct active students) and the security_invoker boundary.
CREATE OR REPLACE VIEW public.vw_admin_dashboard_counts WITH (security_invoker=true) AS
 SELECT e.id AS escola_id,
 (SELECT count(DISTINCT m.aluno_id)::integer FROM public.matriculas m
   JOIN public.turmas t ON t.id=m.turma_id
   WHERE m.escola_id=e.id AND t.ano_letivo=al.ano
     AND m.status=ANY(ARRAY['ativa','ativo','active']::text[])) AS alunos_ativos,
 (SELECT count(*)::integer FROM public.turmas t
   WHERE t.escola_id=e.id AND t.ano_letivo=al.ano) AS turmas_total,
 (SELECT count(*)::integer FROM public.escola_users eu
   WHERE eu.escola_id=e.id AND eu.papel='professor') AS professores_total,
 (SELECT count(n.id)::integer FROM public.notas n
   JOIN public.matriculas m ON m.id=n.matricula_id
   JOIN public.turmas t ON t.id=m.turma_id
   WHERE m.escola_id=e.id AND t.ano_letivo=al.ano) AS avaliacoes_total
 FROM public.escolas e
 LEFT JOIN public.anos_letivos al ON al.escola_id=e.id AND al.ativo=true;

-- The active year is resolved before aggregation. Do not group historical
-- instalments from the same school or change the canonical status mapping.
CREATE OR REPLACE VIEW public.vw_mensalidades_operacional_status_ano_ativo
WITH (security_invoker=true) AS
 SELECT al.escola_id, scoped.status_operacional, sum(scoped.total)::integer AS total
 FROM public.anos_letivos al
 CROSS JOIN LATERAL (
   SELECT CASE
     WHEN coalesce(m.status,'')=ANY(ARRAY['pago','pago_parcial']::text[]) THEN 'pago'
     WHEN coalesce(m.status,'')=ANY(ARRAY['pendente','parcial','atrasado']::text[])
       AND m.data_vencimento<current_date THEN 'inadimplente'
     WHEN coalesce(m.status,'')=ANY(ARRAY['pendente','parcial','atrasado']::text[]) THEN 'pendente'
     ELSE 'outros' END AS status_operacional,
     count(*) AS total
   FROM public.mensalidades m
   WHERE m.escola_id=al.escola_id AND m.ano_letivo=al.ano::text
   GROUP BY 1
 ) scoped
 WHERE al.ativo=true
 GROUP BY al.escola_id,scoped.status_operacional;

-- Both dashboard consumers use the same exact RLS-filtered read models.
CREATE FUNCTION public.klasse_dashboard_core_v1(p_escola_id uuid)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $$
BEGIN
 IF auth.uid() IS NULL OR NOT coalesce(public.klasse_auth_session_live(),false)
    OR NOT coalesce(public.has_access_to_escola_fast(p_escola_id),false) THEN
  RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501';
 END IF;
 RETURN jsonb_build_object(
  'counts',(SELECT to_jsonb(c) FROM public.vw_admin_dashboard_counts c WHERE c.escola_id=p_escola_id),
  'mensalidades_status',coalesce((SELECT jsonb_agg(jsonb_build_object('status_operacional',s.status_operacional,'total',s.total) ORDER BY s.status_operacional)
      FROM public.vw_mensalidades_operacional_status_ano_ativo s WHERE s.escola_id=p_escola_id),'[]'::jsonb)
 );
END;
$$;
REVOKE ALL ON FUNCTION public.klasse_dashboard_core_v1(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.klasse_dashboard_core_v1(uuid) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
