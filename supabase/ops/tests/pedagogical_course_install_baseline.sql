-- Exact catalogue function bodies captured from homologation for disposable fixture only.
-- Not a migration. Candidate preflight verifies four baseline hashes.
CREATE OR REPLACE FUNCTION public.curriculo_install_orchestrated(p_escola_id uuid, p_preset_key text, p_ano_letivo_id uuid, p_auto_publish boolean DEFAULT false, p_generate_turmas boolean DEFAULT true, p_custom_data jsonb DEFAULT NULL::jsonb, p_advanced_config jsonb DEFAULT NULL::jsonb, p_idempotency_key text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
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
    conta_para_media_med boolean,
    grupo_opcao_turma text,
    classificacao text NOT NULL
  ) ON COMMIT DROP;

  -- Explicit school intent keyed by stable preset subject UUID, never names.
  IF p_advanced_config ? 'subjectOptionsByPresetId' AND
     jsonb_typeof(p_advanced_config->'subjectOptionsByPresetId') IS DISTINCT FROM 'object'
  THEN RAISE EXCEPTION 'CURRICULAR_COHORT_CONFIG_INVALID' USING ERRCODE='23514'; END IF;
  INSERT INTO tmp_selected_subjects (preset_subject_id, grade_level, subject_name, weekly_hours, conta_para_media_med, grupo_opcao_turma, classificacao)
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
    b.conta_para_media_med,
    p_advanced_config->'subjectOptionsByPresetId'->b.preset_subject_id::text->>'group',
    coalesce(p_advanced_config->'subjectOptionsByPresetId'->b.preset_subject_id::text->>'classification','core')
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

  IF EXISTS (
    SELECT 1 FROM jsonb_each(coalesce(p_advanced_config->'subjectOptionsByPresetId','{}'::jsonb)) o
    WHERE jsonb_typeof(o.value) IS DISTINCT FROM 'object'
       OR NOT EXISTS(SELECT 1 FROM tmp_selected_subjects t WHERE t.preset_subject_id::text=o.key)
       OR (o.value - ARRAY['group','classification']) <> '{}'::jsonb
       OR (o.value ? 'group' AND jsonb_typeof(o.value->'group') NOT IN ('string','null'))
       OR (o.value ? 'classification' AND jsonb_typeof(o.value->'classification') <> 'string')
  ) OR EXISTS (
    SELECT 1 FROM tmp_selected_subjects t
    WHERE t.classificacao NOT IN ('core','complementar','optativa')
       OR (t.grupo_opcao_turma IS NOT NULL AND
           (t.grupo_opcao_turma !~ '^[a-z][a-z0-9_-]{0,63}$' OR t.classificacao<>'optativa'))
  ) THEN RAISE EXCEPTION 'CURRICULAR_COHORT_CONFIG_INVALID' USING ERRCODE='23514'; END IF;
  -- Generic class/turn generation has no explicit per-turma choice. Do not
  -- generate grouped offerings until the canonical generator receives choices.
  IF p_auto_publish AND p_generate_turmas AND EXISTS (
    SELECT 1 FROM tmp_selected_subjects WHERE grupo_opcao_turma IS NOT NULL
  ) THEN RAISE EXCEPTION 'CURRICULAR_COHORT_EXPLICIT_GENERATION_REQUIRED' USING ERRCODE='23514'; END IF;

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
    CASE WHEN t.grade_level ~* '^pré[-[:space:]]*escolar$' THEN 0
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
    conta_para_media_med,
    grupo_opcao_turma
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
    t.classificacao <> 'optativa',
    t.classificacao,
    row_number() OVER (PARTITION BY c.id ORDER BY t.subject_name),
    true,
    ARRAY[1,2,3],
    true,
    'inherit_school',
    'incompleto',
    coalesce(t.conta_para_media_med, true),
    t.grupo_opcao_turma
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
    grupo_opcao_turma = EXCLUDED.grupo_opcao_turma,
    classificacao = EXCLUDED.classificacao,
    obrigatoria = EXCLUDED.obrigatoria,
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

CREATE OR REPLACE FUNCTION public.curriculo_self_service_allowed_v1(p_escola_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
DECLARE v_role text; v_authority jsonb;
BEGIN
 IF public.safe_auth_uid() IS NULL OR p_escola_id IS NULL
 OR public.current_tenant_escola_id() IS DISTINCT FROM p_escola_id
 THEN RETURN false; END IF;
 SELECT eu.papel INTO v_role FROM public.escola_users eu
 WHERE eu.escola_id=p_escola_id AND eu.user_id=public.safe_auth_uid();
 IF v_role IN ('diretor','diretor_pedagogico') THEN
   -- A class publication must never materialize only a subset of its turmas
   -- because of a polo visibility boundary. Keep this rollout closed there.
   IF cc_security.is_enforced(p_escola_id) IS DISTINCT FROM false THEN RETURN false; END IF;
   v_authority:=public.klasse_institutional_membership_authority(p_escola_id);
   RETURN coalesce(v_authority->>'user_id'=public.safe_auth_uid()::text
     AND v_authority->>'school_id'=p_escola_id::text
     AND v_authority->>'membership_role'=v_role
     AND v_authority->'capabilities' ? 'curriculum.manage',false);
 END IF;
 IF v_role IS NULL THEN RETURN coalesce(public.check_super_admin_role(),false); END IF;
 RETURN coalesce(public.user_has_role_in_school(p_escola_id,
 ARRAY['admin_escola','admin','admin_financeiro','admin_secretaria','diretor','super_admin','global_admin']),false);
END $function$;

CREATE OR REPLACE FUNCTION public.ensure_k12_course_offering(p_escola_id uuid, p_course_id uuid, p_curriculum_preset_id text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_subsystem text;
  v_level text;
  v_year integer;
  v_profile uuid;
  v_matches integer;
  v_offering uuid;
  v_existing integer;
BEGIN
  IF auth.uid() IS NULL OR NOT public.user_has_role_in_school(
      p_escola_id,
      ARRAY['admin_escola','secretaria','admin','staff_admin','admin_financeiro']
    ) THEN
    RAISE EXCEPTION 'AUTH: Permissão negada para esta escola.' USING ERRCODE='42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.cursos c
     WHERE c.id=p_course_id AND c.escola_id=p_escola_id
       AND c.curriculum_key=p_curriculum_preset_id
  ) THEN
    RAISE EXCEPTION 'CURRICULUM_PRESET_MISMATCH: O curso não pertence ao preset ou à escola.';
  END IF;

  SELECT map.education_subsystem,map.education_level
    INTO v_subsystem,v_level
  FROM public.curriculum_preset_calendar_contract map
  WHERE map.preset_id=p_curriculum_preset_id;
  IF v_subsystem IS NULL THEN
    RAISE EXCEPTION 'CURRICULUM_CALENDAR_MAPPING_REQUIRED: Preset global sem classificação MED.';
  END IF;

  SELECT a.ano INTO v_year
  FROM public.anos_letivos a
  WHERE a.escola_id=p_escola_id AND a.ativo IS TRUE
  ORDER BY a.ano DESC LIMIT 1;
  IF v_year IS NULL THEN
    RAISE EXCEPTION 'ACADEMIC_YEAR_NOT_CONFIGURED: Configure o ano letivo antes de instalar o curso.';
  END IF;

  -- Legacy 2025 schools receive the earliest supported published catalog
  -- profile for future application, without mutating their historic year.
  -- From 2026 onward never silently substitute another school year.
  IF v_year < 2026 THEN v_year := 2026; END IF;

  SELECT count(*),min(t.id::text)::uuid
    INTO v_matches,v_profile
  FROM public.calendario_templates t
  JOIN public.calendarios_oficiais_anos parent
    ON parent.ano_base=t.calendario_canonico_ano
  WHERE t.ano_base=v_year AND t.subsistema=v_subsystem
    AND t.is_oficial IS TRUE AND t.estado='PUBLICADO'
    AND parent.estado='PUBLICADO'
    AND t.data_inicio=parent.data_inicio AND t.data_fim=parent.data_fim
    AND t.versao_documento=parent.versao_documento;

  IF v_matches<>1 OR v_profile IS NULL THEN
    RAISE EXCEPTION 'OFFICIAL_CALENDAR_PROFILE_NOT_UNIQUE: Ano %, subsistema %, perfis %.',
      v_year,v_subsystem,v_matches;
  END IF;

  -- Protect against two parallel installers choosing to create a second
  -- active offering for the same course.
  PERFORM pg_advisory_xact_lock(hashtext(p_escola_id::text),hashtext(p_course_id::text));

  SELECT count(*) INTO v_existing
  FROM public.school_education_offerings o
  WHERE o.escola_id=p_escola_id AND o.course_id=p_course_id AND o.status='active';
  IF v_existing>1 THEN
    RAISE EXCEPTION 'COURSE_OFFERING_AMBIGUOUS: Mais de uma oferta ativa neste curso.';
  END IF;

  SELECT o.id INTO v_offering
  FROM public.school_education_offerings o
  WHERE o.escola_id=p_escola_id AND o.course_id=p_course_id
  ORDER BY (o.status='active') DESC,o.updated_at DESC,o.id DESC
  LIMIT 1 FOR UPDATE;

  IF v_offering IS NULL THEN
    INSERT INTO public.school_education_offerings (
      escola_id,education_subsystem,education_level,course_id,
      curriculum_preset_id,grades,calendar_profile_id,
      classification_source,classification_reason,status
    ) VALUES (
      p_escola_id,v_subsystem,v_level,p_course_id,
      p_curriculum_preset_id,ARRAY[]::text[],v_profile,
      'KLASSE_GLOBAL_CATALOG',
      'Classificação global do preset e perfil MED do ano letivo.', 'active'
    ) RETURNING id INTO v_offering;
  ELSE
    UPDATE public.school_education_offerings
    SET education_subsystem=v_subsystem,education_level=v_level,
        curriculum_preset_id=p_curriculum_preset_id,
        calendar_profile_id=v_profile,
        classification_source='KLASSE_GLOBAL_CATALOG',
        classification_reason='Classificação global do preset e perfil MED do ano letivo.',
        status='active',updated_at=now()
    WHERE id=v_offering AND escola_id=p_escola_id;
  END IF;
  RETURN v_offering;
END;
$function$;

CREATE OR REPLACE FUNCTION public.guard_course_calendar_profile()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_template record;
BEGIN
  SELECT t.subsistema,t.ano_base,t.calendario_canonico_ano
  INTO v_template
  FROM public.calendario_templates t WHERE t.id=NEW.calendar_profile_id;
  IF NOT FOUND OR v_template.subsistema IS DISTINCT FROM NEW.education_subsystem OR
      (v_template.ano_base >= 2026 AND v_template.calendario_canonico_ano IS NULL) THEN
    RAISE EXCEPTION 'COURSE_CALENDAR_PROFILE_MISMATCH: O perfil não corresponde à oferta educativa.';
  END IF;
  IF NEW.course_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.cursos c
    WHERE c.id=NEW.course_id AND c.escola_id=NEW.escola_id
  ) THEN
    RAISE EXCEPTION 'COURSE_CALENDAR_PROFILE_MISMATCH: Curso fora da escola.';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.lock_curriculo_install(p_escola_id uuid, p_preset_key text, p_ano_letivo_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_escola_id uuid := public.current_tenant_escola_id();
begin
  if v_escola_id is null then
    raise exception 'tenant not resolved';
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended(
      v_escola_id::text || ':' || coalesce(p_preset_key, '') || ':' || coalesce(p_ano_letivo_id::text, ''),
      0
    )
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.validate_education_offering_calendar_profile()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_subsystem text;
BEGIN
  SELECT subsistema INTO v_subsystem
  FROM public.calendario_templates
  WHERE id = NEW.calendar_profile_id;

  IF v_subsystem IS NULL THEN
    RAISE EXCEPTION 'Template regulatório inexistente para a oferta educativa.';
  END IF;
  IF v_subsystem <> NEW.education_subsystem THEN
    RAISE EXCEPTION 'Template % incompatível com o subsistema %.', v_subsystem, NEW.education_subsystem;
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.validate_k12_offering_curriculum_preset()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_course_key text;
BEGIN
  IF NEW.course_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT c.curriculum_key INTO v_course_key
  FROM public.cursos c
  WHERE c.id = NEW.course_id
    AND c.escola_id = NEW.escola_id;

  IF v_course_key IS NULL OR NEW.curriculum_preset_id IS DISTINCT FROM v_course_key THEN
    RAISE EXCEPTION 'A oferta K12 exige correspondência exata entre curso e curriculum preset.';
  END IF;
  RETURN NEW;
END;
$function$;
