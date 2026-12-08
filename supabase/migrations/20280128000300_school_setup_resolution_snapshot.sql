-- Forward-only: exact pending targets from canonical price resolution.
-- Public/partner handoffs remain summary-only. No data writes or new grants.
BEGIN;
DO $guard$ BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='klasse_private.school_operational_readiness_core(uuid,integer)'::regprocedure) IS DISTINCT FROM 'b520ff067de547f679ae97dac713cd45' THEN RAISE EXCEPTION 'SETUP_RESOLUTION_SOURCE_DRIFT: klasse_private.school_operational_readiness_core'; END IF;
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='klasse_private.school_setup_metrics_core(uuid,integer)'::regprocedure) IS DISTINCT FROM '33505e2fed855824b78ec3b01c85ef6f' THEN RAISE EXCEPTION 'SETUP_RESOLUTION_SOURCE_DRIFT: klasse_private.school_setup_metrics_core'; END IF;
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='public.get_school_setup_overview(uuid,integer)'::regprocedure) IS DISTINCT FROM '22d3903043212ce0233131f931c11f58' THEN RAISE EXCEPTION 'SETUP_RESOLUTION_SOURCE_DRIFT: public.get_school_setup_overview'; END IF;
END $guard$;

CREATE OR REPLACE FUNCTION klasse_private.school_operational_readiness_core(p_escola_id uuid, p_ano_letivo integer, p_include_resolution boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_escola record;
  v_ano_letivo_id uuid;
  v_ano_letivo integer;
  v_ano_ativo boolean := false;
  v_periodos_count integer := 0;
  v_periodos_overlap boolean := false;
  v_periodos_peso_total integer := 0;
  v_periodos_trava_invalid boolean := false;
  v_periodos_ok boolean := false;
  v_avaliacao_ok boolean := false;
  v_cursos_count integer := 0;
  v_cursos_ok boolean := false;
  v_curriculo_published_ok boolean := false;
  v_turmas_count integer := 0;
  v_turmas_sem_disciplinas integer := 0;
  v_turmas_ok boolean := false;
  v_iban_ok boolean := false;
  v_precos_count integer := 0;
  v_precos_ok boolean := false;
  v_financeiro_config_ok boolean := false;
  v_admin_count integer := 0;
  v_admin_ok boolean := false;
  v_professores_count integer := 0;
  v_professores_ok boolean := false;
  v_professor_consistency_high integer := 0;
  v_professor_consistency_ok boolean := false;
  v_horario_required_disciplinas integer := 0;
  v_horario_required_turmas integer := 0;
  v_slots_count integer := 0;
  v_slots_ok boolean := false;
  v_turmas_publicadas integer := 0;
  v_horarios_publicados_ok boolean := false;
  v_school_status_ok boolean := false;
  v_onboarding_setup_ok boolean := false;
  v_aluno_portal_ok boolean := false;
  v_admin_portal_ok boolean := false;
  v_professor_portal_ok boolean := false;
  v_academico_ok boolean := false;
  v_financeiro_ok boolean := false;
  v_equipe_ok boolean := false;
  v_horarios_ok boolean := false;
  v_portais_ok boolean := false;
  v_operational_ok boolean := false;
  v_matriculas_count integer := 0;
  v_blockers jsonb := '[]'::jsonb;
  v_price_missing integer := 0;
  v_price_targets jsonb := '[]'::jsonb;
  v_curriculum_targets jsonb := '[]'::jsonb;
  v_calendar_snapshot jsonb;
  v_calendar_scope_invalid boolean := false;
  v_med_profiles_missing integer := 0;
  v_med_profile_targets jsonb := '[]'::jsonb;
  v_zero_review integer := 0;
  v_finance_start_pending integer := 0;
  v_rooms_pending integer := 0;
  v_curriculum_pending integer := 0;
BEGIN
  SELECT
    e.id,
    e.status,
    e.onboarding_finalizado,
    e.needs_academic_setup,
    e.aluno_portal_enabled,
    e.dados_pagamento
  INTO v_escola
  FROM public.escolas e
  WHERE e.id = p_escola_id
  LIMIT 1;

  IF v_escola.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'school_not_found');
  END IF;

  IF p_ano_letivo IS NOT NULL THEN
    SELECT id, ano, ativo
      INTO v_ano_letivo_id, v_ano_letivo, v_ano_ativo
    FROM public.anos_letivos
    WHERE escola_id = p_escola_id
      AND ano = p_ano_letivo
    ORDER BY created_at DESC
    LIMIT 1;
  ELSE
    SELECT id, ano, ativo
      INTO v_ano_letivo_id, v_ano_letivo, v_ano_ativo
    FROM public.anos_letivos
    WHERE escola_id = p_escola_id
      AND ativo = true
    ORDER BY created_at DESC
    LIMIT 1;
  END IF;

  v_school_status_ok := coalesce(v_escola.status, '') NOT IN ('suspensa', 'excluida');
  v_onboarding_setup_ok := coalesce(v_escola.onboarding_finalizado, false) AND coalesce(v_escola.needs_academic_setup, true) = false;
  v_aluno_portal_ok := coalesce(v_escola.aluno_portal_enabled, false);
  v_iban_ok := nullif(trim(coalesce(v_escola.dados_pagamento->>'iban', '')), '') IS NOT NULL;

  IF v_ano_letivo_id IS NOT NULL THEN
    SELECT count(*)::int
      INTO v_periodos_count
    FROM public.periodos_letivos
    WHERE escola_id = p_escola_id
      AND ano_letivo_id = v_ano_letivo_id;

    SELECT EXISTS (
      SELECT 1
      FROM public.periodos_letivos p1
      JOIN public.periodos_letivos p2
        ON p1.id < p2.id
       AND p1.escola_id = p_escola_id
       AND p2.escola_id = p_escola_id
       AND p1.ano_letivo_id = v_ano_letivo_id
       AND p2.ano_letivo_id = v_ano_letivo_id
       AND p1.offering_id IS NOT DISTINCT FROM p2.offering_id
       AND daterange(p1.data_inicio, p1.data_fim, '[]') && daterange(p2.data_inicio, p2.data_fim, '[]')
    ) INTO v_periodos_overlap;

    SELECT CASE WHEN EXISTS (
      SELECT 1 FROM public.periodos_letivos p
      WHERE p.escola_id=p_escola_id AND p.ano_letivo_id=v_ano_letivo_id
      GROUP BY p.offering_id HAVING coalesce(sum(p.peso),0) NOT IN (0,100)
    ) THEN -1 ELSE 100 END INTO v_periodos_peso_total;

    SELECT EXISTS (
      SELECT 1
      FROM public.periodos_letivos pl
      WHERE pl.escola_id = p_escola_id
        AND pl.ano_letivo_id = v_ano_letivo_id
        AND pl.trava_notas_em IS NOT NULL
        AND (pl.trava_notas_em AT TIME ZONE 'Africa/Luanda')::date < pl.data_fim
    ) INTO v_periodos_trava_invalid;

    v_calendar_scope_invalid := EXISTS (
      SELECT 1 FROM public.periodos_letivos p WHERE p.escola_id=p_escola_id AND p.ano_letivo_id=v_ano_letivo_id AND p.offering_id IS NOT NULL
      AND (v_ano_letivo>=2026 OR NOT EXISTS (SELECT 1 FROM public.school_education_offerings o WHERE o.id=p.offering_id AND o.escola_id=p_escola_id AND o.status='active'))
    );
    v_periodos_ok := v_periodos_count > 0
      AND NOT v_calendar_scope_invalid
      AND (v_ano_letivo<2026 OR v_periodos_count=3)
      AND NOT v_periodos_overlap
      AND (v_periodos_peso_total IN (0, 100))
      AND NOT v_periodos_trava_invalid;

    SELECT EXISTS (
      SELECT 1
      FROM public.configuracoes_escola
      WHERE escola_id = p_escola_id
        AND modelo_avaliacao IS NOT NULL
    ) INTO v_avaliacao_ok;

    SELECT count(*)::int
      INTO v_cursos_count
    FROM public.cursos
    WHERE escola_id = p_escola_id;

    v_cursos_ok := v_cursos_count > 0;

    SELECT EXISTS (
      SELECT 1
      FROM public.curso_curriculos
      WHERE escola_id = p_escola_id
        AND ano_letivo_id = v_ano_letivo_id
        AND status = 'published'
    ) INTO v_curriculo_published_ok;

    SELECT count(*)::int
      INTO v_turmas_count
    FROM public.turmas
    WHERE escola_id = p_escola_id
      AND ano_letivo = v_ano_letivo;

    SELECT count(*)::int
      INTO v_turmas_sem_disciplinas
    FROM public.turmas t
    WHERE t.escola_id = p_escola_id
      AND t.ano_letivo = v_ano_letivo
      AND NOT EXISTS (
        SELECT 1
        FROM public.turma_disciplinas td
        WHERE td.escola_id = t.escola_id
          AND td.turma_id = t.id
      );

    v_turmas_ok := v_turmas_count > 0 AND v_turmas_sem_disciplinas = 0;

    SELECT count(*)::int
      INTO v_precos_count
    FROM public.financeiro_tabelas ft
    WHERE ft.escola_id = p_escola_id
      AND ft.ano_letivo = v_ano_letivo
      AND ft.dia_vencimento BETWEEN 1 AND 31
      AND (ft.valor_matricula IS NOT NULL OR ft.valor_mensalidade IS NOT NULL);

    v_precos_ok := v_precos_count > 0;

    SELECT count(*)::int
      INTO v_horario_required_disciplinas
    FROM public.turma_disciplinas td
    JOIN public.turmas t
      ON t.id = td.turma_id
     AND t.escola_id = td.escola_id
    LEFT JOIN public.curso_matriz cm
      ON cm.id = td.curso_matriz_id
    WHERE td.escola_id = p_escola_id
      AND t.ano_letivo = v_ano_letivo
      AND coalesce(td.entra_no_horario, cm.entra_no_horario, true) = true
      AND coalesce(td.carga_horaria_semanal, cm.carga_horaria_semanal, 0) > 0;

    SELECT count(DISTINCT td.turma_id)::int
      INTO v_horario_required_turmas
    FROM public.turma_disciplinas td
    JOIN public.turmas t
      ON t.id = td.turma_id
     AND t.escola_id = td.escola_id
    LEFT JOIN public.curso_matriz cm
      ON cm.id = td.curso_matriz_id
    WHERE td.escola_id = p_escola_id
      AND t.ano_letivo = v_ano_letivo
      AND coalesce(td.entra_no_horario, cm.entra_no_horario, true) = true
      AND coalesce(td.carga_horaria_semanal, cm.carga_horaria_semanal, 0) > 0;
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.configuracoes_financeiro cf
    WHERE cf.escola_id = p_escola_id
      AND cf.dia_vencimento_padrao BETWEEN 1 AND 31
  ) INTO v_financeiro_config_ok;

  SELECT count(*)::int
    INTO v_admin_count
  FROM public.escola_users eu
  WHERE eu.escola_id = p_escola_id
    AND coalesce(eu.papel, eu.role, '') IN ('admin_escola', 'admin', 'staff_admin', 'admin_financeiro');

  v_admin_ok := v_admin_count > 0;

  SELECT count(*)::int
    INTO v_professores_count
  FROM public.professores p
  WHERE p.escola_id = p_escola_id;

  v_professores_ok := v_professores_count > 0;

  SELECT count(*)::int
    INTO v_matriculas_count
  FROM public.matriculas m
  WHERE m.escola_id = p_escola_id;

  SELECT COALESCE(sum(total)::int, 0)
    INTO v_professor_consistency_high
  FROM public.check_professor_operational_consistency(p_escola_id, 20)
  WHERE severity = 'high';

  v_professor_consistency_ok := v_professores_ok AND v_professor_consistency_high = 0;

  SELECT count(*)::int
    INTO v_slots_count
  FROM public.horario_slots hs
  WHERE hs.escola_id = p_escola_id;

  v_slots_ok := v_horario_required_disciplinas = 0 OR v_slots_count > 0;

  IF v_horario_required_turmas > 0 THEN
    SELECT count(DISTINCT hv.turma_id)::int
      INTO v_turmas_publicadas
    FROM public.horario_versoes hv
    WHERE hv.escola_id = p_escola_id
      AND hv.status = 'publicada'
      AND hv.turma_id IN (
        SELECT DISTINCT td.turma_id
        FROM public.turma_disciplinas td
        JOIN public.turmas t
          ON t.id = td.turma_id
         AND t.escola_id = td.escola_id
        LEFT JOIN public.curso_matriz cm
          ON cm.id = td.curso_matriz_id
        WHERE td.escola_id = p_escola_id
          AND t.ano_letivo = v_ano_letivo
          AND coalesce(td.entra_no_horario, cm.entra_no_horario, true) = true
          AND coalesce(td.carga_horaria_semanal, cm.carga_horaria_semanal, 0) > 0
      )
      AND EXISTS (
        SELECT 1
        FROM public.quadro_horarios qh
        WHERE qh.escola_id = hv.escola_id
          AND qh.versao_id = hv.id
      );
  END IF;

  v_horarios_publicados_ok := v_horario_required_turmas = 0 OR v_turmas_publicadas = v_horario_required_turmas;

  v_admin_portal_ok := v_school_status_ok AND v_admin_ok AND v_onboarding_setup_ok;
  v_professor_portal_ok := v_school_status_ok AND v_professor_consistency_ok;

  v_academico_ok := v_ano_letivo_id IS NOT NULL
    AND v_ano_ativo
    AND v_periodos_ok
    AND v_avaliacao_ok
    AND v_cursos_ok
    AND v_curriculo_published_ok
    AND v_turmas_ok;

  IF v_ano_letivo_id IS NOT NULL THEN
    -- Resolve price once per distinct offer, not once per pupil. A zero
    -- price without explicit intent is a review, never a debt or an exemption.
    WITH offers AS (
      SELECT DISTINCT t.curso_id, t.classe_id
      FROM public.turmas t
      WHERE t.escola_id=p_escola_id AND t.ano_letivo=v_ano_letivo
    ), resolved AS (
      SELECT o.curso_id AS offer_course, o.classe_id AS offer_class, f.*,
        (f.id IS NULL OR f.valor_mensalidade IS NULL OR f.valor_mensalidade < 0) AS missing_amount,
        (f.id IS NULL OR f.dia_vencimento IS NULL OR f.dia_vencimento NOT BETWEEN 1 AND 31) AS missing_due
      FROM offers o
      LEFT JOIN LATERAL public.financeiro_resolver_preco_v1(p_escola_id,v_ano_letivo,o.curso_id,o.classe_id) f ON true
    ), classified AS (
      SELECT r.*, CASE WHEN missing_amount OR missing_due THEN 'preco'
        WHEN valor_mensalidade=0 AND NOT coalesce(propina_zero_confirmada,false) THEN 'gratuidade'
        ELSE NULL END AS reason
      FROM resolved r
    )
    SELECT count(*) FILTER (WHERE reason='preco'),
           count(*) FILTER (WHERE reason='gratuidade'),
           CASE WHEN p_include_resolution THEN coalesce(jsonb_agg(jsonb_build_object(
             'curso_id',r.offer_course,'classe_id',r.offer_class,
             'curso_nome',c.nome,'classe_nome',cl.nome,
             'reason',r.reason,'missing_amount',r.missing_amount,'missing_due',r.missing_due,
             'rule',CASE WHEN r.id IS NULL THEN NULL ELSE jsonb_build_object(
               'id',r.id,'curso_id',r.curso_id,'classe_id',r.classe_id,
               'valor_mensalidade',r.valor_mensalidade,'valor_matricula',r.valor_matricula,
               'valor_confirmacao',r.valor_confirmacao,'dia_vencimento',r.dia_vencimento,
               'multa_atraso_percentual',r.multa_atraso_percentual,
               'propina_zero_confirmada',r.propina_zero_confirmada,'updated_at',r.updated_at
             ) END
           ) ORDER BY c.nome,cl.nome,r.offer_course,r.offer_class) FILTER (WHERE r.reason IS NOT NULL),'[]'::jsonb)
           ELSE '[]'::jsonb END
    INTO v_price_missing,v_zero_review,v_price_targets
    FROM classified r
    LEFT JOIN public.cursos c ON p_include_resolution AND c.escola_id=p_escola_id AND c.id=r.offer_course
    LEFT JOIN public.classes cl ON p_include_resolution AND cl.escola_id=p_escola_id AND cl.id=r.offer_class;

    SELECT count(*) INTO v_finance_start_pending
    FROM public.matriculas m
    WHERE m.escola_id=p_escola_id AND m.ano_letivo=v_ano_letivo AND m.ativo IS TRUE
      AND m.import_id IS NOT NULL AND m.data_inicio_financeiro IS NULL;

    SELECT count(*) INTO v_rooms_pending
    FROM public.turmas t
    WHERE t.escola_id=p_escola_id AND t.ano_letivo=v_ano_letivo
      AND nullif(btrim(t.sala),'') IS NULL;

    WITH missing AS (
      SELECT t.curso_id,t.classe_id,count(*)::int AS turmas_count
      FROM public.turmas t
      WHERE t.escola_id=p_escola_id AND t.ano_letivo=v_ano_letivo
        AND NOT EXISTS (
          SELECT 1 FROM public.curso_curriculos cc
          WHERE cc.escola_id=t.escola_id AND cc.ano_letivo_id=v_ano_letivo_id
            AND cc.curso_id=t.curso_id AND cc.classe_id=t.classe_id AND cc.status='published'
        )
      GROUP BY t.curso_id,t.classe_id
    )
    SELECT coalesce(sum(o.turmas_count),0)::int,
      CASE WHEN p_include_resolution THEN coalesce(jsonb_agg(jsonb_build_object(
        'curso_id',o.curso_id,'classe_id',o.classe_id,'curso_nome',c.nome,'classe_nome',cl.nome,
        'turmas_count',o.turmas_count,'draft_version',draft.version,
        'preset_key',CASE WHEN NOT coalesce(c.is_custom,false) THEN c.curriculum_key END
      ) ORDER BY c.nome,cl.nome,o.curso_id,o.classe_id),'[]'::jsonb) ELSE '[]'::jsonb END
    INTO v_curriculum_pending,v_curriculum_targets
    FROM missing o
    LEFT JOIN public.cursos c ON p_include_resolution AND c.escola_id=p_escola_id AND c.id=o.curso_id
    LEFT JOIN public.classes cl ON p_include_resolution AND cl.escola_id=p_escola_id AND cl.id=o.classe_id
    LEFT JOIN LATERAL (
      SELECT cc.version FROM public.curso_curriculos cc
      WHERE p_include_resolution AND cc.escola_id=p_escola_id AND cc.ano_letivo_id=v_ano_letivo_id
        AND cc.curso_id=o.curso_id AND cc.classe_id=o.classe_id AND cc.status='draft'
      ORDER BY cc.version DESC LIMIT 1
    ) draft ON true;

    IF v_ano_letivo>=2026 THEN
      WITH course_scope AS (
        SELECT DISTINCT t.curso_id FROM public.turmas t
        WHERE t.escola_id=p_escola_id AND t.ano_letivo=v_ano_letivo AND t.curso_id IS NOT NULL
        UNION SELECT o.course_id FROM public.school_education_offerings o
        WHERE o.escola_id=p_escola_id AND o.status='active' AND o.course_id IS NOT NULL
      ), candidates AS (
        SELECT c.curso_id,o.id AS offering_id,o.education_subsystem,
          count(o.id) OVER(PARTITION BY c.curso_id) AS offering_count,
          t.id AS profile_id,t.nome AS profile_name,t.versao_documento,t.fonte_referencia,t.fonte_documento_url
        FROM course_scope c
        LEFT JOIN public.school_education_offerings o ON o.escola_id=p_escola_id AND o.course_id=c.curso_id AND o.status='active'
        LEFT JOIN public.school_offering_med_year_profiles m ON m.escola_id=p_escola_id AND m.offering_id=o.id AND m.ano_letivo_id=v_ano_letivo_id
        LEFT JOIN public.calendario_templates t ON t.id=m.calendar_profile_id AND t.ano_base=v_ano_letivo
          AND t.calendario_canonico_ano=v_ano_letivo AND t.subsistema=o.education_subsystem AND t.is_oficial AND t.estado='PUBLICADO'
          AND EXISTS(SELECT 1 FROM public.calendarios_oficiais_anos ca
            JOIN public.anos_letivos y ON y.id=v_ano_letivo_id AND y.escola_id=p_escola_id
            WHERE ca.ano_base=v_ano_letivo AND ca.estado='PUBLICADO'
              AND ca.versao_documento=t.versao_documento AND ca.data_inicio=t.data_inicio AND ca.data_fim=t.data_fim
              AND y.data_inicio=ca.data_inicio AND y.data_fim=ca.data_fim)
      ), classified AS (
        SELECT DISTINCT ON (curso_id) *, CASE
          WHEN offering_count=0 THEN 'OFFERING_MISSING'
          WHEN offering_count<>1 THEN 'OFFERING_AMBIGUOUS'
          WHEN profile_id IS NULL THEN 'OFFICIAL_PROFILE_MISSING_OR_INVALID'
          ELSE NULL END AS issue
        FROM candidates ORDER BY curso_id,offering_id
      )
      SELECT count(*) FILTER(WHERE r.issue IS NOT NULL),
        CASE WHEN p_include_resolution THEN coalesce(jsonb_agg(jsonb_build_object(
          'curso_id',r.curso_id,'curso_nome',c.nome,'offering_id',CASE WHEN r.offering_count=1 THEN r.offering_id END,
          'subsistema',CASE WHEN r.offering_count=1 THEN r.education_subsystem END,
          'profile_id',CASE WHEN r.issue IS NULL THEN r.profile_id END,
          'profile_name',CASE WHEN r.issue IS NULL THEN r.profile_name END,
          'source_version',CASE WHEN r.issue IS NULL THEN r.versao_documento END,
          'source_reference',CASE WHEN r.issue IS NULL THEN r.fonte_referencia END,
          'source_url',CASE WHEN r.issue IS NULL THEN r.fonte_documento_url END,
          'issue',r.issue,
          'activities',CASE WHEN r.issue IS NULL THEN coalesce((SELECT jsonb_agg(jsonb_build_object(
            'id',i.id,'tipo',i.tipo,'nome',i.nome,'numero',i.numero,'data_inicio',i.data_inicio,'data_fim',i.data_fim,
            'grade_codes',i.grade_codes,'education_subsystems',i.education_subsystems,'education_levels',i.education_levels,
            'cycles',i.cycles,'course_types',i.course_types,'applies_to_all_offerings',i.applies_to_all_offerings
          ) ORDER BY i.data_inicio,i.id) FROM public.calendario_template_items i
          WHERE i.template_id=r.profile_id AND i.tipo::text IN (
            'PROVA_TRIMESTRAL','EXAME_ORAL','EXAME_ESCRITO','EXAME_NACIONAL','EXAME_EXTRAORDINARIO',
            'CONSELHO_CLASSE','PUBLICACAO_PAUTA','ENCERRAMENTO_ANO_LETIVO'
          )), '[]'::jsonb) ELSE '[]'::jsonb END
        ) ORDER BY c.nome,r.curso_id),'[]'::jsonb) ELSE '[]'::jsonb END
      INTO v_med_profiles_missing,v_med_profile_targets
      FROM classified r LEFT JOIN public.cursos c ON p_include_resolution AND c.escola_id=p_escola_id AND c.id=r.curso_id;
    END IF;

    IF p_include_resolution AND NOT v_periodos_ok THEN
      WITH periods AS (
        SELECT p.*, coalesce(sum(p.peso) OVER (PARTITION BY p.offering_id),0) AS scope_weight
        FROM public.periodos_letivos p
        WHERE p.escola_id=p_escola_id AND p.ano_letivo_id=v_ano_letivo_id
      ), issues AS (
        SELECT p.*, (p.trava_notas_em IS NOT NULL AND (p.trava_notas_em AT TIME ZONE 'Africa/Luanda')::date < p.data_fim) AS invalid_lock,
          EXISTS(SELECT 1 FROM periods q WHERE q.id<>p.id AND q.offering_id IS NOT DISTINCT FROM p.offering_id
            AND daterange(q.data_inicio,q.data_fim,'[]') && daterange(p.data_inicio,p.data_fim,'[]')) AS overlap
        FROM periods p
      )
      SELECT jsonb_build_object('data_inicio',y.data_inicio,'data_fim',y.data_fim,
        'official_structure_invalid',v_ano_letivo>=2026 AND (v_calendar_scope_invalid OR v_periodos_count<>3 OR v_periodos_overlap OR v_periodos_peso_total NOT IN (0,100)),
        'periods',coalesce((SELECT jsonb_agg(jsonb_build_object(
          'id',i.id,'ano_letivo_id',i.ano_letivo_id,'tipo',i.tipo,'numero',i.numero,
          'data_inicio',i.data_inicio,'data_fim',i.data_fim,'peso',i.peso,'trava_notas_em',i.trava_notas_em,
          'offering_id',i.offering_id,'scope_weight',i.scope_weight,'invalid_lock',i.invalid_lock,'overlap',i.overlap,
          'updated_at',i.updated_at,
          'offering_name',(SELECT coalesce(c.nome,o.education_level) FROM public.school_education_offerings o LEFT JOIN public.cursos c ON c.id=o.course_id AND c.escola_id=o.escola_id WHERE o.id=i.offering_id AND o.escola_id=p_escola_id),
          'scope_invalid',i.offering_id IS NOT NULL AND (v_ano_letivo>=2026 OR NOT EXISTS (
            SELECT 1 FROM public.school_education_offerings o WHERE o.id=i.offering_id AND o.escola_id=p_escola_id AND o.status='active'
          ))
        ) ORDER BY i.offering_id,i.numero,i.id) FROM issues i),'[]'::jsonb))
      INTO v_calendar_snapshot
      FROM public.anos_letivos y WHERE y.escola_id=p_escola_id AND y.id=v_ano_letivo_id;
    END IF;
  END IF;

  -- The academic checklist owns the no-offer case.
  v_precos_ok := v_ano_letivo_id IS NOT NULL AND v_price_missing=0;
  v_curriculo_published_ok := v_curriculo_published_ok AND v_curriculum_pending=0;
  v_academico_ok := v_academico_ok AND v_curriculum_pending=0 AND v_med_profiles_missing=0;
  v_financeiro_ok := v_iban_ok AND v_precos_ok AND v_financeiro_config_ok
    AND v_zero_review=0 AND v_finance_start_pending=0;
  v_equipe_ok := v_admin_ok AND v_professores_ok AND v_professor_consistency_ok;
  v_horarios_ok := v_slots_ok AND v_horarios_publicados_ok;
  v_portais_ok := v_admin_portal_ok AND v_professor_portal_ok AND v_aluno_portal_ok;

  v_operational_ok := v_school_status_ok
    AND v_onboarding_setup_ok
    AND v_academico_ok
    AND v_financeiro_ok
    AND v_equipe_ok
    AND v_horarios_ok
    AND v_portais_ok;

  IF NOT v_school_status_ok THEN
    v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
      'code', 'SCHOOL_STATUS_BLOCKED',
      'area', 'lifecycle',
      'severity', 'critical',
      'title', 'Escola suspensa ou excluída',
      'detail', 'A escola precisa estar ativa para operar todos os portais.'
    ));
  END IF;

  IF NOT v_onboarding_setup_ok THEN
    v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
      'code', 'ONBOARDING_NOT_FINISHED',
      'area', 'lifecycle',
      'severity', 'critical',
      'title', 'Setup escolar ainda não finalizado',
      'detail', 'O wizard académico/financeiro do portal escolar ainda não foi concluído.'
    ));
  END IF;

  IF NOT v_academico_ok THEN
    IF v_ano_letivo_id IS NULL OR NOT v_ano_ativo THEN
      v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
        'code', 'ACADEMIC_YEAR_MISSING',
        'area', 'academico',
        'severity', 'critical',
        'title', 'Ano letivo ativo ausente',
        'detail', 'Defina um ano letivo ativo antes de considerar a escola operacional.'
      ));
    END IF;

    IF NOT v_periodos_ok THEN
      v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
        'code', 'ACADEMIC_PERIODS_INVALID',
        'area', 'academico',
        'severity', 'critical',
        'title', 'Períodos letivos inválidos',
        'detail', 'Revise períodos, pesos e travas de notas do ano ativo.'
      ));
    END IF;

    IF v_med_profiles_missing>0 THEN
      v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
        'code','ACADEMIC_MED_PROFILE_MISSING','area','academico','severity','critical',
        'title','Perfis oficiais por conciliar','detail',format('%s curso(s) sem perfil oficial válido para este ano lectivo.',v_med_profiles_missing)
      ));
    END IF;

    IF NOT v_avaliacao_ok THEN
      v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
        'code', 'ACADEMIC_EVALUATION_MISSING',
        'area', 'academico',
        'severity', 'high',
        'title', 'Modelo de avaliação não configurado',
        'detail', 'Avaliação e frequência precisam estar configuradas.'
      ));
    END IF;

    IF NOT v_cursos_ok THEN
      v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
        'code', 'ACADEMIC_COURSES_MISSING',
        'area', 'academico',
        'severity', 'high',
        'title', 'Estrutura de cursos ausente',
        'detail', 'A escola precisa ter cursos/estrutura académica cadastrados.'
      ));
    END IF;

    IF NOT v_curriculo_published_ok THEN
      v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
        'code', 'ACADEMIC_CURRICULUM_UNPUBLISHED',
        'area', 'academico',
        'severity', 'critical',
        'title', 'Currículo não publicado',
        'detail', 'O currículo precisa estar publicado para a operação académica.'
      ));
    END IF;

    IF NOT v_turmas_ok THEN
      v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
        'code', 'ACADEMIC_TURMAS_INVALID',
        'area', 'academico',
        'severity', 'critical',
        'title', 'Turmas não operacionais',
        'detail', 'Gere turmas válidas e garanta disciplinas vinculadas.'
      ));
    END IF;
  END IF;

  IF NOT v_financeiro_ok THEN
    IF NOT v_iban_ok THEN
      v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
        'code', 'FINANCE_IBAN_MISSING',
        'area', 'financeiro',
        'severity', 'high',
        'title', 'IBAN não configurado',
        'detail', 'A escola precisa de IBAN configurado para o setup financeiro.'
      ));
    END IF;

    IF v_price_missing > 0 THEN
      v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
        'code', 'FINANCE_PRICING_MISSING',
        'area', 'financeiro',
        'severity', 'critical',
        'title', 'Propinas ou vencimentos por definir',
        'detail', format('%s ofertas sem preço válido ou vencimento.',v_price_missing)
      ));
    END IF;

    IF NOT v_financeiro_config_ok THEN
      v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
        'code', 'FINANCE_CONFIG_MISSING',
        'area', 'financeiro',
        'severity', 'high',
        'title', 'Configurações financeiras incompletas',
        'detail', 'Defina vencimento padrão e parâmetros financeiros globais.'
      ));
    END IF;
  END IF;

  IF NOT v_equipe_ok THEN
    IF NOT v_admin_ok THEN
      v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
        'code', 'TEAM_ADMIN_MISSING',
        'area', 'equipe',
        'severity', 'critical',
        'title', 'Nenhum admin escolar vinculado',
        'detail', 'É necessário pelo menos um utilizador administrativo vinculado à escola.'
      ));
    END IF;

    IF NOT v_professores_ok THEN
      v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
        'code', 'TEAM_TEACHERS_MISSING',
        'area', 'equipe',
        'severity', 'high',
        'title', 'Nenhum professor cadastrado',
        'detail', 'Cadastre pelo menos um professor para liberar a operação docente.'
      ));
    END IF;

    IF v_professor_consistency_high > 0 THEN
      v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
        'code', 'TEAM_TEACHER_CONSISTENCY',
        'area', 'equipe',
        'severity', 'high',
        'title', 'Inconsistências operacionais de professores',
        'detail', 'Existem vínculos/alocações docentes inconsistentes que impedem a operação.'
      ));
    END IF;
  END IF;

  IF NOT v_horarios_ok THEN
    IF NOT v_slots_ok THEN
      v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
        'code', 'HORARIOS_SLOTS_MISSING',
        'area', 'horarios',
        'severity', 'high',
        'title', 'Slots de horário ausentes',
        'detail', 'Cadastre os slots necessários antes de publicar o quadro.'
      ));
    END IF;

    IF NOT v_horarios_publicados_ok THEN
      v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
        'code', 'HORARIOS_PUBLISH_MISSING',
        'area', 'horarios',
        'severity', 'high',
        'title', 'Quadro horário não publicado',
        'detail', 'As turmas que exigem horário ainda não têm uma versão publicada do quadro.'
      ));
    END IF;
  END IF;

  IF NOT v_portais_ok THEN
    IF NOT v_aluno_portal_ok THEN
      v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
        'code', 'PORTAL_ALUNO_DISABLED',
        'area', 'portais',
        'severity', 'medium',
        'title', 'Portal do aluno desativado',
        'detail', 'Ative o portal do aluno para concluir o readiness dos portais.'
      ));
    END IF;

    IF NOT v_professor_portal_ok THEN
      v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
        'code', 'PORTAL_PROFESSOR_BLOCKED',
        'area', 'portais',
        'severity', 'high',
        'title', 'Portal do professor indisponível',
        'detail', 'O portal do professor depende de docentes válidos e consistentes.'
      ));
    END IF;
  END IF;

  IF v_matriculas_count = 0 THEN
    v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
      'code', 'STUDENTS_MISSING',
      'area', 'alunos',
      'severity', 'medium',
      'title', 'Nenhum aluno matriculado',
      'detail', 'A escola não possui alunos cadastrados ou matriculados. Importe os alunos para iniciar as operações.'
    ));
  END IF;

  IF v_zero_review > 0 THEN
    v_blockers := v_blockers || jsonb_build_array(jsonb_build_object('code','FINANCE_ZERO_PRICE_REVIEW','area','financeiro','severity','high','title','Confirmar propinas a zero','detail','Existem ofertas com propina a zero. Confirme o preçário e as isenções antes de iniciar cobranças.'));
  END IF;
  IF v_finance_start_pending > 0 THEN
    v_blockers := v_blockers || jsonb_build_array(jsonb_build_object('code','FINANCE_START_PENDING','area','financeiro','severity','high','title','Início de cobrança por confirmar','detail',format('%s matrículas importadas aguardam confirmação da data de início financeiro.',v_finance_start_pending)));
  END IF;
  IF v_rooms_pending > 0 THEN
    -- Rooms are a review, not an admission or billing gate: some schools share
    -- rooms or allocate them through the timetable instead of a fixed homeroom.
    v_blockers := v_blockers || jsonb_build_array(jsonb_build_object('code','ACADEMIC_ROOMS_REVIEW','area','academico','severity','medium','title','Conferir salas das turmas','detail',format('%s turmas sem sala fixa associada.',v_rooms_pending)));
  END IF;
  IF v_curriculum_pending > 0 THEN
    v_blockers := v_blockers || jsonb_build_array(jsonb_build_object('code','ACADEMIC_OFFER_CURRICULUM_MISSING','area','academico','severity','high','title','Currículo por confirmar','detail',format('%s turmas não têm currículo publicado para a respectiva oferta e ano.',v_curriculum_pending)));
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'escola_id', p_escola_id,
    'ano_letivo', v_ano_letivo,
    'summary', jsonb_build_object(
      'school_status_ok', v_school_status_ok,
      'onboarding_setup_ok', v_onboarding_setup_ok,
      'academico_ok', v_academico_ok,
      'financeiro_ok', v_financeiro_ok,
      'equipe_ok', v_equipe_ok,
      'horarios_ok', v_horarios_ok,
      'portais_ok', v_portais_ok,
      'operational_ok', v_operational_ok
    ),
    'badges', jsonb_build_object(
      'ano_letivo_ok', v_ano_letivo_id IS NOT NULL AND v_ano_ativo,
      'periodos_ok', v_periodos_ok,
      'avaliacao_ok', v_avaliacao_ok,
      'cursos_ok', v_cursos_ok,
      'curriculo_published_ok', v_curriculo_published_ok,
      'turmas_ok', v_turmas_ok,
      'iban_ok', v_iban_ok,
      'precos_ok', v_precos_ok,
      'financeiro_config_ok', v_financeiro_config_ok,
      'admin_ok', v_admin_ok,
      'professores_ok', v_professores_ok,
      'professor_consistency_ok', v_professor_consistency_ok,
      'slots_ok', v_slots_ok,
      'horarios_publicados_ok', v_horarios_publicados_ok,
      'aluno_portal_ok', v_aluno_portal_ok,
      'admin_portal_ok', v_admin_portal_ok,
      'professor_portal_ok', v_professor_portal_ok
    ),
    'metrics', jsonb_build_object(
      'periodos_count', v_periodos_count,
      'cursos_count', v_cursos_count,
      'turmas_count', v_turmas_count,
      'turmas_sem_disciplinas', v_turmas_sem_disciplinas,
      'precos_count', v_precos_count,
      'ofertas_sem_preco', v_price_missing,
      'ofertas_preco_zero_revisao', v_zero_review,
      'matriculas_inicio_financeiro_pendente', v_finance_start_pending,
      'turmas_sem_sala', v_rooms_pending,
      'turmas_sem_curriculo_publicado', v_curriculum_pending,
      'cursos_sem_perfil_med',v_med_profiles_missing,
      'admin_count', v_admin_count,
      'professores_count', v_professores_count,
      'professor_consistency_high', v_professor_consistency_high,
      'horario_required_disciplinas', v_horario_required_disciplinas,
      'horario_required_turmas', v_horario_required_turmas,
      'slots_count', v_slots_count,
      'turmas_publicadas', v_turmas_publicadas
    ),
    'blockers', v_blockers
  ) || CASE WHEN p_include_resolution THEN jsonb_build_object('resolution',jsonb_build_object(
    'session_id',v_ano_letivo_id,'active',coalesce(v_ano_ativo,false),'prices',v_price_targets,
    'curricula',v_curriculum_targets,'calendar',v_calendar_snapshot,'official_profiles',v_med_profile_targets
  )) ELSE '{}'::jsonb END;
END;
$function$;
CREATE OR REPLACE FUNCTION klasse_private.school_operational_readiness_core(p_escola_id uuid, p_ano_letivo integer DEFAULT NULL)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=''
AS $$ SELECT klasse_private.school_operational_readiness_core(p_escola_id,p_ano_letivo,false) $$;
REVOKE ALL ON FUNCTION klasse_private.school_operational_readiness_core(uuid,integer) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION klasse_private.school_operational_readiness_core(uuid,integer,boolean) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION klasse_private.school_setup_metrics_core(
  p_escola_id uuid,
  p_ano_letivo integer,
  p_include_resolution boolean
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_readiness jsonb;
  v_badges jsonb;
  v_metrics jsonb;
  v_ano_letivo integer;
  v_ano_letivo_id uuid;
  v_ano_ativo boolean := false;
  v_periodos_count integer := 0;
  v_periodos_overlap boolean := false;
  v_periodos_peso_total integer := 0;
  v_periodos_trava_invalid boolean := false;
  v_periodos_ok boolean := false;
  v_avaliacao_ok boolean := false;
  v_curriculo_draft_ok boolean := false;
  v_curriculo_published_ok boolean := false;
  v_turmas_count integer := 0;
  v_turmas_sem_disciplinas integer := 0;
  v_turmas_ok boolean := false;
  v_blockers jsonb := '[]'::jsonb;
  v_stage text := 'SETUP_EMPTY';
  v_next_action jsonb;
  v_calendario_href text;
  v_avaliacao_href text;
  v_turmas_href text;
  v_setup_state jsonb;
BEGIN
  v_readiness := klasse_private.school_operational_readiness_core(p_escola_id, p_ano_letivo, p_include_resolution);
  IF coalesce((v_readiness->>'ok')::boolean, false) IS NOT TRUE THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error', coalesce(v_readiness->>'error', 'readiness_unavailable')
    );
  END IF;

  v_ano_letivo := COALESCE((v_readiness->>'ano_letivo')::integer, p_ano_letivo);
  v_badges := COALESCE(v_readiness->'badges', '{}'::jsonb);
  v_metrics := COALESCE(v_readiness->'metrics', '{}'::jsonb);

  SELECT a.id, COALESCE(a.ativo, false)
    INTO v_ano_letivo_id, v_ano_ativo
  FROM public.anos_letivos a
  WHERE a.escola_id = p_escola_id
    AND a.ano = v_ano_letivo
  ORDER BY a.created_at DESC
  LIMIT 1;

  IF v_ano_letivo_id IS NOT NULL THEN
    SELECT
      EXISTS (
        SELECT 1
        FROM public.periodos_letivos p1
        JOIN public.periodos_letivos p2
          ON p1.id < p2.id
         AND p1.escola_id = p_escola_id
         AND p2.escola_id = p_escola_id
         AND p1.ano_letivo_id = v_ano_letivo_id
         AND p2.ano_letivo_id = v_ano_letivo_id
         AND p1.offering_id IS NOT DISTINCT FROM p2.offering_id
         AND daterange(p1.data_inicio, p1.data_fim, '[]') && daterange(p2.data_inicio, p2.data_fim, '[]')
      ),
      CASE WHEN EXISTS (
        SELECT 1 FROM public.periodos_letivos pl
        WHERE pl.escola_id=p_escola_id AND pl.ano_letivo_id=v_ano_letivo_id
        GROUP BY pl.offering_id HAVING coalesce(sum(pl.peso),0) NOT IN (0,100)
      ) THEN -1 ELSE 100 END,
      EXISTS (
        SELECT 1
        FROM public.periodos_letivos pl
        WHERE pl.escola_id = p_escola_id
          AND pl.ano_letivo_id = v_ano_letivo_id
          AND pl.trava_notas_em IS NOT NULL
          AND (pl.trava_notas_em AT TIME ZONE 'Africa/Luanda')::date < pl.data_fim
      )
    INTO v_periodos_overlap, v_periodos_peso_total, v_periodos_trava_invalid;

    SELECT EXISTS (
      SELECT 1
      FROM public.curso_curriculos cc
      WHERE cc.escola_id = p_escola_id
        AND cc.ano_letivo_id = v_ano_letivo_id
        AND cc.status = 'draft'
    )
    INTO v_curriculo_draft_ok;
  END IF;

  v_periodos_count := COALESCE((v_metrics->>'periodos_count')::integer, 0);
  v_turmas_count := COALESCE((v_metrics->>'turmas_count')::integer, 0);
  v_turmas_sem_disciplinas := COALESCE((v_metrics->>'turmas_sem_disciplinas')::integer, 0);
  v_periodos_ok := COALESCE((v_badges->>'periodos_ok')::boolean, false);
  v_avaliacao_ok := COALESCE((v_badges->>'avaliacao_ok')::boolean, false);
  v_curriculo_published_ok := COALESCE((v_badges->>'curriculo_published_ok')::boolean, false);
  v_turmas_ok := COALESCE((v_badges->>'turmas_ok')::boolean, false);

  v_calendario_href := format('/escola/%s/admin/configuracoes/calendario', p_escola_id);
  v_avaliacao_href := format('/escola/%s/admin/configuracoes/avaliacao', p_escola_id);
  v_turmas_href := format('/escola/%s/admin/configuracoes/turmas', p_escola_id);

  IF v_ano_letivo_id IS NULL OR v_ano_ativo IS NOT TRUE THEN
    v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
      'code', 'NO_ACTIVE_ANO_LETIVO',
      'severity', 'P0',
      'title', 'Ano letivo ativo não encontrado',
      'detail', 'Defina um ano letivo ativo para continuar.',
      'fix_cta', jsonb_build_object('label', 'Configurar ano letivo', 'href', v_calendario_href)
    ));
  END IF;

  IF v_ano_letivo_id IS NOT NULL AND v_periodos_count = 0 THEN
    v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
      'code', 'PERIODOS_INVALID',
      'severity', 'P0',
      'title', 'Períodos letivos ausentes',
      'detail', 'Crie os períodos do ano letivo antes de avançar.',
      'fix_cta', jsonb_build_object('label', 'Configurar períodos', 'href', v_calendario_href)
    ));
  END IF;

  IF v_periodos_overlap THEN
    v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
      'code', 'PERIODOS_OVERLAP',
      'severity', 'P0',
      'title', 'Períodos sobrepostos',
      'detail', 'Revise as datas para evitar conflitos.',
      'fix_cta', jsonb_build_object('label', 'Rever períodos', 'href', v_calendario_href)
    ));
  END IF;

  IF v_periodos_peso_total NOT IN (0, 100) THEN
    v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
      'code', 'PESOS_NOT_100',
      'severity', 'P0',
      'title', 'Pesos dos períodos incoerentes',
      'detail', 'A soma dos pesos deve ser 100%.',
      'fix_cta', jsonb_build_object('label', 'Rever pesos', 'href', v_calendario_href)
    ));
  END IF;

  IF v_periodos_trava_invalid THEN
    v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
      'code', 'PERIODOS_INVALID',
      'severity', 'P0',
      'title', 'Data de fecho das notas inválida',
      'detail', 'A data de fecho das notas deve ser igual ou posterior ao fim do período.',
      'fix_cta', jsonb_build_object('label', 'Rever datas de fecho', 'href', v_calendario_href)
    ));
  END IF;

  IF v_ano_letivo_id IS NOT NULL AND NOT v_avaliacao_ok THEN
    v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
      'code', 'NO_AVALIACAO_MODEL',
      'severity', 'P1',
      'title', 'Modelo de avaliação pendente',
      'detail', 'Defina o modelo de avaliação e frequência.',
      'fix_cta', jsonb_build_object('label', 'Configurar avaliação', 'href', v_avaliacao_href)
    ));
  END IF;

  IF v_ano_letivo_id IS NOT NULL AND NOT v_curriculo_published_ok THEN
    v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
      'code', 'NO_CURRICULO_PUBLISHED',
      'severity', 'P0',
      'area', 'academico',
      'title', 'Currículos por concluir',
      'detail', 'Confirme os currículos em falta para as ofertas deste ano lectivo.',
      'fix_cta', jsonb_build_object('label', 'Rever currículos', 'href', v_turmas_href)
    ));
  END IF;

  IF v_ano_letivo_id IS NOT NULL AND v_turmas_count = 0 THEN
    v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
      'code', 'NO_TURMAS',
      'severity', 'P0',
      'title', 'Nenhuma turma gerada',
      'detail', 'Gere turmas a partir do currículo publicado.',
      'fix_cta', jsonb_build_object('label', 'Configurar turmas', 'href', v_turmas_href)
    ));
  END IF;

  IF v_ano_letivo_id IS NOT NULL AND v_turmas_sem_disciplinas > 0 THEN
    v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
      'code', 'TURMAS_MISSING_DISCIPLINAS',
      'severity', 'P0',
      'title', 'Turmas sem disciplinas',
      'detail', 'Associe as disciplinas em falta às turmas afectadas.',
      'fix_cta', jsonb_build_object('label', 'Rever disciplinas das turmas', 'href', v_turmas_href)
    ));
  END IF;

  IF v_ano_letivo_id IS NOT NULL AND v_ano_ativo THEN
    v_stage := 'SETUP_TEMPORAL_OK';
  END IF;
  IF v_periodos_ok AND v_avaliacao_ok THEN
    v_stage := 'SETUP_AVALIACAO_OK';
  END IF;
  IF v_curriculo_draft_ok THEN
    v_stage := 'SETUP_CURRICULO_DRAFT_OK';
  END IF;
  IF v_curriculo_published_ok THEN
    v_stage := 'SETUP_CURRICULO_PUBLISHED_OK';
  END IF;
  IF v_turmas_ok THEN
    v_stage := 'SETUP_TURMAS_OK';
  END IF;
  IF v_ano_ativo AND v_periodos_ok AND v_avaliacao_ok AND v_curriculo_published_ok AND v_turmas_ok THEN
    v_stage := 'SETUP_READY';
  END IF;

  v_next_action := jsonb_build_object(
    'key',
      CASE
        WHEN v_ano_letivo_id IS NULL OR v_ano_ativo IS NOT TRUE THEN 'CONFIGURE_ANO_LETIVO'
        WHEN NOT v_periodos_ok THEN 'CONFIGURE_PERIODOS'
        WHEN NOT v_avaliacao_ok THEN 'CONFIGURE_AVALIACAO'
        WHEN NOT v_curriculo_published_ok AND NOT v_curriculo_draft_ok THEN 'APPLY_PRESET'
        WHEN NOT v_curriculo_published_ok THEN 'PUBLISH_CURRICULO'
        WHEN NOT v_turmas_ok THEN 'GENERATE_TURMAS'
        ELSE 'RUN_VALIDATION'
      END,
    'label',
      CASE
        WHEN v_ano_letivo_id IS NULL OR v_ano_ativo IS NOT TRUE THEN 'Configurar ano letivo'
        WHEN NOT v_periodos_ok THEN 'Configurar períodos'
        WHEN NOT v_avaliacao_ok THEN 'Configurar avaliação'
        WHEN NOT v_curriculo_published_ok AND NOT v_curriculo_draft_ok THEN 'Configurar currículos em falta'
        WHEN NOT v_curriculo_published_ok THEN 'Publicar currículos em falta'
        WHEN NOT v_turmas_ok THEN 'Configurar turmas'
        ELSE 'Concluir configuração académica'
      END,
    'href',
      CASE
        WHEN v_ano_letivo_id IS NULL OR v_ano_ativo IS NOT TRUE THEN v_calendario_href
        WHEN NOT v_periodos_ok THEN v_calendario_href
        WHEN NOT v_avaliacao_ok THEN v_avaliacao_href
        WHEN NOT v_curriculo_published_ok AND NOT v_curriculo_draft_ok THEN v_turmas_href
        WHEN NOT v_curriculo_published_ok THEN v_turmas_href
        WHEN NOT v_turmas_ok THEN v_turmas_href
        ELSE format('/escola/%s/admin/configuracoes?setup=wizard&step=5', p_escola_id)
      END
  );

  IF v_stage = 'SETUP_READY' AND coalesce((v_readiness->'summary'->>'onboarding_setup_ok')::boolean, false) THEN
    v_next_action := NULL;
  END IF;

  v_setup_state := jsonb_build_object(
    'ok', true,
    'escola_id', p_escola_id,
    'ano_letivo', v_ano_letivo,
    'stage', v_stage,
    'badges', jsonb_build_object(
      'ano_letivo_ok', v_ano_letivo_id IS NOT NULL AND v_ano_ativo,
      'periodos_ok', v_periodos_ok,
      'avaliacao_ok', v_avaliacao_ok,
      'curriculo_draft_ok', v_curriculo_draft_ok,
      'curriculo_published_ok', v_curriculo_published_ok,
      'turmas_ok', v_turmas_ok
    ),
    'blockers', v_blockers,
    'next_action', v_next_action
  );

  RETURN jsonb_build_object(
    'ok', true,
    'setup_state', v_setup_state,
    'operational_readiness', v_readiness
  );
END;
$$;
CREATE OR REPLACE FUNCTION klasse_private.school_setup_metrics_core(p_escola_id uuid, p_ano_letivo integer DEFAULT NULL)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=''
AS $$ SELECT klasse_private.school_setup_metrics_core(p_escola_id,p_ano_letivo,false) $$;
REVOKE ALL ON FUNCTION klasse_private.school_setup_metrics_core(uuid,integer) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION klasse_private.school_setup_metrics_core(uuid,integer,boolean) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.get_school_setup_overview(
  p_escola_id uuid,
  p_ano_letivo integer DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF p_escola_id IS NULL THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  IF current_setting('role', true) IS DISTINCT FROM 'service_role' THEN
    IF auth.uid() IS NULL OR NOT coalesce(public.klasse_auth_session_live(), false) THEN
      RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
    END IF;
    IF NOT coalesce(public.check_super_admin_role(), false) AND (
      p_escola_id IS DISTINCT FROM public.current_tenant_escola_id()
      OR NOT coalesce(public.user_has_role_in_school(
        p_escola_id,
        ARRAY['admin_escola', 'admin', 'staff_admin', 'secretaria', 'admin_financeiro']
      ), false)
    ) THEN
      RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN klasse_private.school_setup_metrics_core(p_escola_id, p_ano_letivo,
    current_setting('role', true) = 'authenticated' AND auth.uid() IS NOT NULL AND (
      coalesce(public.check_super_admin_role(),false) OR coalesce(public.user_has_role_in_school(p_escola_id,ARRAY['admin_escola','admin','staff_admin','admin_financeiro','financeiro']),false)
    ));
END;
$$;
-- Extend the existing canonical writer; no new RPC or grants.
DO $deadline_guard$ BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='public.upsert_bulk_periodos_letivos(uuid,jsonb)'::regprocedure) IS DISTINCT FROM '2621b1f720cf3d8308427a7d90603439' THEN
    RAISE EXCEPTION 'ACADEMIC_DEADLINE_SOURCE_DRIFT';
  END IF;
END $deadline_guard$;
CREATE OR REPLACE FUNCTION public.upsert_bulk_periodos_letivos(p_escola_id uuid, p_periodos_data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_item jsonb;
  v_old public.periodos_letivos%ROWTYPE;
  v_new public.periodos_letivos%ROWTYPE;
  v_lock timestamptz;
  v_year integer;
  v_reason text;
  v_seen uuid[] := ARRAY[]::uuid[];
  v_results jsonb[] := ARRAY[]::jsonb[];
BEGIN
  -- Reuse the session authority when the school-staff security migration is installed.
  -- Do not allow SECURITY DEFINER to bypass its restrictive table policies.
  IF pg_catalog.to_regprocedure('public.klasse_auth_session_live()') IS NOT NULL THEN
    IF public.klasse_auth_session_live() IS DISTINCT FROM TRUE THEN
      RAISE EXCEPTION 'ACADEMIC_SESSION_NOT_LIVE' USING ERRCODE='42501';
    END IF;
  END IF;
  IF v_actor IS NULL OR public.current_tenant_escola_id() IS DISTINCT FROM p_escola_id
    OR public.user_has_role_in_school(p_escola_id,ARRAY['admin','admin_escola','diretor']) IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'ACADEMIC_PERIOD_FORBIDDEN' USING ERRCODE='42501';
  END IF;
  IF jsonb_typeof(p_periodos_data) IS DISTINCT FROM 'array'
    OR jsonb_array_length(p_periodos_data)>20 THEN
    RAISE EXCEPTION 'ACADEMIC_PERIOD_INVALID_PAYLOAD' USING ERRCODE='23514';
  END IF;
  PERFORM 1 FROM public.escolas WHERE id=p_escola_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ACADEMIC_SCHOOL_NOT_FOUND' USING ERRCODE='23503'; END IF;
  FOR v_item IN SELECT value FROM jsonb_array_elements(p_periodos_data) LOOP
    SELECT p.* INTO v_old
    FROM public.periodos_letivos p
    JOIN public.anos_letivos a ON a.id=p.ano_letivo_id AND a.escola_id=p.escola_id
    WHERE p.escola_id=p_escola_id AND a.ativo AND a.arquivado_em IS NULL
      AND p.ano_letivo_id=(v_item->>'ano_letivo_id')::uuid
      AND p.tipo::text=v_item->>'tipo' AND p.numero=(v_item->>'numero')::integer
      AND p.offering_id IS NOT DISTINCT FROM nullif(v_item->>'offering_id','')::uuid
    FOR UPDATE OF p;
    IF NOT FOUND OR v_old.id=ANY(v_seen)
      OR (v_item ? 'id' AND (v_item->>'id')::uuid IS DISTINCT FROM v_old.id)
      OR (v_item->>'data_inicio')::date IS DISTINCT FROM v_old.data_inicio
      OR (v_item->>'data_fim')::date IS DISTINCT FROM v_old.data_fim
      OR (v_item ? 'peso' AND (v_item->>'peso')::smallint IS DISTINCT FROM v_old.peso)
      OR (v_item ? 'source_template_id' AND (v_item->>'source_template_id')::uuid IS DISTINCT FROM v_old.source_template_id)
      OR (v_item ? 'source_item_id' AND (v_item->>'source_item_id')::uuid IS DISTINCT FROM v_old.source_item_id)
      OR (v_item ? 'source_version' AND (v_item->>'source_version') IS DISTINCT FROM v_old.source_version)
    THEN RAISE EXCEPTION 'ACADEMIC_PERIOD_CONTROLLED_WRITE_REQUIRED' USING ERRCODE='23514'; END IF;
    v_seen := array_append(v_seen,v_old.id);
    v_lock := CASE WHEN v_item ? 'trava_notas_em' THEN (v_item->>'trava_notas_em')::timestamptz ELSE v_old.trava_notas_em END;
    IF v_item ? 'expected_updated_at' AND (v_item->>'expected_updated_at')::timestamptz IS DISTINCT FROM v_old.updated_at THEN
      RAISE EXCEPTION 'ACADEMIC_DEADLINE_CONFLICT' USING ERRCODE='40001';
    END IF;
    IF v_lock IS NOT DISTINCT FROM v_old.trava_notas_em THEN
      v_results := array_append(v_results,to_jsonb(v_old));
      CONTINUE;
    END IF;
    IF NOT (v_item ? 'expected_updated_at') OR NOT (v_item ? 'id') OR NOT (v_item ? 'offering_id') THEN
      RAISE EXCEPTION 'ACADEMIC_DEADLINE_VERSION_REQUIRED' USING ERRCODE='23514';
    END IF;
    v_reason := btrim(coalesce(v_item->>'motivo',''));
    IF length(v_reason) NOT BETWEEN 5 AND 1000 THEN
      RAISE EXCEPTION 'ACADEMIC_DEADLINE_REASON_REQUIRED' USING ERRCODE='23514';
    END IF;
    IF v_lock IS NOT NULL AND (v_lock AT TIME ZONE 'Africa/Luanda')::date < v_old.data_fim THEN
      RAISE EXCEPTION 'ACADEMIC_DEADLINE_INVALID' USING ERRCODE='23514';
    END IF;
    SELECT a.ano INTO v_year FROM public.anos_letivos a
      WHERE a.id=v_old.ano_letivo_id AND a.escola_id=p_escola_id AND a.ativo AND a.arquivado_em IS NULL
      AND v_old.data_inicio>=a.data_inicio AND v_old.data_fim<=a.data_fim
      AND (NOT (v_item ? 'year_start') OR (v_item->>'year_start')::date=a.data_inicio)
      AND (NOT (v_item ? 'year_end') OR (v_item->>'year_end')::date=a.data_fim)
      FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'ACADEMIC_PERIOD_CONTROLLED_WRITE_REQUIRED' USING ERRCODE='23514'; END IF;
    IF v_old.offering_id IS NOT NULL THEN
      -- Official MED terms are shared; never create/authorize per-offer terms
      -- that the grade and publication engines cannot consume.
      IF v_year>=2026 OR NOT EXISTS (
        SELECT 1 FROM public.school_education_offerings o WHERE o.id=v_old.offering_id
          AND o.escola_id=p_escola_id AND o.status='active'
      ) THEN RAISE EXCEPTION 'ACADEMIC_OFFER_CALENDAR_RECONCILIATION_REQUIRED' USING ERRCODE='23514'; END IF;
    END IF;
    IF v_year>=2026 AND (
      (SELECT count(*) FROM public.periodos_letivos p WHERE p.escola_id=p_escola_id AND p.ano_letivo_id=v_old.ano_letivo_id)<>3
      OR EXISTS (
        SELECT 1 FROM public.periodos_letivos p
        LEFT JOIN public.calendario_template_items i ON i.id=p.source_item_id AND i.template_id=p.source_template_id
        WHERE p.escola_id=p_escola_id AND p.ano_letivo_id=v_old.ano_letivo_id
          AND (p.offering_id IS NOT NULL OR p.tipo::text<>'TRIMESTRE' OR p.numero NOT BETWEEN 1 AND 3
          OR p.source_template_id IS DISTINCT FROM v_old.source_template_id OR p.source_version IS DISTINCT FROM v_old.source_version
          OR i.id IS NULL OR i.tipo::text IS DISTINCT FROM 'PERIODO_LETIVO' OR i.numero IS DISTINCT FROM p.numero
          OR i.data_inicio IS DISTINCT FROM p.data_inicio OR i.data_fim IS DISTINCT FROM p.data_fim OR i.peso IS DISTINCT FROM p.peso)
      ) OR NOT EXISTS (
      SELECT 1 FROM public.calendario_template_items i
      JOIN public.calendario_templates t ON t.id=i.template_id
      JOIN public.calendarios_oficiais_anos c ON c.ano_base=t.ano_base
      JOIN public.anos_letivos a ON a.id=v_old.ano_letivo_id AND a.escola_id=p_escola_id
      WHERE t.id=v_old.source_template_id AND i.id=v_old.source_item_id
        AND c.ano_base=v_year AND c.estado='PUBLICADO' AND t.estado='PUBLICADO' AND t.is_oficial
        AND t.calendario_canonico_ano=v_year AND t.versao_documento=c.versao_documento
        AND v_old.source_version=c.versao_documento
        AND a.data_inicio=c.data_inicio AND a.data_fim=c.data_fim
        AND t.data_inicio=c.data_inicio AND t.data_fim=c.data_fim
        AND v_old.tipo::text='TRIMESTRE' AND i.tipo::text='PERIODO_LETIVO'
        AND i.numero=v_old.numero AND i.data_inicio=v_old.data_inicio AND i.data_fim=v_old.data_fim
        AND i.peso IS NOT DISTINCT FROM v_old.peso
      FOR SHARE OF i,t,c,a
    )) THEN RAISE EXCEPTION 'OFFICIAL_CALENDAR_SOURCE_MISMATCH' USING ERRCODE='23514'; END IF;
    UPDATE public.periodos_letivos SET trava_notas_em=v_lock,
      updated_at=greatest(clock_timestamp(),v_old.updated_at+interval '1 microsecond')
      WHERE escola_id=p_escola_id AND id=v_old.id RETURNING * INTO STRICT v_new;
    INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,before,after,portal,details)
      VALUES(p_escola_id,v_actor,'UPDATE','periodos_letivos',v_new.id::text,to_jsonb(v_old),to_jsonb(v_new),'admin',
        jsonb_build_object('motivo',v_reason,'offering_id',v_old.offering_id,'ano_letivo_id',v_old.ano_letivo_id));
    v_results := array_append(v_results,to_jsonb(v_new));
  END LOOP;
  RETURN jsonb_build_object('data',v_results);
END;
$function$;
REVOKE EXECUTE ON FUNCTION public.upsert_bulk_periodos_letivos(uuid,jsonb) FROM PUBLIC,anon;
-- Effective ordinary grade deadline, shared by all temporal guards.
-- The current official upper bound is unchanged: a later configured lock
-- cannot extend ordinary entry beyond the official end (Luanda midnight).
-- Pure function: no table access, no elevated privileges or new network reads.
CREATE FUNCTION public.academic_grade_deadline(p_end date,p_lock timestamptz)
RETURNS timestamptz LANGUAGE sql IMMUTABLE PARALLEL SAFE SECURITY INVOKER SET search_path='' AS $effective$
  SELECT CASE WHEN p_end IS NULL THEN NULL
    ELSE least(((p_end+1)::timestamp AT TIME ZONE 'Africa/Luanda'),p_lock) END;
$effective$;
REVOKE ALL ON FUNCTION public.academic_grade_deadline(date,timestamptz) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.academic_grade_deadline(date,timestamptz) TO authenticated,service_role;

CREATE FUNCTION public.academic_grade_window_state(p_start date,p_end date,p_lock timestamptz,p_at timestamptz)
RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE SECURITY INVOKER SET search_path='' AS $window$
  SELECT CASE
    WHEN p_start IS NULL OR p_end IS NULL OR p_start>p_end OR p_at IS NULL THEN 'unconfigured'
    WHEN (p_at AT TIME ZONE 'Africa/Luanda')::date<p_start THEN 'future'
    WHEN p_at>=public.academic_grade_deadline(p_end,p_lock)
      THEN CASE WHEN p_lock IS NOT NULL AND p_lock<=p_at THEN 'locked' ELSE 'past' END
    ELSE 'current' END;
$window$;
REVOKE ALL ON FUNCTION public.academic_grade_window_state(date,date,timestamptz,timestamptz) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.academic_grade_window_state(date,date,timestamptz,timestamptz) TO authenticated,service_role;

-- Resolve the exact annual binding for an official class. This verifies
-- provenance only: an activity date is not permission to launch or close grades.
-- Private, invoker, called by the already-authorized canonical writers.
CREATE FUNCTION internal.med_class_profile_id(p_school uuid,p_class uuid,p_year uuid,p_period uuid DEFAULT NULL)
RETURNS uuid LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $med$
  SELECT (array_agg(ct.id ORDER BY o.id))[1]
  FROM public.turmas t
  JOIN public.anos_letivos y ON y.id=t.session_id AND y.escola_id=t.escola_id
  JOIN public.school_education_offerings o ON o.escola_id=t.escola_id AND o.course_id=t.curso_id
  LEFT JOIN public.school_offering_med_year_profiles m ON m.escola_id=t.escola_id AND m.offering_id=o.id AND m.ano_letivo_id=y.id
  LEFT JOIN public.calendario_templates ct ON ct.id=m.calendar_profile_id
  LEFT JOIN public.calendarios_oficiais_anos c ON c.ano_base=y.ano
  WHERE t.id=p_class AND t.escola_id=p_school AND t.session_id=p_year
    AND t.ano_letivo_id=t.session_id AND t.ano_letivo=y.ano AND y.ano>=2026
    AND ((y.ativo IS TRUE AND o.status='active') OR (y.ativo IS FALSE AND m.offering_id IS NOT NULL))
  HAVING count(*)=1 AND bool_and(coalesce(
    ct.ano_base=y.ano AND ct.calendario_canonico_ano=y.ano AND ct.subsistema=o.education_subsystem
    AND ct.is_oficial AND ct.estado='PUBLICADO' AND c.estado='PUBLICADO'
    AND ct.versao_documento=c.versao_documento AND ct.data_inicio=c.data_inicio AND ct.data_fim=c.data_fim
    AND y.data_inicio=c.data_inicio AND y.data_fim=c.data_fim
    AND (p_period IS NULL OR EXISTS(
      SELECT 1 FROM public.periodos_letivos p
      JOIN public.calendario_templates source ON source.id=p.source_template_id
      JOIN public.calendario_template_items si ON si.id=p.source_item_id AND si.template_id=source.id
      JOIN public.calendario_template_items pi ON pi.template_id=ct.id AND pi.tipo::text='PERIODO_LETIVO' AND pi.numero=p.numero
      WHERE p.id=p_period AND p.escola_id=p_school AND p.ano_letivo_id=p_year AND p.tipo::text='TRIMESTRE'
        AND p.offering_id IS NULL AND p.numero BETWEEN 1 AND 3
        AND source.ano_base=y.ano AND source.calendario_canonico_ano=y.ano AND source.is_oficial AND source.estado='PUBLICADO'
        AND source.versao_documento=c.versao_documento AND p.source_version=c.versao_documento
        AND source.data_inicio=c.data_inicio AND source.data_fim=c.data_fim
        AND si.tipo::text='PERIODO_LETIVO' AND si.numero=p.numero AND si.data_inicio=p.data_inicio AND si.data_fim=p.data_fim
        AND si.peso IS NOT DISTINCT FROM p.peso
        AND pi.data_inicio=p.data_inicio AND pi.data_fim=p.data_fim AND pi.peso IS NOT DISTINCT FROM p.peso
    )),false));
$med$;
REVOKE ALL ON FUNCTION internal.med_class_profile_id(uuid,uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Transform the actual installed bodies, preserving existing search paths,
-- ACL, role checks, historical RAA and narrow Curtume documentary exceptions.
-- Only the known predecessor or the reviewed documentary successor is accepted.
DO $consumers$
DECLARE f regprocedure; body text; def text; before_sql text; after_sql text; allowed text[];
BEGIN
 FOR f,before_sql,after_sql,allowed IN VALUES
   ('public.guard_grade_period_source_and_window()'::regprocedure,
    '(v_today > v.ends OR (v.lock_at IS NOT NULL AND now() >= v.lock_at))',
     '(public.academic_grade_window_state(v.begins,v.ends,v.lock_at,now()) IN (''past'',''locked''))' ,
    ARRAY['740ca7d1be36407377a7e41fae646114','cbd33b7d09b6bee44a7e37cdd29f30de'])
 LOOP
   SELECT prosrc,pg_get_functiondef(oid) INTO STRICT body,def FROM pg_proc WHERE oid=f;
   IF NOT (md5(body)=ANY(allowed)) OR length(body)-length(replace(body,before_sql,''))<>length(before_sql) THEN
     RAISE EXCEPTION 'ACADEMIC_DEADLINE_CONSUMER_DRIFT: %',f;
   END IF;
   def:=replace(def,before_sql,after_sql);
   IF f='public.guard_grade_period_source_and_window()'::regprocedure THEN
     def:=replace(def,'pl.id AS period_id, pl.numero AS period_num, pl.ano_letivo_id AS period_year_id,',
       'pl.id AS period_id, pl.numero AS period_num, pl.ano_letivo_id AS period_year_id, pl.offering_id AS period_offering, t.curso_id AS turma_course,');
     def:=replace(def,'  IF v.turma_year = 2026 AND (',$scope$
  IF v.period_offering IS NOT NULL AND (v.turma_year>=2026 OR NOT EXISTS(
    SELECT 1 FROM public.school_education_offerings o WHERE o.id=v.period_offering
      AND o.escola_id=NEW.escola_id AND o.course_id=v.turma_course
  )) THEN RAISE EXCEPTION 'ACADEMIC_PERIOD_SCOPE_MISMATCH' USING ERRCODE='23514'; END IF;
  IF v.turma_year>=2026 AND internal.med_class_profile_id(NEW.escola_id,v.turma_id,v.turma_year_id,v.period_id) IS NULL THEN
    RAISE EXCEPTION 'ACADEMIC_MED_PROFILE_NOT_RECONCILED' USING ERRCODE='23514';
  END IF;
  IF v.turma_year >= 2026 AND ($scope$);
   END IF;
   EXECUTE def;
 END LOOP;
END $consumers$;

-- Assessment guard: keep audited historical/documentary exceptions and the
-- existing lock logic. Only reconcile the official class/period identity.
DO $assessment$
DECLARE f regprocedure:='public.guard_avaliacoes_when_turma_fechada()'::regprocedure; body text; def text;
BEGIN
 SELECT prosrc,pg_get_functiondef(oid) INTO STRICT body,def FROM pg_proc WHERE oid=f;
 IF md5(body) NOT IN ('b61c8ddb77c23b78a9b10567d66bc4bf','8fd9ecaf259609599c00926086a9f313')
   OR position('  SELECT status_fecho INTO v_status FROM public.turmas WHERE id = v_turma_id;' in body)=0
 THEN RAISE EXCEPTION 'ACADEMIC_ASSESSMENT_PROFILE_CONSUMER_DRIFT'; END IF;
 def:=replace(def,'  SELECT status_fecho INTO v_status FROM public.turmas WHERE id = v_turma_id;',$profile$
  IF NEW.ano_letivo>=2026 AND NEW.periodo_letivo_id IS NOT NULL AND NOT EXISTS(
    SELECT 1 FROM public.turmas t WHERE t.id=v_turma_id AND t.escola_id=NEW.escola_id AND t.ano_letivo=NEW.ano_letivo
      AND internal.med_class_profile_id(NEW.escola_id,t.id,t.session_id,NEW.periodo_letivo_id) IS NOT NULL
  ) THEN RAISE EXCEPTION 'ACADEMIC_MED_PROFILE_NOT_RECONCILED' USING ERRCODE='23514'; END IF;
  SELECT status_fecho INTO v_status FROM public.turmas WHERE id = v_turma_id;$profile$);
 EXECUTE def;
END $assessment$;

-- The annual outcome remains under GradeEngine and RAA. Check the source
-- profile only in ordinary academic finalisation, never manual withdrawal
-- or transfer, and never substitute an examination date for the result.
DO $annual$
DECLARE f regprocedure:='public.finalizar_matricula_blindada(uuid,uuid,text,boolean,text)'::regprocedure; body text; def text;
BEGIN
 SELECT prosrc,pg_get_functiondef(oid) INTO STRICT body,def FROM pg_proc WHERE oid=f;
 IF md5(body)<>'5122ea8adfddc5b8101edf723072d7c8' THEN RAISE EXCEPTION 'ACADEMIC_ANNUAL_CONSUMER_DRIFT'; END IF;
 def:=replace(def,'    v_grade := public.gradeengine_calcular_situacao(p_matricula_id);',$profile$
    IF v_matricula.ano_letivo>=2026 AND internal.med_class_profile_id(v_escola_id,v_matricula.turma_id,v_matricula.session_id,NULL) IS NULL THEN
      RAISE EXCEPTION 'ACADEMIC_MED_PROFILE_NOT_RECONCILED' USING ERRCODE='23514';
    END IF;
    v_grade := public.gradeengine_calcular_situacao(p_matricula_id);$profile$);
 EXECUTE def;
END $annual$;

-- Pauta reservation/conclusion use exact class/year/profile provenance.
-- No extra public RPC, no clock gate, and existing publication tokens,
-- evidence, completeness and idempotence remain the authority.
CREATE FUNCTION internal.guard_med_publication_profile()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $pub$
DECLARE v_class uuid; v_year uuid; v_base int;
BEGIN
 IF TG_TABLE_NAME='pautas_oficiais' THEN
   IF NEW.status NOT IN ('PROCESSING','SUCCESS') THEN RETURN NEW; END IF;
   IF TG_OP='UPDATE' AND NEW.status='SUCCESS' AND OLD.status='SUCCESS'
      AND NEW.turma_id IS NOT DISTINCT FROM OLD.turma_id
      AND NEW.periodo_letivo_id IS NOT DISTINCT FROM OLD.periodo_letivo_id
      AND NEW.escola_id IS NOT DISTINCT FROM OLD.escola_id
      AND NEW.pdf_path IS NOT DISTINCT FROM OLD.pdf_path AND NEW.generated_at IS NOT DISTINCT FROM OLD.generated_at THEN RETURN NEW; END IF;
   -- Restoring the previous official PDF after a failed render must not
   -- destroy evidence or strand a claim; a new success changes generated_at.
   IF TG_OP='UPDATE' AND NEW.status='SUCCESS' AND OLD.status='PROCESSING'
      AND nullif(OLD.pdf_path,'') IS NOT NULL AND OLD.generated_at IS NOT NULL
      AND NEW.pdf_path IS NOT DISTINCT FROM OLD.pdf_path
      AND NEW.generated_at IS NOT DISTINCT FROM OLD.generated_at
      AND NEW.turma_id IS NOT DISTINCT FROM OLD.turma_id
      AND NEW.periodo_letivo_id IS NOT DISTINCT FROM OLD.periodo_letivo_id
      AND NEW.escola_id IS NOT DISTINCT FROM OLD.escola_id THEN RETURN NEW; END IF;
   v_class:=NEW.turma_id;
 ELSE
   SELECT td.turma_id INTO v_class FROM public.turma_disciplinas td WHERE td.id=NEW.turma_disciplina_id AND td.escola_id=NEW.escola_id;
 END IF;
 SELECT t.session_id,t.ano_letivo INTO v_year,v_base FROM public.turmas t WHERE t.id=v_class AND t.escola_id=NEW.escola_id;
 IF (v_base>=2026 OR EXISTS(SELECT 1 FROM public.periodos_letivos p JOIN public.anos_letivos y ON y.id=p.ano_letivo_id AND y.escola_id=p.escola_id WHERE p.id=NEW.periodo_letivo_id AND y.ano>=2026))
   AND (NEW.periodo_letivo_id IS NULL OR internal.med_class_profile_id(NEW.escola_id,v_class,v_year,NEW.periodo_letivo_id) IS NULL) THEN
   RAISE EXCEPTION 'ACADEMIC_MED_PROFILE_NOT_RECONCILED' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $pub$;
REVOKE ALL ON FUNCTION internal.guard_med_publication_profile() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER trg_guard_med_pauta_profile
 BEFORE INSERT OR UPDATE OF status,periodo_letivo_id,turma_id,escola_id,pdf_path,generated_at ON public.pautas_oficiais
 FOR EACH ROW EXECUTE FUNCTION internal.guard_med_publication_profile();
CREATE TRIGGER trg_guard_med_pauta_conclusion_profile
 BEFORE INSERT OR UPDATE OF turma_disciplina_id,periodo_letivo_id,escola_id ON public.pauta_conclusoes
 FOR EACH ROW EXECUTE FUNCTION internal.guard_med_publication_profile();

-- Closure of one class must not rewrite the shared school deadline.
-- Retain invoker/RLS and original authority. The ordinary grade window must
-- have already closed; an early class-specific close needs a separate lock.
DO $closure$
DECLARE f regprocedure:='public.fechar_periodo_academico(uuid,uuid,uuid)'::regprocedure; def text; body text;
BEGIN
 SELECT prosrc,pg_get_functiondef(oid) INTO STRICT body,def FROM pg_proc WHERE oid=f;
 IF md5(body)<>'cc24c71c4f2c2c240e0b23d3e40ac446' THEN RAISE EXCEPTION 'ACADEMIC_CLOSURE_CONSUMER_DRIFT'; END IF;
 def:=replace(def,'IF NOT v_has_permission THEN','IF v_has_permission IS DISTINCT FROM TRUE THEN');
 def:=replace(def,'  INSERT INTO public.frequencia_status_periodo (',$check$
  IF v_actor_id IS NULL OR public.klasse_auth_session_live() IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'ACADEMIC_SESSION_NOT_LIVE' USING ERRCODE='42501';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.turmas t
    JOIN public.anos_letivos y ON y.id=t.session_id AND y.escola_id=t.escola_id
    JOIN public.periodos_letivos p ON p.ano_letivo_id=y.id AND p.escola_id=t.escola_id
    WHERE t.id=p_turma_id AND t.escola_id=v_escola_id AND y.ativo AND y.arquivado_em IS NULL
      AND p.id=p_periodo_letivo_id AND p.tipo::text='TRIMESTRE' AND p.offering_id IS NULL
      AND p.data_inicio IS NOT NULL AND p.data_inicio<=p.data_fim
      AND (y.ano<2026 OR EXISTS(
        SELECT 1 FROM public.calendario_templates ct JOIN public.calendario_template_items ci ON ci.template_id=ct.id
        JOIN public.calendarios_oficiais_anos c ON c.ano_base=y.ano
        WHERE ct.id=p.source_template_id AND ci.id=p.source_item_id AND ct.ano_base=y.ano AND ct.calendario_canonico_ano=y.ano
          AND ct.is_oficial AND ct.estado='PUBLICADO' AND c.estado='PUBLICADO'
          AND p.source_version=c.versao_documento AND ct.versao_documento=c.versao_documento
          AND ci.tipo::text='PERIODO_LETIVO' AND ci.numero=p.numero AND ci.data_inicio=p.data_inicio
          AND ci.data_fim=p.data_fim AND ci.peso IS NOT DISTINCT FROM p.peso
          AND ct.data_inicio=c.data_inicio AND ct.data_fim=c.data_fim
          AND y.data_inicio=c.data_inicio AND y.data_fim=c.data_fim
      ))
      AND public.academic_grade_window_state(p.data_inicio,p.data_fim,p.trava_notas_em,now()) IN ('past','locked')
  ) THEN RAISE EXCEPTION 'ACADEMIC_CLOSURE_WINDOW_NOT_CLOSED' USING ERRCODE='23514'; END IF;

  INSERT INTO public.frequencia_status_periodo ($check$);
 def:=replace(def,$old$  UPDATE public.periodos_letivos
  SET trava_notas_em = now()
  WHERE id = p_periodo_letivo_id AND escola_id = v_escola_id;
$old$,'');
 def:=replace(def,'Período fechado para frequências e notas.','Frequências consolidadas após o prazo efectivo de notas.');
 EXECUTE def;
END $closure$;
-- Annual bindings are read-only. Portal readers may see only the offering
-- of their own enrolment or their canonical teaching/director assignment.
-- Existing staff policy is unchanged; no service-role client is introduced.
CREATE POLICY annual_med_portal_reader ON public.school_offering_med_year_profiles
FOR SELECT TO authenticated USING (
  escola_id=(SELECT public.current_tenant_escola_id())
  AND (SELECT auth.uid()) IS NOT NULL
  AND (SELECT public.klasse_auth_session_live()) IS TRUE
  AND EXISTS (
    SELECT 1 FROM public.school_education_offerings o
    JOIN public.turmas t ON t.escola_id=o.escola_id AND t.curso_id=o.course_id
    WHERE o.id=school_offering_med_year_profiles.offering_id
      AND o.escola_id=school_offering_med_year_profiles.escola_id
      AND t.session_id=school_offering_med_year_profiles.ano_letivo_id
      AND t.ano_letivo_id=t.session_id
      AND (
        EXISTS(SELECT 1 FROM public.matriculas m
          JOIN public.anos_letivos y ON y.id=m.session_id AND y.escola_id=m.escola_id
          WHERE m.escola_id=t.escola_id AND m.turma_id=t.id AND m.session_id=t.session_id
            AND (m.ativo IS TRUE OR y.ativo IS FALSE)
            AND public.portal_user_can_access_aluno(m.aluno_id))
        OR EXISTS(SELECT 1 FROM public.professores p
          WHERE p.escola_id=t.escola_id AND p.profile_id=(SELECT auth.uid())
          AND (t.diretor_turma_id=p.id OR EXISTS(
            SELECT 1 FROM public.turma_disciplinas td
            JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
            JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id
            WHERE td.escola_id=t.escola_id AND td.turma_id=t.id AND td.professor_id=p.id
              AND cm.ativo IS TRUE AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id
              AND cc.ano_letivo_id=t.session_id AND cc.status='published'
          )))
      )
  )
);
-- BEGIN CONTEXTUAL CURRICULUM INSTALL
DO $contextual_install$
DECLARE def text;
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('public.curriculo_install_orchestrated(uuid,text,uuid,boolean,boolean,jsonb,jsonb,text)'))
    IS DISTINCT FROM '33d346136a7682a1b89d8a60fd22a50d'
  THEN RAISE EXCEPTION 'CURRICULO_CONTEXT_SOURCE_DRIFT'; END IF;
  SELECT pg_get_functiondef('public.curriculo_install_orchestrated(uuid,text,uuid,boolean,boolean,jsonb,jsonb,text)'::regprocedure) INTO def;
  def:=replace(def,$before$  v_curso_id uuid;$before$,$after$  v_curso_id uuid;
  v_context_class uuid;
  v_context_course uuid;
  v_context_grade text;
  v_context_mode boolean := coalesce(p_advanced_config ? 'contextual_class_id',false)
    OR coalesce(p_advanced_config ? 'contextual_course_id',false);$after$);
  def:=replace(def,$before$  IF p_auto_publish AND NOT coalesce$before$,$after$  IF v_context_mode THEN
    IF NOT coalesce(public.klasse_auth_session_live(),false)
      OR p_auto_publish IS DISTINCT FROM false OR p_generate_turmas IS DISTINCT FROM false
      OR p_custom_data IS NOT NULL OR jsonb_typeof(p_advanced_config) IS DISTINCT FROM 'object'
      OR (p_advanced_config - ARRAY['contextual_class_id','contextual_course_id']) <> '{}'::jsonb
      OR nullif(p_advanced_config->>'contextual_class_id','') IS NULL
      OR nullif(p_advanced_config->>'contextual_course_id','') IS NULL
    THEN RAISE EXCEPTION 'CURRICULO_CONTEXT_INVALIDO' USING ERRCODE='42501'; END IF;
    v_context_class := (p_advanced_config->>'contextual_class_id')::uuid;
    v_context_course := (p_advanced_config->>'contextual_course_id')::uuid;
  END IF;

  IF p_auto_publish AND NOT coalesce$after$);
  def:=replace(def,$before$  IF v_curso_id IS NULL THEN
  INSERT INTO public.cursos$before$,$after$  IF v_context_mode AND (v_curso_id IS DISTINCT FROM v_context_course OR NOT EXISTS(
    SELECT 1 FROM public.cursos c WHERE c.id=v_context_course AND c.escola_id=v_escola_id
      AND c.curriculum_key=p_preset_key AND NOT coalesce(c.is_custom,false)
  )) THEN RAISE EXCEPTION 'CURRICULO_CONTEXT_CURSO_INVALIDO' USING ERRCODE='23514'; END IF;
  IF v_curso_id IS NULL THEN
  INSERT INTO public.cursos$after$);
  def:=replace(def,$before$  SELECT EXISTS (
    SELECT 1 FROM public.curso_curriculos cc
    WHERE cc.escola_id = v_escola_id$before$,$after$  IF v_context_mode THEN
    IF NOT EXISTS(SELECT 1 FROM public.cursos c WHERE c.id=v_context_course AND c.escola_id=v_escola_id
      AND c.curriculum_key=p_preset_key AND NOT coalesce(c.is_custom,false))
    THEN RAISE EXCEPTION 'CURRICULO_CONTEXT_CURSO_INVALIDO' USING ERRCODE='23514'; END IF;
    -- Same course/year transaction lock as edition and publication. Recheck
    -- the exact existing class after acquiring it; never create a class.
    PERFORM 1 FROM public.anos_letivos y WHERE y.id=p_ano_letivo_id
      AND y.escola_id=v_escola_id AND y.ativo IS TRUE AND y.arquivado_em IS NULL FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'CURRICULUM_YEAR_NOT_ACTIVE'; END IF;
    SELECT c.nome INTO v_context_grade FROM public.classes c
      WHERE c.id=v_context_class AND c.escola_id=v_escola_id AND c.curso_id=v_curso_id
        AND (c.ano_letivo_id IS NULL OR c.ano_letivo_id=p_ano_letivo_id) FOR SHARE;
    IF NOT FOUND OR nullif(btrim(v_context_grade),'') IS NULL
    THEN RAISE EXCEPTION 'CURRICULO_CONTEXT_CLASSE_INVALIDA'; END IF;
    IF EXISTS(SELECT 1 FROM public.curso_curriculos cc
      WHERE cc.escola_id=v_escola_id AND cc.curso_id=v_curso_id AND cc.ano_letivo_id=p_ano_letivo_id
        AND (cc.classe_id=v_context_class OR cc.classe_id IS NULL))
      OR EXISTS(SELECT 1 FROM public.curso_matriz cm
        WHERE cm.escola_id=v_escola_id AND cm.curso_id=v_curso_id
          AND (cm.classe_id=v_context_class OR cm.classe_id IS NULL) AND cm.curso_curriculo_id IS NULL)
    THEN RAISE EXCEPTION 'CURRICULO_CONTEXT_BASE_EXISTENTE'; END IF;
    p_advanced_config:=jsonb_build_object('classes',jsonb_build_array(v_context_grade));
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.curso_curriculos cc
    WHERE cc.escola_id = v_escola_id$after$);
  def:=replace(def,$before$  IF v_published_exists OR EXISTS ($before$,$after$  IF NOT v_context_mode AND (v_published_exists OR EXISTS ($after$);
  def:=replace(def,$before$      AND cm.curso_curriculo_id IS NULL
  ) THEN
    RETURN jsonb_build_object($before$,$after$      AND cm.curso_curriculo_id IS NULL
  )) THEN
    RETURN jsonb_build_object($after$);
  def:=replace(def,$before$  INSERT INTO public.classes (escola_id, curso_id, nome, numero, ordem)$before$,$after$  IF NOT v_context_mode THEN
  INSERT INTO public.classes (escola_id, curso_id, nome, numero, ordem)$after$);
  def:=replace(def,$before$  ON CONFLICT (escola_id, curso_id, nome) DO NOTHING;$before$,$after$  ON CONFLICT (escola_id, curso_id, nome) DO NOTHING;
  END IF;$after$);
  def:=replace(def,$before$      AND c.curso_id = v_curso_id
    RETURNING classe_id, id$before$,$after$      AND c.curso_id = v_curso_id
      AND (NOT v_context_mode OR c.id=v_context_class)
    RETURNING classe_id, id$after$);
  def:=replace(def,$before$    SELECT dc.id
      INTO v_disciplina_id$before$,$after$    IF v_context_mode AND (SELECT count(*) FROM public.disciplinas_catalogo dc
      WHERE dc.escola_id=v_escola_id AND lower(trim(dc.nome))=lower(trim(v_subject_name)))>1
    THEN RAISE EXCEPTION 'CURRICULO_CONTEXT_CATALOGO_AMBIGUO'; END IF;
    SELECT dc.id
      INTO v_disciplina_id$after$);
  def:=replace(def,$before$  v_matrix_count := v_apply_rows;$before$,$after$  IF v_context_mode AND (v_apply_rows<>(SELECT count(*) FROM tmp_selected_subjects)
    OR (SELECT count(*) FROM tmp_curriculos)<>1
    OR NOT EXISTS(SELECT 1 FROM tmp_curriculos WHERE classe_id=v_context_class))
  THEN RAISE EXCEPTION 'CURRICULO_CONTEXT_MATRIZ_INVALIDA'; END IF;
  v_matrix_count := v_apply_rows;$after$);
  def:=replace(def,$before$  SELECT count(*)
    INTO v_apply_rows
    FROM public.curso_matriz cm$before$,$after$  IF v_context_mode THEN
    -- Stop after preparing the scoped draft; never execute course-wide
    -- backfill, publish or turma generation in contextual mode.
    RETURN jsonb_build_object('ok',true,'status','success','ano_letivo_id',p_ano_letivo_id,
      'applied',jsonb_build_object('curso_id',v_curso_id,'classe_id',v_context_class,
        'curso_curriculo_id',v_new_curriculo_id,'version',v_new_version,'status','draft',
        'classes_count',v_class_count,'subjects_count',v_subject_count,'matrix_count',v_matrix_count),
      'message','Currículo base da classe preparado.');
  END IF;

  SELECT count(*)
    INTO v_apply_rows
    FROM public.curso_matriz cm$after$);
  EXECUTE def;
END $contextual_install$;
CREATE FUNCTION public.curriculo_install_contextual_class(
  p_escola_id uuid,p_curso_id uuid,p_classe_id uuid,p_ano_letivo_id uuid,p_preset_key text,p_idempotency_key text
) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=''
AS $$ SELECT public.curriculo_install_orchestrated(p_escola_id,p_preset_key,p_ano_letivo_id,
  false,false,NULL,jsonb_build_object('contextual_class_id',p_classe_id,'contextual_course_id',p_curso_id),p_idempotency_key) $$;
REVOKE ALL ON FUNCTION public.curriculo_install_contextual_class(uuid,uuid,uuid,uuid,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.curriculo_install_contextual_class(uuid,uuid,uuid,uuid,text,text) TO authenticated;
-- END CONTEXTUAL CURRICULUM INSTALL

NOTIFY pgrst,'reload schema';
COMMIT;
