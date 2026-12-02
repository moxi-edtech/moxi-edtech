-- CANDIDATE ONLY. Promote via Supabase CLI after full-schema and regression gates.
-- Policy: existing workload values remain informational, no data rewrite.
-- CREATE OR REPLACE preserves current owner, grants and security attributes.
-- Definitions checked against main and live function bodies before editing.

CREATE OR REPLACE FUNCTION public.assign_professor_turma_disciplina_atomic(p_escola_id uuid, p_turma_id uuid, p_curso_matriz_id uuid, p_professor_id uuid, p_horarios jsonb DEFAULT NULL::jsonb, p_planejamento jsonb DEFAULT NULL::jsonb)
 RETURNS TABLE(mode text, disciplina_id uuid, professor_profile_id uuid, carga_atual integer, carga_maxima integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_disciplina_id uuid;
  v_prof_profile_id uuid;
  v_teacher_id uuid;
  v_carga_maxima integer;
  v_carga_atual integer;
  v_carga_nova integer;
  v_limite_minutos integer;
  v_carga_minutos bigint;
  v_ano_id uuid;
  v_owner uuid;
  v_shared_owner uuid;
  v_exists boolean;
  v_rows integer;
BEGIN
  IF p_escola_id IS NULL OR p_turma_id IS NULL
     OR p_curso_matriz_id IS NULL OR p_professor_id IS NULL THEN
    RAISE EXCEPTION 'ASSIGN_PROF_INVALID_INPUT';
  END IF;

  -- Protect direct RPC callers as well as the Next.js API.
  IF COALESCE(pg_catalog.current_setting('request.jwt.claim.role', true), '') <> 'service_role'
     AND ((SELECT auth.uid()) IS NULL OR NOT EXISTS (
       SELECT 1 FROM public.escola_users eu
       WHERE eu.escola_id = p_escola_id AND eu.user_id = (SELECT auth.uid())
         AND COALESCE(eu.papel, eu.role) IN ('admin', 'admin_escola', 'admin_secretaria', 'admin_secretario', 'admin_financeiro', 'diretor', 'staff_admin', 'secretaria', 'secretaria_financeiro')
     )) THEN
    RAISE EXCEPTION 'ASSIGN_PROF_FORBIDDEN';
  END IF;

  -- Use the exact same lock as the batch RPC, BEFORE reading workload.
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('klasse:teacher-assign:' || p_escola_id::text, 0)
  );

  SELECT a.id INTO v_ano_id
  FROM public.anos_letivos a
  WHERE a.escola_id = p_escola_id AND a.ativo = true
  ORDER BY a.data_inicio DESC NULLS LAST, a.ano DESC, a.id
  LIMIT 1;
  IF v_ano_id IS NULL THEN
    RAISE EXCEPTION 'ASSIGN_PROF_ANO_INATIVO';
  END IF;


  -- Verify the actual offering in the active academic year. No draft or
  -- archived matrices, and never use a matrix of another class/course.
  SELECT cm.disciplina_id,
         COALESCE(td.carga_horaria_semanal, cm.carga_horaria_semanal, 0),
         td.professor_id
    INTO v_disciplina_id, v_carga_nova, v_owner
  FROM public.turma_disciplinas td
  JOIN public.turmas tu
    ON tu.id = td.turma_id AND tu.escola_id = td.escola_id
  JOIN public.curso_matriz cm
    ON cm.id = td.curso_matriz_id AND cm.escola_id = td.escola_id
   AND cm.curso_id = tu.curso_id AND cm.classe_id = tu.classe_id
   AND cm.ativo = true
  JOIN public.curso_curriculos cc
    ON cc.id = cm.curso_curriculo_id AND cc.escola_id = td.escola_id
   AND cc.ano_letivo_id = v_ano_id AND cc.status = 'published'
  WHERE td.escola_id = p_escola_id
    AND td.turma_id = p_turma_id
    AND td.curso_matriz_id = p_curso_matriz_id
    AND tu.session_id = v_ano_id
  FOR UPDATE OF td;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ASSIGN_PROF_MATRIZ_ANO_INCOMPATIVEL';
  END IF;

  SELECT pr.profile_id, t.id, t.carga_horaria_maxima, t.carga_lectiva_limite_minutos
    INTO v_prof_profile_id, v_teacher_id, v_carga_maxima, v_limite_minutos
  FROM public.professores pr
  JOIN public.teachers t
    ON t.escola_id = pr.escola_id AND t.profile_id = pr.profile_id
  WHERE pr.id = p_professor_id AND pr.escola_id = p_escola_id
  LIMIT 1;
  IF v_teacher_id IS NULL THEN
    RAISE EXCEPTION 'ASSIGN_PROF_PROFESSOR_NOT_FOUND';
  END IF;

  -- Refuse an existing owner from ANY matrix version for the same
  -- turma + subject; never rewrite another teacher's link.
  IF EXISTS (
    SELECT 1 FROM public.turma_disciplinas td
    JOIN public.curso_matriz cm ON cm.id = td.curso_matriz_id
    WHERE td.escola_id = p_escola_id AND td.turma_id = p_turma_id
      AND cm.escola_id = p_escola_id AND cm.disciplina_id = v_disciplina_id
      AND td.professor_id IS NOT NULL AND td.professor_id <> p_professor_id
  ) THEN
    RAISE EXCEPTION 'ASSIGN_PROF_ALREADY_ASSIGNED';
  END IF;

  v_shared_owner := NULL;
  SELECT tdp.professor_id INTO v_shared_owner
  FROM public.turma_disciplinas_professores tdp
  WHERE tdp.escola_id = p_escola_id
    AND tdp.turma_id = p_turma_id AND tdp.disciplina_id = v_disciplina_id
  FOR UPDATE;

  IF (v_owner IS NOT NULL AND v_owner <> p_professor_id)
     OR (v_shared_owner IS NOT NULL AND v_shared_owner <> p_professor_id) THEN
    RAISE EXCEPTION 'ASSIGN_PROF_ALREADY_ASSIGNED';
  END IF;
  v_exists := v_owner = p_professor_id OR v_shared_owner = p_professor_id;

  -- Count weekly timetable periods ONLY in the active academic year,
  -- deduplicated by turma + subject across canonical and shared links.
  SELECT w.tempos,w.minutos INTO v_carga_atual,v_carga_minutos
  FROM public.teacher_weekly_load_internal(p_escola_id,v_ano_id,p_professor_id) w;
  -- Workload is planning information, never an assignment gate.
  IF EXISTS (SELECT 1 FROM public.turmas tu WHERE tu.id=p_turma_id AND tu.escola_id=p_escola_id
    AND tu.regime_docencia='monodocencia' AND tu.professor_titular_id IS DISTINCT FROM p_professor_id) THEN
    RAISE EXCEPTION 'TEACHER_MONODOCENCIA_TITULAR_MISMATCH';
  END IF;

  INSERT INTO public.turma_disciplinas_professores (
    escola_id, turma_id, disciplina_id, professor_id, horarios, planejamento
  ) VALUES (
    p_escola_id, p_turma_id, v_disciplina_id, p_professor_id,
    p_horarios, p_planejamento
  )
  ON CONFLICT ON CONSTRAINT uq_tdp_unique_escola
  DO UPDATE SET
    horarios = COALESCE(EXCLUDED.horarios, public.turma_disciplinas_professores.horarios),
    planejamento = COALESCE(EXCLUDED.planejamento, public.turma_disciplinas_professores.planejamento),
    updated_at = pg_catalog.now()
  WHERE public.turma_disciplinas_professores.professor_id = EXCLUDED.professor_id;

  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 1 THEN
    RAISE EXCEPTION 'ASSIGN_PROF_ALREADY_ASSIGNED';
  END IF;

  UPDATE public.turma_disciplinas
  SET professor_id = p_professor_id
  WHERE escola_id = p_escola_id AND turma_id = p_turma_id
    AND curso_matriz_id = p_curso_matriz_id
    AND (professor_id IS NULL OR professor_id = p_professor_id);

  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 1 THEN
    RAISE EXCEPTION 'ASSIGN_PROF_ALREADY_ASSIGNED';
  END IF;

  RETURN QUERY SELECT
    CASE WHEN v_exists THEN 'updated' ELSE 'created' END::text,
    v_disciplina_id, v_prof_profile_id, v_carga_atual, v_carga_maxima;
END;
$function$;

CREATE OR REPLACE FUNCTION public.trocar_professor_turma_disciplina_atomic(p_escola_id uuid, p_turma_id uuid, p_curso_matriz_id uuid, p_professor_anterior_id uuid, p_professor_novo_id uuid)
 RETURNS TABLE(professor_novo_profile_id uuid, disciplina_id uuid, carga_atual integer, carga_maxima integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_ano_id uuid;
  v_disciplina_id uuid;
  v_owner uuid;
  v_shared_owner uuid;
  v_prof_profile_id uuid;
  v_carga_maxima integer;
  v_carga_atual integer;
  v_carga_nova integer;
  v_limite_minutos integer;
  v_carga_minutos bigint;
  v_updated integer;
  v_quadro_count integer := 0;
  v_actor uuid := (SELECT auth.uid());
BEGIN
  IF p_escola_id IS NULL OR p_turma_id IS NULL OR p_curso_matriz_id IS NULL
     OR p_professor_anterior_id IS NULL OR p_professor_novo_id IS NULL
     OR p_professor_anterior_id = p_professor_novo_id
  THEN
    RAISE EXCEPTION 'TEACHER_REPLACE_INVALID_INPUT';
  END IF;

  -- SECURITY DEFINER must authorize every direct RPC caller against school membership.
  IF v_actor IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.escola_users eu
    WHERE eu.escola_id = p_escola_id AND eu.user_id = v_actor
      AND COALESCE(eu.papel, eu.role) IN
        ('admin', 'admin_escola', 'admin_secretaria', 'admin_secretario',
         'admin_financeiro', 'diretor', 'staff_admin', 'secretaria', 'secretaria_financeiro')
  ) THEN
    RAISE EXCEPTION 'TEACHER_REPLACE_FORBIDDEN';
  END IF;

  -- Serialize with BOTH existing single and batch assignment RPCs.
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('klasse:teacher-assign:' || p_escola_id::text, 0)
  );

  SELECT ano.id INTO v_ano_id
  FROM public.anos_letivos ano
  WHERE ano.escola_id = p_escola_id AND ano.ativo = true
  ORDER BY ano.data_inicio DESC NULLS LAST, ano.ano DESC, ano.id
  LIMIT 1;
  IF v_ano_id IS NULL THEN RAISE EXCEPTION 'TEACHER_REPLACE_YEAR_NOT_ACTIVE'; END IF;

  -- Exact published current-year offering; never edit an archived year or draft.
  SELECT cm.disciplina_id,
         td.professor_id,
         COALESCE(td.carga_horaria_semanal, cm.carga_horaria_semanal, 0)
  INTO v_disciplina_id, v_owner, v_carga_nova
  FROM public.turma_disciplinas td
  JOIN public.turmas tu ON tu.id = td.turma_id AND tu.escola_id = p_escola_id
  JOIN public.curso_matriz cm
    ON cm.id = td.curso_matriz_id AND cm.escola_id = p_escola_id
   AND cm.curso_id = tu.curso_id AND cm.classe_id = tu.classe_id AND cm.ativo = true
  JOIN public.curso_curriculos cc
    ON cc.id = cm.curso_curriculo_id AND cc.escola_id = p_escola_id
   AND cc.ano_letivo_id = v_ano_id AND cc.status = 'published'
  WHERE td.escola_id = p_escola_id AND td.turma_id = p_turma_id
    AND tu.session_id = v_ano_id AND td.curso_matriz_id = p_curso_matriz_id
  FOR UPDATE OF td;

  IF NOT FOUND THEN RAISE EXCEPTION 'TEACHER_REPLACE_OFFERING_NOT_PUBLISHED'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.professores p
    WHERE p.id = p_professor_anterior_id AND p.escola_id = p_escola_id
  ) THEN RAISE EXCEPTION 'TEACHER_REPLACE_PREVIOUS_MISMATCH'; END IF;

  SELECT p.profile_id, t.carga_horaria_maxima,t.carga_lectiva_limite_minutos
  INTO v_prof_profile_id, v_carga_maxima,v_limite_minutos
  FROM public.professores p
  JOIN public.teachers t ON t.escola_id = p.escola_id AND t.profile_id = p.profile_id
  WHERE p.id = p_professor_novo_id AND p.escola_id = p_escola_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'TEACHER_REPLACE_NEW_TEACHER_NOT_FOUND'; END IF;

  SELECT tdp.professor_id INTO v_shared_owner
  FROM public.turma_disciplinas_professores tdp
  WHERE tdp.escola_id = p_escola_id AND tdp.turma_id = p_turma_id
    AND tdp.disciplina_id = v_disciplina_id
  FOR UPDATE;

  -- CAS: the previous professor must still own the exact subject at commit time.
  IF (v_owner IS DISTINCT FROM p_professor_anterior_id
      AND v_shared_owner IS DISTINCT FROM p_professor_anterior_id)
     OR (v_owner IS NOT NULL AND v_owner <> p_professor_anterior_id)
     OR (v_shared_owner IS NOT NULL AND v_shared_owner <> p_professor_anterior_id)
  THEN
    RAISE EXCEPTION 'TEACHER_REPLACE_PREVIOUS_MISMATCH';
  END IF;

  -- Another curricular version or an old timetable link with a THIRD owner
  -- is ambiguous. Never silently flatten inconsistent historical data.
  IF EXISTS (
    SELECT 1
    FROM public.turma_disciplinas td
    JOIN public.curso_matriz cm ON cm.id = td.curso_matriz_id AND cm.escola_id = p_escola_id
    WHERE td.escola_id = p_escola_id AND td.turma_id = p_turma_id
      AND cm.disciplina_id = v_disciplina_id
      AND td.professor_id IS NOT NULL AND td.professor_id <> p_professor_anterior_id
  ) OR EXISTS (
    -- Multiple published offerings for the SAME turma/subject would make
    -- historical teacher attribution ambiguous. Require data reconciliation
    -- rather than rewrite another published curricular version.
    SELECT 1 FROM public.turma_disciplinas td
    JOIN public.curso_matriz cm
      ON cm.id=td.curso_matriz_id AND cm.escola_id=p_escola_id
    JOIN public.curso_curriculos cc
      ON cc.id=cm.curso_curriculo_id AND cc.escola_id=p_escola_id
     AND cc.ano_letivo_id=v_ano_id AND cc.status='published'
    WHERE td.escola_id=p_escola_id AND td.turma_id=p_turma_id
      AND cm.disciplina_id=v_disciplina_id
      AND td.curso_matriz_id<>p_curso_matriz_id
  ) THEN
    RAISE EXCEPTION 'TEACHER_REPLACE_CONFLICTING_LINKS';
  END IF;

  -- The incoming teacher's weekly load, counting only published current-year
  -- turma/subject pairs and excluding the target being replaced.
  SELECT w.tempos,w.minutos INTO v_carga_atual,v_carga_minutos
  FROM public.teacher_weekly_load_internal(p_escola_id,v_ano_id,p_professor_novo_id,p_turma_id,v_disciplina_id) w;
  -- Workload is planning information, never a replacement gate.
  -- The confirmed per-subject CAS is an explicit specialist assignment, not a
  -- titular replacement. Preserve the titular and require another live subject.
  IF EXISTS (SELECT 1 FROM public.turmas tu WHERE tu.id=p_turma_id AND tu.escola_id=p_escola_id
    AND tu.professor_titular_id=p_professor_anterior_id AND tu.professor_titular_id IS DISTINCT FROM p_professor_novo_id) THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.turma_disciplinas td
      JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id AND cm.ativo
      JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=td.escola_id
        AND cc.ano_letivo_id=v_ano_id AND cc.status='published'
      JOIN public.turmas tu ON tu.id=td.turma_id AND tu.escola_id=td.escola_id
        AND tu.curso_id=cm.curso_id AND tu.classe_id=cm.classe_id
      WHERE td.escola_id=p_escola_id AND td.turma_id=p_turma_id AND cm.disciplina_id<>v_disciplina_id
        AND (td.professor_id=p_professor_anterior_id OR EXISTS (
          SELECT 1 FROM public.turma_disciplinas_professores tdp WHERE tdp.escola_id=p_escola_id
           AND tdp.turma_id=p_turma_id AND tdp.disciplina_id=cm.disciplina_id AND tdp.professor_id=p_professor_anterior_id))
    ) THEN RAISE EXCEPTION 'TEACHER_REGIME_TITULAR_LAST_SUBJECT'; END IF;
    UPDATE public.turmas SET regime_docencia='misto'
      WHERE id=p_turma_id AND escola_id=p_escola_id AND regime_docencia='monodocencia';
  END IF;

  -- Update the canonical and shared live links without deleting rows:
  -- keep IDs, syllabus, planning, grade and attendance references untouched.
  -- Change only the current published offering, never archived/draft versions.
  UPDATE public.turma_disciplinas td SET professor_id=p_professor_novo_id
  WHERE td.escola_id=p_escola_id AND td.turma_id=p_turma_id
    AND td.curso_matriz_id=p_curso_matriz_id
    AND (td.professor_id=p_professor_anterior_id OR td.professor_id IS NULL);

  UPDATE public.turma_disciplinas_professores tdp
  SET professor_id=p_professor_novo_id, updated_at=pg_catalog.now()
  WHERE tdp.escola_id=p_escola_id AND tdp.turma_id=p_turma_id
    AND tdp.disciplina_id=v_disciplina_id AND tdp.professor_id=p_professor_anterior_id;
  GET DIAGNOSTICS v_updated = ROW_COUNT;
  IF v_updated = 0 THEN
    INSERT INTO public.turma_disciplinas_professores
      (escola_id,turma_id,disciplina_id,professor_id)
    VALUES (p_escola_id,p_turma_id,v_disciplina_id,p_professor_novo_id);
  END IF;

  -- One audit entry in the SAME transaction. Failure of the audit aborts the swap.
  INSERT INTO public.audit_logs (
    escola_id,user_id,actor_id,acao,tabela,registro_id,portal,details,before,after
  ) VALUES (
    p_escola_id,v_actor,v_actor,'PROFESSOR_ATRIBUICAO_TROCA',
    'turma_disciplinas',p_turma_id::text,'secretaria',
    pg_catalog.jsonb_build_object(
      'turma_id',p_turma_id,'curso_matriz_id',p_curso_matriz_id,
      'disciplina_id',v_disciplina_id,'quadro_horarios_atualizados',v_quadro_count,
      'ano_letivo_id',v_ano_id
    ),
    pg_catalog.jsonb_build_object('professor_id',p_professor_anterior_id),
    pg_catalog.jsonb_build_object('professor_id',p_professor_novo_id)
  );
  RETURN QUERY SELECT v_prof_profile_id,v_disciplina_id,
    (v_carga_atual+v_carga_nova)::integer,v_carga_maxima;
END
$function$;

CREATE OR REPLACE FUNCTION public.guard_monodocencia_assignment()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_titular uuid; v_regime text; v_ano uuid; v_disciplina uuid;
 v_new_periods integer; v_count integer; v_limit_periods integer; v_limit_minutes integer;
 v_current_periods integer; v_current_minutes bigint; v_existing boolean;
BEGIN
 IF NEW.professor_id IS NULL THEN RETURN NEW; END IF;
 IF pg_catalog.current_setting('role',true)='authenticated'
    AND NEW.escola_id IS DISTINCT FROM public.current_tenant_escola_id()
 THEN RAISE EXCEPTION 'ASSIGN_PROF_FORBIDDEN'; END IF;
 IF TG_OP='UPDATE' THEN
   IF NEW.professor_id IS NOT DISTINCT FROM OLD.professor_id AND NEW.turma_id=OLD.turma_id AND NEW.escola_id=OLD.escola_id THEN
     IF TG_TABLE_NAME='turma_disciplinas' THEN
       IF NEW.curso_matriz_id=OLD.curso_matriz_id AND NEW.carga_horaria_semanal IS NOT DISTINCT FROM OLD.carga_horaria_semanal THEN RETURN NEW; END IF;
     ELSIF NEW.disciplina_id=OLD.disciplina_id THEN RETURN NEW; END IF;
   END IF;
 END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('klasse:teacher-assign:'||NEW.escola_id::text,0));
 SELECT a.id INTO v_ano FROM public.anos_letivos a WHERE a.escola_id=NEW.escola_id AND a.ativo
 ORDER BY a.data_inicio DESC NULLS LAST,a.ano DESC,a.id LIMIT 1;
 SELECT t.professor_titular_id,t.regime_docencia INTO v_titular,v_regime FROM public.turmas t
 WHERE t.id=NEW.turma_id AND t.escola_id=NEW.escola_id AND t.session_id=v_ano;
 IF NOT FOUND THEN RETURN NEW; END IF;
 IF TG_TABLE_NAME='turma_disciplinas' THEN
  SELECT cm.disciplina_id,COALESCE(NEW.carga_horaria_semanal,cm.carga_horaria_semanal,0)
  INTO v_disciplina,v_new_periods FROM public.curso_matriz cm
  JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id
    AND cc.ano_letivo_id=v_ano AND cc.status='published'
  JOIN public.turmas tu ON tu.id=NEW.turma_id AND tu.escola_id=cm.escola_id
    AND tu.curso_id=cm.curso_id AND tu.classe_id=cm.classe_id
  WHERE cm.id=NEW.curso_matriz_id AND cm.escola_id=NEW.escola_id AND cm.ativo;
  IF NOT FOUND THEN RETURN NEW; END IF;
 ELSE
  v_disciplina:=NEW.disciplina_id;
  SELECT count(*)::integer,MAX(COALESCE(td.carga_horaria_semanal,cm.carga_horaria_semanal,0)) INTO v_count,v_new_periods
  FROM public.turma_disciplinas td
  JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id AND cm.ativo
  JOIN public.turmas tu ON tu.id=td.turma_id AND tu.escola_id=td.escola_id AND tu.curso_id=cm.curso_id AND tu.classe_id=cm.classe_id
  JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=td.escola_id
    AND cc.ano_letivo_id=v_ano AND cc.status='published'
  WHERE td.escola_id=NEW.escola_id AND td.turma_id=NEW.turma_id AND cm.disciplina_id=v_disciplina;
  IF v_count=0 THEN RETURN NEW; END IF;
 END IF;
 IF v_regime='monodocencia' AND NEW.professor_id IS DISTINCT FROM v_titular THEN
  RAISE EXCEPTION 'TEACHER_MONODOCENCIA_TITULAR_MISMATCH';
 END IF;
 -- Repeated writes to the second representation are not additional assignments.
 SELECT EXISTS(SELECT 1 FROM public.turma_disciplinas td
  JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id AND cm.ativo
  JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=td.escola_id AND cc.ano_letivo_id=v_ano AND cc.status='published'
  WHERE td.escola_id=NEW.escola_id AND td.turma_id=NEW.turma_id AND cm.disciplina_id=v_disciplina AND td.professor_id=NEW.professor_id)
 OR EXISTS(SELECT 1 FROM public.turma_disciplinas_professores tdp WHERE tdp.escola_id=NEW.escola_id
 AND tdp.turma_id=NEW.turma_id AND tdp.disciplina_id=v_disciplina AND tdp.professor_id=NEW.professor_id)
 INTO v_existing;
 IF v_existing THEN
   IF TG_TABLE_NAME='turma_disciplinas' AND TG_OP='UPDATE' THEN
     IF NEW.carga_horaria_semanal IS NOT DISTINCT FROM OLD.carga_horaria_semanal AND NEW.curso_matriz_id=OLD.curso_matriz_id THEN RETURN NEW; END IF;
   ELSE RETURN NEW; END IF;
 END IF;
 SELECT t.carga_horaria_maxima,t.carga_lectiva_limite_minutos INTO v_limit_periods,v_limit_minutes
 FROM public.professores pr JOIN public.teachers t ON t.escola_id=pr.escola_id AND t.profile_id=pr.profile_id
 WHERE pr.id=NEW.professor_id AND pr.escola_id=NEW.escola_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'ASSIGN_PROF_PROFESSOR_NOT_FOUND'; END IF;
 -- Keep titular and professor checks; do not enforce a workload ceiling.
 RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION internal.guard_teacher_timetable_publication()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_year uuid; v_owner record; v_load record; v_teacher record;
  v_periods integer; v_minutes bigint; v_invalid integer; v_subject uuid;
BEGIN
  IF NEW.status<>'publicada' THEN RETURN NEW; END IF;
  IF TG_OP='UPDATE' AND OLD.status='publicada' THEN RETURN NEW; END IF;
  PERFORM public.horario_assert_writer(NEW.escola_id);
  PERFORM public.horario_guard_row_lock(NEW.escola_id);
  IF NOT pg_try_advisory_xact_lock(hashtextextended('klasse:teacher-assign:'||NEW.escola_id::text,0))
  THEN RAISE EXCEPTION 'HORARIO_RETRY: recarregue e tente novamente' USING ERRCODE='40001'; END IF;
  SELECT t.ano_letivo_id INTO v_year FROM public.turmas t JOIN public.anos_letivos y
   ON y.id=t.ano_letivo_id AND y.escola_id=t.escola_id AND y.ativo
   WHERE t.id=NEW.turma_id AND t.escola_id=NEW.escola_id AND t.session_id=y.id AND t.status_validacao='ativo';
  IF NOT FOUND THEN RAISE EXCEPTION 'HORARIO_INVALID_YEAR_OR_SHIFT' USING ERRCODE='23514'; END IF;
  FOR v_subject IN SELECT DISTINCT q.disciplina_id FROM public.quadro_horarios q
    WHERE q.escola_id=NEW.escola_id AND q.turma_id=NEW.turma_id AND q.versao_id=NEW.id ORDER BY q.disciplina_id
  LOOP
    SELECT * INTO v_owner FROM internal.teacher_timetable_owners(NEW.escola_id,NEW.turma_id,v_subject);
    IF v_owner.canonical_count<>1 OR v_owner.legacy_count>1 OR v_owner.canonical_owner IS DISTINCT FROM v_owner.legacy_owner
    THEN RAISE EXCEPTION 'HORARIO_DOCENTE_VINCULO_DIVERGENTE' USING ERRCODE='23514'; END IF;
    IF v_owner.canonical_owner IS NULL THEN CONTINUE; END IF;
    IF EXISTS(SELECT 1 FROM public.quadro_horarios q WHERE q.escola_id=NEW.escola_id AND q.turma_id=NEW.turma_id
      AND q.versao_id=NEW.id AND q.disciplina_id=v_subject AND q.professor_id IS NOT NULL AND q.professor_id<>v_owner.canonical_owner)
    THEN RAISE EXCEPTION 'HORARIO_DOCENTE_DIVERGENTE' USING ERRCODE='23514'; END IF;
    UPDATE public.quadro_horarios q SET professor_id=v_owner.canonical_owner
    WHERE q.escola_id=NEW.escola_id AND q.turma_id=NEW.turma_id AND q.versao_id=NEW.id AND q.disciplina_id=v_subject AND q.professor_id IS NULL;
  END LOOP;
  -- Validate actual scheduled slots, not a contractual workload ceiling.
  FOR v_teacher IN SELECT DISTINCT q.professor_id FROM public.quadro_horarios q
    WHERE q.escola_id=NEW.escola_id AND q.turma_id=NEW.turma_id AND q.versao_id=NEW.id AND q.professor_id IS NOT NULL
    ORDER BY q.professor_id
  LOOP
    SELECT te.carga_horaria_maxima,te.carga_lectiva_limite_minutos INTO v_load
    FROM public.professores p JOIN public.teachers te ON te.escola_id=p.escola_id AND te.profile_id=p.profile_id
    WHERE p.escola_id=NEW.escola_id AND p.id=v_teacher.professor_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'HORARIO_DOCENTE_SEM_CARGA' USING ERRCODE='23514'; END IF;
    SELECT count(*)::integer,ceil(coalesce(sum(extract(epoch FROM (s.fim-s.inicio))/60),0))::bigint,
      count(*) FILTER(WHERE s.id IS NULL OR s.inicio IS NULL OR s.fim IS NULL OR s.inicio>=s.fim OR coalesce(s.is_intervalo,false))::integer
    INTO v_periods,v_minutes,v_invalid
    FROM public.quadro_horarios q JOIN public.horario_versoes hv ON hv.id=q.versao_id AND hv.escola_id=q.escola_id AND hv.turma_id=q.turma_id
    JOIN public.turmas t ON t.id=q.turma_id AND t.escola_id=q.escola_id AND t.ano_letivo_id=v_year AND t.session_id=v_year
    LEFT JOIN public.horario_slots s ON s.id=q.slot_id AND s.escola_id=q.escola_id
    WHERE q.escola_id=NEW.escola_id AND q.professor_id=v_teacher.professor_id
      AND (q.versao_id=NEW.id OR (hv.status='publicada' AND q.turma_id<>NEW.turma_id));
    IF v_invalid<>0 THEN RAISE EXCEPTION 'HORARIO_DOCENTE_CARGA_INDEFINIDA' USING ERRCODE='23514'; END IF;
  END LOOP;
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION internal.assert_teacher_duration_load(p_school uuid, p_class uuid, p_shift text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE r record;
BEGIN
  -- Only minute-based teachers with a changed duration input are affected.
  -- Existing period-based contracts are not silently converted.
  FOR r IN
    SELECT DISTINCT y.id year_id, pr.id professor_id, te.carga_lectiva_limite_minutos AS limite
    FROM public.turmas t
    JOIN public.anos_letivos y ON y.id=t.ano_letivo_id AND y.escola_id=t.escola_id AND y.ativo
    JOIN public.turma_disciplinas td ON td.turma_id=t.id AND td.escola_id=t.escola_id
    JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=t.escola_id
      AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id AND cm.ativo
    JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=t.escola_id
      AND cc.ano_letivo_id=y.id AND cc.status='published'
    JOIN public.professores pr ON pr.id=td.professor_id AND pr.escola_id=t.escola_id
    JOIN public.teachers te ON te.profile_id=pr.profile_id AND te.escola_id=pr.escola_id
    WHERE t.escola_id=p_school AND t.session_id=y.id AND te.carga_lectiva_limite_minutos IS NOT NULL
      AND ((p_class IS NOT NULL AND t.id=p_class) OR
           (p_class IS NULL AND t.tempo_lectivo_minutos IS NULL AND
             CASE upper(t.turno) WHEN 'M' THEN 'matinal' WHEN 'T' THEN 'tarde' WHEN 'N' THEN 'noite' END=p_shift))
    ORDER BY y.id,pr.id
  LOOP
    IF EXISTS (SELECT 1 FROM public.teacher_weekly_load_internal(p_school,r.year_id,r.professor_id,NULL,NULL) w
      WHERE w.minutos IS NULL)
    THEN RAISE EXCEPTION 'TEACHER_DURATION_LOAD_EXCEEDED_OR_UNDEFINED' USING ERRCODE='23514'; END IF;
  END LOOP;
END;
$function$;

CREATE OR REPLACE FUNCTION public.apply_teacher_workload_internal(p_escola_id uuid, p_profile_id uuid, p_unidade text, p_limite integer, p_contratual_minutos integer)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE v_ano uuid; v_prof uuid; v_periods integer; v_minutes integer; v_contract integer; v_load integer; v_actual bigint;
BEGIN
 IF p_unidade IS NULL OR p_unidade NOT IN ('tempos','minutos') OR p_limite IS NULL OR p_limite<=0
  OR (p_unidade='tempos' AND p_limite>100) OR (p_unidade='minutos' AND p_limite>10080)
  OR (p_contratual_minutos IS NOT NULL AND p_contratual_minutos NOT BETWEEN 1 AND 10080)
  OR (p_unidade='minutos' AND p_contratual_minutos IS NOT NULL AND p_limite>p_contratual_minutos)
 THEN RAISE EXCEPTION 'TEACHER_LOAD_INVALID'; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('klasse:teacher-assign:'||p_escola_id::text,0));
 SELECT t.carga_horaria_maxima,t.carga_lectiva_limite_minutos,t.carga_contratual_minutos INTO v_periods,v_minutes,v_contract
 FROM public.teachers t WHERE t.escola_id=p_escola_id AND t.profile_id=p_profile_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'TEACHER_LOAD_NOT_FOUND'; END IF;
 -- Existing overloads or unknown historical durations do not block unrelated edits.
 IF v_contract IS NOT DISTINCT FROM p_contratual_minutos AND
    ((p_unidade='tempos' AND v_minutes IS NULL AND v_periods=p_limite) OR (p_unidade='minutos' AND v_minutes=p_limite))
 THEN RETURN; END IF;
 -- A planning target may be below the current assigned load.
 UPDATE public.teachers SET carga_horaria_maxima=CASE WHEN p_unidade='tempos' THEN p_limite ELSE carga_horaria_maxima END,
 carga_lectiva_limite_minutos=CASE WHEN p_unidade='minutos' THEN p_limite ELSE NULL END,
 carga_contratual_minutos=p_contratual_minutos
 WHERE escola_id=p_escola_id AND profile_id=p_profile_id;
END $function$;

CREATE OR REPLACE FUNCTION public.guard_legacy_teacher_limit_change()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_ano uuid; v_prof uuid; v_load integer;
BEGIN
 IF NEW.carga_horaria_maxima IS NOT DISTINCT FROM OLD.carga_horaria_maxima OR NEW.carga_lectiva_limite_minutos IS NOT NULL THEN RETURN NEW; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('klasse:teacher-assign:'||NEW.escola_id::text,0));
 -- Planning target updates must not reject existing assignments.
 RETURN NEW;
END $function$;
