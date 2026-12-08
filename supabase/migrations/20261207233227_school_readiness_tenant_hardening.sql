-- Incremental readiness migration; no historical replay.
-- Based on production definitions inspected 2026-12-07; abort on drift.
BEGIN;
DO $guard$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='public.get_influencer_member_portal_by_session(uuid,text)'::regprocedure) IS DISTINCT FROM 'b560b1d74e64216dcf3b74aec50982e5' THEN RAISE EXCEPTION 'READINESS_SOURCE_DRIFT: get_influencer_member_portal_by_session'; END IF;
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='public.get_onboarding_public_handoff(text)'::regprocedure) IS DISTINCT FROM 'eff41aa5c3347606ec686b3ae26409d5' THEN RAISE EXCEPTION 'READINESS_SOURCE_DRIFT: get_onboarding_public_handoff'; END IF;
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='public.get_school_operational_readiness(uuid,integer)'::regprocedure) IS DISTINCT FROM '7be10756cc1d73e1d1b501b19fbe96a5' THEN RAISE EXCEPTION 'READINESS_SOURCE_DRIFT: get_school_operational_readiness'; END IF;
  IF to_regprocedure('klasse_private.school_operational_readiness_core(uuid,integer)') IS NOT NULL THEN RAISE EXCEPTION 'READINESS_CORE_ALREADY_EXISTS'; END IF;
END;
$guard$;

-- A confirmed free offer is explicit intent, not a default or an individual scholarship.
-- Do not backfill confirmation or generate/reprice a charge.
ALTER TABLE public.financeiro_tabelas ADD COLUMN propina_zero_confirmada boolean NOT NULL DEFAULT false;
ALTER TABLE public.financeiro_tabelas ADD CONSTRAINT financeiro_tabelas_zero_confirmado_check
  CHECK (NOT propina_zero_confirmada OR valor_mensalidade=0);

CREATE FUNCTION klasse_private.guard_confirmed_zero_price()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path TO ''
AS $zero$
BEGIN
  IF TG_OP='INSERT' THEN
    IF NEW.propina_zero_confirmada THEN
      RAISE EXCEPTION 'Confirme a propina a zero na regra criada.' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.valor_mensalidade IS DISTINCT FROM OLD.valor_mensalidade
     OR NEW.escola_id IS DISTINCT FROM OLD.escola_id
     OR NEW.ano_letivo IS DISTINCT FROM OLD.ano_letivo
     OR NEW.curso_id IS DISTINCT FROM OLD.curso_id
     OR NEW.classe_id IS DISTINCT FROM OLD.classe_id
     OR NEW.session_id IS DISTINCT FROM OLD.session_id THEN
    NEW.propina_zero_confirmada:=false;
    RETURN NEW;
  END IF;
  IF NEW.propina_zero_confirmada AND NOT OLD.propina_zero_confirmada THEN
    IF NEW.valor_mensalidade IS DISTINCT FROM 0::numeric THEN
      RAISE EXCEPTION 'A regra não tem propina a zero.' USING ERRCODE='23514';
    END IF;
    IF auth.uid() IS NULL OR NOT coalesce(public.klasse_auth_session_live(),false)
       OR NEW.escola_id IS DISTINCT FROM public.current_tenant_escola_id()
       OR NOT coalesce(public.user_has_role_in_school(NEW.escola_id,ARRAY['admin','admin_escola','staff_admin','admin_financeiro','financeiro']),false) THEN
      RAISE EXCEPTION 'forbidden' USING ERRCODE='42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$zero$;
REVOKE ALL ON FUNCTION klasse_private.guard_confirmed_zero_price() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER trg_financeiro_confirmed_zero_guard BEFORE INSERT OR UPDATE ON public.financeiro_tabelas
FOR EACH ROW EXECUTE FUNCTION klasse_private.guard_confirmed_zero_price();

CREATE OR REPLACE FUNCTION klasse_private.school_operational_readiness_core(p_escola_id uuid, p_ano_letivo integer DEFAULT NULL::integer)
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
       AND daterange(p1.data_inicio, p1.data_fim, '[]') && daterange(p2.data_inicio, p2.data_fim, '[]')
    ) INTO v_periodos_overlap;

    SELECT COALESCE(SUM(peso), 0)::int
      INTO v_periodos_peso_total
    FROM public.periodos_letivos
    WHERE escola_id = p_escola_id
      AND ano_letivo_id = v_ano_letivo_id
      AND peso IS NOT NULL;

    SELECT EXISTS (
      SELECT 1
      FROM public.periodos_letivos pl
      WHERE pl.escola_id = p_escola_id
        AND pl.ano_letivo_id = v_ano_letivo_id
        AND pl.trava_notas_em IS NOT NULL
        AND pl.trava_notas_em::date < pl.data_fim
    ) INTO v_periodos_trava_invalid;

    v_periodos_ok := v_periodos_count > 0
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
      SELECT o.*, f.id, f.valor_mensalidade, f.dia_vencimento, f.propina_zero_confirmada
      FROM offers o
      LEFT JOIN LATERAL public.financeiro_resolver_preco_v1(p_escola_id,v_ano_letivo,o.curso_id,o.classe_id) f ON true
    )
    SELECT count(*) FILTER (WHERE id IS NULL OR valor_mensalidade IS NULL OR valor_mensalidade < 0 OR dia_vencimento IS NULL OR dia_vencimento NOT BETWEEN 1 AND 31),
           count(*) FILTER (WHERE id IS NOT NULL AND valor_mensalidade=0 AND dia_vencimento BETWEEN 1 AND 31 AND NOT coalesce(propina_zero_confirmada,false))
    INTO v_price_missing,v_zero_review FROM resolved;

    SELECT count(*) INTO v_finance_start_pending
    FROM public.matriculas m
    WHERE m.escola_id=p_escola_id AND m.ano_letivo=v_ano_letivo AND m.ativo IS TRUE
      AND m.import_id IS NOT NULL AND m.data_inicio_financeiro IS NULL;

    SELECT count(*) INTO v_rooms_pending
    FROM public.turmas t
    WHERE t.escola_id=p_escola_id AND t.ano_letivo=v_ano_letivo
      AND nullif(btrim(t.sala),'') IS NULL;

    SELECT count(*) INTO v_curriculum_pending
    FROM public.turmas t
    WHERE t.escola_id=p_escola_id AND t.ano_letivo=v_ano_letivo
      AND NOT EXISTS (
        SELECT 1 FROM public.curso_curriculos cc
        WHERE cc.escola_id=t.escola_id AND cc.ano_letivo_id=v_ano_letivo_id
          AND cc.curso_id=t.curso_id AND cc.classe_id=t.classe_id AND cc.status='published'
      );
  END IF;

  v_precos_ok := v_precos_ok AND v_price_missing=0;
  v_curriculo_published_ok := v_curriculo_published_ok AND v_curriculum_pending=0;
  v_academico_ok := v_academico_ok AND v_curriculum_pending=0;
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

    IF NOT v_precos_ok THEN
      v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
        'code', 'FINANCE_PRICING_MISSING',
        'area', 'financeiro',
        'severity', 'critical',
        'title', 'Tabela de preços/mensalidades ausente',
        'detail', 'Cadastre preços e vencimento para o ano letivo ativo.'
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
      'admin_count', v_admin_count,
      'professores_count', v_professores_count,
      'professor_consistency_high', v_professor_consistency_high,
      'horario_required_disciplinas', v_horario_required_disciplinas,
      'horario_required_turmas', v_horario_required_turmas,
      'slots_count', v_slots_count,
      'turmas_publicadas', v_turmas_publicadas
    ),
    'blockers', v_blockers
  );
END;
$function$;
REVOKE ALL ON FUNCTION klasse_private.school_operational_readiness_core(uuid,integer) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_onboarding_public_handoff(p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_token text := upper(trim(coalesce(p_token, '')));
  v_escola_id uuid;
  v_onboarding_finalizado boolean;
  v_needs_academic_setup boolean;
  v_rate_limit jsonb;
  v_readiness jsonb;
  v_badges jsonb;
  v_setup_steps boolean[];
  v_completion_percent integer;
  v_next_action jsonb;
BEGIN
  IF v_token = '' OR length(v_token) > 128 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_token');
  END IF;

  v_rate_limit := public.check_public_rate_limit(
    'onboarding_public_handoff', md5(v_token), 30, 300, 900
  );
  IF NOT coalesce((v_rate_limit->>'allowed')::boolean, false) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'rate_limited');
  END IF;

  SELECT r.escola_id, e.onboarding_finalizado, e.needs_academic_setup
    INTO v_escola_id, v_onboarding_finalizado, v_needs_academic_setup
  FROM public.onboarding_requests r
  JOIN public.escolas e ON e.id = r.escola_id
  WHERE r.tracking_token = v_token
  LIMIT 1;

  IF v_escola_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;

  v_readiness := klasse_private.school_operational_readiness_core(v_escola_id, NULL);
  IF NOT coalesce((v_readiness->>'ok')::boolean, false) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'readiness_unavailable');
  END IF;

  v_badges := coalesce(v_readiness->'badges', '{}'::jsonb);
  v_setup_steps := ARRAY[
    coalesce((v_badges->>'ano_letivo_ok')::boolean, false),
    coalesce((v_badges->>'periodos_ok')::boolean, false),
    coalesce((v_badges->>'avaliacao_ok')::boolean, false),
    coalesce((v_badges->>'curriculo_published_ok')::boolean, false),
    coalesce((v_badges->>'turmas_ok')::boolean, false)
  ];
  SELECT round(100.0 * count(*) FILTER (WHERE step_ok) / 5)::integer
    INTO v_completion_percent
  FROM unnest(v_setup_steps) AS step_ok;

  v_next_action := CASE
    WHEN NOT v_setup_steps[1] THEN jsonb_build_object('key', 'CONFIGURE_ANO_LETIVO', 'label', 'Configurar ano letivo')
    WHEN NOT v_setup_steps[2] THEN jsonb_build_object('key', 'CONFIGURE_PERIODOS', 'label', 'Configurar períodos')
    WHEN NOT v_setup_steps[3] THEN jsonb_build_object('key', 'CONFIGURE_AVALIACAO', 'label', 'Configurar avaliação')
    WHEN NOT v_setup_steps[4] THEN jsonb_build_object('key', 'PUBLISH_CURRICULO', 'label', 'Publicar currículo')
    WHEN NOT v_setup_steps[5] THEN jsonb_build_object('key', 'GENERATE_TURMAS', 'label', 'Gerar turmas')
    ELSE jsonb_build_object('key', 'RUN_VALIDATION', 'label', 'Rodar validações')
  END;

  RETURN jsonb_build_object(
    'ok', true,
    'operational_readiness', v_readiness,
    'setup_handoff', jsonb_build_object(
      'ano_letivo', v_readiness->'ano_letivo',
      'onboarding_finalizado', coalesce(v_onboarding_finalizado, false),
      'needs_academic_setup', coalesce(v_needs_academic_setup, NOT coalesce(v_onboarding_finalizado, false)),
      'completion_percent', v_completion_percent,
      'next_action', v_next_action,
      'blockers', coalesce(v_readiness->'blockers', '[]'::jsonb),
      'badges', v_badges
    )
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_influencer_member_portal_by_session(p_session_id uuid, p_codigo text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_session jsonb;
BEGIN
  v_session := public.get_influencer_portal_session(p_session_id, p_codigo);

  IF coalesce((v_session->>'ok')::boolean, false) = false THEN
    RETURN jsonb_build_object('ok', false, 'error', 'session_not_found');
  END IF;

  RETURN (
    WITH session_row AS (
      SELECT
        (v_session->'session'->>'codigo')::text AS codigo,
        (v_session->'session'->>'member_id')::uuid AS member_id,
        (v_session->'session'->>'member_name')::text AS member_name
    ),
    affiliate_context AS (
      SELECT
        a.codigo,
        coalesce(a.nome, a.codigo) AS nome,
        a.materiais_json,
        sr.member_id,
        sr.member_name,
        m.role AS member_role
      FROM session_row sr
      JOIN public.afiliados a
        ON a.codigo = sr.codigo
       AND a.ativo = true
      JOIN public.afiliado_membros m
        ON m.id = sr.member_id
       AND m.afiliado_id = a.id
       AND m.ativo = true
    ),
    dias AS (
      SELECT generate_series(
        CURRENT_DATE - INTERVAL '6 days',
        CURRENT_DATE,
        INTERVAL '1 day'
      )::date AS dia
    ),
    counts AS (
      SELECT
        ml.created_at::date AS dia,
        count(*) AS total
      FROM public.marketing_leads ml
      JOIN affiliate_context ac
        ON upper(ml.afiliado_codigo) = ac.codigo
      WHERE ml.created_at >= CURRENT_DATE - INTERVAL '6 days'
      GROUP BY 1
    ),
    trend AS (
      SELECT coalesce(
        jsonb_agg(
          jsonb_build_object(
            'dia', to_char(d.dia, 'DD/MM'),
            'total', coalesce(c.total, 0)
          )
          ORDER BY d.dia ASC
        ),
        '[]'::jsonb
      ) AS data
      FROM dias d
      LEFT JOIN counts c ON d.dia = c.dia
    ),
    onboarding AS (
      SELECT jsonb_build_object(
        'total', count(*),
        'pendentes', count(*) FILTER (WHERE obr.status = 'pendente'),
        'em_configuracao', count(*) FILTER (WHERE obr.status = 'em_configuracao'),
        'fechadas', count(*) FILTER (WHERE obr.status = 'activo'),
        'escolas', coalesce((
          SELECT jsonb_agg(
            jsonb_build_object(
              'id', recent.id,
              'onboarding_request_id', recent.id,
              'crm_lead_id', recent.crm_lead_id,
              'escola_id', recent.escola_id,
              'data', recent.created_at,
              'status', recent.status,
              'escola', recent.escola_nome,
              'plano', recent.financeiro->>'plano_interesse',
              'plano_label', recent.financeiro->>'plano_interesse_label',
              'total_alunos', recent.financeiro->>'total_alunos',
              'token', recent.tracking_token,
              'faixa_propina', recent.faixa_propina,
              'risk_score', recent.crm_risk_score,
              'risk_level', recent.crm_risk_level,
              'risk_reasons', recent.crm_risk_reasons,
              'risk_updated_at', recent.crm_risk_updated_at,
              'risk_snapshot', recent.crm_risk_snapshot,
              'implantation_status', recent.implantation_status,
              'implantation_checklist', coalesce(recent.implantation_checklist, public.default_onboarding_implantation_checklist()),
              'implantation_progress', jsonb_build_object(
                'completed', (
                  SELECT count(*)
                  FROM jsonb_array_elements(coalesce(recent.implantation_checklist, public.default_onboarding_implantation_checklist())) item
                  WHERE coalesce((item->>'completed')::boolean, false)
                ),
                'total', jsonb_array_length(coalesce(recent.implantation_checklist, public.default_onboarding_implantation_checklist()))
              ),
              'acceptance_term_file_path', recent.acceptance_term_file_path,
              'acceptance_signed_by', recent.acceptance_signed_by,
              'acceptance_signed_role', recent.acceptance_signed_role,
              'acceptance_signed_at', recent.acceptance_signed_at,
              'acceptance_validated_at', recent.acceptance_validated_at,
              'acceptance_validated_by', recent.acceptance_validated_by,
              'acceptance_notes', recent.acceptance_notes,
              'onboarding_finalizado', recent.onboarding_finalizado,
              'needs_academic_setup', recent.needs_academic_setup,
              'has_turmas_no_ano', recent.has_turmas_no_ano,
              'operational_readiness', recent.operational_readiness,
              'steps', coalesce((
                SELECT jsonb_agg(
                  jsonb_build_object(
                    'code', s.step_code,
                    'title', s.title,
                    'status', s.status,
                    'owner', s.owner_type,
                    'deadline', s.deadline_at,
                    'completed_at', s.completed_at
                  )
                  ORDER BY public.onboarding_step_sort_order(s.step_code), s.created_at ASC
                )
                FROM public.onboarding_steps s
                WHERE s.onboarding_id = recent.id
              ), '[]'::jsonb),
              'calls', coalesce((
                SELECT jsonb_agg(
                  jsonb_build_object(
                    'id', log.id,
                    'realizado_em', log.created_at,
                    'member_name', coalesce(log.details->>'member_name', ''),
                    'step_title', coalesce(log.details->>'step_title', ''),
                    'notes', coalesce(log.details->>'notes', '')
                  )
                  ORDER BY log.created_at DESC
                )
                FROM public.audit_logs log
                WHERE log.acao = 'PARTNER_CALL_FOLLOWUP'
                  AND log.entity = 'onboarding_requests'
                  AND log.entity_id = recent.id::text
              ), '[]'::jsonb),
              'uploads', coalesce((
                SELECT jsonb_agg(
                  jsonb_build_object(
                    'id', u.id,
                    'step_code', u.step_code,
                    'file_path', u.file_path,
                    'status', u.status,
                    'rejection_reason', u.rejection_reason,
                    'created_by', u.created_by,
                    'created_at', u.created_at,
                    'document_type', u.document_type,
                    'partner_review_note', u.partner_review_note,
                    'partner_reviewed_at', u.partner_reviewed_at,
                    'partner_reviewed_by', u.partner_reviewed_by,
                    'partner_reviewed_by_name', reviewer.nome
                  )
                  ORDER BY u.created_at DESC
                )
                FROM public.onboarding_uploads u
                LEFT JOIN public.afiliado_membros reviewer
                  ON reviewer.id = u.partner_reviewed_by
                WHERE u.onboarding_id = recent.id
              ), '[]'::jsonb),
              'escola_tel', recent.escola_tel,
              'escola_email', recent.escola_email,
              'director_nome', recent.director_nome,
              'director_tel', recent.director_tel,
              'escola_morada', recent.escola_morada,
              'escola_municipio', recent.escola_municipio,
              'escola_provincia', recent.escola_provincia,
              'escola_nif', recent.escola_nif
            )
            ORDER BY recent.created_at DESC
          )
          FROM (
            SELECT
              obr.id,
              obr.crm_lead_id,
              obr.escola_id,
              obr.created_at,
              obr.status,
              obr.escola_nome,
              obr.financeiro,
              obr.tracking_token,
              obr.faixa_propina,
              obr.crm_risk_score,
              obr.crm_risk_level,
              obr.crm_risk_reasons,
              obr.crm_risk_updated_at,
              obr.crm_risk_snapshot,
              obr.implantation_status,
              obr.implantation_checklist,
              obr.acceptance_term_file_path,
              obr.acceptance_signed_by,
              obr.acceptance_signed_role,
              obr.acceptance_signed_at,
              obr.acceptance_validated_at,
              obr.acceptance_validated_by,
              obr.acceptance_notes,
              obr.escola_tel,
              obr.escola_email,
              obr.director_nome,
              obr.director_tel,
              obr.escola_morada,
              obr.escola_municipio,
              obr.escola_provincia,
              obr.escola_nif,
              e.onboarding_finalizado,
              e.needs_academic_setup,
              CASE
                WHEN obr.escola_id IS NULL THEN NULL
                ELSE EXISTS (
                  SELECT 1
                  FROM public.anos_letivos al
                  JOIN public.turmas t
                    ON t.escola_id = al.escola_id
                   AND t.ano_letivo = al.ano
                  WHERE al.escola_id = obr.escola_id
                    AND al.ativo IS TRUE
                )
              END AS has_turmas_no_ano,
              CASE
                WHEN obr.escola_id IS NULL THEN NULL
                ELSE klasse_private.school_operational_readiness_core(obr.escola_id, NULL)
              END AS operational_readiness
            FROM public.onboarding_requests obr
            LEFT JOIN public.escolas e
              ON e.id = obr.escola_id
            
            WHERE upper(coalesce(obr.financeiro->>'influencer_codigo', '')) = (SELECT codigo FROM affiliate_context LIMIT 1)
            ORDER BY obr.created_at DESC
            LIMIT 50
          ) recent
        ), '[]'::jsonb)
      ) AS data
      FROM public.onboarding_requests obr
      WHERE upper(coalesce(obr.financeiro->>'influencer_codigo', '')) = (SELECT codigo FROM affiliate_context LIMIT 1)
    ),
    leads AS (
      SELECT coalesce((
        SELECT jsonb_agg(
          jsonb_build_object(
            'data', recent.created_at,
            'status', recent.status,
            'score', recent.score,
            'escola_hint',
              CASE
                WHEN length(recent.escola) > 5 THEN left(recent.escola, 3) || '***' || right(recent.escola, 2)
                ELSE left(recent.escola, 1) || '***'
              END
          )
          ORDER BY recent.created_at DESC
        )
        FROM (
          SELECT created_at, status, score, escola
          FROM public.marketing_leads
          WHERE upper(afiliado_codigo) = (SELECT codigo FROM affiliate_context LIMIT 1)
          ORDER BY created_at DESC
          LIMIT 50
        ) recent
      ), '[]'::jsonb) AS data
    ),
    stats AS (
      SELECT jsonb_build_object(
        'total_diagnosticos', count(*),
        'novos', count(*) FILTER (WHERE ml.status = 'NOVO'),
        'em_contacto', count(*) FILTER (WHERE ml.status = 'EM_CONTACTO'),
        'convertidos', count(*) FILTER (WHERE ml.status = 'CONVERTIDO'),
        'trend', (SELECT data FROM trend),
        'onboarding', coalesce((SELECT data FROM onboarding), jsonb_build_object(
          'total', 0,
          'pendentes', 0,
          'em_configuracao', 0,
          'fechadas', 0,
          'escolas', '[]'::jsonb
        )),
        'leads', (SELECT data FROM leads)
      ) AS data
      FROM public.marketing_leads ml
      WHERE upper(ml.afiliado_codigo) = (SELECT codigo FROM affiliate_context LIMIT 1)
    )
    SELECT coalesce(
      (
        SELECT jsonb_build_object(
          'ok', true,
          'codigo', ac.codigo,
          'nome', ac.nome,
          'member', jsonb_build_object(
            'id', ac.member_id,
            'name', ac.member_name,
            'role', ac.member_role
          ),
          'materiais', coalesce(ac.materiais_json, '[]'::jsonb),
          'stats', coalesce((SELECT data FROM stats), jsonb_build_object(
            'total_diagnosticos', 0,
            'novos', 0,
            'em_contacto', 0,
            'convertidos', 0,
            'trend', '[]'::jsonb,
            'onboarding', jsonb_build_object(
              'total', 0,
              'pendentes', 0,
              'em_configuracao', 0,
              'fechadas', 0,
              'escolas', '[]'::jsonb
            ),
            'leads', '[]'::jsonb
          ))
        )
        FROM affiliate_context ac
        LIMIT 1
      ),
      jsonb_build_object('ok', false, 'error', 'session_not_found')
    )
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_school_operational_readiness(p_escola_id uuid, p_ano_letivo integer DEFAULT NULL::integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $guarded$
BEGIN
  IF p_escola_id IS NULL THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
  IF current_setting('role', true) IS DISTINCT FROM 'service_role' THEN
    IF auth.uid() IS NULL OR NOT coalesce(public.klasse_auth_session_live(),false) THEN
      RAISE EXCEPTION 'forbidden' USING ERRCODE='42501';
    END IF;
    IF NOT coalesce(public.check_super_admin_role(),false) AND
       (p_escola_id IS DISTINCT FROM public.current_tenant_escola_id() OR
       NOT coalesce(public.user_has_role_in_school(p_escola_id,ARRAY['admin_escola','admin','staff_admin','secretaria','admin_financeiro']),false)) THEN
      RAISE EXCEPTION 'forbidden' USING ERRCODE='42501';
    END IF;
  END IF;
  RETURN klasse_private.school_operational_readiness_core(p_escola_id,p_ano_letivo);
END;
$guarded$;
REVOKE ALL ON FUNCTION public.get_school_operational_readiness(uuid,integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_school_operational_readiness(uuid,integer) TO authenticated, service_role;

DO $checklist_guard$
BEGIN
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='public.get_real_school_implantation_checklist(uuid)'::regprocedure) IS DISTINCT FROM 'c29849ccbd712816d98576aa13b4e5d2' THEN RAISE EXCEPTION 'READINESS_CHECKLIST_SOURCE_DRIFT'; END IF;
END;
$checklist_guard$;

CREATE OR REPLACE FUNCTION public.get_real_school_implantation_checklist(p_escola_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_acesso_ok boolean := false;
  v_curriculo_ok boolean := false;
  v_turmas_ok boolean := false;
  v_disciplinas_ok boolean := false;
  v_alunos_ok boolean := false;
  v_financeiro_ok boolean := false;
  v_secretaria_ok boolean := false;
  v_docentes_ok boolean := false;
  v_sistema_ok boolean := false;
  v_saved jsonb;
  v_readiness jsonb;
  v_saved_sec_note text := null;
  v_saved_doc_note text := null;
  v_saved_sis_note text := null;
BEGIN
  IF p_escola_id IS NULL THEN
    RETURN jsonb_build_array(
      jsonb_build_object('code', 'acesso_colaboradores', 'label', 'Primeiro acesso da equipa administrativa', 'completed', false, 'note', null, 'completed_at', null),
      jsonb_build_object('code', 'curriculo_configurado', 'label', 'Currículo acadêmico configurado', 'completed', false, 'note', null, 'completed_at', null),
      jsonb_build_object('code', 'turmas_criadas', 'label', 'Turmas geradas e organizadas', 'completed', false, 'note', null, 'completed_at', null),
      jsonb_build_object('code', 'disciplinas_configuradas', 'label', 'Disciplinas e pautas configuradas', 'completed', false, 'note', null, 'completed_at', null),
      jsonb_build_object('code', 'alunos_importados', 'label', 'Alunos importados e matriculados', 'completed', false, 'note', null, 'completed_at', null),
      jsonb_build_object('code', 'financeiro_configurado', 'label', 'Preçário e contas financeiras configurados', 'completed', false, 'note', null, 'completed_at', null),
      jsonb_build_object('code', 'formacao_secretaria_concluida', 'label', 'Formação da secretaria concluída', 'completed', false, 'note', null, 'completed_at', null),
      jsonb_build_object('code', 'formacao_docentes_concluida', 'label', 'Formação dos docentes concluída', 'completed', false, 'note', null, 'completed_at', null),
      jsonb_build_object('code', 'sistema_em_operacao', 'label', 'Sistema em operação e homologado', 'completed', false, 'note', null, 'completed_at', null)
    );
  END IF;

  -- Keep the existing CRM contract; use the same diagnostics as the portals.
  v_readiness := public.get_school_operational_readiness(p_escola_id, NULL);
  IF v_readiness->>'ok' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'READINESS_UNAVAILABLE';
  END IF;
  v_acesso_ok := coalesce((v_readiness->'badges'->>'admin_ok')::boolean,false);
  v_curriculo_ok := coalesce((v_readiness->'badges'->>'curriculo_published_ok')::boolean,false);
  v_turmas_ok := coalesce((v_readiness->'badges'->>'turmas_ok')::boolean,false);
  v_disciplinas_ok := v_turmas_ok AND v_curriculo_ok;
  v_financeiro_ok := coalesce((v_readiness->'summary'->>'financeiro_ok')::boolean,false);
  SELECT EXISTS(SELECT 1 FROM public.matriculas m
    WHERE m.escola_id=p_escola_id AND m.ativo IS TRUE
      AND m.ano_letivo=(v_readiness->>'ano_letivo')::integer) INTO v_alunos_ok;

  -- Obter dados manuais salvos anteriormente para formação e homologação do sistema
  SELECT implantation_checklist INTO v_saved 
  FROM public.onboarding_requests 
  WHERE escola_id = p_escola_id ORDER BY updated_at DESC NULLS LAST,id DESC LIMIT 1;

  IF v_saved IS NOT NULL THEN
    -- Secretaria
    SELECT 
      coalesce((x->>'completed')::boolean, false),
      nullif(btrim(x->>'note'), '')
      INTO v_secretaria_ok, v_saved_sec_note
    FROM jsonb_array_elements(v_saved) x WHERE x->>'code' = 'formacao_secretaria_concluida' LIMIT 1;

    -- Docentes
    SELECT 
      coalesce((x->>'completed')::boolean, false),
      nullif(btrim(x->>'note'), '')
      INTO v_docentes_ok, v_saved_doc_note
    FROM jsonb_array_elements(v_saved) x WHERE x->>'code' = 'formacao_docentes_concluida' LIMIT 1;

    -- Sistema em Operação
    SELECT 
      coalesce((x->>'completed')::boolean, false),
      nullif(btrim(x->>'note'), '')
      INTO v_sistema_ok, v_saved_sis_note
    FROM jsonb_array_elements(v_saved) x WHERE x->>'code' = 'sistema_em_operacao' LIMIT 1;
  END IF;

  v_sistema_ok := coalesce(v_sistema_ok,false) AND coalesce((v_readiness->'summary'->>'operational_ok')::boolean,false);
  RETURN jsonb_build_array(
    jsonb_build_object('code', 'acesso_colaboradores', 'label', 'Primeiro acesso da equipa administrativa', 'completed', v_acesso_ok, 'note', null, 'completed_at', CASE WHEN v_acesso_ok THEN now() ELSE null END),
    jsonb_build_object('code', 'curriculo_configurado', 'label', 'Currículo acadêmico configurado', 'completed', v_curriculo_ok, 'note', null, 'completed_at', CASE WHEN v_curriculo_ok THEN now() ELSE null END),
    jsonb_build_object('code', 'turmas_criadas', 'label', 'Turmas geradas e organizadas', 'completed', v_turmas_ok, 'note', null, 'completed_at', CASE WHEN v_turmas_ok THEN now() ELSE null END),
    jsonb_build_object('code', 'disciplinas_configuradas', 'label', 'Disciplinas e pautas configuradas', 'completed', v_disciplinas_ok, 'note', null, 'completed_at', CASE WHEN v_disciplinas_ok THEN now() ELSE null END),
    jsonb_build_object('code', 'alunos_importados', 'label', 'Alunos importados e matriculados', 'completed', v_alunos_ok, 'note', null, 'completed_at', CASE WHEN v_alunos_ok THEN now() ELSE null END),
    jsonb_build_object('code', 'financeiro_configurado', 'label', 'Preçário e contas financeiras configurados', 'completed', v_financeiro_ok, 'note', null, 'completed_at', CASE WHEN v_financeiro_ok THEN now() ELSE null END),
    jsonb_build_object('code', 'formacao_secretaria_concluida', 'label', 'Formação da secretaria concluída', 'completed', v_secretaria_ok, 'note', v_saved_sec_note, 'completed_at', CASE WHEN v_secretaria_ok THEN now() ELSE null END),
    jsonb_build_object('code', 'formacao_docentes_concluida', 'label', 'Formação dos docentes concluída', 'completed', v_docentes_ok, 'note', v_saved_doc_note, 'completed_at', CASE WHEN v_docentes_ok THEN now() ELSE null END),
    jsonb_build_object('code', 'sistema_em_operacao', 'label', 'Sistema em operação e homologado', 'completed', v_sistema_ok, 'note', v_saved_sis_note, 'completed_at', CASE WHEN v_sistema_ok THEN now() ELSE null END)
  );
END;
$function$;
REVOKE ALL ON FUNCTION public.get_real_school_implantation_checklist(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_real_school_implantation_checklist(uuid) TO authenticated, service_role;

COMMIT;
