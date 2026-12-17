-- Incremental candidate for PR #575; review and deploy coordinated with application.
-- No data cleanup and no RLS policy rewrite. Preserve SELECT and SECURITY DEFINER writers.
-- Source definitions captured from installed principal; fail closed on drift.
SET LOCAL lock_timeout='5s';
DO $preflight$
BEGIN
  IF md5(pg_get_functiondef('public.aplicar_calendario_med_canonico_v1(uuid,integer,jsonb,jsonb,jsonb)'::regprocedure)) IS DISTINCT FROM '6f45829a67d4dd057490ac4bad5112a1' THEN RAISE EXCEPTION 'ACADEMIC_WRITER_DRIFT: aplicar_calendario_med_canonico_v1'; END IF;
  IF md5(pg_get_functiondef('public.cutover_ano_letivo_retroativo(uuid,uuid,uuid)'::regprocedure)) IS DISTINCT FROM 'be5213838d76a3fbcf94fe975c7ac781' THEN RAISE EXCEPTION 'ACADEMIC_WRITER_DRIFT: cutover_ano_letivo_retroativo'; END IF;
  IF md5(pg_get_functiondef('public.cutover_ano_letivo_v3(uuid,uuid,uuid)'::regprocedure)) IS DISTINCT FROM '3d59f90c5d29b93323c485ecb6fc2ed8' THEN RAISE EXCEPTION 'ACADEMIC_WRITER_DRIFT: cutover_ano_letivo_v3'; END IF;
  IF md5(pg_get_functiondef('public.setup_active_ano_letivo(uuid,jsonb)'::regprocedure)) IS DISTINCT FROM '7315aa2e1dcb7a0c5ccd1190241a295d' THEN RAISE EXCEPTION 'ACADEMIC_WRITER_DRIFT: setup_active_ano_letivo'; END IF;
  IF md5(pg_get_functiondef('public.upsert_bulk_periodos_letivos(uuid,jsonb)'::regprocedure)) IS DISTINCT FROM 'baf25b6e82621d6ed77935e6781b8dd6' THEN RAISE EXCEPTION 'ACADEMIC_WRITER_DRIFT: upsert_bulk_periodos_letivos'; END IF;
END
$preflight$;

CREATE OR REPLACE FUNCTION public.aplicar_calendario_med_canonico_v1(p_escola_id uuid, p_ano_base integer, p_periodos jsonb, p_eventos jsonb, p_ofertas jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_calendar public.calendarios_oficiais_anos%ROWTYPE;
  v_year_id uuid;
  v_existing boolean := FALSE;
  v_offer_count integer;
  v_period_count integer;
  v_period jsonb;
  v_event jsonb;
  v_mapping jsonb;
  v_existing_period public.periodos_letivos%ROWTYPE;
  v_existing_event public.calendario_eventos%ROWTYPE;
  v_offering_id uuid;
  v_template_id uuid;
  v_item_id uuid;
  v_num integer;
  v_seen_periods integer[] := ARRAY[]::integer[];
  v_seen_offerings uuid[] := ARRAY[]::uuid[];
  v_event_keys text[] := ARRAY[]::text[];
  v_event_key text;
BEGIN
  -- Reuse the session authority when the school-staff security migration is installed.
  -- Do not allow SECURITY DEFINER to bypass its restrictive table policies.
  IF pg_catalog.to_regprocedure('public.klasse_auth_session_live()') IS NOT NULL THEN
    IF public.klasse_auth_session_live() IS DISTINCT FROM TRUE THEN
      RAISE EXCEPTION 'ACADEMIC_SESSION_NOT_LIVE' USING ERRCODE='42501';
    END IF;
  END IF;
  IF v_actor IS NULL
    OR public.current_tenant_escola_id() IS DISTINCT FROM p_escola_id
    OR public.user_has_role_in_school(p_escola_id,
       ARRAY['admin','admin_escola','staff_admin','diretor','admin_secretaria','secretaria','admin_financeiro']) IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'AUTH: Configuração do calendário não autorizada.';
  END IF;
  IF p_ano_base < 2026 OR p_ano_base > 2100 OR
     jsonb_typeof(p_periodos) IS DISTINCT FROM 'array' OR
     jsonb_typeof(p_eventos) IS DISTINCT FROM 'array' OR
     jsonb_typeof(p_ofertas) IS DISTINCT FROM 'array' OR
     jsonb_array_length(p_periodos) <> 3 THEN
    RAISE EXCEPTION 'DATA: Contrato do calendário canónico inválido.';
  END IF;

  -- Serialize the official writers per school, before any year-row locks.
  PERFORM 1 FROM public.escolas WHERE id=p_escola_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ACADEMIC_SCHOOL_NOT_FOUND' USING ERRCODE='23503'; END IF;

  SELECT * INTO STRICT v_calendar
    FROM public.calendarios_oficiais_anos
   WHERE ano_base=p_ano_base AND estado='PUBLICADO'
   FOR SHARE;
  SELECT count(*) INTO v_offer_count
    FROM public.school_education_offerings o
   WHERE o.escola_id=p_escola_id AND o.status='active';
  IF v_offer_count > 500 OR jsonb_array_length(p_ofertas) <> v_offer_count THEN
    RAISE EXCEPTION 'CALENDAR_COURSE_MAPPING_INCOMPLETE: Todos os cursos ativos devem receber um perfil.';
  END IF;

  FOR v_mapping IN SELECT value FROM jsonb_array_elements(p_ofertas) LOOP
    v_offering_id := (v_mapping->>'offering_id')::uuid;
    v_template_id := (v_mapping->>'template_id')::uuid;
    IF v_offering_id = ANY(v_seen_offerings) OR NOT EXISTS (
      SELECT 1 FROM public.school_education_offerings o
      JOIN public.cursos c ON c.id=o.course_id AND c.escola_id=o.escola_id
      JOIN public.calendario_templates t ON t.id=v_template_id
      WHERE o.id=v_offering_id AND o.escola_id=p_escola_id AND o.status='active'
        AND o.education_subsystem=t.subsistema
        AND t.ano_base=p_ano_base AND t.calendario_canonico_ano=p_ano_base
        AND t.estado='PUBLICADO' AND t.is_oficial IS TRUE
        AND t.data_inicio=v_calendar.data_inicio AND t.data_fim=v_calendar.data_fim
        AND t.versao_documento=v_calendar.versao_documento
    ) THEN
      RAISE EXCEPTION 'CALENDAR_COURSE_PROFILE_MISMATCH: A oferta não corresponde ao perfil deste ano.';
    END IF;
    v_seen_offerings := array_append(v_seen_offerings,v_offering_id);
  END LOOP;

  IF (SELECT count(DISTINCT item->>'source_template_id')
        FROM jsonb_array_elements(p_periodos) item) <> 1 THEN
    RAISE EXCEPTION 'OFFICIAL_TRIMESTER_MISMATCH: Os três trimestres precisam da mesma fonte canónica.';
  END IF;
  FOR v_period IN SELECT value FROM jsonb_array_elements(p_periodos) LOOP
    v_num := (v_period->>'numero')::integer;
    v_template_id := (v_period->>'source_template_id')::uuid;
    v_item_id := (v_period->>'source_item_id')::uuid;
    IF v_num NOT IN (1,2,3) OR v_num = ANY(v_seen_periods)
       OR v_period->>'tipo' IS DISTINCT FROM 'TRIMESTRE'
       OR NOT EXISTS (
         SELECT 1
         FROM public.calendario_template_items i
         JOIN public.calendario_templates t ON t.id=i.template_id
         WHERE t.id=v_template_id AND i.id=v_item_id
           AND t.ano_base=p_ano_base AND t.calendario_canonico_ano=p_ano_base
           AND t.is_oficial IS TRUE AND t.estado='PUBLICADO'
           AND i.tipo::text='PERIODO_LETIVO' AND i.numero=v_num
           AND i.data_inicio=(v_period->>'data_inicio')::date
           AND i.data_fim=(v_period->>'data_fim')::date
           AND i.peso IS NOT DISTINCT FROM (v_period->>'peso')::smallint
       ) THEN
      RAISE EXCEPTION 'OFFICIAL_TRIMESTER_MISMATCH: O trimestre difere do decreto.';
    END IF;
    v_seen_periods := array_append(v_seen_periods,v_num);
  END LOOP;

  -- Every submitted event must be an unchanged official item. An event with
  -- offering_id must use the exact profile selected for that course.
  FOR v_event IN SELECT value FROM jsonb_array_elements(p_eventos) LOOP
    v_template_id := (v_event->>'source_template_id')::uuid;
    v_item_id := (v_event->>'source_item_id')::uuid;
    v_offering_id := nullif(v_event->>'offering_id','')::uuid;
    v_event_key := concat_ws('|',coalesce(v_offering_id::text,'GLOBAL'),
      v_event->>'nome',v_event->>'data_inicio');
    IF v_event_key = ANY(v_event_keys) THEN
      RAISE EXCEPTION 'CALENDAR_EVENT_COLLISION: Evento duplicado no mesmo curso.';
    END IF;
    v_event_keys := array_append(v_event_keys,v_event_key);
    IF NOT EXISTS (
      SELECT 1 FROM public.calendario_template_items i
      JOIN public.calendario_templates t ON t.id=i.template_id
      WHERE i.id=v_item_id AND t.id=v_template_id
        AND t.ano_base=p_ano_base AND t.calendario_canonico_ano=p_ano_base
        AND t.is_oficial IS TRUE AND t.estado='PUBLICADO'
        AND i.tipo::text=v_event->>'tipo'
        AND i.tipo::text<>'PERIODO_LETIVO'
        AND i.nome=v_event->>'nome'
        AND i.data_inicio=(v_event->>'data_inicio')::date
        AND i.data_fim=(v_event->>'data_fim')::date
    ) THEN
      RAISE EXCEPTION 'OFFICIAL_CALENDAR_EVENT_MISMATCH: Evento sem fonte MED válida.';
    END IF;
    IF v_offering_id IS NOT NULL AND NOT EXISTS (
      SELECT 1
      FROM jsonb_array_elements(p_ofertas) chosen
      JOIN public.school_education_offerings o
        ON o.id=(chosen->>'offering_id')::uuid AND o.escola_id=p_escola_id
      JOIN public.cursos c ON c.id=o.course_id AND c.escola_id=o.escola_id
      JOIN public.calendario_template_items i ON i.id=v_item_id
      WHERE (chosen->>'offering_id')::uuid=v_offering_id
        AND (chosen->>'template_id')::uuid=v_template_id
        AND (i.applies_to_all_offerings IS TRUE
          OR coalesce(cardinality(i.education_subsystems),0)>0
          OR coalesce(cardinality(i.education_levels),0)>0
          OR coalesce(cardinality(i.cycles),0)>0
          OR coalesce(cardinality(i.grade_codes),0)>0
          OR coalesce(cardinality(i.course_types),0)>0)
        AND (coalesce(cardinality(i.education_subsystems),0)=0
          OR o.education_subsystem=ANY(i.education_subsystems))
        AND (coalesce(cardinality(i.education_levels),0)=0
          OR o.education_level=ANY(i.education_levels))
        AND (coalesce(cardinality(i.cycles),0)=0
          OR o.cycle=ANY(i.cycles))
        AND (coalesce(cardinality(i.grade_codes),0)=0
          OR coalesce(o.grades,ARRAY[]::text[]) && i.grade_codes)
        AND (coalesce(cardinality(i.course_types),0)=0
          OR c.tipo=ANY(i.course_types))
    ) THEN
      RAISE EXCEPTION 'CALENDAR_COURSE_PROFILE_MISMATCH: Evento não se aplica ao curso ou à classe.';
    END IF;
    IF v_offering_id IS NULL AND NOT EXISTS (
      SELECT 1 FROM public.calendario_template_items i
       WHERE i.id=v_item_id
         AND i.applies_to_all_offerings IS TRUE
         AND coalesce(cardinality(i.education_subsystems),0)=0
         AND coalesce(cardinality(i.education_levels),0)=0
         AND coalesce(cardinality(i.cycles),0)=0
         AND coalesce(cardinality(i.grade_codes),0)=0
         AND coalesce(cardinality(i.course_types),0)=0
    ) THEN
      RAISE EXCEPTION 'CALENDAR_EVENT_SCOPE_MISMATCH: Evento de curso não pode ser global.';
    END IF;
    -- A shared event must actually exist with the same dates in every
    -- currently selected course profile, otherwise it is not schoolwide.
    IF v_offering_id IS NULL AND EXISTS (
      SELECT 1 FROM jsonb_array_elements(p_ofertas) selected
      WHERE NOT EXISTS (
        SELECT 1 FROM public.calendario_template_items peer
        WHERE peer.template_id=(selected->>'template_id')::uuid
          AND peer.tipo::text=v_event->>'tipo'
          AND peer.nome=v_event->>'nome'
          AND peer.data_inicio=(v_event->>'data_inicio')::date
          AND peer.data_fim=(v_event->>'data_fim')::date
          AND peer.applies_to_all_offerings IS TRUE
          AND coalesce(cardinality(peer.education_subsystems),0)=0
          AND coalesce(cardinality(peer.education_levels),0)=0
          AND coalesce(cardinality(peer.cycles),0)=0
          AND coalesce(cardinality(peer.grade_codes),0)=0
          AND coalesce(cardinality(peer.course_types),0)=0
      )
    ) THEN
      RAISE EXCEPTION 'CALENDAR_EVENT_SCOPE_MISMATCH: O evento não é comum a todos os cursos.';
    END IF;
  END LOOP;

  -- A newer active school year must never be rolled backwards by this RPC.
  IF EXISTS (SELECT 1 FROM public.anos_letivos
             WHERE escola_id=p_escola_id AND ativo IS TRUE AND ano>p_ano_base) THEN
    RAISE EXCEPTION 'ACADEMIC_YEAR_IN_THE_PAST: Ano inferior ao ano ativo.';
  END IF;
  IF EXISTS (SELECT 1 FROM public.anos_letivos WHERE escola_id=p_escola_id AND ano=p_ano_base AND arquivado_em IS NOT NULL) THEN
    RAISE EXCEPTION 'ACADEMIC_YEAR_CLOSED' USING ERRCODE='23514';
  END IF;
  SELECT id INTO v_year_id FROM public.anos_letivos
   WHERE escola_id=p_escola_id AND ano=p_ano_base FOR UPDATE;
  IF NOT FOUND THEN
    INSERT INTO public.anos_letivos(escola_id,ano,data_inicio,data_fim,ativo)
      VALUES(p_escola_id,p_ano_base,v_calendar.data_inicio,v_calendar.data_fim,FALSE)
      ON CONFLICT(escola_id,ano) DO NOTHING
      RETURNING id INTO v_year_id;
    IF v_year_id IS NULL THEN
      SELECT id INTO STRICT v_year_id FROM public.anos_letivos
       WHERE escola_id=p_escola_id AND ano=p_ano_base FOR UPDATE;
    END IF;
  ELSE
    v_existing := TRUE;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.anos_letivos a
     WHERE a.id=v_year_id AND a.escola_id=p_escola_id
       AND a.data_inicio=v_calendar.data_inicio AND a.data_fim=v_calendar.data_fim
  ) THEN
    RAISE EXCEPTION 'ACADEMIC_YEAR_CALENDAR_MISMATCH: Ano de destino diverge da fonte MED.';
  END IF;

  -- Preserve UUIDs referenced by notes and historical snapshots: only
  -- install absent periods, never delete/recreate, edit locks or re-key.
  SELECT count(*) INTO v_period_count FROM public.periodos_letivos
    WHERE escola_id=p_escola_id AND ano_letivo_id=v_year_id;
  IF v_period_count NOT IN (0,3) OR EXISTS (
    SELECT 1 FROM public.periodos_letivos p
    WHERE p.escola_id=p_escola_id AND p.ano_letivo_id=v_year_id
      AND (p.tipo::text<>'TRIMESTRE' OR p.offering_id IS NOT NULL
        OR p.trava_notas_em IS NOT NULL OR NOT EXISTS (
          SELECT 1 FROM jsonb_array_elements(p_periodos) item
          WHERE (item->>'numero')::integer=p.numero
            AND (item->>'source_template_id')::uuid=p.source_template_id
            AND (item->>'source_item_id')::uuid=p.source_item_id
            AND (item->>'data_inicio')::date=p.data_inicio
            AND (item->>'data_fim')::date=p.data_fim
            AND (item->>'peso')::smallint IS NOT DISTINCT FROM p.peso
        ))
  ) THEN
    RAISE EXCEPTION 'ACADEMIC_PERIOD_RECONCILIATION_REQUIRED: Existem períodos incompatíveis ou fechados.';
  END IF;
  FOR v_period IN SELECT value FROM jsonb_array_elements(p_periodos) LOOP
    INSERT INTO public.periodos_letivos(
      escola_id,ano_letivo_id,tipo,numero,data_inicio,data_fim,peso,
      source_template_id,source_item_id,source_version,applied_at,applied_by
    ) VALUES (
      p_escola_id,v_year_id,'TRIMESTRE',
      (v_period->>'numero')::smallint,
      (v_period->>'data_inicio')::date,
      (v_period->>'data_fim')::date,
      (v_period->>'peso')::smallint,
      (v_period->>'source_template_id')::uuid,
      (v_period->>'source_item_id')::uuid,
      v_calendar.versao_documento,now(),v_actor
    )
    ON CONFLICT (escola_id,ano_letivo_id,tipo,numero) DO NOTHING;
  END LOOP;

  IF EXISTS (
    SELECT 1 FROM public.calendario_eventos old
    WHERE old.escola_id=p_escola_id AND old.ano_letivo_id=v_year_id
      AND old.source_template_id IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM jsonb_array_elements(p_eventos) ev
        WHERE old.offering_id IS NOT DISTINCT FROM nullif(ev->>'offering_id','')::uuid
          AND old.nome=ev->>'nome'
          AND old.data_inicio=(ev->>'data_inicio')::date
          AND old.data_fim=(ev->>'data_fim')::date
          AND old.tipo::text=ev->>'tipo'
          AND old.source_template_id=(ev->>'source_template_id')::uuid
          AND old.source_item_id=(ev->>'source_item_id')::uuid
      )
  ) THEN
    RAISE EXCEPTION 'ACADEMIC_CALENDAR_EXISTING_EVENTS_REVIEW_REQUIRED: Eventos oficiais divergentes.';
  END IF;
  FOR v_event IN SELECT value FROM jsonb_array_elements(p_eventos) LOOP
    v_offering_id := nullif(v_event->>'offering_id','')::uuid;
    SELECT * INTO v_existing_event FROM public.calendario_eventos
      WHERE escola_id=p_escola_id AND ano_letivo_id=v_year_id
      AND offering_id IS NOT DISTINCT FROM v_offering_id
      AND nome=v_event->>'nome' AND data_inicio=(v_event->>'data_inicio')::date;
    IF FOUND AND (
      v_existing_event.source_template_id IS DISTINCT FROM (v_event->>'source_template_id')::uuid
      OR v_existing_event.source_item_id IS DISTINCT FROM (v_event->>'source_item_id')::uuid
      OR v_existing_event.data_fim IS DISTINCT FROM (v_event->>'data_fim')::date
      OR v_existing_event.tipo::text IS DISTINCT FROM v_event->>'tipo'
    ) THEN
      RAISE EXCEPTION 'ACADEMIC_CALENDAR_EVENT_COLLISION: Evento existente usa outra origem.';
    END IF;
    INSERT INTO public.calendario_eventos(
      escola_id,ano_letivo_id,offering_id,tipo,nome,data_inicio,data_fim,
      source_template_id,source_item_id,source_version,applied_at,applied_by
    ) VALUES (
      p_escola_id,v_year_id,v_offering_id,
      (v_event->>'tipo')::public.tipo_evento_calendario,
      v_event->>'nome',(v_event->>'data_inicio')::date,
      (v_event->>'data_fim')::date,
      (v_event->>'source_template_id')::uuid,
      (v_event->>'source_item_id')::uuid,
      v_calendar.versao_documento,now(),v_actor
    )
    ON CONFLICT (escola_id,ano_letivo_id,offering_id,nome,data_inicio)
    DO NOTHING;
  END LOOP;
  FOR v_mapping IN SELECT value FROM jsonb_array_elements(p_ofertas) LOOP
    UPDATE public.school_education_offerings
      SET calendar_profile_id=(v_mapping->>'template_id')::uuid,updated_at=now()
      WHERE id=(v_mapping->>'offering_id')::uuid
        AND escola_id=p_escola_id AND status='active';
  END LOOP;
  RETURN jsonb_build_object(
    'ok',TRUE, 'target_id',v_year_id, 'reused',v_existing,
    'trimestres',jsonb_array_length(p_periodos),
    'eventos',jsonb_array_length(p_eventos),
    'ofertas_atualizadas',jsonb_array_length(p_ofertas)
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.cutover_ano_letivo_retroativo(p_escola_id uuid, p_from_session_id uuid, p_to_session_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_tenant_id uuid := public.current_tenant_escola_id();
  v_actor_id uuid := auth.uid();
  v_from_year integer;
  v_to_year integer;
  v_promoted integer := 0;
  v_debtors integer := 0;
  v_existing integer := 0;
  v_turma record;
  v_source record;
  v_destination_id uuid;
  v_balance numeric;
BEGIN
  -- Reuse the session authority when the school-staff security migration is installed.
  -- Do not allow SECURITY DEFINER to bypass its restrictive table policies.
  IF pg_catalog.to_regprocedure('public.klasse_auth_session_live()') IS NOT NULL THEN
    IF public.klasse_auth_session_live() IS DISTINCT FROM TRUE THEN
      RAISE EXCEPTION 'ACADEMIC_SESSION_NOT_LIVE' USING ERRCODE='42501';
    END IF;
  END IF;
  IF v_actor_id IS NULL OR v_tenant_id IS NULL OR v_tenant_id IS DISTINCT FROM p_escola_id THEN
    RAISE EXCEPTION 'AUTH: escola_id invalido';
  END IF;
  IF public.user_has_role_in_school(
    p_escola_id,
    ARRAY['admin','admin_escola','staff_admin','admin_financeiro','admin_secretaria','diretor']
  ) IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'AUTH: permissao negada';
  END IF;

  -- Serialize the official writers per school, before any year-row locks.
  PERFORM 1 FROM public.escolas WHERE id=p_escola_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ACADEMIC_SCHOOL_NOT_FOUND' USING ERRCODE='23503'; END IF;

  SELECT ano INTO v_from_year
  FROM public.anos_letivos
  WHERE id = p_from_session_id AND escola_id = p_escola_id
  FOR UPDATE;
  SELECT ano INTO v_to_year
  FROM public.anos_letivos
  WHERE id = p_to_session_id AND escola_id = p_escola_id
  FOR UPDATE;

  IF v_from_year IS NULL OR v_to_year IS NULL OR v_to_year <= v_from_year THEN
    RAISE EXCEPTION 'VALIDATION: anos letivos de origem/destino invalidos';
  END IF;

  IF v_to_year<>v_from_year+1 OR NOT EXISTS (
    SELECT 1 FROM public.anos_letivos WHERE escola_id=p_escola_id AND id=p_from_session_id AND ativo IS TRUE
  ) OR NOT EXISTS (
    SELECT 1 FROM public.anos_letivos WHERE escola_id=p_escola_id AND id=p_to_session_id
      AND ativo IS FALSE AND arquivado_em IS NULL
  ) THEN RAISE EXCEPTION 'ACADEMIC_YEAR_INVALID_TRANSITION' USING ERRCODE='23514'; END IF;
  IF v_to_year>=2026 AND (internal.med_year_readiness(p_escola_id,p_to_session_id)->>'ok')::boolean IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'MED_YEAR_NOT_READY' USING ERRCODE='23514';
  END IF;

  FOR v_turma IN
    SELECT old_turma.id AS origem_id, next_turma.id AS destino_id
    FROM public.turmas old_turma
    JOIN LATERAL (
      SELECT candidate.*
      FROM public.turmas candidate
      WHERE candidate.escola_id = p_escola_id
        AND candidate.session_id = p_to_session_id
        AND candidate.curso_id = old_turma.curso_id
        AND candidate.turno IS NOT DISTINCT FROM old_turma.turno
        AND candidate.letra IS NOT DISTINCT FROM old_turma.letra
        AND (
          public.turma_classe_numero(candidate.id) = public.turma_classe_numero(old_turma.id) + 1
          OR public.turma_classe_numero(candidate.id) = public.turma_classe_numero(old_turma.id)
          OR (public.turma_classe_numero(old_turma.id) IS NULL AND candidate.classe_id IS NOT DISTINCT FROM old_turma.classe_id)
        )
      ORDER BY CASE
        WHEN public.turma_classe_numero(candidate.id) = public.turma_classe_numero(old_turma.id) + 1 THEN 0
        ELSE 1
      END, candidate.id
      LIMIT 1
    ) next_turma ON true
    WHERE old_turma.escola_id = p_escola_id
      AND old_turma.session_id = p_from_session_id
  LOOP
    v_destination_id := v_turma.destino_id;

    FOR v_source IN
      SELECT m.*
      FROM public.matriculas m
      WHERE m.escola_id = p_escola_id
        AND m.turma_id = v_turma.origem_id
        AND m.session_id = p_from_session_id
        AND lower(coalesce(m.status, '')) IN ('ativo','ativa','active','concluido','concluida','aprovado','aprovada','reprovado','reprovada','reprovado_por_faltas')
    LOOP
      SELECT COALESCE(SUM(
        CASE WHEN lower(fl.tipo::text) IN ('debito','débito') THEN COALESCE(fl.valor, 0)
             ELSE -COALESCE(fl.valor, 0) END
      ), 0)
      INTO v_balance
      FROM public.financeiro_ledger fl
      WHERE fl.escola_id = p_escola_id
        AND fl.aluno_id = v_source.aluno_id;

      IF v_balance > 0 THEN
        UPDATE public.matriculas
        SET status = 'pendente', ativo = false, numero_matricula = NULL, updated_at = now()
        WHERE id = v_source.id;
        v_debtors := v_debtors + 1;
        CONTINUE;
      END IF;

      SELECT count(*) INTO v_existing
      FROM public.matriculas m
      WHERE m.escola_id = p_escola_id
        AND m.aluno_id = v_source.aluno_id
        AND m.session_id = p_to_session_id;

      IF v_existing > 0 THEN
        CONTINUE;
      END IF;

      INSERT INTO public.matriculas (
        escola_id, aluno_id, turma_id, session_id, ano_letivo, status,
        ativo, numero_matricula, data_matricula, created_at, updated_at
      ) VALUES (
        p_escola_id, v_source.aluno_id, v_destination_id, p_to_session_id, v_to_year, 'ativo',
        true, public.next_matricula_number(p_escola_id)::text, CURRENT_DATE, now(), now()
      );

      UPDATE public.matriculas
      SET status = 'transferido', ativo = false, numero_matricula = NULL, updated_at = now()
      WHERE id = v_source.id;
      v_promoted := v_promoted + 1;
    END LOOP;
  END LOOP;

  UPDATE public.anos_letivos
  SET ativo = false,
      arquivado_em = COALESCE(arquivado_em, now()),
      arquivado_com_pendencias = true,
      arquivado_por = COALESCE(arquivado_por, v_actor_id)
  WHERE id = p_from_session_id AND escola_id = p_escola_id;

  UPDATE public.anos_letivos
  SET ativo = true
  WHERE id = p_to_session_id AND escola_id = p_escola_id;

  INSERT INTO public.audit_logs (escola_id, actor_id, action, entity, entity_id, details, portal)
  VALUES (
    p_escola_id, v_actor_id, 'ANO_LETIVO_CUTOVER_RETROATIVO', 'anos_letivos', p_to_session_id::text,
    jsonb_build_object(
      'from_session_id', p_from_session_id,
      'to_session_id', p_to_session_id,
      'from_ano', v_from_year,
      'to_ano', v_to_year,
      'promoted', v_promoted,
      'debtors_held', v_debtors,
      'academic_pending_data_allowed', true,
      'class_number_resolver', 'turma_classe_numero_v1',
      'at', now()
    ),
    'admin'
  );

  RETURN jsonb_build_object(
    'ok', true,
    'mode', 'retroactive_pending',
    'from_session_id', p_from_session_id,
    'to_session_id', p_to_session_id,
    'promoted', v_promoted,
    'debtors_held', v_debtors,
    'academic_pending_data_allowed', true,
    'class_number_resolver', 'turma_classe_numero_v1'
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.cutover_ano_letivo_v3(p_escola_id uuid, p_from_session_id uuid, p_to_session_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_tenant_escola_id uuid := public.current_tenant_escola_id();
  v_actor_id uuid := auth.uid();
  v_has_permission boolean;
  v_from_ano int;
  v_to_ano int;
  v_pautas_pendentes int := 0;
  v_matriculas_sem_final int := 0;
  v_snapshot_pendentes int := 0;
  v_curriculos_pendentes int := 0;
  v_target_missing int := 0;
  v_processed_turmas int := 0;
  v_summary jsonb := '[]'::jsonb;
  v_row record;
  v_run_id uuid := gen_random_uuid();
  v_result record;
BEGIN
  -- Reuse the session authority when the school-staff security migration is installed.
  -- Do not allow SECURITY DEFINER to bypass its restrictive table policies.
  IF pg_catalog.to_regprocedure('public.klasse_auth_session_live()') IS NOT NULL THEN
    IF public.klasse_auth_session_live() IS DISTINCT FROM TRUE THEN
      RAISE EXCEPTION 'ACADEMIC_SESSION_NOT_LIVE' USING ERRCODE='42501';
    END IF;
  END IF;
  IF v_actor_id IS NULL OR v_tenant_escola_id IS NULL OR p_escola_id IS DISTINCT FROM v_tenant_escola_id THEN
    RAISE EXCEPTION 'AUTH: escola_id invalido.';
  END IF;

  SELECT public.user_has_role_in_school(v_tenant_escola_id, ARRAY['admin', 'admin_escola', 'staff_admin', 'admin_financeiro', 'diretor', 'super_admin'])
    INTO v_has_permission;
  IF v_has_permission IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'AUTH: permissao negada.';
  END IF;

  IF p_from_session_id = p_to_session_id THEN
    RAISE EXCEPTION 'VALIDATION: sessoes de origem e destino devem ser diferentes.';
  END IF;

  -- Serialize the official writers per school, before any year-row locks.
  PERFORM 1 FROM public.escolas WHERE id=p_escola_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ACADEMIC_SCHOOL_NOT_FOUND' USING ERRCODE='23503'; END IF;

  SELECT ano
    INTO v_from_ano
  FROM public.anos_letivos
  WHERE id = p_from_session_id
    AND escola_id = p_escola_id
  FOR UPDATE;

  SELECT ano
    INTO v_to_ano
  FROM public.anos_letivos
  WHERE id = p_to_session_id
    AND escola_id = p_escola_id
  FOR UPDATE;

  IF v_from_ano IS NULL OR v_to_ano IS NULL THEN
    RAISE EXCEPTION 'VALIDATION: ano letivo de origem/destino invalido.';
  END IF;

  IF v_to_ano <= v_from_ano THEN
    RAISE EXCEPTION 'VALIDATION: ano letivo destino deve ser posterior ao ano origem.';
  END IF;

  IF v_to_ano<>v_from_ano+1 OR NOT EXISTS (
    SELECT 1 FROM public.anos_letivos WHERE escola_id=p_escola_id AND id=p_from_session_id AND ativo IS TRUE
  ) OR NOT EXISTS (
    SELECT 1 FROM public.anos_letivos WHERE escola_id=p_escola_id AND id=p_to_session_id
      AND ativo IS FALSE AND arquivado_em IS NULL
  ) THEN RAISE EXCEPTION 'ACADEMIC_YEAR_INVALID_TRANSITION' USING ERRCODE='23514'; END IF;
  IF v_to_ano>=2026 AND (internal.med_year_readiness(p_escola_id,p_to_session_id)->>'ok')::boolean IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'MED_YEAR_NOT_READY' USING ERRCODE='23514';
  END IF;

  SELECT count(*)
    INTO v_pautas_pendentes
  FROM public.turmas t
  WHERE t.escola_id = p_escola_id
    AND t.session_id = p_from_session_id
    AND NOT EXISTS (
      SELECT 1
      FROM public.pautas_oficiais po
      WHERE po.escola_id = p_escola_id
        AND po.turma_id = t.id
        AND po.tipo = 'anual'
        AND po.status = 'SUCCESS'
        AND EXISTS (
          SELECT 1
          FROM public.periodos_letivos pl
          WHERE pl.id = po.periodo_letivo_id
            AND pl.escola_id = p_escola_id
            AND pl.ano_letivo_id = p_from_session_id
        )
    );

  SELECT count(*)
    INTO v_matriculas_sem_final
  FROM public.matriculas m
  WHERE m.escola_id = p_escola_id
    AND m.session_id = p_from_session_id
    AND lower(coalesce(m.status, '')) NOT IN (
      'concluido',
      'reprovado',
      'reprovada',
      'reprovado_por_faltas',
      'transferido',
      'inativo',
      'desistente',
      'trancado'
    );

  SELECT count(*)
    INTO v_snapshot_pendentes
  FROM public.matriculas m
  WHERE m.escola_id = p_escola_id
    AND m.session_id = p_from_session_id
    AND NOT EXISTS (
      SELECT 1
      FROM public.historico_snapshot_locks hsl
      WHERE hsl.escola_id = p_escola_id
        AND hsl.ano_letivo_id = p_from_session_id
        AND hsl.matricula_id = m.id
        AND hsl.status = 'fechado'
    );

  WITH target_classes AS (
    SELECT DISTINCT t.curso_id, t.classe_id
    FROM public.turmas t
    WHERE t.escola_id = p_escola_id
      AND t.session_id = p_to_session_id
  ), published AS (
    SELECT DISTINCT cc.curso_id, cc.classe_id
    FROM public.curso_curriculos cc
    WHERE cc.escola_id = p_escola_id
      AND cc.ano_letivo_id = p_to_session_id
      AND cc.status = 'published'
      AND cc.classe_id IS NOT NULL
  )
  SELECT count(*)
    INTO v_curriculos_pendentes
  FROM target_classes tc
  WHERE NOT EXISTS (
    SELECT 1
    FROM published p
    WHERE p.curso_id = tc.curso_id
      AND p.classe_id = tc.classe_id
  );

  WITH concluded_source AS (
    SELECT DISTINCT t.id, t.curso_id, t.turno, t.letra, t.classe_num
    FROM public.turmas t
    JOIN public.matriculas m
      ON m.turma_id = t.id
     AND m.escola_id = p_escola_id
     AND m.session_id = p_from_session_id
     AND lower(coalesce(m.status, '')) IN ('concluido','concluida','aprovado','aprovada')
    WHERE t.escola_id = p_escola_id
      AND t.session_id = p_from_session_id
      AND EXISTS (
        SELECT 1
        FROM public.classes c_next
        WHERE c_next.escola_id = p_escola_id
          AND c_next.curso_id = t.curso_id
          AND c_next.numero = public.turma_classe_numero(t.id) + 1
      )
  )
  SELECT count(*)
    INTO v_target_missing
  FROM concluded_source s
  WHERE NOT EXISTS (
    SELECT 1
    FROM public.turmas t_dest
    WHERE t_dest.escola_id = p_escola_id
      AND t_dest.session_id = p_to_session_id
      AND t_dest.curso_id = s.curso_id
      AND public.turma_classe_numero(t_dest.id) = public.turma_classe_numero(s.id) + 1
      AND t_dest.turno IS NOT DISTINCT FROM s.turno
      AND t_dest.letra IS NOT DISTINCT FROM s.letra
  );

  IF v_pautas_pendentes > 0
     OR v_matriculas_sem_final > 0
     OR v_snapshot_pendentes > 0
     OR v_curriculos_pendentes > 0
     OR v_target_missing > 0 THEN
    RAISE EXCEPTION 'PREREQUISITE_FAILED: pautas=%, matriculas_sem_final=%, snapshots=%, curriculos_destino=%, turmas_destino=%',
      v_pautas_pendentes,
      v_matriculas_sem_final,
      v_snapshot_pendentes,
      v_curriculos_pendentes,
      v_target_missing;
  END IF;

  FOR v_row IN
    SELECT
      t_old.id AS origem_turma_id,
      t_dest.id AS destino_turma_id
    FROM public.turmas t_old
    JOIN public.turmas t_dest
      ON t_dest.escola_id = p_escola_id
     AND t_dest.session_id = p_to_session_id
     AND t_dest.curso_id = t_old.curso_id
     AND public.turma_classe_numero(t_dest.id) = public.turma_classe_numero(t_old.id) + 1
     AND t_dest.turno IS NOT DISTINCT FROM t_old.turno
     AND t_dest.letra IS NOT DISTINCT FROM t_old.letra
    WHERE t_old.escola_id = p_escola_id
      AND t_old.session_id = p_from_session_id
  LOOP
    SELECT *
      INTO v_result
    FROM public.rematricula_em_massa(p_escola_id, v_row.origem_turma_id, v_row.destino_turma_id);

    IF jsonb_typeof(v_result.errors) IS DISTINCT FROM 'array'
       OR jsonb_array_length(v_result.errors)<>0 THEN
      RAISE EXCEPTION 'ACADEMIC_CUTOVER_ENROLMENT_FAILED' USING ERRCODE='23514';
    END IF;
    v_processed_turmas := v_processed_turmas + 1;
    v_summary := v_summary || jsonb_build_array(jsonb_build_object(
      'origem_turma_id', v_row.origem_turma_id,
      'destino_turma_id', v_row.destino_turma_id,
      'inserted', v_result.inserted,
      'skipped', v_result.skipped,
      'errors', v_result.errors
    ));
  END LOOP;

  UPDATE public.anos_letivos
     SET ativo = false, updated_at = now()
   WHERE escola_id = p_escola_id AND id <> p_to_session_id AND ativo IS TRUE;

  UPDATE public.anos_letivos
     SET ativo = true, updated_at = now()
   WHERE escola_id = p_escola_id AND id = p_to_session_id;

  INSERT INTO public.audit_logs (escola_id, actor_id, action, entity, entity_id, details, portal)
  VALUES (
    p_escola_id,
    v_actor_id,
    'ANO_LETIVO_CUTOVER_V3',
    'anos_letivos',
    p_to_session_id::text,
    jsonb_build_object(
      'run_id', v_run_id,
      'from_session_id', p_from_session_id,
      'to_session_id', p_to_session_id,
      'from_ano', v_from_ano,
      'to_ano', v_to_ano,
      'processed_turmas', v_processed_turmas,
      'rematricula_summary', v_summary,
      'at', now()
    ),
    'admin'
  );

  RETURN jsonb_build_object(
    'ok', true,
    'run_id', v_run_id,
    'from_session_id', p_from_session_id,
    'to_session_id', p_to_session_id,
    'processed_turmas', v_processed_turmas,
    'rematricula_summary', v_summary
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.setup_active_ano_letivo(p_escola_id uuid, p_ano_data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_id uuid := (p_ano_data->>'id')::uuid;
  v_ano integer := (p_ano_data->>'ano')::integer;
  v_start date := (p_ano_data->>'data_inicio')::date;
  v_end date := (p_ano_data->>'data_fim')::date;
  v_target public.anos_letivos%ROWTYPE;
  v_active public.anos_letivos%ROWTYPE;
  v_result public.anos_letivos%ROWTYPE;
BEGIN
  -- Reuse the session authority when the school-staff security migration is installed.
  -- Do not allow SECURITY DEFINER to bypass its restrictive table policies.
  IF pg_catalog.to_regprocedure('public.klasse_auth_session_live()') IS NOT NULL THEN
    IF public.klasse_auth_session_live() IS DISTINCT FROM TRUE THEN
      RAISE EXCEPTION 'ACADEMIC_SESSION_NOT_LIVE' USING ERRCODE='42501';
    END IF;
  END IF;
  IF v_actor IS NULL OR public.current_tenant_escola_id() IS DISTINCT FROM p_escola_id
    OR public.user_has_role_in_school(p_escola_id, ARRAY['admin','admin_escola']) IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'ACADEMIC_YEAR_FORBIDDEN' USING ERRCODE='42501';
  END IF;
  IF jsonb_typeof(p_ano_data) IS DISTINCT FROM 'object'
     OR coalesce((p_ano_data->>'allow_rollback')::boolean,false)
     OR (p_ano_data->>'ativo')::boolean IS DISTINCT FROM TRUE
     OR v_ano IS NULL OR v_start IS NULL OR v_end IS NULL OR v_start>v_end THEN
    RAISE EXCEPTION 'ACADEMIC_YEAR_CONTROLLED_WRITE_REQUIRED' USING ERRCODE='23514';
  END IF;
  -- Serialize the official writers per school, before any year-row locks.
  PERFORM 1 FROM public.escolas WHERE id=p_escola_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ACADEMIC_SCHOOL_NOT_FOUND' USING ERRCODE='23503'; END IF;

  SELECT * INTO v_target FROM public.anos_letivos
    WHERE escola_id=p_escola_id AND ano=v_ano FOR UPDATE;
  IF NOT FOUND OR (v_id IS NOT NULL AND v_target.id IS DISTINCT FROM v_id)
     OR v_target.data_inicio IS DISTINCT FROM v_start OR v_target.data_fim IS DISTINCT FROM v_end
     OR v_target.arquivado_em IS NOT NULL THEN
    RAISE EXCEPTION 'ACADEMIC_YEAR_MUST_BE_PREPARED' USING ERRCODE='23514';
  END IF;
  SELECT * INTO v_active FROM public.anos_letivos WHERE escola_id=p_escola_id AND ativo FOR UPDATE;
  IF FOUND THEN
    IF v_active.id=v_target.id THEN RETURN to_jsonb(v_target); END IF;
    RAISE EXCEPTION 'ACADEMIC_YEAR_CUTOVER_REQUIRED' USING ERRCODE='23514';
  END IF;
  -- Only first activation of a prepared, published session. Never recover or
  -- roll back an established school's active pointer via this setup RPC.
  IF v_target.ano<2026 OR EXISTS (
    SELECT 1 FROM public.anos_letivos WHERE escola_id=p_escola_id AND id<>v_target.id
  ) OR EXISTS (SELECT 1 FROM public.escolas WHERE id=p_escola_id AND onboarding_finalizado IS TRUE)
  OR (internal.med_year_readiness(p_escola_id,v_target.id)->>'ok')::boolean IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'ACADEMIC_YEAR_INITIAL_ACTIVATION_REQUIRED' USING ERRCODE='23514';
  END IF;
  UPDATE public.anos_letivos SET ativo=true,updated_at=now()
    WHERE id=v_target.id AND escola_id=p_escola_id RETURNING * INTO STRICT v_result;
  INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,before,after,portal)
    VALUES(p_escola_id,v_actor,'UPDATE','anos_letivos',v_result.id::text,to_jsonb(v_target),to_jsonb(v_result),'admin');
  RETURN to_jsonb(v_result);
END;
$function$;

-- Preserve the existing API contract, but narrow its authority to local
-- deadlines on existing active periods. Installation belongs to the MED writer.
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
      AND p.offering_id IS NULL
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
    IF v_lock IS NOT DISTINCT FROM v_old.trava_notas_em THEN
      v_results := array_append(v_results,to_jsonb(v_old));
      CONTINUE;
    END IF;
    UPDATE public.periodos_letivos SET trava_notas_em=v_lock,updated_at=now()
      WHERE escola_id=p_escola_id AND id=v_old.id RETURNING * INTO STRICT v_new;
    INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,before,after,portal)
      VALUES(p_escola_id,v_actor,'UPDATE','periodos_letivos',v_new.id::text,to_jsonb(v_old),to_jsonb(v_new),'admin');
    v_results := array_append(v_results,to_jsonb(v_new));
  END LOOP;
  RETURN jsonb_build_object('data',v_results);
END;
$function$;
REVOKE EXECUTE ON FUNCTION public.upsert_bulk_periodos_letivos(uuid,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.upsert_bulk_periodos_letivos(uuid,jsonb) TO authenticated;

-- Revoke direct mutation, including TRUNCATE which is not governed by row policies.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, TRIGGER ON TABLE public.anos_letivos FROM PUBLIC, anon, authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, TRIGGER ON TABLE public.periodos_letivos FROM PUBLIC, anon, authenticated;
REVOKE TRUNCATE, TRIGGER ON TABLE public.calendario_eventos FROM PUBLIC, anon, authenticated;
-- Eliminate alternate externally executable cutovers. Retain definitions for audited internal maintenance.
REVOKE EXECUTE ON FUNCTION public.cutover_ano_letivo_v1(uuid,uuid,uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.cutover_ano_letivo_v2(uuid,uuid,uuid,text) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.setup_active_ano_letivo(uuid,jsonb) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.aplicar_calendario_med_canonico_v1(uuid,integer,jsonb,jsonb,jsonb) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.cutover_ano_letivo_v3(uuid,uuid,uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.cutover_ano_letivo_retroativo(uuid,uuid,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.setup_active_ano_letivo(uuid,jsonb),public.aplicar_calendario_med_canonico_v1(uuid,integer,jsonb,jsonb,jsonb),public.cutover_ano_letivo_v3(uuid,uuid,uuid),public.cutover_ano_letivo_retroativo(uuid,uuid,uuid) TO authenticated;
