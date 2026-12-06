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
  v_published uuid;
  v_old_choices jsonb;
  v_locked_curso uuid;
  v_locked_classe uuid;
  v_locked_ano uuid;
  v_locked_ano_number integer;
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
      OR e.value IS NULL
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
  SELECT t.curso_id,t.classe_id,t.ano_letivo_id,t.opcoes_curriculares_turma,t.ano_letivo
    INTO v_locked_curso,v_locked_classe,v_locked_ano,v_old_choices,v_locked_ano_number
  FROM public.turmas t
    WHERE t.id = p_turma_id AND t.escola_id = p_escola_id FOR UPDATE;
  IF NOT FOUND OR (v_locked_curso,v_locked_classe,v_locked_ano)
      IS DISTINCT FROM (v_curso,v_classe,v_ano)
  THEN RAISE EXCEPTION 'CURRICULO_CHANGED' USING ERRCODE='40001'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.turmas t WHERE t.id=p_turma_id AND t.escola_id=p_escola_id AND t.status_validacao='ativo' AND t.status_fecho='ABERTO')
  THEN RAISE EXCEPTION 'CURRICULAR_TURMA_NOT_OPERATIONAL' USING ERRCODE='23514'; END IF;
  -- The definer RPC must preserve the existing polo boundary as well as tenant and role.
  IF NOT coalesce(cc_security.allowed_turma(p_escola_id,p_turma_id,v_locked_ano_number),false)
  THEN RAISE EXCEPTION 'CURRICULO_FORBIDDEN' USING ERRCODE='42501'; END IF;
  PERFORM 1 FROM public.anos_letivos y
    WHERE y.escola_id=p_escola_id AND y.id=v_ano AND y.ativo FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'CURRICULO_YEAR_NOT_ACTIVE' USING ERRCODE='23514'; END IF;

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

  -- Never persist a choice that disagrees with an existing materialised offering.
  -- A separate evidence-aware regularisation must resolve legacy conflicts.
  -- The same course lock protects publication; the turma lock protects enrolment.
  PERFORM 1 FROM public.turma_disciplinas td
    WHERE td.escola_id=p_escola_id AND td.turma_id=p_turma_id ORDER BY td.id FOR SHARE;
  -- Inspect the current published groups too: a draft must not overwrite an
  -- existing live choice with an incompatible group definition.
  SELECT cc.id INTO v_published FROM public.curso_curriculos cc
    WHERE cc.escola_id=p_escola_id AND cc.curso_id=v_curso
      AND cc.ano_letivo_id=v_ano AND (cc.classe_id IS NULL OR cc.classe_id=v_classe)
      AND cc.status='published' ORDER BY cc.version DESC,cc.id LIMIT 1;
  IF v_published IS NOT NULL AND v_published IS DISTINCT FROM v_cc
    AND EXISTS (
      SELECT 1 FROM public.curso_matriz cm
      WHERE cm.escola_id=p_escola_id AND cm.curso_id=v_curso AND cm.classe_id=v_classe
        AND cm.curso_curriculo_id=v_published AND cm.ativo IS TRUE AND cm.grupo_opcao_turma IS NOT NULL
        AND (v_old_choices->>cm.grupo_opcao_turma) IS DISTINCT FROM (p_choices->>cm.grupo_opcao_turma)
    )
  THEN RAISE EXCEPTION 'CURRICULAR_COHORT_OFFERING_REVIEW_REQUIRED' USING ERRCODE='23514'; END IF;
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

  IF v_review THEN
    RAISE EXCEPTION 'CURRICULAR_COHORT_OFFERING_REVIEW_REQUIRED' USING ERRCODE='23514';
  END IF;

  UPDATE public.turmas SET opcoes_curriculares_turma = p_choices
  WHERE id = p_turma_id AND escola_id = p_escola_id
    AND opcoes_curriculares_turma IS DISTINCT FROM p_choices;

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
-- Keep the existing table grants for unrelated legitimate turma edits.
-- INVOKER is essential: only a trusted database owner executing the canonical
-- SECURITY DEFINER writer can change the stored choice. No user-settable GUC.
CREATE FUNCTION internal.guard_turma_cohort_choice_write_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $guard$
DECLARE v_writer_owner name;
BEGIN
  IF NEW.opcoes_curriculares_turma IS NOT DISTINCT FROM OLD.opcoes_curriculares_turma
  THEN RETURN NEW; END IF;
  SELECT pg_get_userbyid(p.proowner) INTO v_writer_owner
    FROM pg_catalog.pg_proc p
    WHERE p.oid=pg_catalog.to_regprocedure('public.curriculo_set_turma_cohort_choice(uuid,uuid,uuid,jsonb)')
      AND p.prosecdef;
  IF v_writer_owner IS NULL OR current_user IS DISTINCT FROM v_writer_owner
  THEN RAISE EXCEPTION 'CURRICULAR_COHORT_USE_CANONICAL_WRITER' USING ERRCODE='42501'; END IF;
  RETURN NEW;
END;
$guard$;
REVOKE ALL ON FUNCTION internal.guard_turma_cohort_choice_write_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER trg_zz_guard_turma_cohort_choice_write_v1
  BEFORE UPDATE ON public.turmas FOR EACH ROW
  WHEN (OLD.opcoes_curriculares_turma IS DISTINCT FROM NEW.opcoes_curriculares_turma)
  EXECUTE FUNCTION internal.guard_turma_cohort_choice_write_v1();
COMMIT;
