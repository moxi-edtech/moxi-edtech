-- Forward-only: guard the existing financial SECURITY DEFINER aggregate.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $preflight$ BEGIN
 IF (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.get_propinas_por_turma(integer)')) IS DISTINCT FROM 'ea41518df2e8cc806629aebdb5e0901d'
 OR to_regprocedure('klasse_private.pedagogical_domain_restricted(uuid)') IS NULL
 THEN RAISE EXCEPTION 'TUITION_REPORT_BASELINE_CHANGED'; END IF;
END $preflight$;
CREATE OR REPLACE FUNCTION "public"."get_propinas_por_turma"("p_ano_letivo" integer) RETURNS TABLE("escola_id" "uuid", "ano_letivo" integer, "turma_id" "uuid", "turma_nome" "text", "classe_label" "text", "turno" "text", "qtd_mensalidades" bigint, "qtd_em_atraso" bigint, "total_previsto" numeric, "total_pago" numeric, "total_em_atraso" numeric, "inadimplencia_pct" numeric)
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
DECLARE v_school uuid := public.current_tenant_escola_id();
BEGIN
    -- This legacy aggregate bypasses table RLS; tenant membership alone is insufficient.
    IF v_school IS NULL THEN RAISE EXCEPTION 'TUITION_REPORT_FORBIDDEN' USING ERRCODE='42501'; END IF;
    IF current_setting('role',true) IS DISTINCT FROM 'service_role' AND (
        auth.uid() IS NULL OR public.klasse_auth_session_live() IS DISTINCT FROM true
        OR NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.user_id=auth.uid() AND p.deleted_at IS NULL)
        OR NOT (
            EXISTS (SELECT 1 FROM public.profiles p WHERE p.user_id=auth.uid() AND p.deleted_at IS NULL AND p.role::text IN ('super_admin','global_admin'))
            OR EXISTS (SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=v_school AND eu.user_id=auth.uid()
               AND eu.tenant_type='k12' AND eu.papel IN ('financeiro','secretaria_financeiro','admin_financeiro','secretaria','admin_secretaria','admin_secretario','admin','admin_escola','staff_admin','diretor'))
        )
    ) THEN RAISE EXCEPTION 'TUITION_REPORT_FORBIDDEN' USING ERRCODE='42501'; END IF;
    IF current_setting('role',true) IS DISTINCT FROM 'service_role' AND klasse_private.pedagogical_domain_restricted(v_school)
    THEN RAISE EXCEPTION 'TUITION_REPORT_FORBIDDEN' USING ERRCODE='42501'; END IF;
    RETURN QUERY
    SELECT
        l.escola_id,
        l.ano_referencia AS ano_letivo,
        t.id AS turma_id,
        t.nome AS turma_nome,
        c.nome AS classe_label,
        t.turno,
        count(l.id) AS qtd_mensalidades,
        count(l.id) FILTER (WHERE l.status IN ('atrasado', 'vencido')) AS qtd_em_atraso,
        COALESCE(sum(l.valor), 0) AS total_previsto,
        COALESCE(sum(l.valor_pago), 0) AS total_pago,
        COALESCE(sum(l.valor - l.valor_pago), 0) AS total_em_atraso,
        CASE
            WHEN count(l.id) > 0 THEN
                ROUND(
                    (count(l.id) FILTER (WHERE l.status IN ('atrasado', 'vencido')) * 100.0 / count(l.id))
                , 2)
            ELSE 0
        END AS inadimplencia_pct
    FROM
        public.financeiro_lancamentos l
    LEFT JOIN
        public.matriculas m ON l.matricula_id = m.id AND m.escola_id = l.escola_id
    LEFT JOIN
        public.turmas t ON m.turma_id = t.id AND t.escola_id = l.escola_id
    LEFT JOIN
        public.classes c ON t.classe_id = c.id AND c.escola_id = l.escola_id
    WHERE
        l.escola_id = v_school
        AND l.ano_referencia = p_ano_letivo
        AND l.categoria = 'mensalidade'
        AND t.id IS NOT NULL
    GROUP BY
        l.escola_id,
        l.ano_referencia,
        t.id,
        c.id;
END;
$$;
REVOKE ALL ON FUNCTION public.get_propinas_por_turma(integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.get_propinas_por_turma(integer) TO authenticated,service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
