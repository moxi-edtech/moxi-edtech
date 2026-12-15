-- Uninstalled candidate from feat/assist-domain-intelligence, narrowed to the
-- exact price rule. Depends on the guarded canonical tuition row projection.
-- No second classifier, no writer, no import ledger, no timestamp-as-version.
DO $guard$
BEGIN
  IF to_regprocedure('klasse_private.school_tuition_readiness_rows(uuid,integer)') IS NULL THEN
    RAISE EXCEPTION 'DOMAIN_IMPACT_SOURCE_MISSING';
  END IF;
END $guard$;

CREATE FUNCTION public.get_school_price_rule_impact(
  p_escola_id uuid, p_session_id uuid, p_rule_id uuid, p_expected_updated_at timestamptz
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $fn$
DECLARE
  y integer;
  result jsonb;
BEGIN
  -- Same live tenant and pedagogical fences as the canonical reader, narrowed
  -- to the existing price-writer roles. No service-role or anon entry point.
  IF p_escola_id IS NULL OR p_session_id IS NULL OR p_rule_id IS NULL OR auth.uid() IS NULL
    OR NOT coalesce(public.klasse_auth_session_live(),false)
    OR p_escola_id IS DISTINCT FROM public.current_tenant_escola_id()
    OR NOT coalesce(public.user_has_role_in_school(p_escola_id,ARRAY['admin','admin_escola','staff_admin','admin_financeiro','financeiro']),false)
    OR coalesce(klasse_private.pedagogical_domain_restricted(p_escola_id),false)
  THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;

  SELECT a.ano INTO y FROM public.anos_letivos a
    WHERE a.escola_id=p_escola_id AND a.id=p_session_id AND a.ativo IS TRUE;
  IF y IS NULL OR (SELECT count(*) FROM public.anos_letivos a WHERE a.escola_id=p_escola_id AND a.ano=y)<>1
  THEN RAISE EXCEPTION 'ACADEMIC_YEAR_UNAVAILABLE' USING ERRCODE='22023'; END IF;

  IF NOT EXISTS (SELECT 1 FROM public.financeiro_tabelas f
      WHERE f.id=p_rule_id AND f.escola_id=p_escola_id AND f.ano_letivo=y
        AND (f.session_id IS NULL OR f.session_id=p_session_id)
        AND f.updated_at IS NOT DISTINCT FROM p_expected_updated_at)
  THEN RAISE EXCEPTION 'STALE_PRICE_RULE' USING ERRCODE='40001'; END IF;

  -- The canonical resolver is annual. Fail closed if the year contains
  -- contradictory explicit session links; legacy NULL links are accepted
  -- only because the annual session has already been proven unique.
  IF EXISTS (SELECT 1 FROM public.turmas t WHERE t.escola_id=p_escola_id AND t.ano_letivo=y
      AND ((t.session_id IS NOT NULL AND t.session_id<>p_session_id)
        OR (t.ano_letivo_id IS NOT NULL AND t.ano_letivo_id<>p_session_id)))
    OR EXISTS (SELECT 1 FROM public.matriculas m WHERE m.escola_id=p_escola_id AND m.ano_letivo=y AND m.ativo IS TRUE
      AND m.session_id IS NOT NULL AND m.session_id<>p_session_id)
  THEN RAISE EXCEPTION 'ACADEMIC_SCOPE_INCONSISTENT' USING ERRCODE='22023'; END IF;

  WITH covered AS MATERIALIZED (
    SELECT DISTINCT r.offer_course,r.offer_class
    FROM klasse_private.school_tuition_readiness_rows(p_escola_id,y) r
    WHERE r.id=p_rule_id
  ), population AS (
    SELECT count(*) AS active_enrollments
    FROM public.matriculas m
    JOIN public.turmas t ON t.id=m.turma_id AND t.escola_id=m.escola_id AND t.ano_letivo=y
    WHERE m.escola_id=p_escola_id AND m.ano_letivo=y AND m.ativo IS TRUE
      AND EXISTS (SELECT 1 FROM covered c WHERE c.offer_course IS NOT DISTINCT FROM t.curso_id
        AND c.offer_class IS NOT DISTINCT FROM t.classe_id)
  )
  SELECT jsonb_build_object(
    'ok',true,'escola_id',p_escola_id,'session_id',p_session_id,'ano_letivo',y,'rule_id',p_rule_id,
    'covered_pairs',(SELECT count(*) FROM covered),
    'covered_classes',(SELECT count(DISTINCT offer_class) FROM covered),
    'active_enrollments',population.active_enrollments
  ) INTO result FROM population
  WHERE EXISTS (SELECT 1 FROM covered) AND NOT EXISTS (SELECT 1 FROM covered WHERE offer_class IS NULL);
  IF result IS NULL THEN RAISE EXCEPTION 'PRICE_RULE_SCOPE_UNAVAILABLE' USING ERRCODE='40001'; END IF;
  RETURN result;
END
$fn$;
REVOKE ALL ON FUNCTION public.get_school_price_rule_impact(uuid,uuid,uuid,timestamptz) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.get_school_price_rule_impact(uuid,uuid,uuid,timestamptz) TO authenticated;
