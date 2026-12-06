-- Apply after curricular_cohort_resolution_v1. No new curriculum writer:
-- the existing AFTER INSERT hydration materializes the published offerings.
BEGIN;
CREATE FUNCTION public.duplicar_turmas_selectivas_v1(
  p_escola_id uuid, p_ano_letivo_id uuid, p_turmas jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path=''
AS $dup$
DECLARE
  source public.turmas%ROWTYPE;
  item jsonb;
  target_id uuid;
  expected uuid[];
  actual uuid[];
  source_actual uuid[];
  source_count integer;
  custom_count integer;
  copied_count integer;
  results jsonb:='[]'::jsonb;
  course_id uuid;
  year_number integer;
  target_name text;
  target_code text;
  target_letter text;
BEGIN
  IF auth.uid() IS NULL OR p_escola_id IS NULL OR
     public.current_tenant_escola_id() IS DISTINCT FROM p_escola_id OR
     NOT coalesce(public.user_has_role_in_school(p_escola_id,ARRAY['admin_escola','secretaria','admin']),false)
  THEN RAISE EXCEPTION 'Sem permissão.' USING ERRCODE='42501'; END IF;
  IF jsonb_typeof(p_turmas) IS DISTINCT FROM 'array' OR p_turmas IS NULL THEN
    RAISE EXCEPTION 'Seleccione as turmas.' USING ERRCODE='22023'; END IF;
  IF jsonb_array_length(p_turmas) NOT BETWEEN 1 AND 26 THEN
    RAISE EXCEPTION 'Seleccione entre 1 e 26 turmas.' USING ERRCODE='22023'; END IF;
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_turmas) e
    WHERE jsonb_typeof(e) IS DISTINCT FROM 'object' OR
    coalesce(e->>'origem_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' OR
    length(btrim(coalesce(e->>'nome',''))) NOT BETWEEN 1 AND 120 OR
    length(btrim(coalesce(e->>'codigo',''))) NOT BETWEEN 1 AND 80 OR
    coalesce(e->>'letra','') !~ '^[A-Z]{1,3}$')
  THEN RAISE EXCEPTION 'Informe nome, código e designação válidos.' USING ERRCODE='22023'; END IF;
  IF (SELECT count(DISTINCT (e->>'origem_id')::uuid) FROM jsonb_array_elements(p_turmas) e)<>jsonb_array_length(p_turmas)
  THEN RAISE EXCEPTION 'Seleccione cada turma apenas uma vez.' USING ERRCODE='22023'; END IF;
  SELECT ano INTO year_number FROM public.anos_letivos
    WHERE id=p_ano_letivo_id AND escola_id=p_escola_id AND ativo FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Seleccione um ano lectivo activo.' USING ERRCODE='23514'; END IF;
  -- Same course/year locks as publication, ordered across courses.
  FOR course_id IN SELECT DISTINCT t.curso_id FROM public.turmas t
    JOIN jsonb_array_elements(p_turmas) e ON t.id=(e->>'origem_id')::uuid
    WHERE t.escola_id=p_escola_id AND t.ano_letivo_id=p_ano_letivo_id
    ORDER BY t.curso_id
  LOOP
    IF course_id IS NULL THEN RAISE EXCEPTION 'Turma sem curso.' USING ERRCODE='23514'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended(p_escola_id::text||':'||course_id::text||':'||p_ano_letivo_id::text,0));
  END LOOP;
  IF NOT pg_try_advisory_xact_lock(hashtextextended('klasse:teacher-assign:'||p_escola_id::text,0))
  THEN RAISE EXCEPTION 'Tente novamente.' USING ERRCODE='40001'; END IF;
  FOR item IN SELECT e FROM jsonb_array_elements(p_turmas) e ORDER BY e->>'origem_id'
  LOOP
    SELECT * INTO source FROM public.turmas t WHERE t.id=(item->>'origem_id')::uuid
      AND t.escola_id=p_escola_id AND t.ano_letivo_id=p_ano_letivo_id
      AND t.session_id=p_ano_letivo_id AND t.ano_letivo=year_number
      AND t.status_validacao='ativo' FOR UPDATE;
    IF NOT FOUND OR source.curso_id IS NULL OR source.classe_id IS NULL OR
       source.turno IS NULL OR source.turno NOT IN ('M','T','N')
    THEN RAISE EXCEPTION 'Uma das turmas seleccionadas não está disponível.' USING ERRCODE='23514'; END IF;
    target_name:=btrim(item->>'nome'); target_code:=btrim(item->>'codigo'); target_letter:=item->>'letra';
    IF lower(target_name)=lower(btrim(source.nome)) OR lower(target_code)=lower(btrim(coalesce(source.turma_codigo,'')))
    THEN RAISE EXCEPTION 'Indique uma nova designação e um novo código.' USING ERRCODE='22023'; END IF;
    IF EXISTS(SELECT 1 FROM public.turmas t WHERE t.escola_id=p_escola_id AND t.ano_letivo_id=p_ano_letivo_id
      AND (lower(btrim(coalesce(t.turma_codigo,'')))=lower(target_code)
      OR (t.curso_id=source.curso_id AND t.classe_id=source.classe_id AND t.turno=source.turno AND lower(btrim(t.nome))=lower(target_name))))
    THEN RAISE EXCEPTION 'Já existe uma turma com esta designação ou código.' USING ERRCODE='23505'; END IF;
    PERFORM 1 FROM public.turma_disciplinas td
      WHERE td.escola_id=p_escola_id AND td.turma_id=source.id ORDER BY td.id FOR SHARE;
    IF EXISTS(SELECT 1 FROM public.turma_disciplinas td
      WHERE td.escola_id=p_escola_id AND td.turma_id=source.id AND td.personalizada_turma
        AND NOT internal.curricular_oferta_personalizada_valida_v1(p_escola_id,source.id,td.id))
    THEN RAISE EXCEPTION 'Reveja as disciplinas da turma original antes de duplicar.' USING ERRCODE='23514'; END IF;
    expected:=internal.curricular_cohort_matrix_ids_v1(p_escola_id,source.id,NULL);
    SELECT coalesce(array_agg(mapped.id ORDER BY mapped.id),'{}'::uuid[]) INTO source_actual
      FROM public.turma_disciplinas td
      LEFT JOIN public.curso_matriz oldm ON oldm.id=td.curso_matriz_id AND oldm.escola_id=td.escola_id
      LEFT JOIN LATERAL (
        SELECT newm.id FROM public.curso_matriz newm
        WHERE newm.id=ANY(expected) AND newm.escola_id=td.escola_id
          AND newm.disciplina_id=oldm.disciplina_id
          AND (newm.id=oldm.id OR (to_jsonb(oldm)-ARRAY['id','curso_curriculo_id','created_at','ordem'])
            IS NOT DISTINCT FROM (to_jsonb(newm)-ARRAY['id','curso_curriculo_id','created_at','ordem']))
      ) mapped ON true
      WHERE td.escola_id=p_escola_id AND td.turma_id=source.id AND NOT td.personalizada_turma;
    SELECT count(*) INTO source_count FROM public.turma_disciplinas td
      WHERE td.escola_id=p_escola_id AND td.turma_id=source.id AND NOT td.personalizada_turma;
    IF cardinality(expected)=0 OR source_count<>cardinality(expected) OR source_actual IS DISTINCT FROM expected THEN
      RAISE EXCEPTION 'Reveja as disciplinas da turma original antes de duplicar.' USING ERRCODE='23514'; END IF;
    INSERT INTO public.turmas(escola_id,curso_id,classe_id,ano_letivo,ano_letivo_id,session_id,
      nome,turma_codigo,letra,turno,capacidade_maxima,status_validacao,opcoes_curriculares_turma,
      is_classe_exame,regime_docencia,tempo_lectivo_minutos)
    VALUES(p_escola_id,source.curso_id,source.classe_id,year_number,p_ano_letivo_id,p_ano_letivo_id,
      target_name,target_code,target_letter,source.turno,source.capacidade_maxima,'ativo',source.opcoes_curriculares_turma,
      source.is_classe_exame,source.regime_docencia,source.tempo_lectivo_minutos)
    RETURNING id INTO target_id;
    SELECT coalesce(array_agg(curso_matriz_id ORDER BY curso_matriz_id),'{}'::uuid[]) INTO actual
      FROM public.turma_disciplinas WHERE escola_id=p_escola_id AND turma_id=target_id;
    IF actual IS DISTINCT FROM expected THEN
      RAISE EXCEPTION 'Não foi possível herdar todas as disciplinas.' USING ERRCODE='23514'; END IF;
    -- Copy only editable offering metadata, never teacher assignments,
    -- assessment identities, model IDs or frozen snapshots. The INSERT
    -- trigger resolves a fresh assessment contract from the published matrix.
    UPDATE public.turma_disciplinas b
       SET carga_horaria_semanal=coalesce(a.carga_horaria_semanal,b.carga_horaria_semanal),
           classificacao=coalesce(a.classificacao,b.classificacao),
           periodos_ativos=coalesce(a.periodos_ativos,b.periodos_ativos),
           entra_no_horario=coalesce(a.entra_no_horario,b.entra_no_horario),
           conta_para_media_med=coalesce(a.conta_para_media_med,b.conta_para_media_med)
      FROM public.turma_disciplinas a
      JOIN public.curso_matriz oldm ON oldm.id=a.curso_matriz_id AND oldm.escola_id=a.escola_id
      JOIN public.curso_matriz newm ON newm.escola_id=oldm.escola_id AND newm.disciplina_id=oldm.disciplina_id
        AND newm.id=ANY(expected)
        AND (newm.id=oldm.id OR (to_jsonb(oldm)-ARRAY['id','curso_curriculo_id','created_at','ordem'])
          IS NOT DISTINCT FROM (to_jsonb(newm)-ARRAY['id','curso_curriculo_id','created_at','ordem']))
     WHERE a.escola_id=p_escola_id AND b.escola_id=p_escola_id
       AND a.turma_id=source.id AND b.turma_id=target_id
       AND b.curso_matriz_id=newm.id;
    IF EXISTS(SELECT 1 FROM public.turma_disciplinas a
      JOIN public.curso_matriz oldm ON oldm.id=a.curso_matriz_id AND oldm.escola_id=a.escola_id
      JOIN public.curso_matriz newm ON newm.escola_id=oldm.escola_id AND newm.disciplina_id=oldm.disciplina_id
        AND newm.id=ANY(expected)
        AND (newm.id=oldm.id OR (to_jsonb(oldm)-ARRAY['id','curso_curriculo_id','created_at','ordem'])
          IS NOT DISTINCT FROM (to_jsonb(newm)-ARRAY['id','curso_curriculo_id','created_at','ordem']))
      JOIN public.turma_disciplinas b ON b.escola_id=a.escola_id AND b.curso_matriz_id=newm.id AND b.turma_id=target_id
      WHERE a.escola_id=p_escola_id AND a.turma_id=source.id
      AND (coalesce(a.carga_horaria_semanal,b.carga_horaria_semanal),coalesce(a.classificacao,b.classificacao),
           coalesce(a.periodos_ativos,b.periodos_ativos),coalesce(a.entra_no_horario,b.entra_no_horario),
           coalesce(a.conta_para_media_med,b.conta_para_media_med))
      IS DISTINCT FROM
          (b.carga_horaria_semanal,b.classificacao,b.periodos_ativos,b.entra_no_horario,b.conta_para_media_med))
    THEN RAISE EXCEPTION 'Não foi possível preservar os ajustes da turma.' USING ERRCODE='23514'; END IF;
    SELECT count(*) INTO custom_count FROM public.turma_disciplinas td
      WHERE td.escola_id=p_escola_id AND td.turma_id=source.id AND td.personalizada_turma;
    INSERT INTO public.turma_disciplinas(escola_id,turma_id,curso_matriz_id,professor_id,
      carga_horaria_semanal,classificacao,periodos_ativos,entra_no_horario,conta_para_media_med,personalizada_turma)
    SELECT td.escola_id,target_id,td.curso_matriz_id,NULL,td.carga_horaria_semanal,td.classificacao,
      td.periodos_ativos,td.entra_no_horario,td.conta_para_media_med,true
      FROM public.turma_disciplinas td
      WHERE td.escola_id=p_escola_id AND td.turma_id=source.id AND td.personalizada_turma
        AND internal.curricular_oferta_personalizada_valida_v1(p_escola_id,source.id,td.id);
    GET DIAGNOSTICS copied_count=ROW_COUNT;
    IF copied_count<>custom_count OR EXISTS(SELECT 1 FROM public.turma_disciplinas td
      WHERE td.escola_id=p_escola_id AND td.turma_id=target_id AND td.personalizada_turma
        AND NOT internal.curricular_oferta_personalizada_valida_v1(p_escola_id,target_id,td.id))
    THEN RAISE EXCEPTION 'Não foi possível preservar as disciplinas personalizadas.' USING ERRCODE='23514'; END IF;
    results:=results||jsonb_build_array(jsonb_build_object('id',target_id,'nome',target_name,'origem_id',source.id));
  END LOOP;
  RETURN jsonb_build_object('ok',true,'turmas',results,'total',jsonb_array_length(results));
END;
$dup$;
REVOKE ALL ON FUNCTION public.duplicar_turmas_selectivas_v1(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.duplicar_turmas_selectivas_v1(uuid,uuid,jsonb) TO authenticated;
COMMIT;
