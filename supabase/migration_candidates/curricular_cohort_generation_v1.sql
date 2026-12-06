-- Apply after curricular_cohort_resolution_v1; preserves the existing generator signature.
BEGIN;
CREATE OR REPLACE FUNCTION public.gerar_turmas_from_curriculo(p_escola_id uuid, p_curso_id uuid, p_ano_letivo integer, p_generation_params jsonb, p_idempotency_key text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_ano_letivo_id uuid;
  v_published_curriculo_id uuid;
  v_turma_data jsonb;
  v_turma_id uuid;
  v_new_turmas_count integer := 0;
  v_new_turma_disciplinas_count integer := 0;
  v_actor_id uuid := auth.uid();
  v_turno text;
  v_turma_letter text;
  v_turma_nome_final text;
  v_quantidade int;
  v_capacidade_maxima int := (p_generation_params->>'capacidadeMaxima')::int;
  v_curso_matriz_item record;
  v_modelo_avaliacao_id uuid;
  v_existing_audit bigint;
  v_existing_details jsonb;
  v_missing_classes text[];
  v_choices jsonb;
  v_group_key text;
  v_offsets jsonb := '{}'::jsonb;
  v_offset integer;
  v_generated jsonb := '[]'::jsonb;
  v_after_offers integer;
  v_course_code text;
  v_class_name text;
  v_class_number text;
  letters text[] := ARRAY['A','B','C','D','E','F','G','H','I','J','K','L','M','N','O','P','Q','R','S','T','U','V','W','X','Y','Z'];
BEGIN
  IF v_actor_id IS NULL OR p_escola_id IS NULL OR p_escola_id IS DISTINCT FROM public.current_tenant_escola_id() THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE='42501';
  END IF;

  IF NOT coalesce(public.user_has_role_in_school(p_escola_id, ARRAY['admin_escola', 'secretaria', 'admin']),false) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE='42501';
  END IF;

  SELECT id
    INTO v_ano_letivo_id
    FROM public.anos_letivos
   WHERE escola_id = p_escola_id
     AND ano = p_ano_letivo
   LIMIT 1;

  IF v_ano_letivo_id IS NULL THEN
    RAISE EXCEPTION 'Ano letivo % não encontrado para a escola %.', p_ano_letivo, p_escola_id;
  END IF;

  IF NOT EXISTS(SELECT 1 FROM public.anos_letivos y WHERE y.id=v_ano_letivo_id AND y.escola_id=p_escola_id AND y.ativo)
  THEN RAISE EXCEPTION 'CURRICULUM_YEAR_NOT_ACTIVE'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_escola_id::text||':'||p_curso_id::text||':'||v_ano_letivo_id::text,0));
  IF NOT pg_try_advisory_xact_lock(hashtextextended('klasse:teacher-assign:'||p_escola_id::text,0))
  THEN RAISE EXCEPTION 'ACADEMIC_CONTEXT_RETRY' USING ERRCODE='40001'; END IF;
  SELECT id, details
    INTO v_existing_audit, v_existing_details
    FROM public.audit_logs
   WHERE escola_id = p_escola_id
     AND action = 'TURMAS_GERADAS_FROM_CURRICULO'
     AND details->>'idempotency_key' = p_idempotency_key
   ORDER BY created_at DESC
   LIMIT 1;

  IF v_existing_audit IS NOT NULL THEN
    IF v_existing_details->>'curso_id' IS DISTINCT FROM p_curso_id::text OR v_existing_details->>'ano_letivo' IS DISTINCT FROM p_ano_letivo::text OR v_existing_details->'generation_params' IS DISTINCT FROM p_generation_params THEN RAISE EXCEPTION 'TURMA_GENERATION_IDEMPOTENCY_CONFLICT' USING ERRCODE='23514'; END IF;
    RETURN jsonb_build_object(
      'ok', true,
      'turmas_criadas', COALESCE((v_existing_details->>'turmas_count')::int, 0),
      'turma_disciplinas_criadas', COALESCE((v_existing_details->>'turma_disciplinas_count')::int, 0),
      'audit_log_id', v_existing_audit,
      'turmas', coalesce(v_existing_details->'turmas','[]'::jsonb)
    );
  END IF;

  SELECT
      regexp_replace(upper(coalesce(course_code, codigo, left(nome, 3))), '[^A-Z0-9]', '', 'g')
    INTO v_course_code
    FROM public.cursos
   WHERE escola_id = p_escola_id
     AND id = p_curso_id
   LIMIT 1;

  IF v_course_code IS NULL OR length(trim(v_course_code)) = 0 THEN
    v_course_code := 'CUR';
  END IF;

  WITH requested_classes AS (
    SELECT DISTINCT (value->>'classeId')::uuid AS classe_id
    FROM jsonb_array_elements(COALESCE(p_generation_params->'turmas', '[]'::jsonb))
    UNION
    SELECT DISTINCT (value->>'classeId')::uuid AS classe_id
    FROM jsonb_array_elements(COALESCE(p_generation_params->'classes', '[]'::jsonb))
  ),
  missing AS (
    SELECT rc.classe_id
    FROM requested_classes rc
    LEFT JOIN public.curso_curriculos cc
      ON cc.escola_id = p_escola_id
     AND cc.curso_id = p_curso_id
     AND cc.ano_letivo_id = v_ano_letivo_id
     AND cc.classe_id = rc.classe_id
     AND cc.status = 'published'
    WHERE rc.classe_id IS NOT NULL AND cc.id IS NULL
  )
  SELECT array_agg(coalesce(cl.nome,m.classe_id::text))
    INTO v_missing_classes
    FROM missing m
    LEFT JOIN public.classes cl ON cl.id = m.classe_id AND cl.escola_id=p_escola_id AND cl.curso_id=p_curso_id;

  IF v_missing_classes IS NOT NULL THEN
    RAISE EXCEPTION 'Currículo publicado não encontrado para: %', array_to_string(v_missing_classes, ', ');
  END IF;

  IF p_generation_params->'turmas' IS NOT NULL AND jsonb_array_length(p_generation_params->'turmas') > 0 THEN
    FOR v_turma_data IN SELECT jsonb_array_elements(p_generation_params->'turmas') LOOP
      v_quantidade := COALESCE((v_turma_data->>'quantidade')::int, 1);
      SELECT id
        INTO v_published_curriculo_id
        FROM public.curso_curriculos
       WHERE escola_id = p_escola_id
         AND curso_id = p_curso_id
         AND ano_letivo_id = v_ano_letivo_id
         AND status = 'published'
         AND classe_id = (v_turma_data->>'classeId')::uuid
       LIMIT 1;

    IF v_published_curriculo_id IS NULL THEN
      RAISE EXCEPTION 'Nenhum currículo publicado encontrado para a classe.';
    END IF;

      v_turno := v_turma_data->>'turno';
      v_choices := coalesce(v_turma_data->'opcoes_curriculares_turma','{}'::jsonb);
      v_group_key := (v_turma_data->>'classeId')||':'||v_turno;
      v_offset := coalesce((v_offsets->>v_group_key)::integer,0);
      IF v_turno IS NULL OR v_turno NOT IN ('M','T','N') OR v_quantidade NOT BETWEEN 1 AND 26 OR v_offset+v_quantidade>26 OR jsonb_typeof(v_choices)<>'object'
      THEN RAISE EXCEPTION 'TURMA_GENERATION_PARAMS_INVALID'; END IF;
      v_offsets:=jsonb_set(v_offsets,ARRAY[v_group_key],to_jsonb(v_offset+v_quantidade),true);
      FOR i IN 1..v_quantidade LOOP
        v_turma_letter := letters[v_offset+i];

        SELECT nome
          INTO v_class_name
          FROM public.classes
         WHERE escola_id = p_escola_id
           AND id = (v_turma_data->>'classeId')::uuid
         LIMIT 1;

        v_class_number := regexp_replace(coalesce(v_class_name, ''), '\\D', '', 'g');
        IF v_class_number IS NULL OR length(trim(v_class_number)) = 0 THEN
          v_class_number := regexp_replace(upper(coalesce(v_class_name, '')), '\\s+', '', 'g');
        END IF;

        v_turma_nome_final := v_course_code || '-' || v_class_number || '-' || upper(v_turno) || '-' || v_turma_letter;

        INSERT INTO public.turmas (
          escola_id,
          curso_id,
          classe_id,
          ano_letivo,
          ano_letivo_id,
          nome,
          turno,
          capacidade_maxima,
          status_validacao, opcoes_curriculares_turma
        )
        VALUES (
          p_escola_id,
          p_curso_id,
          (v_turma_data->>'classeId')::uuid,
          p_ano_letivo,
          v_ano_letivo_id,
          v_turma_nome_final,
          v_turno,
          COALESCE(v_capacidade_maxima, 70),
          'ativo', v_choices
        )
        ON CONFLICT (escola_id, curso_id, classe_id, ano_letivo, nome, turno) DO NOTHING
        RETURNING id INTO v_turma_id;

        IF v_turma_id IS NOT NULL THEN
          v_new_turmas_count := v_new_turmas_count + 1;
          FOR v_curso_matriz_item IN
            SELECT cm.id, cm.disciplina_id, cm.classe_id, cm.conta_para_media_med, dc.aplica_modelo_avaliacao_id
            FROM public.curso_matriz cm
            JOIN public.disciplinas_catalogo dc
              ON dc.id = cm.disciplina_id AND dc.escola_id = cm.escola_id
            WHERE cm.escola_id = p_escola_id
              AND cm.curso_curriculo_id = v_published_curriculo_id
              AND cm.classe_id = (v_turma_data->>'classeId')::uuid
              AND cm.ativo IS TRUE
              AND cm.id=ANY(internal.curricular_cohort_matrix_ids_v1(p_escola_id,v_turma_id,v_published_curriculo_id))
          LOOP
            INSERT INTO public.turma_disciplinas (
              escola_id,
              turma_id,
              curso_matriz_id,
              professor_id,
              modelo_avaliacao_id,
              conta_para_media_med
            )
            VALUES (
              p_escola_id,
              v_turma_id,
              v_curso_matriz_item.id,
              null,
              v_curso_matriz_item.aplica_modelo_avaliacao_id,
              COALESCE(v_curso_matriz_item.conta_para_media_med, true)
            )
            ON CONFLICT (escola_id, turma_id, curso_matriz_id) DO NOTHING;
            -- Count materialized offerings below, including those created by the trigger.
          END LOOP;
          SELECT count(*)::integer INTO v_after_offers FROM public.turma_disciplinas td WHERE td.escola_id=p_escola_id AND td.turma_id=v_turma_id;
          v_new_turma_disciplinas_count:=v_new_turma_disciplinas_count+v_after_offers;
          v_generated:=v_generated||jsonb_build_array(jsonb_build_object('id',v_turma_id,'nome',v_turma_nome_final,'disciplinas_count',v_after_offers));
        ELSE
          IF NOT EXISTS(SELECT 1 FROM public.turmas t WHERE t.escola_id=p_escola_id AND t.curso_id=p_curso_id AND t.classe_id=(v_turma_data->>'classeId')::uuid AND t.ano_letivo_id=v_ano_letivo_id AND t.nome=v_turma_nome_final AND t.turno=v_turno AND t.opcoes_curriculares_turma=v_choices)
          THEN RAISE EXCEPTION 'CURRICULAR_COHORT_EXISTING_TURMA_MISMATCH' USING ERRCODE='23514'; END IF;
        END IF;
      END LOOP;
    END LOOP;
  ELSE
    IF p_generation_params->'classes' IS NOT NULL AND jsonb_array_length(p_generation_params->'classes') > 0 AND
       p_generation_params->'turnos' IS NOT NULL AND jsonb_array_length(p_generation_params->'turnos') > 0 THEN
      FOR v_turma_data IN SELECT jsonb_array_elements(p_generation_params->'classes') LOOP
        FOR v_turno IN SELECT jsonb_array_elements_text(p_generation_params->'turnos') LOOP
          v_quantidade := COALESCE((v_turma_data->>'quantidade')::int, 1);
          SELECT id
            INTO v_published_curriculo_id
            FROM public.curso_curriculos
           WHERE escola_id = p_escola_id
             AND curso_id = p_curso_id
             AND ano_letivo_id = v_ano_letivo_id
             AND status = 'published'
             AND classe_id = (v_turma_data->>'classeId')::uuid
           LIMIT 1;

          IF v_published_curriculo_id IS NULL THEN
            RAISE EXCEPTION 'Nenhum currículo publicado encontrado para a classe.';
          END IF;

          v_choices := coalesce(v_turma_data->'opcoes_curriculares_turma','{}'::jsonb);
          v_group_key := (v_turma_data->>'classeId')||':'||v_turno;
          v_offset := coalesce((v_offsets->>v_group_key)::integer,0);
          IF v_turno IS NULL OR v_turno NOT IN ('M','T','N') OR v_quantidade NOT BETWEEN 1 AND 26 OR v_offset+v_quantidade>26 OR jsonb_typeof(v_choices)<>'object'
          THEN RAISE EXCEPTION 'TURMA_GENERATION_PARAMS_INVALID'; END IF;
          v_offsets:=jsonb_set(v_offsets,ARRAY[v_group_key],to_jsonb(v_offset+v_quantidade),true);
          FOR i IN 1..v_quantidade LOOP
          v_turma_letter := letters[v_offset+i];
          SELECT nome
            INTO v_class_name
            FROM public.classes
           WHERE escola_id = p_escola_id
             AND id = (v_turma_data->>'classeId')::uuid
           LIMIT 1;

          v_class_number := regexp_replace(coalesce(v_class_name, ''), '\\D', '', 'g');
          IF v_class_number IS NULL OR length(trim(v_class_number)) = 0 THEN
            v_class_number := regexp_replace(upper(coalesce(v_class_name, '')), '\\s+', '', 'g');
          END IF;

          v_turma_nome_final := v_course_code || '-' || v_class_number || '-' || upper(v_turno) || '-' || v_turma_letter;

            INSERT INTO public.turmas (
              escola_id,
              curso_id,
              classe_id,
              ano_letivo,
              ano_letivo_id,
              nome,
              turno,
              capacidade_maxima,
              status_validacao, opcoes_curriculares_turma
            )
            VALUES (
              p_escola_id,
              p_curso_id,
              (v_turma_data->>'classeId')::uuid,
              p_ano_letivo,
              v_ano_letivo_id,
              v_turma_nome_final,
              v_turno::text,
              COALESCE(v_capacidade_maxima, 70),
              'ativo', v_choices
            )
            ON CONFLICT (escola_id, curso_id, classe_id, ano_letivo, nome, turno) DO NOTHING
            RETURNING id INTO v_turma_id;

            IF v_turma_id IS NOT NULL THEN
              v_new_turmas_count := v_new_turmas_count + 1;
              FOR v_curso_matriz_item IN
                SELECT cm.id, cm.disciplina_id, cm.classe_id, cm.conta_para_media_med, dc.aplica_modelo_avaliacao_id
                FROM public.curso_matriz cm
                JOIN public.disciplinas_catalogo dc
                  ON dc.id = cm.disciplina_id AND dc.escola_id = cm.escola_id
                WHERE cm.escola_id = p_escola_id
                  AND cm.curso_curriculo_id = v_published_curriculo_id
                  AND cm.classe_id = (v_turma_data->>'classeId')::uuid
              AND cm.ativo IS TRUE
              AND cm.id=ANY(internal.curricular_cohort_matrix_ids_v1(p_escola_id,v_turma_id,v_published_curriculo_id))
              LOOP
                INSERT INTO public.turma_disciplinas (
                  escola_id,
                  turma_id,
                  curso_matriz_id,
                  professor_id,
                  modelo_avaliacao_id,
                  conta_para_media_med
                )
                VALUES (
                  p_escola_id,
                  v_turma_id,
                  v_curso_matriz_item.id,
                  null,
                  v_curso_matriz_item.aplica_modelo_avaliacao_id,
                  COALESCE(v_curso_matriz_item.conta_para_media_med, true)
                )
                ON CONFLICT (escola_id, turma_id, curso_matriz_id) DO NOTHING;
                -- Count materialized offerings below, including those created by the trigger.
              END LOOP;
              SELECT count(*)::integer INTO v_after_offers FROM public.turma_disciplinas td WHERE td.escola_id=p_escola_id AND td.turma_id=v_turma_id;
              v_new_turma_disciplinas_count:=v_new_turma_disciplinas_count+v_after_offers;
              v_generated:=v_generated||jsonb_build_array(jsonb_build_object('id',v_turma_id,'nome',v_turma_nome_final,'disciplinas_count',v_after_offers));
            ELSE
              IF NOT EXISTS(SELECT 1 FROM public.turmas t WHERE t.escola_id=p_escola_id AND t.curso_id=p_curso_id AND t.classe_id=(v_turma_data->>'classeId')::uuid AND t.ano_letivo_id=v_ano_letivo_id AND t.nome=v_turma_nome_final AND t.turno=v_turno AND t.opcoes_curriculares_turma=v_choices)
              THEN RAISE EXCEPTION 'CURRICULAR_COHORT_EXISTING_TURMA_MISMATCH' USING ERRCODE='23514'; END IF;
            END IF;
          END LOOP;
        END LOOP;
      END LOOP;
    END IF;
  END IF;

  IF v_new_turmas_count = 0 THEN
    RAISE EXCEPTION 'Nenhuma turma foi gerada. Verifique os parâmetros de entrada.';
  END IF;

  PERFORM public.curriculo_create_avaliacoes_for_turmas(
    p_escola_id,
    p_curso_id,
    v_ano_letivo_id,
    NULL
  );

  INSERT INTO public.audit_logs (
    escola_id,
    actor_id,
    action,
    entity,
    portal,
    details
  ) VALUES (
    p_escola_id,
    v_actor_id,
    'TURMAS_GERADAS_FROM_CURRICULO',
    'turmas',
    'admin',
    jsonb_build_object(
      'curso_id', p_curso_id,
      'ano_letivo', p_ano_letivo,
      'turmas_count', v_new_turmas_count,
      'turma_disciplinas_count', v_new_turma_disciplinas_count,
      'generation_params', p_generation_params,
      'turmas', v_generated,
      'idempotency_key', p_idempotency_key
    )
  ) RETURNING id INTO v_existing_audit;

  RETURN jsonb_build_object(
    'ok', true,
    'turmas_criadas', v_new_turmas_count,
    'turma_disciplinas_criadas', v_new_turma_disciplinas_count,
    'audit_log_id', v_existing_audit,
    'turmas', v_generated
  );
END;
$function$;
COMMIT;
