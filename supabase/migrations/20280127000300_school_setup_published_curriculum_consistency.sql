-- Forward-only: a published curriculum satisfies configuration; drafts remain a factual badge.
BEGIN;
DO $guard$ BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'klasse_private.school_setup_metrics_core(uuid,integer)'::regprocedure) IS DISTINCT FROM 'f5fc2d3dba5d16dff97feb1b0837b71e' THEN RAISE EXCEPTION 'Unexpected setup metrics definition'; END IF;
END $guard$;

CREATE OR REPLACE FUNCTION klasse_private.school_setup_metrics_core(
  p_escola_id uuid,
  p_ano_letivo integer DEFAULT NULL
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
  v_readiness := klasse_private.school_operational_readiness_core(p_escola_id, p_ano_letivo);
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
         AND daterange(p1.data_inicio, p1.data_fim, '[]') && daterange(p2.data_inicio, p2.data_fim, '[]')
      ),
      COALESCE((
        SELECT SUM(pl.peso)
        FROM public.periodos_letivos pl
        WHERE pl.escola_id = p_escola_id
          AND pl.ano_letivo_id = v_ano_letivo_id
          AND pl.peso IS NOT NULL
      ), 0)::integer,
      EXISTS (
        SELECT 1
        FROM public.periodos_letivos pl
        WHERE pl.escola_id = p_escola_id
          AND pl.ano_letivo_id = v_ano_letivo_id
          AND pl.trava_notas_em IS NOT NULL
          AND pl.trava_notas_em::date < pl.data_fim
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

REVOKE ALL ON FUNCTION klasse_private.school_setup_metrics_core(uuid, integer)
  FROM PUBLIC, anon, authenticated, service_role;

COMMIT;
