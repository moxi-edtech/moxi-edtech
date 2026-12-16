-- Exact deployed definition captured for disposable regression fixture.
CREATE OR REPLACE FUNCTION public.guard_grade_period_source_and_window()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth'
AS $function$
DECLARE
  v record;
  v_today date := (now() AT TIME ZONE 'Africa/Luanda')::date;
BEGIN
  -- Enforce the frozen component contract even for old instrument IDs.
  IF EXISTS (
    SELECT 1 FROM public.avaliacoes a JOIN public.turma_disciplinas td
      ON td.id=a.turma_disciplina_id AND td.escola_id=a.escola_id
    WHERE a.id=NEW.avaliacao_id AND a.escola_id=NEW.escola_id
      AND td.avaliacao_modelo_snapshot->'formula' ? 'raa_106_26_periods'
      AND (CASE WHEN upper(trim(a.tipo))='PT' THEN 'NPT' ELSE upper(trim(a.tipo)) END
        =ANY(internal.raa_general_period_components_v1(td.avaliacao_modelo_snapshot,a.trimestre))) IS DISTINCT FROM TRUE
  ) THEN RAISE EXCEPTION 'RAA_COMPONENT_NOT_ALLOWED_IN_PERIOD' USING ERRCODE='23514'; END IF;
  IF public.curtume_2025_pode_espelhar_nota(NEW.escola_id,NEW.matricula_id,NEW.avaliacao_id,NEW.valor,NEW.metadata) THEN
    RETURN NEW;
  END IF;
  SELECT a.escola_id, a.ano_letivo, a.trimestre,
         pl.id AS period_id, pl.numero AS period_num, pl.ano_letivo_id AS period_year_id, pl.offering_id AS period_offering, t.curso_id AS turma_course,
         pl.data_inicio AS begins, pl.data_fim AS ends, pl.trava_notas_em AS lock_at,
         pl.source_template_id AS source_template_id,
         pl.source_item_id AS source_item_id,
         ct.is_oficial AS template_official, ct.estado::text AS template_status,
         ct.ano_base AS template_year,
         ci.numero AS item_number, ci.tipo::text AS item_type,
         ci.data_inicio AS item_start, ci.data_fim AS item_end,
         td.turma_id, t.session_id AS turma_year_id, t.ano_letivo AS turma_year,
         m.turma_id AS matricula_turma_id, m.session_id AS matricula_year_id, m.ano_letivo AS matricula_year,
         m.ativo AS matricula_active, m.status AS matricula_status,
         m.status_fecho_origem AS matricula_origin_closed
    INTO v
    FROM public.avaliacoes a
    JOIN public.turma_disciplinas td ON td.id = a.turma_disciplina_id
    JOIN public.turmas t ON t.id = td.turma_id
    JOIN public.periodos_letivos pl ON pl.id = a.periodo_letivo_id
    LEFT JOIN public.calendario_templates ct ON ct.id = pl.source_template_id
    LEFT JOIN public.calendario_template_items ci ON ci.id = pl.source_item_id
         AND ci.template_id = ct.id
    JOIN public.matriculas m ON m.id = NEW.matricula_id
   WHERE a.id = NEW.avaliacao_id
     AND a.escola_id = NEW.escola_id
     AND td.escola_id = NEW.escola_id
     AND t.escola_id = NEW.escola_id
     AND pl.escola_id = NEW.escola_id
     AND m.escola_id = NEW.escola_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'DATA: Contexto de avaliação não encontrado.';
  END IF;
  IF v.period_year_id IS DISTINCT FROM v.turma_year_id
     OR v.matricula_year_id IS DISTINCT FROM v.turma_year_id
     OR v.matricula_turma_id IS DISTINCT FROM v.turma_id
     OR v.ano_letivo IS DISTINCT FROM v.turma_year
     OR v.matricula_year IS DISTINCT FROM v.turma_year
     OR v.trimestre IS DISTINCT FROM v.period_num
     OR NOT (
       v.matricula_active IS TRUE
       OR public.can_write_historical_grade(NEW.escola_id,NEW.matricula_id,auth.uid())
       OR (
         v.matricula_status = 'pendente'
         AND v.matricula_active IS FALSE
         AND v.matricula_origin_closed IS NULL
         AND auth.uid() IS NOT NULL
         AND public.current_tenant_escola_id() = NEW.escola_id
         AND EXISTS (
           SELECT 1 FROM public.escola_users eu
           WHERE eu.escola_id = NEW.escola_id AND eu.user_id = auth.uid()
             AND eu.papel IN ('secretaria','admin_secretaria','admin',
                              'admin_escola','staff_admin','diretor')
         )
         AND NOT EXISTS (
           SELECT 1 FROM public.historico_anos h
           WHERE h.escola_id = NEW.escola_id AND h.matricula_id = NEW.matricula_id
             AND h.resultado_final IS NOT NULL
         )
       )
     ) THEN
    RAISE EXCEPTION 'DATA: Avaliação, matrícula, turma, ano ou trimestre incompatíveis.';
  END IF;

  IF v.period_offering IS NOT NULL AND (v.turma_year>=2026 OR NOT EXISTS(
    SELECT 1 FROM public.school_education_offerings o WHERE o.id=v.period_offering
      AND o.escola_id=NEW.escola_id AND o.course_id=v.turma_course
  )) THEN RAISE EXCEPTION 'ACADEMIC_PERIOD_SCOPE_MISMATCH' USING ERRCODE='23514'; END IF;
  IF v.turma_year>=2026 AND internal.med_class_profile_id(NEW.escola_id,v.turma_id,v.turma_year_id,v.period_id) IS NULL THEN
    RAISE EXCEPTION 'ACADEMIC_MED_PROFILE_NOT_RECONCILED' USING ERRCODE='23514';
  END IF;
  IF v.turma_year >= 2026 AND (
       v.source_template_id IS NULL OR v.source_item_id IS NULL
       OR v.template_official IS DISTINCT FROM TRUE
       OR v.template_status IS DISTINCT FROM 'PUBLICADO'
       OR v.template_year IS DISTINCT FROM v.turma_year
       OR v.item_type IS DISTINCT FROM 'PERIODO_LETIVO'
       OR v.item_number IS DISTINCT FROM v.trimestre
       OR v.item_start IS DISTINCT FROM v.begins
       OR v.item_end IS DISTINCT FROM v.ends
     ) THEN
    RAISE EXCEPTION 'OFFICIAL_CALENDAR_NOT_RECONCILED: O trimestre não corresponde ao calendário oficial publicado.';
  END IF;
  IF v.begins IS NULL OR v.ends IS NULL OR v.begins > v.ends THEN
    RAISE EXCEPTION 'DATA: Datas do trimestre não configuradas.';
  END IF;
  IF v_today < v.begins THEN
    RAISE EXCEPTION 'DATA: O trimestre ainda não começou.';
  END IF;
  IF (public.academic_grade_window_state(v.begins,v.ends,v.lock_at,now()) IN ('past','locked'))
     AND NOT public.can_bypass_pauta_lock(NEW.escola_id, v.turma_id, NEW.avaliacao_id, auth.uid())
     AND NOT public.can_write_historical_grade(NEW.escola_id,NEW.matricula_id,auth.uid()) THEN
    RAISE EXCEPTION 'ACADEMIC_PERIOD_LOCKED: Período concluído. Solicite reabertura à direção.';
  END IF;
  RETURN NEW;
END;
$function$;
