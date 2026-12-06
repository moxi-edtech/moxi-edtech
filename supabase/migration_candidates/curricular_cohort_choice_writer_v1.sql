-- Candidate only. Apply after curricular_cohort_resolution_v1.sql.
-- Writes only turmas.opcoes_curriculares_turma; never materialises offerings.
BEGIN;

CREATE OR REPLACE FUNCTION public.curriculo_set_turma_cohort_choice(
  p_escola_id uuid,
  p_turma_id uuid,
  p_expected_curriculo_id uuid,
  p_choices jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $choice$
DECLARE
  v_actor uuid := (SELECT auth.uid());
  v_ano uuid;
  v_curso uuid;
  v_classe uuid;
  v_cc uuid;
  v_groups integer;
  v_keys integer;
  v_review boolean := false;
BEGIN
  IF v_actor IS NULL OR p_escola_id IS NULL OR p_turma_id IS NULL
    OR public.current_tenant_escola_id() IS DISTINCT FROM p_escola_id
    OR NOT COALESCE(public.user_has_role_in_school(p_escola_id,
      ARRAY['admin_escola','admin','admin_financeiro','admin_secretaria','diretor','super_admin','global_admin']),false)
  THEN RAISE EXCEPTION 'CURRICULO_FORBIDDEN' USING ERRCODE='42501'; END IF;

  IF p_choices IS NULL OR jsonb_typeof(p_choices) <> 'object' THEN
    RAISE EXCEPTION 'CURRICULAR_COHORT_CHOICE_REQUIRED_OR_INVALID' USING ERRCODE='23514'; END IF;
  SELECT count(*) INTO v_keys FROM jsonb_object_keys(p_choices);
  IF v_keys > 64 OR EXISTS (
    SELECT 1 FROM jsonb_each_text(p_choices) e
    WHERE e.key !~ '^[a-z][a-z0-9_-]{0,63}$'
      OR e.value !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  ) THEN RAISE EXCEPTION 'CURRICULAR_COHORT_CHOICE_REQUIRED_OR_INVALID' USING ERRCODE='23514'; END IF;

  SELECT t.curso_id, t.classe_id, t.ano_letivo_id INTO v_curso, v_classe, v_ano
  FROM public.turmas t WHERE t.id = p_turma_id AND t.escola_id = p_escola_id;
  IF NOT FOUND OR v_curso IS NULL OR v_classe IS NULL OR v_ano IS NULL THEN
    RAISE EXCEPTION 'CURRICULAR_COHORT_CONTEXT_INVALID' USING ERRCODE='23514'; END IF;

  IF NOT EXISTS (SELECT 1 FROM public.anos_letivos y
    WHERE y.escola_id = p_escola_id AND y.id = v_ano AND y.ativo)
  THEN RAISE EXCEPTION 'CURRICULO_YEAR_NOT_ACTIVE' USING ERRCODE='23514'; END IF;

  -- Same order as publication/sync: advisory lock first, then the turma row.
  PERFORM pg_advisory_xact_lock(hashtextextended(p_escola_id::text||':'||v_curso::text||':'||v_ano::text,0));
  PERFORM 1 FROM public.turmas t
    WHERE t.id = p_turma_id AND t.escola_id = p_escola_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'CURRICULAR_COHORT_CONTEXT_INVALID' USING ERRCODE='23514'; END IF;

  IF (SELECT count(*) FROM public.curso_curriculos cc
      WHERE cc.escola_id = p_escola_id AND cc.curso_id = v_curso AND cc.classe_id = v_classe
        AND cc.ano_letivo_id = v_ano AND cc.status = 'draft') > 1
  THEN RAISE EXCEPTION 'CURRICULO_RASCUNHOS_AMBIGUOS' USING ERRCODE='23514'; END IF;

  SELECT cc.id INTO v_cc FROM public.curso_curriculos cc
  WHERE cc.escola_id = p_escola_id AND cc.curso_id = v_curso AND cc.classe_id = v_classe
    AND cc.ano_letivo_id = v_ano AND cc.status IN ('draft','published')
  ORDER BY (cc.status = 'draft') DESC, cc.version DESC, cc.id LIMIT 1;
  IF v_cc IS NULL THEN
    RAISE EXCEPTION 'CURRICULAR_COHORT_CONTEXT_INVALID' USING ERRCODE='23514'; END IF;
  IF p_expected_curriculo_id IS NOT NULL AND p_expected_curriculo_id IS DISTINCT FROM v_cc
  THEN RAISE EXCEPTION 'CURRICULO_CHANGED' USING ERRCODE='40001'; END IF;

  SELECT count(DISTINCT cm.grupo_opcao_turma) INTO v_groups
  FROM public.curso_matriz cm
  WHERE cm.escola_id = p_escola_id AND cm.curso_id = v_curso AND cm.classe_id = v_classe
    AND cm.curso_curriculo_id = v_cc AND cm.ativo IS TRUE AND cm.grupo_opcao_turma IS NOT NULL;
  IF v_groups <> v_keys THEN
    RAISE EXCEPTION 'CURRICULAR_COHORT_CHOICE_REQUIRED_OR_INVALID' USING ERRCODE='23514'; END IF;

  -- Every key must choose an active matrix row that belongs to that exact group.
  IF (SELECT count(*) FROM jsonb_each_text(p_choices) e
      JOIN public.curso_matriz cm
        ON cm.escola_id = p_escola_id AND cm.curso_id = v_curso AND cm.classe_id = v_classe
       AND cm.curso_curriculo_id = v_cc AND cm.ativo IS TRUE
       AND cm.grupo_opcao_turma = e.key AND cm.disciplina_id = e.value::uuid) <> v_keys THEN
    RAISE EXCEPTION 'CURRICULAR_COHORT_CHOICE_REQUIRED_OR_INVALID' USING ERRCODE='23514'; END IF;

  -- Intent only: flag a materialised offering of a different alternative for review.
  SELECT EXISTS (
    SELECT 1
    FROM public.turma_disciplinas td
    JOIN public.curso_matriz offered
      ON offered.id = td.curso_matriz_id AND offered.escola_id = td.escola_id
    JOIN public.curso_matriz current
      ON current.escola_id = p_escola_id AND current.curso_id = v_curso AND current.classe_id = v_classe
     AND current.curso_curriculo_id = v_cc AND current.ativo IS TRUE
     AND current.grupo_opcao_turma IS NOT NULL
     AND current.disciplina_id = offered.disciplina_id
    WHERE td.escola_id = p_escola_id AND td.turma_id = p_turma_id
      AND current.disciplina_id::text IS DISTINCT FROM p_choices->>current.grupo_opcao_turma
  ) INTO v_review;

  UPDATE public.turmas SET opcoes_curriculares_turma = p_choices
  WHERE id = p_turma_id AND escola_id = p_escola_id;

  RETURN jsonb_build_object(
    'ok', true,
    'turma_id', p_turma_id,
    'curriculum_id', v_cc,
    'requires_review', v_review
  );
END;
$choice$;
REVOKE ALL ON FUNCTION public.curriculo_set_turma_cohort_choice(uuid,uuid,uuid,jsonb) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.curriculo_set_turma_cohort_choice(uuid,uuid,uuid,jsonb) TO authenticated;
COMMIT;
