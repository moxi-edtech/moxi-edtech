BEGIN;

CREATE OR REPLACE FUNCTION public.curriculo_install_orchestrated(
  p_escola_id uuid,
  p_preset_key text,
  p_ano_letivo_id uuid,
  p_auto_publish boolean DEFAULT false,
  p_generate_turmas boolean DEFAULT true,
  p_custom_data jsonb DEFAULT NULL,
  p_advanced_config jsonb DEFAULT NULL,
  p_idempotency_key text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_escola_id uuid := public.current_tenant_escola_id();
  v_actor_id uuid := auth.uid();
  v_has_permission boolean := false;

  v_ano_letivo integer;
  v_course_code text;
  v_course_name text;
  v_course_type text;
  v_class_count integer;
  v_subject_count integer;
  v_matrix_count integer;
  v_label text;
  v_curso_id uuid;

  v_published_exists boolean := false;
  v_resume record;
  v_resumed_count integer := 0;
  v_last_published uuid;
  v_new_version integer;
  v_new_curriculo_id uuid;

  v_subject_name text;
  v_disciplina_id uuid;

  v_apply_rows integer := 0;
  v_backfill_inserted integer := 0;
  v_turmas_existing integer := 0;

  v_publish record;
  v_publish_payload jsonb := NULL;
  v_matriz_payload jsonb := NULL;
  v_turmas_payload jsonb := NULL;

  v_turnos jsonb := '["M"]'::jsonb;
  v_classes_payload jsonb := '[]'::jsonb;
  v_generation_params jsonb;

  v_step_apply jsonb := jsonb_build_object('stage', 'apply', 'status', 'pending');
  v_step_publish jsonb := jsonb_build_object('stage', 'publish', 'status', 'skipped');
  v_step_backfill jsonb := jsonb_build_object('stage', 'backfill_matriz', 'status', 'pending');
  v_step_generate jsonb := jsonb_build_object('stage', 'generate_turmas', 'status', 'skipped');
BEGIN
  IF v_actor_id IS NULL OR v_escola_id IS NULL OR p_escola_id IS DISTINCT FROM v_escola_id THEN
    RAISE EXCEPTION 'AUTH: escola_id inválido.' USING ERRCODE='42501';
  END IF;

  SELECT public.user_has_role_in_school(v_escola_id, ARRAY['admin_escola', 'secretaria', 'admin'])
    INTO v_has_permission;
  IF v_has_permission IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'AUTH: Permissão negada.' USING ERRCODE='42501';
  END IF;

  IF p_auto_publish AND NOT coalesce(public.user_has_role_in_school(v_escola_id,
      ARRAY['admin_escola','admin','admin_financeiro','admin_secretaria','diretor','super_admin','global_admin']),false)
  THEN RAISE EXCEPTION 'AUTH: Publicação não autorizada.' USING ERRCODE='42501'; END IF;
  PERFORM public.lock_curriculo_install(v_escola_id, p_preset_key, p_ano_letivo_id);

  SELECT al.ano
    INTO v_ano_letivo
    FROM public.anos_letivos al
   WHERE al.escola_id = v_escola_id
     AND al.id = p_ano_letivo_id
   LIMIT 1;

  IF v_ano_letivo IS NULL THEN
    RAISE EXCEPTION 'DATA: Ano letivo não encontrado para a escola.';
  END IF;

  SELECT trim(upper(coalesce(cp.course_code, ''))), cp.name,
    CASE cp.category::text
      WHEN 'PRIMARIO' THEN 'primario'
      WHEN 'ESG_CICLO1' THEN 'ciclo1'
      WHEN 'ESG_PUNIV' THEN 'puniv'
      WHEN 'TECNICO_SAUDE' THEN 'tecnico_saude'
      WHEN 'TECNICO' THEN CASE WHEN cp.id IN (
        'tec_construcao_civil','tec_energia_eletrica','tec_mecanica_manut','tec_informatica_sistemas',
        'tec_desenhador_projectista','tec_energias_renovaveis','tec_electronica_telecom',
        'tec_electronica_automacao','tec_geologia_petroleo','tec_perfuracao_producao',
        'tec_minas','tec_producao_metalomecanica','tec_informatica'
      ) THEN 'tecnico_ind' ELSE 'tecnico' END
      ELSE 'geral'
    END
    INTO v_course_code, v_course_name, v_course_type
    FROM public.curriculum_presets cp
   WHERE cp.id = p_preset_key
   LIMIT 1;

  IF coalesce(v_course_code, '') = '' THEN
    RAISE EXCEPTION 'DATA: Preset inválido (course_code ausente).';
  END IF;

  v_label := coalesce(nullif(trim(p_custom_data->>'label'), ''), nullif(trim(v_course_name), ''), v_course_code);

  -- Resolve the existing school course by its stable model or official code.
  -- Reject ambiguity rather than attach a global model to an unrelated course.
  IF (SELECT count(*) FROM public.cursos c
      WHERE c.escola_id=v_escola_id AND
        (c.curriculum_key=p_preset_key OR c.codigo=v_course_code OR c.course_code=v_course_code)) > 1
  THEN RAISE EXCEPTION 'DATA: Identidade de curso ambígua.'; END IF;

  SELECT c.id INTO v_curso_id FROM public.cursos c
    WHERE c.escola_id=v_escola_id AND
      (c.curriculum_key=p_preset_key OR c.codigo=v_course_code OR c.course_code=v_course_code)
    ;
  IF v_curso_id IS NULL THEN
  INSERT INTO public.cursos (
    escola_id,
    nome,
    tipo,
    codigo,
    course_code,
    curriculum_key,
    status_aprovacao,
    is_custom,
    created_at,
    updated_at
  ) VALUES (
    v_escola_id,
    v_label,
    v_course_type,
    v_course_code,
    v_course_code,
    p_preset_key,
    'aprovado',
    COALESCE((p_custom_data IS NOT NULL), false),
    now(),
    now()
  )
  ON CONFLICT (escola_id, codigo) DO NOTHING
  RETURNING id INTO v_curso_id;

    SELECT c.id INTO v_curso_id FROM public.cursos c
      WHERE c.escola_id=v_escola_id AND c.codigo=v_course_code;
  END IF;
  IF EXISTS(SELECT 1 FROM public.cursos c WHERE c.id=v_curso_id
    AND c.curriculum_key IS NOT NULL AND c.curriculum_key<>p_preset_key)
  THEN RAISE EXCEPTION 'DATA: Curso associado a outro modelo.'; END IF;
  IF v_curso_id IS NULL THEN RAISE EXCEPTION 'DATA: Curso não encontrado.'; END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(v_escola_id::text||':'||v_curso_id::text||':'||p_ano_letivo_id::text,0));

  PERFORM 1 FROM public.cursos c WHERE c.id=v_curso_id AND c.escola_id=v_escola_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'DATA: Curso não encontrado.'; END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.curso_curriculos cc
    WHERE cc.escola_id = v_escola_id AND cc.curso_id = v_curso_id
      AND cc.ano_letivo_id = p_ano_letivo_id AND cc.status = 'published'
  ) INTO v_published_exists;

  -- Onboarding requests publication without generation: use saved matrices.
  IF p_auto_publish AND NOT p_generate_turmas AND EXISTS (
    SELECT 1 FROM public.curso_curriculos cc WHERE cc.escola_id=v_escola_id
      AND cc.curso_id=v_curso_id AND cc.ano_letivo_id=p_ano_letivo_id
  ) THEN
    IF NOT EXISTS(SELECT 1 FROM public.anos_letivos y WHERE y.id=p_ano_letivo_id AND y.escola_id=v_escola_id AND y.ativo)
    THEN RAISE EXCEPTION 'CURRICULUM_YEAR_NOT_ACTIVE'; END IF;
    IF EXISTS(SELECT 1 FROM public.curso_curriculos cc WHERE cc.escola_id=v_escola_id AND cc.curso_id=v_curso_id
      AND cc.ano_letivo_id=p_ano_letivo_id AND cc.classe_id IS NULL AND cc.status IN ('draft','published'))
    THEN RAISE EXCEPTION 'CURRICULO_LEGADO_REQUER_RECONCILIACAO'; END IF;
    IF p_advanced_config ? 'classes' AND EXISTS (
      SELECT 1 FROM jsonb_array_elements_text(p_advanced_config->'classes') g(name)
      WHERE NOT EXISTS(SELECT 1 FROM public.classes c JOIN public.curso_curriculos cc
        ON cc.escola_id=c.escola_id AND cc.curso_id=c.curso_id AND cc.classe_id=c.id
        WHERE c.escola_id=v_escola_id AND c.curso_id=v_curso_id AND c.nome=g.name
          AND cc.ano_letivo_id=p_ano_letivo_id AND cc.status IN ('draft','published'))
    ) THEN RAISE EXCEPTION 'CURRICULO_CLASSES_PENDENTES'; END IF;
    FOR v_resume IN
      SELECT cc.classe_id, count(*) FILTER (WHERE cc.status='draft') AS draft_count,
        count(*) FILTER (WHERE cc.status='published') AS published_count,
        max(cc.version) FILTER (WHERE cc.status='draft') AS draft_version
      FROM public.curso_curriculos cc JOIN public.classes c ON c.id=cc.classe_id
        AND c.escola_id=cc.escola_id AND c.curso_id=cc.curso_id
      WHERE cc.escola_id=v_escola_id AND cc.curso_id=v_curso_id AND cc.ano_letivo_id=p_ano_letivo_id
        AND cc.status IN ('draft','published')
        AND (NOT coalesce(p_advanced_config ? 'classes',false)
          OR c.nome IN (SELECT jsonb_array_elements_text(p_advanced_config->'classes')))
      GROUP BY cc.classe_id ORDER BY cc.classe_id
    LOOP
      IF v_resume.published_count>1 OR v_resume.draft_count>1
      THEN RAISE EXCEPTION 'CURRICULO_VERSOES_AMBIGUAS'; END IF;
      -- Retry must not publish later edits to a class already published.
      IF v_resume.published_count=1 THEN CONTINUE; END IF;
      IF NOT EXISTS (SELECT 1 FROM public.curso_curriculos cc JOIN public.curso_matriz cm
        ON cm.curso_curriculo_id=cc.id AND cm.escola_id=cc.escola_id
          AND cm.curso_id=cc.curso_id AND cm.classe_id=cc.classe_id
        WHERE cc.escola_id=v_escola_id AND cc.curso_id=v_curso_id AND cc.ano_letivo_id=p_ano_letivo_id
          AND cc.classe_id=v_resume.classe_id AND cc.version=v_resume.draft_version AND cc.status='draft' AND cm.ativo)
      THEN RAISE EXCEPTION 'CURRICULO_RASCUNHO_VAZIO_REQUER_RECONCILIACAO'; END IF;
      SELECT * INTO STRICT v_publish FROM public.curriculo_publish(
        v_escola_id,v_curso_id,p_ano_letivo_id,v_resume.draft_version,false,v_resume.classe_id);
      IF v_publish.ok IS DISTINCT FROM true THEN
        RAISE EXCEPTION 'PUBLISH: %',coalesce(v_publish.message,'Falha ao publicar rascunho escolar.');
      END IF;
      v_last_published:=v_publish.published_curriculo_id;
      v_resumed_count:=v_resumed_count+1;
    END LOOP;
    IF v_resumed_count>0 THEN
      RETURN jsonb_build_object('ok',true,'status','success','partial_failed',false,
        'applied',jsonb_build_object('curso_id',v_curso_id,'skipped',true,'status','published',
          'curso_curriculo_id',v_last_published,'reason','existing_school_draft'),
        'publish',jsonb_build_object('ok',true,'published_curriculo_id',v_last_published,'classes_published',v_resumed_count),
        'operation_status',jsonb_build_object('apply',jsonb_build_object('stage','apply','status','skipped'),
          'publish',jsonb_build_object('stage','publish','status','success'),
          'backfill_matriz',jsonb_build_object('stage','backfill_matriz','status','skipped'),
          'generate_turmas',jsonb_build_object('stage','generate_turmas','status','skipped')),
        'message','Currículo escolar publicado sem reinstalar o modelo.');
    END IF;
  END IF;

  IF v_published_exists OR EXISTS (
    SELECT 1 FROM public.curso_curriculos cc
    WHERE cc.escola_id = v_escola_id AND cc.curso_id = v_curso_id
      AND cc.ano_letivo_id = p_ano_letivo_id
  ) OR EXISTS (
    SELECT 1 FROM public.curso_matriz cm
    WHERE cm.escola_id = v_escola_id AND cm.curso_id = v_curso_id
      AND cm.curso_curriculo_id IS NULL
  ) THEN
    RETURN jsonb_build_object(
      'ok', false,
      'step', CASE WHEN v_published_exists THEN 'already_published' ELSE 'already_configured' END,
      'code', CASE WHEN v_published_exists THEN 'CURRICULO_JA_PUBLICADO' ELSE 'CURRICULO_JA_CONFIGURADO' END,
      'message', 'Currículo escolar existente. Abra o editor para continuar; nenhuma personalização foi alterada.',
      'error', 'Currículo escolar existente. Abra o editor para continuar.',
      'partial_failed', false,
      'applied', jsonb_build_object('skipped', true, 'curso_id', v_curso_id,
        'reason', CASE WHEN v_published_exists THEN 'already_published' ELSE 'already_configured' END),
      'operation_status', jsonb_build_object(
        'apply', jsonb_build_object('stage','apply','status','skipped'),
        'publish', jsonb_build_object('stage','publish','status','skipped'),
        'backfill_matriz', jsonb_build_object('stage','backfill_matriz','status','skipped'),
        'generate_turmas', jsonb_build_object('stage','generate_turmas','status','skipped')
      )
    );
  END IF;

  CREATE TEMP TABLE tmp_selected_subjects (
    preset_subject_id uuid,
    grade_level text,
    subject_name text,
    weekly_hours numeric,
    conta_para_media_med boolean
  ) ON COMMIT DROP;

  INSERT INTO tmp_selected_subjects (preset_subject_id, grade_level, subject_name, weekly_hours, conta_para_media_med)
  WITH base AS (
    SELECT
      cps.id AS preset_subject_id,
      trim(cps.grade_level) AS grade_level,
      trim(coalesce(nullif(ss.custom_name, ''), cps.name)) AS subject_name,
      coalesce(ss.custom_weekly_hours, cps.weekly_hours, 0) AS weekly_hours,
      coalesce(ss.conta_para_media_med, cps.conta_para_media_med, true) AS conta_para_media_med,
      (cps.is_active IS TRUE AND coalesce(ss.is_active, true)) AS is_active
    FROM public.curriculum_preset_subjects cps
    LEFT JOIN public.school_subjects ss
      ON ss.escola_id = v_escola_id
     AND ss.preset_subject_id = cps.id
    WHERE cps.preset_id = p_preset_key
  )
  SELECT
    b.preset_subject_id,
    b.grade_level,
    b.subject_name,
    coalesce(
      (p_advanced_config->'cargaByClass'->>(b.subject_name || '::' || b.grade_level))::numeric,
      b.weekly_hours
    ),
    b.conta_para_media_med
  FROM base b
  WHERE b.is_active = true
    AND (
      p_advanced_config IS NULL
      OR NOT (p_advanced_config ? 'classes')
      OR b.grade_level IN (
        SELECT jsonb_array_elements_text(p_advanced_config->'classes')
      )
    )
    AND (
      p_advanced_config IS NULL
      OR NOT (p_advanced_config ? 'subjects')
      OR b.subject_name IN (
        SELECT jsonb_array_elements_text(p_advanced_config->'subjects')
      )
    )
    AND (
      p_advanced_config IS NULL
      OR NOT (p_advanced_config ? 'matrix')
      OR coalesce((p_advanced_config->'matrix'->>(b.subject_name || '::' || b.grade_level || '::M'))::boolean, false)
      OR coalesce((p_advanced_config->'matrix'->>(b.subject_name || '::' || b.grade_level || '::T'))::boolean, false)
      OR coalesce((p_advanced_config->'matrix'->>(b.subject_name || '::' || b.grade_level || '::N'))::boolean, false)
    );

  IF NOT EXISTS (SELECT 1 FROM tmp_selected_subjects) THEN
    RAISE EXCEPTION 'DATA: Nenhuma disciplina/classe ativa para aplicar.';
  END IF;

  IF EXISTS (SELECT 1 FROM tmp_selected_subjects
    WHERE weekly_hours IS NULL OR weekly_hours < 0 OR weekly_hours <> trunc(weekly_hours))
  THEN RAISE EXCEPTION 'DATA: Carga horária inválida.'; END IF;
  IF p_advanced_config ? 'classes' AND EXISTS (
    SELECT 1 FROM jsonb_array_elements_text(p_advanced_config->'classes') g(name)
    WHERE NOT EXISTS (SELECT 1 FROM tmp_selected_subjects s WHERE s.grade_level=g.name)
  ) THEN RAISE EXCEPTION 'DATA: Classe seleccionada sem disciplinas activas.'; END IF;

  INSERT INTO public.classes (escola_id, curso_id, nome, numero, ordem)
  SELECT DISTINCT
    v_escola_id,
    v_curso_id,
    t.grade_level,
    public.klasse_class_number_from_name_v1(t.grade_level),
    CASE WHEN t.grade_level ~* '^pré[-[:space:]]*escolar
  FROM tmp_selected_subjects t
  ON CONFLICT (escola_id, curso_id, nome) DO NOTHING;

  SELECT coalesce(max(cc.version), 0) + 1
    INTO v_new_version
    FROM public.curso_curriculos cc
   WHERE cc.escola_id = v_escola_id
     AND cc.curso_id = v_curso_id
     AND cc.ano_letivo_id = p_ano_letivo_id;

  CREATE TEMP TABLE tmp_curriculos (
    classe_id uuid PRIMARY KEY,
    curriculo_id uuid NOT NULL
  ) ON COMMIT DROP;

  WITH inserted_curriculos AS (
    INSERT INTO public.curso_curriculos (
      escola_id,
      curso_id,
      ano_letivo_id,
      status,
      version,
      classe_id,
      created_by
    )
    SELECT
      v_escola_id,
      v_curso_id,
      p_ano_letivo_id,
      'draft',
      v_new_version,
      c.id,
      v_actor_id
    FROM public.classes c
    JOIN (
      SELECT DISTINCT grade_level FROM tmp_selected_subjects
    ) g ON g.grade_level = c.nome
    WHERE c.escola_id = v_escola_id
      AND c.curso_id = v_curso_id
    RETURNING classe_id, id
  )
  INSERT INTO tmp_curriculos (classe_id, curriculo_id)
  SELECT classe_id, id
  FROM inserted_curriculos;

  SELECT tc.curriculo_id
    INTO v_new_curriculo_id
    FROM tmp_curriculos tc
   ORDER BY tc.classe_id LIMIT 1;

  IF v_new_curriculo_id IS NULL THEN
    RAISE EXCEPTION 'DATA: Falha ao criar rascunho de currículo.';
  END IF;

  CREATE TEMP TABLE tmp_disciplinas (
    nome text PRIMARY KEY,
    disciplina_id uuid NOT NULL
  ) ON COMMIT DROP;

  FOR v_subject_name IN
    SELECT DISTINCT subject_name
      FROM tmp_selected_subjects
  LOOP
    SELECT dc.id
      INTO v_disciplina_id
      FROM public.disciplinas_catalogo dc
     WHERE dc.escola_id = v_escola_id
       AND lower(trim(dc.nome)) = lower(trim(v_subject_name))
     LIMIT 1;

    IF v_disciplina_id IS NULL THEN
      INSERT INTO public.disciplinas_catalogo (escola_id, nome)
      VALUES (v_escola_id, v_subject_name)
      RETURNING id INTO v_disciplina_id;
    END IF;

    INSERT INTO tmp_disciplinas (nome, disciplina_id)
    VALUES (v_subject_name, v_disciplina_id)
    ON CONFLICT (nome) DO UPDATE SET disciplina_id = EXCLUDED.disciplina_id;
  END LOOP;

  INSERT INTO public.curso_matriz (
    escola_id,
    curso_id,
    classe_id,
    disciplina_id,
    curso_curriculo_id,
    preset_subject_id,
    carga_horaria,
    carga_horaria_semanal,
    obrigatoria,
    classificacao,
    ordem,
    ativo,
    periodos_ativos,
    entra_no_horario,
    avaliacao_mode,
    status_completude,
    conta_para_media_med
  )
  SELECT
    v_escola_id,
    v_curso_id,
    c.id,
    d.disciplina_id,
    tc.curriculo_id,
    t.preset_subject_id,
    NULL,
    NULLIF(t.weekly_hours,0),
    true,
    'core',
    row_number() OVER (PARTITION BY c.id ORDER BY t.subject_name),
    true,
    ARRAY[1,2,3],
    true,
    'inherit_school',
    'incompleto',
    coalesce(t.conta_para_media_med, true)
  FROM tmp_selected_subjects t
  JOIN public.classes c
    ON c.escola_id = v_escola_id
   AND c.curso_id = v_curso_id
   AND c.nome = t.grade_level
  JOIN tmp_curriculos tc
    ON tc.classe_id = c.id
  JOIN tmp_disciplinas d
    ON d.nome = t.subject_name
  ON CONFLICT (escola_id, curso_id, classe_id, disciplina_id, curso_curriculo_id)
  DO UPDATE SET
    carga_horaria_semanal = EXCLUDED.carga_horaria_semanal,
    preset_subject_id = EXCLUDED.preset_subject_id,
    conta_para_media_med = EXCLUDED.conta_para_media_med,
    ativo = true,
    entra_no_horario = true,
    periodos_ativos = EXCLUDED.periodos_ativos,
    avaliacao_mode = EXCLUDED.avaliacao_mode,
    status_completude = EXCLUDED.status_completude;

  GET DIAGNOSTICS v_apply_rows = ROW_COUNT;
  IF v_apply_rows = 0 THEN
    RAISE EXCEPTION 'DATA: Falha ao aplicar matriz do currículo.';
  END IF;

  v_matrix_count := v_apply_rows;
  SELECT count(*) INTO v_class_count FROM tmp_curriculos;
  SELECT count(DISTINCT disciplina_id) INTO v_subject_count FROM tmp_disciplinas;
  v_step_apply := jsonb_build_object('stage', 'apply', 'status', 'success');

  IF p_auto_publish THEN
    SELECT *
      INTO v_publish
      FROM public.curriculo_publish(
        v_escola_id,
        v_curso_id,
        p_ano_letivo_id,
        v_new_version,
        false,
        NULL
      )
     LIMIT 1;

    IF coalesce(v_publish.ok, false) IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'PUBLISH: %', coalesce(v_publish.message, 'Falha ao publicar currículo.');
    END IF;

    v_publish_payload := jsonb_build_object(
      'ok', v_publish.ok,
      'message', v_publish.message,
      'published_curriculo_id', v_publish.published_curriculo_id,
      'previous_published_curriculo_id', v_publish.previous_published_curriculo_id,
      'pendencias', v_publish.pendencias,
      'pendencias_count', v_publish.pendencias_count
    );
    v_step_publish := jsonb_build_object('stage', 'publish', 'status', 'success');
  ELSE
    v_step_publish := jsonb_build_object('stage', 'publish', 'status', 'skipped');
  END IF;

  SELECT count(*)
    INTO v_apply_rows
    FROM public.curso_matriz cm
   WHERE cm.escola_id = v_escola_id
     AND cm.curso_id = v_curso_id;

  IF v_apply_rows = 0 THEN
    v_backfill_inserted := public.curriculo_backfill_matriz_from_preset(v_escola_id, v_curso_id);
    IF coalesce(v_backfill_inserted, 0) <= 0 THEN
      RAISE EXCEPTION 'BACKFILL: Nenhuma disciplina gerada para o currículo.';
    END IF;
    v_matriz_payload := jsonb_build_object('ok', true, 'inserted', v_backfill_inserted);
    v_step_backfill := jsonb_build_object('stage', 'backfill_matriz', 'status', 'success');
  ELSE
    v_matriz_payload := NULL;
    v_step_backfill := jsonb_build_object('stage', 'backfill_matriz', 'status', 'skipped');
  END IF;

  IF p_generate_turmas THEN
    IF NOT p_auto_publish THEN
      v_turmas_payload := jsonb_build_object(
        'ok', true,
        'skipped', true,
        'message', 'Geração de turmas depende de currículo publicado (autoPublish=false).'
      );
      v_step_generate := jsonb_build_object('stage', 'generate_turmas', 'status', 'skipped');
    ELSE
      SELECT count(*)
        INTO v_turmas_existing
        FROM public.turmas t
       WHERE t.escola_id = v_escola_id
         AND t.curso_id = v_curso_id
         AND t.ano_letivo = v_ano_letivo;

      IF v_turmas_existing > 0 THEN
        v_turmas_payload := jsonb_build_object(
          'ok', true,
          'skipped', true,
          'message', 'Turmas já existentes.'
        );
        v_step_generate := jsonb_build_object('stage', 'generate_turmas', 'status', 'skipped');
      ELSE
        IF p_advanced_config IS NOT NULL AND (p_advanced_config ? 'turnos') THEN
          SELECT coalesce(jsonb_agg(x.turno), '["M"]'::jsonb)
            INTO v_turnos
            FROM (
              SELECT 'M'::text AS turno WHERE coalesce((p_advanced_config->'turnos'->>'manha')::boolean, false)
              UNION ALL
              SELECT 'T'::text AS turno WHERE coalesce((p_advanced_config->'turnos'->>'tarde')::boolean, false)
              UNION ALL
              SELECT 'N'::text AS turno WHERE coalesce((p_advanced_config->'turnos'->>'noite')::boolean, false)
            ) x;
          IF jsonb_array_length(v_turnos) = 0 THEN
            v_turnos := '["M"]'::jsonb;
          END IF;
        END IF;

        SELECT coalesce(
          jsonb_agg(
            jsonb_build_object(
              'classeId', c.id,
              'nome', c.nome,
              'quantidade', 1
            )
          ),
          '[]'::jsonb
        )
          INTO v_classes_payload
          FROM public.classes c
          JOIN (
            SELECT DISTINCT grade_level FROM tmp_selected_subjects
          ) g ON g.grade_level = c.nome
         WHERE c.escola_id = v_escola_id
           AND c.curso_id = v_curso_id;

        IF jsonb_array_length(v_classes_payload) = 0 THEN
          RAISE EXCEPTION 'GENERATE_TURMAS: Sem classes elegíveis para geração.';
        END IF;

        v_generation_params := jsonb_build_object(
          'cursoId', v_curso_id,
          'anoLetivo', v_ano_letivo,
          'classes', v_classes_payload,
          'turnos', v_turnos
        );

        v_turmas_payload := public.gerar_turmas_from_curriculo(
          v_escola_id,
          v_curso_id,
          v_ano_letivo,
          v_generation_params,
          coalesce(nullif(p_idempotency_key, ''), gen_random_uuid()::text)
        );

        IF coalesce((v_turmas_payload->>'ok')::boolean, false) IS DISTINCT FROM true THEN
          RAISE EXCEPTION 'GENERATE_TURMAS: %', coalesce(v_turmas_payload->>'message', 'Falha ao gerar turmas.');
        END IF;

        v_step_generate := jsonb_build_object('stage', 'generate_turmas', 'status', 'success');
      END IF;
    END IF;
  ELSE
    v_step_generate := jsonb_build_object('stage', 'generate_turmas', 'status', 'skipped');
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'status', 'success',
    'partial_failed', false,
    'presetKey', p_preset_key,
    'ano_letivo_id', p_ano_letivo_id,
    'applied', jsonb_build_object(
      'curso_id', v_curso_id,
      'curso_curriculo_id', v_new_curriculo_id,
      'version', v_new_version,
      'status', CASE WHEN p_auto_publish THEN 'published' ELSE 'draft' END,
      'curso_nome', (SELECT c.nome FROM public.cursos c WHERE c.id=v_curso_id AND c.escola_id=v_escola_id),
      'course_code', (SELECT c.course_code FROM public.cursos c WHERE c.id=v_curso_id AND c.escola_id=v_escola_id),
      'classes_count', v_class_count,
      'subjects_count', v_subject_count,
      'matrix_count', v_matrix_count
    ),
    'publish', v_publish_payload,
    'turmas', v_turmas_payload,
    'matriz', v_matriz_payload,
    'operation_status', jsonb_build_object(
      'apply', v_step_apply,
      'publish', v_step_publish,
      'backfill_matriz', v_step_backfill,
      'generate_turmas', v_step_generate
    ),
    'message', 'Instalação concluída com sucesso.'
  );
END;
$function$;

-- Single transaction; no REST gap between creating a draft and copying its matrix.
CREATE OR REPLACE FUNCTION public.curriculo_ensure_editable_class(
  p_escola_id uuid, p_curso_id uuid, p_classe_id uuid, p_ano_letivo_id uuid DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $draft$
DECLARE
  v_year uuid;
  v_bound_year uuid;
  v_draft uuid;
  v_source uuid;
  v_version integer;
  v_rows integer;
BEGIN
  IF auth.uid() IS NULL OR p_escola_id IS NULL
    OR public.current_tenant_escola_id() IS DISTINCT FROM p_escola_id
    OR NOT COALESCE(public.user_has_role_in_school(p_escola_id,
      ARRAY['admin_escola','admin','admin_financeiro','admin_secretaria','diretor','super_admin','global_admin']),false)
  THEN RAISE EXCEPTION 'CURRICULO_FORBIDDEN' USING ERRCODE='42501'; END IF;

  SELECT c.ano_letivo_id INTO v_bound_year FROM public.classes c
    WHERE c.id=p_classe_id AND c.escola_id=p_escola_id AND c.curso_id=p_curso_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'CLASSE_NAO_ENCONTRADA'; END IF;
  v_year:=COALESCE(p_ano_letivo_id,v_bound_year);
  IF v_year IS NULL THEN
    SELECT y.id INTO v_year FROM public.anos_letivos y
    WHERE y.escola_id=p_escola_id AND y.ativo
    ORDER BY y.ano DESC,y.created_at DESC,y.id LIMIT 1;
  END IF;
  IF v_year IS NULL OR (v_bound_year IS NOT NULL AND v_bound_year<>v_year)
    OR NOT EXISTS(SELECT 1 FROM public.anos_letivos y WHERE y.id=v_year AND y.escola_id=p_escola_id)
  THEN RAISE EXCEPTION 'ANO_LECTIVO_INVALIDO'; END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(p_escola_id::text||':'||p_curso_id::text||':'||v_year::text,0));
  PERFORM 1 FROM public.cursos c WHERE c.id=p_curso_id AND c.escola_id=p_escola_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'CURSO_NAO_ENCONTRADO'; END IF;

  IF (SELECT count(*) FROM public.curso_curriculos cc
    WHERE cc.escola_id=p_escola_id AND cc.curso_id=p_curso_id AND cc.classe_id=p_classe_id
      AND cc.ano_letivo_id=v_year AND cc.status='draft') > 1
  THEN RAISE EXCEPTION 'CURRICULO_RASCUNHOS_AMBIGUOS'; END IF;

  SELECT cc.id INTO v_draft FROM public.curso_curriculos cc
    WHERE cc.escola_id=p_escola_id AND cc.curso_id=p_curso_id AND cc.classe_id=p_classe_id
      AND cc.ano_letivo_id=v_year AND cc.status='draft'
    ORDER BY cc.version DESC,cc.id LIMIT 1;
  IF v_draft IS NOT NULL THEN
    IF NOT EXISTS(SELECT 1 FROM public.curso_matriz cm WHERE cm.escola_id=p_escola_id
      AND cm.curso_id=p_curso_id AND cm.classe_id=p_classe_id AND cm.curso_curriculo_id=v_draft)
    THEN RAISE EXCEPTION 'CURRICULO_RASCUNHO_VAZIO_REQUER_RECONCILIACAO'; END IF;
    RETURN jsonb_build_object('draftCurriculoId',v_draft,'anoLetivoId',v_year,'createdDraft',false);
  END IF;

  SELECT cc.id INTO v_source FROM public.curso_curriculos cc
    WHERE cc.escola_id=p_escola_id AND cc.curso_id=p_curso_id AND cc.classe_id=p_classe_id
      AND cc.ano_letivo_id=v_year AND cc.status='published' FOR SHARE;
  IF v_source IS NULL THEN RAISE EXCEPTION 'CURRICULO_BASE_NAO_INSTALADO'; END IF;
  SELECT COALESCE(max(cc.version),0)+1 INTO v_version FROM public.curso_curriculos cc
    WHERE cc.escola_id=p_escola_id AND cc.curso_id=p_curso_id AND cc.classe_id=p_classe_id AND cc.ano_letivo_id=v_year;
  INSERT INTO public.curso_curriculos(escola_id,curso_id,classe_id,ano_letivo_id,version,status,created_by)
    VALUES(p_escola_id,p_curso_id,p_classe_id,v_year,v_version,'draft',auth.uid()) RETURNING id INTO v_draft;
  INSERT INTO public.curso_matriz(escola_id,curso_id,classe_id,disciplina_id,curso_curriculo_id,
    carga_horaria,obrigatoria,ordem,ativo,carga_horaria_semanal,classificacao,periodos_ativos,
    entra_no_horario,avaliacao_mode,avaliacao_modelo_id,avaliacao_disciplina_id,status_completude,
    status_horario,status_avaliacao,conta_para_media_med,preset_subject_id,modelo_excecao_id)
  SELECT cm.escola_id,cm.curso_id,cm.classe_id,cm.disciplina_id,v_draft,
    cm.carga_horaria,cm.obrigatoria,cm.ordem,cm.ativo,cm.carga_horaria_semanal,cm.classificacao,cm.periodos_ativos,
    cm.entra_no_horario,cm.avaliacao_mode,cm.avaliacao_modelo_id,cm.avaliacao_disciplina_id,cm.status_completude,
    cm.status_horario,cm.status_avaliacao,cm.conta_para_media_med,cm.preset_subject_id,cm.modelo_excecao_id
  FROM public.curso_matriz cm WHERE cm.escola_id=p_escola_id AND cm.curso_id=p_curso_id
    AND cm.classe_id=p_classe_id AND cm.curso_curriculo_id=v_source;
  GET DIAGNOSTICS v_rows=ROW_COUNT;
  IF v_rows=0 THEN RAISE EXCEPTION 'CURRICULO_BASE_VAZIO'; END IF;
  RETURN jsonb_build_object('draftCurriculoId',v_draft,'anoLetivoId',v_year,'createdDraft',true);
END;
$draft$;
REVOKE ALL ON FUNCTION public.curriculo_ensure_editable_class(uuid,uuid,uuid,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.curriculo_ensure_editable_class(uuid,uuid,uuid,uuid) TO authenticated;

COMMIT;
 THEN 0
         ELSE public.klasse_class_number_from_name_v1(t.grade_level) END
  FROM tmp_selected_subjects t
  ON CONFLICT (escola_id, curso_id, nome) DO NOTHING;

  SELECT coalesce(max(cc.version), 0) + 1
    INTO v_new_version
    FROM public.curso_curriculos cc
   WHERE cc.escola_id = v_escola_id
     AND cc.curso_id = v_curso_id
     AND cc.ano_letivo_id = p_ano_letivo_id;

  CREATE TEMP TABLE tmp_curriculos (
    classe_id uuid PRIMARY KEY,
    curriculo_id uuid NOT NULL
  ) ON COMMIT DROP;

  WITH inserted_curriculos AS (
    INSERT INTO public.curso_curriculos (
      escola_id,
      curso_id,
      ano_letivo_id,
      status,
      version,
      classe_id,
      created_by
    )
    SELECT
      v_escola_id,
      v_curso_id,
      p_ano_letivo_id,
      'draft',
      v_new_version,
      c.id,
      v_actor_id
    FROM public.classes c
    JOIN (
      SELECT DISTINCT grade_level FROM tmp_selected_subjects
    ) g ON g.grade_level = c.nome
    WHERE c.escola_id = v_escola_id
      AND c.curso_id = v_curso_id
    RETURNING classe_id, id
  )
  INSERT INTO tmp_curriculos (classe_id, curriculo_id)
  SELECT classe_id, id
  FROM inserted_curriculos;

  SELECT tc.curriculo_id
    INTO v_new_curriculo_id
    FROM tmp_curriculos tc
   LIMIT 1;

  IF v_new_curriculo_id IS NULL THEN
    RAISE EXCEPTION 'DATA: Falha ao criar rascunho de currículo.';
  END IF;

  CREATE TEMP TABLE tmp_disciplinas (
    nome text PRIMARY KEY,
    disciplina_id uuid NOT NULL
  ) ON COMMIT DROP;

  FOR v_subject_name IN
    SELECT DISTINCT subject_name
      FROM tmp_selected_subjects
  LOOP
    SELECT dc.id
      INTO v_disciplina_id
      FROM public.disciplinas_catalogo dc
     WHERE dc.escola_id = v_escola_id
       AND lower(trim(dc.nome)) = lower(trim(v_subject_name))
     LIMIT 1;

    IF v_disciplina_id IS NULL THEN
      INSERT INTO public.disciplinas_catalogo (escola_id, nome)
      VALUES (v_escola_id, v_subject_name)
      RETURNING id INTO v_disciplina_id;
    END IF;

    INSERT INTO tmp_disciplinas (nome, disciplina_id)
    VALUES (v_subject_name, v_disciplina_id)
    ON CONFLICT (nome) DO UPDATE SET disciplina_id = EXCLUDED.disciplina_id;
  END LOOP;

  INSERT INTO public.curso_matriz (
    escola_id,
    curso_id,
    classe_id,
    disciplina_id,
    curso_curriculo_id,
    preset_subject_id,
    carga_horaria,
    carga_horaria_semanal,
    obrigatoria,
    classificacao,
    ordem,
    ativo,
    periodos_ativos,
    entra_no_horario,
    avaliacao_mode,
    status_completude,
    conta_para_media_med
  )
  SELECT
    v_escola_id,
    v_curso_id,
    c.id,
    d.disciplina_id,
    tc.curriculo_id,
    t.preset_subject_id,
    NULL,
    t.weekly_hours,
    true,
    'core',
    row_number() OVER (PARTITION BY c.id ORDER BY t.subject_name),
    true,
    ARRAY[1,2,3],
    true,
    'inherit_school',
    'incompleto',
    coalesce(t.conta_para_media_med, true)
  FROM tmp_selected_subjects t
  JOIN public.classes c
    ON c.escola_id = v_escola_id
   AND c.curso_id = v_curso_id
   AND c.nome = t.grade_level
  JOIN tmp_curriculos tc
    ON tc.classe_id = c.id
  JOIN tmp_disciplinas d
    ON d.nome = t.subject_name
  ON CONFLICT (escola_id, curso_id, classe_id, disciplina_id, curso_curriculo_id)
  DO UPDATE SET
    carga_horaria_semanal = EXCLUDED.carga_horaria_semanal,
    preset_subject_id = EXCLUDED.preset_subject_id,
    conta_para_media_med = EXCLUDED.conta_para_media_med,
    ativo = true,
    entra_no_horario = true,
    periodos_ativos = EXCLUDED.periodos_ativos,
    avaliacao_mode = EXCLUDED.avaliacao_mode,
    status_completude = EXCLUDED.status_completude;

  GET DIAGNOSTICS v_apply_rows = ROW_COUNT;
  IF v_apply_rows = 0 THEN
    RAISE EXCEPTION 'DATA: Falha ao aplicar matriz do currículo.';
  END IF;

  v_step_apply := jsonb_build_object('stage', 'apply', 'status', 'success');

  IF p_auto_publish THEN
    SELECT *
      INTO v_publish
      FROM public.curriculo_publish(
        v_escola_id,
        v_curso_id,
        p_ano_letivo_id,
        v_new_version,
        false,
        NULL
      )
     LIMIT 1;

    IF coalesce(v_publish.ok, false) IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'PUBLISH: %', coalesce(v_publish.message, 'Falha ao publicar currículo.');
    END IF;

    v_publish_payload := jsonb_build_object(
      'ok', v_publish.ok,
      'message', v_publish.message,
      'published_curriculo_id', v_publish.published_curriculo_id,
      'previous_published_curriculo_id', v_publish.previous_published_curriculo_id,
      'pendencias', v_publish.pendencias,
      'pendencias_count', v_publish.pendencias_count
    );
    v_step_publish := jsonb_build_object('stage', 'publish', 'status', 'success');
  ELSE
    v_step_publish := jsonb_build_object('stage', 'publish', 'status', 'skipped');
  END IF;

  SELECT count(*)
    INTO v_apply_rows
    FROM public.curso_matriz cm
   WHERE cm.escola_id = v_escola_id
     AND cm.curso_id = v_curso_id;

  IF v_apply_rows = 0 THEN
    v_backfill_inserted := public.curriculo_backfill_matriz_from_preset(v_escola_id, v_curso_id);
    IF coalesce(v_backfill_inserted, 0) <= 0 THEN
      RAISE EXCEPTION 'BACKFILL: Nenhuma disciplina gerada para o currículo.';
    END IF;
    v_matriz_payload := jsonb_build_object('ok', true, 'inserted', v_backfill_inserted);
    v_step_backfill := jsonb_build_object('stage', 'backfill_matriz', 'status', 'success');
  ELSE
    v_matriz_payload := NULL;
    v_step_backfill := jsonb_build_object('stage', 'backfill_matriz', 'status', 'skipped');
  END IF;

  IF p_generate_turmas THEN
    IF NOT p_auto_publish THEN
      v_turmas_payload := jsonb_build_object(
        'ok', true,
        'skipped', true,
        'message', 'Geração de turmas depende de currículo publicado (autoPublish=false).'
      );
      v_step_generate := jsonb_build_object('stage', 'generate_turmas', 'status', 'skipped');
    ELSE
      SELECT count(*)
        INTO v_turmas_existing
        FROM public.turmas t
       WHERE t.escola_id = v_escola_id
         AND t.curso_id = v_curso_id
         AND t.ano_letivo = v_ano_letivo;

      IF v_turmas_existing > 0 THEN
        v_turmas_payload := jsonb_build_object(
          'ok', true,
          'skipped', true,
          'message', 'Turmas já existentes.'
        );
        v_step_generate := jsonb_build_object('stage', 'generate_turmas', 'status', 'skipped');
      ELSE
        IF p_advanced_config IS NOT NULL AND (p_advanced_config ? 'turnos') THEN
          SELECT coalesce(jsonb_agg(x.turno), '["M"]'::jsonb)
            INTO v_turnos
            FROM (
              SELECT 'M'::text AS turno WHERE coalesce((p_advanced_config->'turnos'->>'manha')::boolean, false)
              UNION ALL
              SELECT 'T'::text AS turno WHERE coalesce((p_advanced_config->'turnos'->>'tarde')::boolean, false)
              UNION ALL
              SELECT 'N'::text AS turno WHERE coalesce((p_advanced_config->'turnos'->>'noite')::boolean, false)
            ) x;
          IF jsonb_array_length(v_turnos) = 0 THEN
            v_turnos := '["M"]'::jsonb;
          END IF;
        END IF;

        SELECT coalesce(
          jsonb_agg(
            jsonb_build_object(
              'classeId', c.id,
              'nome', c.nome,
              'quantidade', 1
            )
          ),
          '[]'::jsonb
        )
          INTO v_classes_payload
          FROM public.classes c
          JOIN (
            SELECT DISTINCT grade_level FROM tmp_selected_subjects
          ) g ON g.grade_level = c.nome
         WHERE c.escola_id = v_escola_id
           AND c.curso_id = v_curso_id;

        IF jsonb_array_length(v_classes_payload) = 0 THEN
          RAISE EXCEPTION 'GENERATE_TURMAS: Sem classes elegíveis para geração.';
        END IF;

        v_generation_params := jsonb_build_object(
          'cursoId', v_curso_id,
          'anoLetivo', v_ano_letivo,
          'classes', v_classes_payload,
          'turnos', v_turnos
        );

        v_turmas_payload := public.gerar_turmas_from_curriculo(
          v_escola_id,
          v_curso_id,
          v_ano_letivo,
          v_generation_params,
          coalesce(nullif(p_idempotency_key, ''), gen_random_uuid()::text)
        );

        IF coalesce((v_turmas_payload->>'ok')::boolean, false) IS DISTINCT FROM true THEN
          RAISE EXCEPTION 'GENERATE_TURMAS: %', coalesce(v_turmas_payload->>'message', 'Falha ao gerar turmas.');
        END IF;

        v_step_generate := jsonb_build_object('stage', 'generate_turmas', 'status', 'success');
      END IF;
    END IF;
  ELSE
    v_step_generate := jsonb_build_object('stage', 'generate_turmas', 'status', 'skipped');
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'status', 'success',
    'partial_failed', false,
    'presetKey', p_preset_key,
    'ano_letivo_id', p_ano_letivo_id,
    'applied', jsonb_build_object(
      'curso_id', v_curso_id,
      'curso_curriculo_id', v_new_curriculo_id,
      'version', v_new_version,
      'status', 'draft'
    ),
    'publish', v_publish_payload,
    'turmas', v_turmas_payload,
    'matriz', v_matriz_payload,
    'operation_status', jsonb_build_object(
      'apply', v_step_apply,
      'publish', v_step_publish,
      'backfill_matriz', v_step_backfill,
      'generate_turmas', v_step_generate
    ),
    'message', 'Instalação concluída com sucesso.'
  );
EXCEPTION
  WHEN OTHERS THEN
    RAISE EXCEPTION 'CURRICULO_INSTALL: %', SQLERRM;
END;
$function$;

-- Single transaction; no REST gap between creating a draft and copying its matrix.
CREATE OR REPLACE FUNCTION public.curriculo_ensure_editable_class(
  p_escola_id uuid, p_curso_id uuid, p_classe_id uuid, p_ano_letivo_id uuid DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $draft$
DECLARE
  v_year uuid;
  v_bound_year uuid;
  v_draft uuid;
  v_source uuid;
  v_version integer;
  v_rows integer;
BEGIN
  IF auth.uid() IS NULL OR p_escola_id IS NULL
    OR public.current_tenant_escola_id() IS DISTINCT FROM p_escola_id
    OR NOT COALESCE(public.user_has_role_in_school(p_escola_id,
      ARRAY['admin_escola','admin','admin_financeiro','admin_secretaria','diretor','super_admin','global_admin']),false)
  THEN RAISE EXCEPTION 'CURRICULO_FORBIDDEN' USING ERRCODE='42501'; END IF;

  PERFORM 1 FROM public.cursos c WHERE c.id=p_curso_id AND c.escola_id=p_escola_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'CURSO_NAO_ENCONTRADO'; END IF;
  SELECT c.ano_letivo_id INTO v_bound_year FROM public.classes c
    WHERE c.id=p_classe_id AND c.escola_id=p_escola_id AND c.curso_id=p_curso_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'CLASSE_NAO_ENCONTRADA'; END IF;
  v_year:=COALESCE(p_ano_letivo_id,v_bound_year);
  IF v_year IS NULL THEN
    SELECT y.id INTO v_year FROM public.anos_letivos y
    WHERE y.escola_id=p_escola_id AND y.ativo
    ORDER BY y.ano DESC,y.created_at DESC,y.id LIMIT 1;
  END IF;
  IF v_year IS NULL OR (v_bound_year IS NOT NULL AND v_bound_year<>v_year)
    OR NOT EXISTS(SELECT 1 FROM public.anos_letivos y WHERE y.id=v_year AND y.escola_id=p_escola_id)
  THEN RAISE EXCEPTION 'ANO_LECTIVO_INVALIDO'; END IF;

  IF (SELECT count(*) FROM public.curso_curriculos cc
    WHERE cc.escola_id=p_escola_id AND cc.curso_id=p_curso_id AND cc.classe_id=p_classe_id
      AND cc.ano_letivo_id=v_year AND cc.status='draft') > 1
  THEN RAISE EXCEPTION 'CURRICULO_RASCUNHOS_AMBIGUOS'; END IF;

  SELECT cc.id INTO v_draft FROM public.curso_curriculos cc
    WHERE cc.escola_id=p_escola_id AND cc.curso_id=p_curso_id AND cc.classe_id=p_classe_id
      AND cc.ano_letivo_id=v_year AND cc.status='draft'
    ORDER BY cc.version DESC,cc.id LIMIT 1;
  IF v_draft IS NOT NULL THEN
    IF NOT EXISTS(SELECT 1 FROM public.curso_matriz cm WHERE cm.escola_id=p_escola_id
      AND cm.curso_id=p_curso_id AND cm.classe_id=p_classe_id AND cm.curso_curriculo_id=v_draft)
    THEN RAISE EXCEPTION 'CURRICULO_RASCUNHO_VAZIO_REQUER_RECONCILIACAO'; END IF;
    RETURN jsonb_build_object('draftCurriculoId',v_draft,'anoLetivoId',v_year,'createdDraft',false);
  END IF;

  SELECT cc.id INTO v_source FROM public.curso_curriculos cc
    WHERE cc.escola_id=p_escola_id AND cc.curso_id=p_curso_id AND cc.classe_id=p_classe_id
      AND cc.ano_letivo_id=v_year AND cc.status='published' FOR SHARE;
  IF v_source IS NULL THEN RAISE EXCEPTION 'CURRICULO_BASE_NAO_INSTALADO'; END IF;
  SELECT COALESCE(max(cc.version),0)+1 INTO v_version FROM public.curso_curriculos cc
    WHERE cc.escola_id=p_escola_id AND cc.curso_id=p_curso_id AND cc.classe_id=p_classe_id AND cc.ano_letivo_id=v_year;
  INSERT INTO public.curso_curriculos(escola_id,curso_id,classe_id,ano_letivo_id,version,status,created_by)
    VALUES(p_escola_id,p_curso_id,p_classe_id,v_year,v_version,'draft',auth.uid()) RETURNING id INTO v_draft;
  INSERT INTO public.curso_matriz(escola_id,curso_id,classe_id,disciplina_id,curso_curriculo_id,
    carga_horaria,obrigatoria,ordem,ativo,carga_horaria_semanal,classificacao,periodos_ativos,
    entra_no_horario,avaliacao_mode,avaliacao_modelo_id,avaliacao_disciplina_id,status_completude,
    status_horario,status_avaliacao,conta_para_media_med,preset_subject_id,modelo_excecao_id)
  SELECT cm.escola_id,cm.curso_id,cm.classe_id,cm.disciplina_id,v_draft,
    cm.carga_horaria,cm.obrigatoria,cm.ordem,cm.ativo,cm.carga_horaria_semanal,cm.classificacao,cm.periodos_ativos,
    cm.entra_no_horario,cm.avaliacao_mode,cm.avaliacao_modelo_id,cm.avaliacao_disciplina_id,cm.status_completude,
    cm.status_horario,cm.status_avaliacao,cm.conta_para_media_med,cm.preset_subject_id,cm.modelo_excecao_id
  FROM public.curso_matriz cm WHERE cm.escola_id=p_escola_id AND cm.curso_id=p_curso_id
    AND cm.classe_id=p_classe_id AND cm.curso_curriculo_id=v_source;
  GET DIAGNOSTICS v_rows=ROW_COUNT;
  IF v_rows=0 THEN RAISE EXCEPTION 'CURRICULO_BASE_VAZIO'; END IF;
  RETURN jsonb_build_object('draftCurriculoId',v_draft,'anoLetivoId',v_year,'createdDraft',true);
END;
$draft$;
REVOKE ALL ON FUNCTION public.curriculo_ensure_editable_class(uuid,uuid,uuid,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.curriculo_ensure_editable_class(uuid,uuid,uuid,uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.super_admin_install_onboarding_curriculum(p_request_id uuid, p_escola_id uuid, p_ano_letivo_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE v_request record; v_claims text; v_result jsonb; v_preset text;
BEGIN
 IF auth.uid() IS NULL OR NOT coalesce(public.check_super_admin_role(),false) THEN
   RAISE EXCEPTION 'ONBOARDING_FORBIDDEN' USING ERRCODE='42501'; END IF;
 -- The global actor must pass the actual provisioned request and explicit
 -- school; the preset and calendar are derived from that request.
 SELECT r.escola_id,r.status,r.ano_letivo,r.curriculum_preset,r.financeiro INTO v_request
 FROM public.onboarding_requests r WHERE r.id=p_request_id FOR UPDATE;
 IF NOT FOUND OR v_request.status<>'activo' OR v_request.escola_id IS DISTINCT FROM p_escola_id OR p_escola_id IS NULL THEN
   RAISE EXCEPTION 'ONBOARDING_SCHOOL_MISMATCH' USING ERRCODE='42501'; END IF;
 v_preset:=coalesce(nullif(trim(v_request.curriculum_preset),''),nullif(trim(v_request.financeiro->>'curriculum_preset'),''));
 v_claims:=current_setting('request.jwt.claims',true);
 BEGIN
   PERFORM set_config('request.jwt.claims',jsonb_set(coalesce(nullif(v_claims,'')::jsonb,'{}'::jsonb),'{escola_id}',to_jsonb(p_escola_id),true)::text,true);
   IF public.current_tenant_escola_id() IS DISTINCT FROM p_escola_id OR NOT EXISTS(
     SELECT 1 FROM public.anos_letivos y WHERE y.escola_id=p_escola_id AND y.id=p_ano_letivo_id
       AND y.ano::text=v_request.ano_letivo AND y.ativo
   ) THEN RAISE EXCEPTION 'ONBOARDING_YEAR_MISMATCH' USING ERRCODE='23514'; END IF;
   IF v_preset IS NULL THEN
     PERFORM set_config('request.jwt.claims',coalesce(v_claims,''),true);
     RETURN jsonb_build_object('ok',true,'status','not_requested');
   END IF;
   v_result:=public.curriculo_install_orchestrated(p_escola_id,v_preset,p_ano_letivo_id,true,false,NULL,NULL,'onboarding:'||p_request_id::text);
   IF v_result->>'step'='already_published' THEN
     PERFORM set_config('request.jwt.claims',coalesce(v_claims,''),true);
     RETURN jsonb_build_object('ok',true,'status','already_published');
   END IF;
   IF coalesce((v_result->>'ok')::boolean,false) IS NOT TRUE THEN
     -- Roll back any partial writes on a logical failure, including a course
     -- upsert performed before the installer's already-published check.
     RAISE EXCEPTION USING ERRCODE='P0C02',MESSAGE=coalesce(v_result->>'code','ONBOARDING_CURRICULUM_PENDING');
   END IF;
   IF v_result->'operation_status'->'publish'->>'status' IS DISTINCT FROM 'success' THEN
     RAISE EXCEPTION 'ONBOARDING_PUBLICATION_NOT_CONFIRMED' USING ERRCODE='23514'; END IF;
   PERFORM set_config('request.jwt.claims',coalesce(v_claims,''),true);
   RETURN jsonb_build_object('ok',true,'status','published','result',v_result);
 EXCEPTION WHEN SQLSTATE 'P0C02' THEN
   -- The subtransaction restores claims and all writes automatically.
   RETURN jsonb_build_object('ok',false,'status','pending','message',SQLERRM);
 END;
END $function$;
REVOKE ALL ON FUNCTION public.super_admin_install_onboarding_curriculum(uuid,uuid,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.super_admin_install_onboarding_curriculum(uuid,uuid,uuid) TO authenticated;
COMMIT;
