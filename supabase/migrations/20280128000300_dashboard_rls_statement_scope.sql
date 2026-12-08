BEGIN;

-- Preserve the existing SELECT policy's authority exactly. Fail closed on drift.
DO $guard$
DECLARE v_qual text;
BEGIN
  SELECT qual INTO STRICT v_qual FROM pg_policies
  WHERE schemaname='public' AND tablename='mensalidades' AND policyname='mensalidades_select'
    AND cmd='SELECT' AND permissive='PERMISSIVE' AND roles=ARRAY['public']::name[];
  IF regexp_replace(v_qual, '\s+', '', 'g') IS DISTINCT FROM regexp_replace(
    $old$(((escola_id = current_tenant_escola_id()) AND (user_has_role_in_school(escola_id, ARRAY['admin_escola'::text, 'secretaria'::text, 'financeiro'::text, 'secretaria_financeiro'::text, 'admin_financeiro'::text, 'admin'::text, 'staff_admin'::text]) OR (EXISTS ( SELECT 1 FROM alunos a WHERE ((a.id = mensalidades.aluno_id) AND (a.escola_id = mensalidades.escola_id) AND ((a.usuario_auth_id = ( SELECT auth.uid() AS uid)) OR (a.profile_id = ( SELECT auth.uid() AS uid)))))))) OR is_super_admin())$old$, '\s+', '', 'g')
  THEN RAISE EXCEPTION 'mensalidades_select drift: review authorization before optimizing'; END IF;
  IF EXISTS (SELECT 1 FROM pg_proc WHERE oid IN ('public.current_tenant_escola_id()'::regprocedure,'public.user_has_role_in_school(uuid,text[])'::regprocedure,'public.is_super_admin()'::regprocedure) AND provolatile NOT IN ('s','i'))
  THEN RAISE EXCEPTION 'Authorization functions are not statement-stable'; END IF;
END;
$guard$;

-- On the tenant-matched branch, the original row escola_id equals the
-- resolved tenant. Use that same value in an uncorrelated InitPlan.
-- No new grant, SECURITY DEFINER, session cache, or write policy change.
ALTER POLICY mensalidades_select ON public.mensalidades USING (
  (
    escola_id = (SELECT public.current_tenant_escola_id())
    AND (
      (SELECT public.user_has_role_in_school(public.current_tenant_escola_id(),
        ARRAY['admin_escola','secretaria','financeiro','secretaria_financeiro','admin_financeiro','admin','staff_admin']::text[]))
      OR EXISTS (
        SELECT 1 FROM public.alunos a
        WHERE a.id = mensalidades.aluno_id AND a.escola_id = mensalidades.escola_id
          AND (a.usuario_auth_id = (SELECT auth.uid()) OR a.profile_id = (SELECT auth.uid()))
      )
    )
  ) OR (SELECT public.is_super_admin())
);

-- Scope aggregation by the visible active year before applying the per-row
-- security filter. Retain status classification and CURRENT_DATE semantics.
CREATE OR REPLACE VIEW public.vw_mensalidades_operacional_status_ano_ativo
WITH (security_invoker=true) AS
SELECT m.escola_id,
  CASE WHEN coalesce(m.status,'') IN ('pago','pago_parcial') THEN 'pago'
       WHEN coalesce(m.status,'') IN ('pendente','parcial','atrasado') AND m.data_vencimento < CURRENT_DATE THEN 'inadimplente'
       WHEN coalesce(m.status,'') IN ('pendente','parcial','atrasado') THEN 'pendente'
       ELSE 'outros' END AS status_operacional,
  count(*)::integer AS total
FROM public.anos_letivos al
JOIN public.mensalidades m ON m.escola_id=al.escola_id AND m.ano_letivo=al.ano::text
WHERE al.ativo=true
GROUP BY m.escola_id,2;

-- Preserve original visible-school rows, including schools with no active
-- year; avoid grouping every year and every school for a scoped dashboard.
CREATE OR REPLACE VIEW public.vw_admin_dashboard_counts
WITH (security_invoker=true) AS
SELECT e.id AS escola_id,
  (SELECT count(DISTINCT m.aluno_id) FROM public.matriculas m JOIN public.turmas t ON t.id=m.turma_id
   WHERE m.escola_id=e.id AND t.ano_letivo=al.ano AND m.status IN ('ativa','ativo','active'))::integer AS alunos_ativos,
  (SELECT count(*) FROM public.turmas t WHERE t.escola_id=e.id AND t.ano_letivo=al.ano)::integer AS turmas_total,
  (SELECT count(*) FROM public.escola_users eu WHERE eu.escola_id=e.id AND eu.papel='professor')::integer AS professores_total,
  (SELECT count(n.id) FROM public.notas n JOIN public.matriculas m ON m.id=n.matricula_id
   JOIN public.turmas t ON t.id=m.turma_id WHERE m.escola_id=e.id AND t.ano_letivo=al.ano)::integer AS avaliacoes_total
FROM public.escolas e
LEFT JOIN public.anos_letivos al ON al.escola_id=e.id AND al.ativo=true;

COMMIT;
