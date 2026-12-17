-- Candidate only; coordinate with academic-year integrity branch before promotion.
BEGIN;
CREATE OR REPLACE FUNCTION public.prepare_curricula_for_academic_year(p_escola_id uuid, p_from_session_id uuid, p_to_session_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_actor_id uuid := auth.uid();
  v_source record;
  v_target_id uuid;
  v_next_version integer;
  v_count integer := 0;
  v_rows integer;
  v_lock record;
BEGIN
  IF v_actor_id IS NULL OR p_escola_id IS NULL OR public.current_tenant_escola_id() IS DISTINCT FROM p_escola_id THEN
    RAISE EXCEPTION 'AUTH: escola_id invalido';
  END IF;
  IF NOT coalesce(public.user_has_role_in_school(p_escola_id, ARRAY['admin','admin_escola','staff_admin','admin_financeiro','admin_secretaria','diretor']),false) THEN
    RAISE EXCEPTION 'AUTH: permissao negada';
  END IF;

  IF p_from_session_id IS NULL OR p_to_session_id IS NULL OR p_from_session_id=p_to_session_id
     OR (SELECT count(*) FROM public.anos_letivos y WHERE y.escola_id=p_escola_id AND y.id IN (p_from_session_id,p_to_session_id))<>2
  THEN RAISE EXCEPTION 'CURRICULUM_ROLLOVER_YEAR_INVALID' USING ERRCODE='23514'; END IF;
  -- Acquire the same course/year locks, in stable order, before copying.
  FOR v_lock IN SELECT DISTINCT cc.curso_id,y.id AS year_id FROM public.curso_curriculos cc
    CROSS JOIN (VALUES(p_from_session_id),(p_to_session_id)) y(id)
    WHERE cc.escola_id=p_escola_id AND cc.ano_letivo_id=p_from_session_id AND cc.status='published'
    ORDER BY cc.curso_id,y.id
  LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended(p_escola_id::text||':'||v_lock.curso_id::text||':'||v_lock.year_id::text,0));
  END LOOP;
  FOR v_source IN
    SELECT cc.* FROM public.curso_curriculos cc
    WHERE cc.escola_id = p_escola_id AND cc.ano_letivo_id = p_from_session_id AND cc.status = 'published'
    ORDER BY cc.curso_id,cc.classe_id,cc.id
  LOOP
    SELECT cc.id INTO v_target_id
    FROM public.curso_curriculos cc
    WHERE cc.escola_id = p_escola_id
      AND cc.curso_id = v_source.curso_id
      AND cc.ano_letivo_id = p_to_session_id
      AND cc.classe_id IS NOT DISTINCT FROM v_source.classe_id
    ORDER BY (cc.status = 'published') DESC, cc.created_at DESC
    LIMIT 1;

    IF v_target_id IS NULL THEN
      SELECT COALESCE(MAX(cc.version), 0) + 1 INTO v_next_version
      FROM public.curso_curriculos cc
      WHERE cc.escola_id = p_escola_id
        AND cc.curso_id = v_source.curso_id
        AND cc.ano_letivo_id = p_to_session_id
        AND cc.classe_id IS NOT DISTINCT FROM v_source.classe_id;

      INSERT INTO public.curso_curriculos (escola_id, curso_id, ano_letivo_id, version, status, classe_id, created_by)
      VALUES (p_escola_id, v_source.curso_id, p_to_session_id, v_next_version, 'published', v_source.classe_id, v_actor_id)
      RETURNING id INTO v_target_id;
      v_count := v_count + 1;
    ELSE
      -- Never re-publish a customized destination draft or fill it from old defaults.
      IF NOT EXISTS(SELECT 1 FROM public.curso_curriculos cc WHERE cc.id=v_target_id AND cc.status='published')
      THEN RAISE EXCEPTION 'CURRICULUM_ROLLOVER_DESTINATION_REVIEW_REQUIRED' USING ERRCODE='23514'; END IF;
      CONTINUE;
    END IF;

    INSERT INTO public.curso_matriz(escola_id,curso_id,classe_id,disciplina_id,curso_curriculo_id,
    carga_horaria,obrigatoria,ordem,ativo,carga_horaria_semanal,classificacao,periodos_ativos,
    entra_no_horario,avaliacao_mode,avaliacao_modelo_id,avaliacao_disciplina_id,status_completude,
    status_horario,status_avaliacao,conta_para_media_med,preset_subject_id,modelo_excecao_id,grupo_opcao_turma)
  SELECT cm.escola_id,cm.curso_id,cm.classe_id,cm.disciplina_id,v_target_id,
    cm.carga_horaria,cm.obrigatoria,cm.ordem,cm.ativo,cm.carga_horaria_semanal,cm.classificacao,cm.periodos_ativos,
    cm.entra_no_horario,cm.avaliacao_mode,cm.avaliacao_modelo_id,cm.avaliacao_disciplina_id,cm.status_completude,
    cm.status_horario,cm.status_avaliacao,cm.conta_para_media_med,cm.preset_subject_id,cm.modelo_excecao_id,cm.grupo_opcao_turma
  FROM public.curso_matriz cm WHERE cm.escola_id=p_escola_id AND cm.curso_id=v_source.curso_id
    AND cm.curso_curriculo_id=v_source.id;
    GET DIAGNOSTICS v_rows=ROW_COUNT;
    IF v_rows=0 THEN RAISE EXCEPTION 'CURRICULUM_ROLLOVER_SOURCE_EMPTY'; END IF;
  END LOOP;

  RETURN v_count;
END;
$function$;
COMMIT;
