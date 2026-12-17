-- Exact production baseline, incremental extension of the existing transactional writers.
BEGIN;
SET LOCAL lock_timeout='3s';
DO $preflight$ BEGIN
 IF md5(pg_get_functiondef('public.assign_professor_turma_disciplina_atomic(uuid,uuid,uuid,uuid,jsonb,jsonb)'::regprocedure)) <> '26fe1b3cbdd6a47d9508d7962763166b'
 OR md5(pg_get_functiondef('public.assign_professor_turmas_disciplina_batch(uuid,uuid,uuid,jsonb)'::regprocedure)) <> 'f5271ca35b72acdb4d563b644d35abf9'
 THEN RAISE EXCEPTION 'PEDAGOGICAL_MANUAL_ASSIGNMENT_BASELINE_DRIFT'; END IF;
END $preflight$;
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
  v_dp boolean:=false;

BEGIN
  IF p_escola_id IS NULL OR p_turma_id IS NULL
     OR p_curso_matriz_id IS NULL OR p_professor_id IS NULL THEN
    RAISE EXCEPTION 'ASSIGN_PROF_INVALID_INPUT';
  END IF;

  -- DP is an independent, narrowly scoped branch. Never inherit legacy admin.
  v_dp:=current_setting('role',true) IS DISTINCT FROM 'service_role'
    AND klasse_private.pedagogical_domain_restricted(p_escola_id);
  IF v_dp AND (p_horarios IS NOT NULL OR p_planejamento IS NOT NULL
      OR p_escola_id IS DISTINCT FROM public.current_tenant_escola_id()
      OR NOT coalesce((public.klasse_institutional_membership_authority(p_escola_id)->'capabilities') ? 'teachers.assign',false)) THEN
    RAISE EXCEPTION 'PEDAGOGICAL_ASSIGNMENT_ONLY' USING ERRCODE='42501';
  END IF;
  -- Protect direct RPC callers as well as the Next.js API.
  IF NOT v_dp AND COALESCE(pg_catalog.current_setting('request.jwt.claim.role', true), '') <> 'service_role'
     AND ((SELECT auth.uid()) IS NULL OR NOT EXISTS (
       SELECT 1 FROM public.escola_users eu
       WHERE eu.escola_id = p_escola_id AND eu.user_id = (SELECT auth.uid())
         AND COALESCE(eu.papel, eu.role) IN ('admin', 'admin_escola', 'admin_secretaria', 'admin_secretario', 'admin_financeiro', 'diretor', 'staff_admin', 'secretaria', 'secretaria_financeiro')
     )) THEN
    RAISE EXCEPTION 'ASSIGN_PROF_FORBIDDEN';
  END IF;

  -- Use the exact same lock as the batch RPC, BEFORE reading workload.
  IF v_dp THEN
    IF NOT pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended('klasse:teacher-assign:' || p_escola_id::text,0)) THEN
      RAISE EXCEPTION 'TEACHER_PROPOSAL_CHANGED' USING ERRCODE='PT409';
    END IF;
    BEGIN
      PERFORM public.horario_guard_row_lock(p_escola_id);
    EXCEPTION WHEN serialization_failure THEN
      IF SQLERRM LIKE 'HORARIO_RETRY:%' THEN RAISE EXCEPTION 'TEACHER_PROPOSAL_CHANGED' USING ERRCODE='PT409'; END IF;
      RAISE;
    END;
  ELSE
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('klasse:teacher-assign:' || p_escola_id::text, 0)
  );
  END IF;

  SELECT a.id INTO v_ano_id
  FROM public.anos_letivos a
  WHERE a.escola_id = p_escola_id AND a.ativo = true
  ORDER BY a.data_inicio DESC NULLS LAST, a.ano DESC, a.id
  LIMIT 1;
  IF v_ano_id IS NULL THEN
    RAISE EXCEPTION 'ASSIGN_PROF_ANO_INATIVO';
  END IF;
  IF v_dp THEN
    IF NOT klasse_private.pedagogical_assignment_allowed(p_escola_id,p_turma_id,v_ano_id) THEN
      RAISE EXCEPTION 'PEDAGOGICAL_ASSIGNMENT_FORBIDDEN' USING ERRCODE='42501';
    END IF;
    -- Keep the canonical year/class/teacher locks. Eligibility for a manual
    -- pick is active school faculty, not inclusion in a recommendation list.
    PERFORM 1 FROM public.anos_letivos y WHERE y.id=v_ano_id AND y.escola_id=p_escola_id AND y.ativo AND y.arquivado_em IS NULL FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'TEACHER_PROPOSAL_CHANGED' USING ERRCODE='PT409'; END IF;
    PERFORM 1 FROM public.turmas t WHERE t.id=p_turma_id AND t.escola_id=p_escola_id AND t.session_id=v_ano_id AND t.ano_letivo_id=v_ano_id
      AND t.status_validacao='ativo' AND t.status_fecho='ABERTO' FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'TEACHER_PROPOSAL_CHANGED' USING ERRCODE='PT409'; END IF;
    PERFORM 1 FROM public.teachers te JOIN public.professores pr ON pr.escola_id=te.escola_id AND pr.profile_id=te.profile_id
      JOIN public.profiles p ON p.user_id=pr.profile_id AND p.deleted_at IS NULL
      JOIN public.escola_users eu ON eu.escola_id=pr.escola_id AND eu.user_id=pr.profile_id AND eu.papel='professor' AND eu.tenant_type='k12'
      JOIN public.curso_matriz cm ON cm.id=p_curso_matriz_id AND cm.escola_id=te.escola_id
      WHERE pr.escola_id=p_escola_id AND pr.id=p_professor_id
      AND NOT EXISTS(SELECT 1 FROM klasse_presence_private.school_staff_suspensions x WHERE x.school_id=p_escola_id AND x.user_id=pr.profile_id)
      FOR SHARE OF te,pr,p,eu,cm;
    IF NOT FOUND THEN RAISE EXCEPTION 'TEACHER_PROPOSAL_CHANGED' USING ERRCODE='PT409'; END IF;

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

  IF v_dp AND EXISTS (
    SELECT 1 FROM public.turma_disciplinas x JOIN public.curso_matriz xm
       ON xm.id=x.curso_matriz_id AND xm.escola_id=x.escola_id
    WHERE x.escola_id=p_escola_id AND x.turma_id=p_turma_id
      AND xm.disciplina_id=v_disciplina_id AND x.curso_matriz_id<>p_curso_matriz_id
  ) THEN RAISE EXCEPTION 'ASSIGNMENT_CONFLICTING_LINKS' USING ERRCODE='PT409'; END IF;
  -- Do not silently desynchronise a draft or published timetable.
  IF v_dp AND EXISTS (
    SELECT 1 FROM public.quadro_horarios q JOIN public.horario_versoes hv
      ON hv.id=q.versao_id AND hv.escola_id=q.escola_id AND hv.turma_id=q.turma_id
    WHERE q.escola_id=p_escola_id AND q.turma_id=p_turma_id
      AND q.disciplina_id=v_disciplina_id AND hv.status IN ('draft','publicada')
      AND q.professor_id IS DISTINCT FROM p_professor_id
  ) THEN RAISE EXCEPTION 'PEDAGOGICAL_ASSIGNMENT_SYNC_REQUIRED' USING ERRCODE='PT409'; END IF;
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

  IF v_dp THEN
    INSERT INTO internal.pedagogical_curricular_execution_context(transaction_id,actor_id,escola_id,turma_id,year_id,capability,matrix_id,old_professor,new_professor)
    VALUES(pg_catalog.txid_current(),auth.uid(),p_escola_id,p_turma_id,v_ano_id,'teachers.assign',p_curso_matriz_id,v_owner,p_professor_id);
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

  IF v_dp THEN
    DELETE FROM internal.pedagogical_curricular_execution_context
    WHERE transaction_id=pg_catalog.txid_current() AND capability='teachers.assign';
    -- Audit in the same transaction as both canonical links.
    INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details,before,after)
    VALUES(p_escola_id,auth.uid(),'TEACHER_ASSIGNMENT_CONFIRMED','teacher_assignment',p_curso_matriz_id::text,'admin',
      jsonb_build_object('turma_id',p_turma_id,'year_id',v_ano_id,'membership_role','diretor_pedagogico'),
      jsonb_build_object('professor_id',v_owner),jsonb_build_object('professor_id',p_professor_id));
  END IF;

  RETURN QUERY SELECT
    CASE WHEN v_exists THEN 'updated' ELSE 'created' END::text,
    v_disciplina_id, v_prof_profile_id, v_carga_atual, v_carga_maxima;
END;
$function$;
CREATE OR REPLACE FUNCTION public.assign_professor_turmas_disciplina_batch(p_escola_id uuid, p_professor_id uuid, p_disciplina_id uuid, p_itens jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_item jsonb;
  v_turma_id uuid;
  v_matriz_id uuid;
  v_owner uuid;
  v_shared_owner uuid;
  v_disciplina_id uuid;
  v_count integer;
  v_total integer := 0;
  v_seen uuid[] := ARRAY[]::uuid[];
  v_dp boolean;
BEGIN
  v_dp:=klasse_private.pedagogical_domain_restricted(p_escola_id);
  IF (SELECT auth.uid()) IS NULL OR p_escola_id IS NULL
     OR p_professor_id IS NULL OR p_disciplina_id IS NULL
     OR (v_dp AND (p_escola_id IS DISTINCT FROM public.current_tenant_escola_id()
       OR NOT coalesce((public.klasse_institutional_membership_authority(p_escola_id)->'capabilities') ? 'teachers.assign',false)))
     OR (NOT coalesce(v_dp,false) AND NOT EXISTS (
       SELECT 1 FROM public.escola_users eu
       WHERE eu.escola_id = p_escola_id AND eu.user_id = (SELECT auth.uid())
         AND COALESCE(eu.papel, eu.role) IN ('admin', 'admin_escola', 'admin_secretaria', 'admin_secretario', 'admin_financeiro', 'diretor', 'staff_admin', 'secretaria', 'secretaria_financeiro')
     )) THEN
    RAISE EXCEPTION 'ASSIGN_BATCH_FORBIDDEN' USING ERRCODE='42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.professores p
    JOIN public.teachers teacher
      ON teacher.escola_id = p.escola_id AND teacher.profile_id = p.profile_id
    WHERE p.id = p_professor_id AND p.escola_id = p_escola_id
  ) THEN
    RAISE EXCEPTION 'ASSIGN_BATCH_PROFESSOR_NOT_FOUND';
  END IF;

  IF p_itens IS NULL OR pg_catalog.jsonb_typeof(p_itens) <> 'array' THEN
    RAISE EXCEPTION 'ASSIGN_BATCH_INVALID_INPUT';
  END IF;
  v_count := pg_catalog.jsonb_array_length(p_itens);
  IF v_count NOT BETWEEN 1 AND 30 THEN
    RAISE EXCEPTION 'ASSIGN_BATCH_INVALID_COUNT';
  END IF;

  -- Every single/batch assignment uses the same school-wide transaction lock.
  -- It also serializes different teachers competing for one vacant subject.
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('klasse:teacher-assign:' || p_escola_id::text, 0)
  );

  IF v_dp THEN PERFORM public.horario_guard_row_lock(p_escola_id); END IF;

  FOR v_item IN
    SELECT value FROM pg_catalog.jsonb_array_elements(p_itens)
    ORDER BY value ->> 'turma_id'
  LOOP
    IF pg_catalog.jsonb_typeof(v_item) <> 'object'
       OR NOT (v_item ? 'turma_id' AND v_item ? 'curso_matriz_id') THEN
      RAISE EXCEPTION 'ASSIGN_BATCH_INVALID_ITEM';
    END IF;
    v_turma_id := (v_item ->> 'turma_id')::uuid;
    v_matriz_id := (v_item ->> 'curso_matriz_id')::uuid;
    IF v_turma_id IS NULL OR v_matriz_id IS NULL OR v_turma_id = ANY(v_seen) THEN
      RAISE EXCEPTION 'ASSIGN_BATCH_INVALID_ITEM';
    END IF;
    v_seen := pg_catalog.array_append(v_seen, v_turma_id);
    IF v_dp AND NOT EXISTS (
      SELECT 1 FROM public.turmas t WHERE t.escola_id=p_escola_id AND t.id=v_turma_id
       AND klasse_private.pedagogical_assignment_allowed(p_escola_id,t.id,t.ano_letivo_id)
    ) THEN RAISE EXCEPTION 'ASSIGN_BATCH_FORBIDDEN' USING ERRCODE='42501'; END IF;

    -- A selected matrix must be published for the CURRENT year and this
    -- turma's course/class; never accept a historical or draft offering.
    SELECT td.professor_id, cm.disciplina_id
    INTO v_owner, v_disciplina_id
    FROM public.turma_disciplinas td
    JOIN public.turmas tu ON tu.id = td.turma_id AND tu.escola_id = p_escola_id
    JOIN public.anos_letivos ano
      ON ano.id = tu.session_id AND ano.escola_id = p_escola_id AND ano.ativo = true
    JOIN public.curso_matriz cm
      ON cm.id = td.curso_matriz_id AND cm.escola_id = p_escola_id
     AND cm.curso_id = tu.curso_id AND cm.classe_id = tu.classe_id
     AND cm.ativo = true
    JOIN public.curso_curriculos cc
      ON cc.id = cm.curso_curriculo_id AND cc.escola_id = p_escola_id
     AND cc.ano_letivo_id = ano.id AND cc.status = 'published'
    WHERE td.escola_id = p_escola_id AND td.turma_id = v_turma_id
      AND td.curso_matriz_id = v_matriz_id
    FOR UPDATE OF td;

    IF NOT FOUND OR v_disciplina_id IS DISTINCT FROM p_disciplina_id THEN
      RAISE EXCEPTION 'ASSIGN_BATCH_DISCIPLINA_INCOMPATIVEL: %', v_turma_id;
    END IF;

    IF EXISTS (
      SELECT 1 FROM public.turma_disciplinas td
      JOIN public.curso_matriz cm
        ON cm.id = td.curso_matriz_id AND cm.escola_id = p_escola_id
      WHERE td.escola_id = p_escola_id AND td.turma_id = v_turma_id
        AND cm.disciplina_id = p_disciplina_id
        AND td.professor_id IS NOT NULL AND td.professor_id <> p_professor_id
    ) THEN
      RAISE EXCEPTION 'ASSIGN_BATCH_JA_ATRIBUIDA: %', v_turma_id;
    END IF;

    v_shared_owner := NULL;
    SELECT tdp.professor_id INTO v_shared_owner
    FROM public.turma_disciplinas_professores tdp
    WHERE tdp.escola_id = p_escola_id AND tdp.turma_id = v_turma_id
      AND tdp.disciplina_id = p_disciplina_id
    FOR UPDATE;

    IF (v_owner IS NOT NULL AND v_owner <> p_professor_id)
       OR (v_shared_owner IS NOT NULL AND v_shared_owner <> p_professor_id) THEN
      RAISE EXCEPTION 'ASSIGN_BATCH_JA_ATRIBUIDA: %', v_turma_id;
    END IF;

    IF v_owner IS DISTINCT FROM p_professor_id
       OR v_shared_owner IS DISTINCT FROM p_professor_id THEN
      PERFORM public.assign_professor_turma_disciplina_atomic(
        p_escola_id, v_turma_id, v_matriz_id, p_professor_id, NULL, NULL
      );
      IF v_owner IS NULL AND v_shared_owner IS NULL THEN
        v_total := v_total + 1;
      END IF;
    END IF;
  END LOOP;
  RETURN v_total;
END;
$function$;
COMMIT;
