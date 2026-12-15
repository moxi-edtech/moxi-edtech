-- Incremental migration. Source-hash guards mandatory. Do not rewrite the core from #694.
-- Extends klasse_private.school_tuition_readiness_rows and public.get_school_tuition_readiness.

DO $guard$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'klasse_private.school_tuition_readiness_rows(uuid,integer)'::regprocedure) IS NULL
  THEN RAISE EXCEPTION 'DOMAIN_INTELLIGENCE_SOURCE_MISSING: school_tuition_readiness_rows not installed'; END IF;
END $guard$;

-- Impacto factual: classes, cursos e matrículas efectivamente abrangidos.
-- Distinção própria vs herdada vs catálogo. Zero estimativa.
CREATE OR REPLACE FUNCTION klasse_private.school_domain_impact_rows(
  p_escola_id uuid,
  p_ano_letivo integer
)
RETURNS TABLE (
  offer_course uuid,
  offer_class uuid,
  rule_source text,          -- 'own' | 'inherited' | 'catalog' | 'missing'
  rule_id uuid,
  valor_mensalidade numeric,
  valor_matricula numeric,
  valor_confirmacao numeric,
  dia_vencimento integer,
  matriculas_activas bigint, -- factual, never estimated
  missing_type text
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path TO ''
AS $fn$
  WITH readiness AS (
    SELECT * FROM klasse_private.school_tuition_readiness_rows(p_escola_id, p_ano_letivo)
  ),
  matriculas AS (
    SELECT t.curso_id, t.classe_id, count(*) FILTER (WHERE m.estado = 'activa') AS activas
    FROM public.turmas t
    JOIN public.matriculas m ON m.turma_id = t.id AND m.escola_id = p_escola_id
    WHERE t.escola_id = p_escola_id AND t.ano_letivo = p_ano_letivo
    GROUP BY t.curso_id, t.classe_id
  )
  SELECT
    r.offer_course,
    r.offer_class,
    CASE
      WHEN r.id IS NULL THEN 'missing'
      WHEN r.curso_id IS NOT NULL AND r.classe_id IS NOT NULL THEN 'own'
      WHEN r.curso_id IS NOT NULL THEN 'inherited'
      ELSE 'catalog'
    END AS rule_source,
    r.id AS rule_id,
    r.valor_mensalidade,
    r.valor_matricula,
    r.valor_confirmacao,
    r.dia_vencimento,
    coalesce(m.activas, 0) AS matriculas_activas,
    r.reason AS missing_type
  FROM readiness r
  LEFT JOIN matriculas m ON m.curso_id = r.offer_course AND m.classe_id = r.offer_class;
$fn$;

REVOKE ALL ON FUNCTION klasse_private.school_domain_impact_rows(uuid, integer)
  FROM PUBLIC, anon, authenticated, service_role;

-- Public intelligence API. Exact same tenant/session/role fence as get_school_tuition_readiness.
CREATE OR REPLACE FUNCTION public.get_school_domain_intelligence(
  p_escola_id uuid,
  p_ano_letivo integer DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $fn$
DECLARE
  y integer;
  result jsonb;
BEGIN
  IF p_escola_id IS NULL OR auth.uid() IS NULL
    OR NOT coalesce(public.klasse_auth_session_live(), false)
    OR p_escola_id IS DISTINCT FROM public.current_tenant_escola_id()
    OR NOT coalesce(public.user_has_role_in_school(
         p_escola_id,
         ARRAY['admin','admin_escola','staff_admin','admin_financeiro','financeiro','secretaria','diretor']
       ), false)
    OR coalesce(klasse_private.pedagogical_domain_restricted(p_escola_id), false)
  THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  SELECT a.ano INTO y
  FROM public.anos_letivos a
  WHERE a.escola_id = p_escola_id
    AND ((p_ano_letivo IS NULL AND a.ativo) OR a.ano = p_ano_letivo)
  ORDER BY a.ano DESC
  LIMIT 1;

  IF y IS NULL THEN
    RAISE EXCEPTION 'ACADEMIC_YEAR_NOT_FOUND' USING ERRCODE = '22023';
  END IF;

  SELECT jsonb_build_object(
    'ok', true,
    'escola_id', p_escola_id,
    'ano_letivo', y,
    'snapshot_version', now(),
    'impact', jsonb_build_object(
      'ofertas_totais', count(*),
      'ofertas_com_regra_propria', count(*) FILTER (WHERE rule_source = 'own'),
      'ofertas_herdadas', count(*) FILTER (WHERE rule_source = 'inherited'),
      'ofertas_catalogo', count(*) FILTER (WHERE rule_source = 'catalog'),
      'ofertas_sem_configuracao', count(*) FILTER (WHERE rule_source = 'missing'),
      'matriculas_activas_abrangidas', coalesce(sum(matriculas_activas), 0),
      'pendencias_preco', count(*) FILTER (WHERE missing_type IS NOT NULL)
    ),
    'items', coalesce(jsonb_agg(
      jsonb_build_object(
        'curso_id', offer_course,
        'classe_id', offer_class,
        'rule_source', rule_source,
        'rule_id', rule_id,
        'matriculas_activas', matriculas_activas,
        'missing_type', missing_type
      ) ORDER BY offer_course, offer_class
    ) FILTER (WHERE true), '[]'::jsonb)
  )
  INTO result
  FROM klasse_private.school_domain_impact_rows(p_escola_id, y);

  RETURN result;
END;
$fn$;

REVOKE ALL ON FUNCTION public.get_school_domain_intelligence(uuid, integer)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_school_domain_intelligence(uuid, integer) TO authenticated;
