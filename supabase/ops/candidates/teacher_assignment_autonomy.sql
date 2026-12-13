-- Forward-only; remove artificial teacher subject/shift restrictions from manual choices.
-- Installed definitions captured from the production catalogue; preserve owner and ACL.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
DO $preflight$ BEGIN
 IF (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('assign_professor_turma_disciplina_atomic(uuid,uuid,uuid,uuid,jsonb,jsonb)')) IS DISTINCT FROM '89dc4a383430fe6053e750914040b658' THEN RAISE EXCEPTION 'TEACHER_AUTONOMY_BASELINE_CHANGED: assign_professor_turma_disciplina_atomic(uuid,uuid,uuid,uuid,jsonb,jsonb)'; END IF;
 IF (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('trocar_professor_turma_disciplina_atomic(uuid,uuid,uuid,uuid,uuid)')) IS DISTINCT FROM '821a47f3fc31c3396d5fbbb5daf73e6d' THEN RAISE EXCEPTION 'TEACHER_AUTONOMY_BASELINE_CHANGED: trocar_professor_turma_disciplina_atomic(uuid,uuid,uuid,uuid,uuid)'; END IF;
 IF (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('internal.capture_teacher_timetable_sync()')) IS DISTINCT FROM 'fab2e5b6f40ffaf049aa7fc4d14616ce' THEN RAISE EXCEPTION 'TEACHER_AUTONOMY_BASELINE_CHANGED: internal.capture_teacher_timetable_sync()'; END IF;
 IF (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('school_teacher_proposals_v1(uuid,uuid,uuid)')) IS DISTINCT FROM '3710cd8adb6d4b29fb671d4df64e8d66' THEN RAISE EXCEPTION 'TEACHER_AUTONOMY_BASELINE_CHANGED: school_teacher_proposals_v1(uuid,uuid,uuid)'; END IF;
 IF (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('klasse_private.assert_pedagogical_assignment_change(uuid,uuid,uuid,text)')) IS DISTINCT FROM '8352e6ddcba4af1633f13ed447cb7822' THEN RAISE EXCEPTION 'TEACHER_AUTONOMY_BASELINE_CHANGED: klasse_private.assert_pedagogical_assignment_change(uuid,uuid,uuid,text)'; END IF;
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
  v_plan jsonb;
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
    -- Same lock order and eligibility as proposal confirmation. Lock the
    -- canonical year/class/teacher and live membership evidence before
    -- re-reading the proposal. No mutable GUC or caller-controlled bypass.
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
    v_plan:=public.school_teacher_proposals_v1(p_escola_id,v_ano_id,p_turma_id);
    IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(v_plan->'items') item
      CROSS JOIN LATERAL jsonb_array_elements(item->'candidates') c
      WHERE item->>'matrixId'=p_curso_matriz_id::text AND c->>'professorId'=p_professor_id::text)
    THEN RAISE EXCEPTION 'TEACHER_PROPOSAL_CHANGED' USING ERRCODE='PT409'; END IF;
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
  v_dp boolean;
BEGIN
  IF p_escola_id IS NULL OR p_turma_id IS NULL OR p_curso_matriz_id IS NULL
     OR p_professor_anterior_id IS NULL OR p_professor_novo_id IS NULL
     OR p_professor_anterior_id = p_professor_novo_id
  THEN
    RAISE EXCEPTION 'TEACHER_REPLACE_INVALID_INPUT';
  END IF;

  v_dp:=current_setting('role',true) IS DISTINCT FROM 'service_role' AND klasse_private.pedagogical_domain_restricted(p_escola_id);
  IF v_dp THEN
    PERFORM klasse_private.assert_pedagogical_assignment_change(p_escola_id,p_turma_id,NULL,'teachers.replace');
  END IF;
  -- SECURITY DEFINER must authorize every direct RPC caller against school membership.
  IF NOT v_dp AND (v_actor IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.escola_users eu
    WHERE eu.escola_id = p_escola_id AND eu.user_id = v_actor
      AND COALESCE(eu.papel, eu.role) IN
        ('admin', 'admin_escola', 'admin_secretaria', 'admin_secretario',
         'admin_financeiro', 'diretor', 'staff_admin', 'secretaria', 'secretaria_financeiro')
  )) THEN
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
  IF v_dp THEN
    PERFORM klasse_private.assert_pedagogical_assignment_change(p_escola_id,p_turma_id,v_disciplina_id,'teachers.replace');
    -- Only an intact pair may be delegated; no implicit legacy repair.
    IF v_owner IS DISTINCT FROM p_professor_anterior_id OR NOT EXISTS(
      SELECT 1 FROM public.turma_disciplinas_professores x WHERE x.escola_id=p_escola_id AND x.turma_id=p_turma_id
        AND x.disciplina_id=v_disciplina_id AND x.professor_id=p_professor_anterior_id)
    THEN RAISE EXCEPTION 'TEACHER_REPLACE_PREVIOUS_MISMATCH' USING ERRCODE='PT409'; END IF;
    PERFORM 1 FROM public.professores pr JOIN public.teachers te ON te.escola_id=pr.escola_id AND te.profile_id=pr.profile_id
    JOIN public.profiles p ON p.user_id=pr.profile_id AND p.deleted_at IS NULL
    JOIN public.escola_users eu ON eu.escola_id=pr.escola_id AND eu.user_id=pr.profile_id AND eu.papel='professor' AND eu.tenant_type='k12'
    JOIN public.turmas t ON t.id=p_turma_id AND t.escola_id=p_escola_id
    WHERE pr.escola_id=p_escola_id AND pr.id=p_professor_novo_id
    AND NOT EXISTS(SELECT 1 FROM klasse_presence_private.school_staff_suspensions z WHERE z.school_id=p_escola_id AND z.user_id=pr.profile_id)
    FOR SHARE OF pr,te,p,eu;
    IF NOT FOUND THEN RAISE EXCEPTION 'TEACHER_REPLACE_INELIGIBLE' USING ERRCODE='PT409'; END IF;
  END IF;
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

  IF v_dp AND EXISTS(SELECT 1 FROM public.turmas t WHERE t.id=p_turma_id AND t.escola_id=p_escola_id
      AND (t.regime_docencia='monodocencia' OR t.professor_titular_id=p_professor_anterior_id))
  THEN RAISE EXCEPTION 'TEACHER_REGIME_TITULAR_LAST_SUBJECT' USING ERRCODE='PT409'; END IF;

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
  IF v_dp THEN
    INSERT INTO internal.pedagogical_curricular_execution_context(transaction_id,actor_id,escola_id,turma_id,year_id,capability,matrix_id,old_professor,new_professor)
    VALUES(pg_catalog.txid_current(),v_actor,p_escola_id,p_turma_id,v_ano_id,'teachers.replace',p_curso_matriz_id,p_professor_anterior_id,p_professor_novo_id);
  END IF;
  UPDATE public.turma_disciplinas td SET professor_id=p_professor_novo_id
  WHERE td.escola_id=p_escola_id AND td.turma_id=p_turma_id
    AND td.curso_matriz_id=p_curso_matriz_id
    AND (td.professor_id=p_professor_anterior_id OR td.professor_id IS NULL);

  IF v_dp THEN
    DELETE FROM internal.pedagogical_curricular_execution_context
    WHERE transaction_id=pg_catalog.txid_current() AND capability='teachers.replace';
  END IF;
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

CREATE OR REPLACE FUNCTION internal.capture_teacher_timetable_sync()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_escola uuid; v_turma uuid; v_matriz uuid; v_subject uuid;
  v_old uuid; v_new uuid; v_year uuid; v_initial record; v_load_rebind boolean;
BEGIN
  IF TG_OP='DELETE' THEN
    v_escola:=OLD.escola_id; v_turma:=OLD.turma_id; v_old:=OLD.professor_id;
    IF TG_TABLE_NAME='turma_disciplinas' THEN v_matriz:=OLD.curso_matriz_id; ELSE v_subject:=OLD.disciplina_id; END IF;
  ELSE
    v_escola:=NEW.escola_id; v_turma:=NEW.turma_id; v_new:=NEW.professor_id;
    IF TG_OP='UPDATE' THEN
      v_old:=OLD.professor_id;
      IF (NEW.escola_id,NEW.turma_id) IS DISTINCT FROM (OLD.escola_id,OLD.turma_id)
         AND (v_old IS NOT NULL OR v_new IS NOT NULL)
      THEN RAISE EXCEPTION 'HORARIO_DOCENTE_IDENTIDADE' USING ERRCODE='23514'; END IF;
      IF TG_TABLE_NAME='turma_disciplinas' THEN
        IF NEW.curso_matriz_id IS DISTINCT FROM OLD.curso_matriz_id AND (v_old IS NOT NULL OR v_new IS NOT NULL) THEN
          -- Curriculum publication can rebind an identical subject in place.
          -- This is not a teacher change: preserve the timetable and all IDs.
          -- Lock the same resources as assignment/publication before accepting.
          v_load_rebind:=internal.curriculum_load_rebind_allowed_v1(OLD.escola_id,OLD.id,NEW.curso_matriz_id)
            AND (to_jsonb(NEW)-ARRAY['curso_matriz_id','carga_horaria_semanal']) IS NOT DISTINCT FROM (to_jsonb(OLD)-ARRAY['curso_matriz_id','carga_horaria_semanal'])
            AND NEW.carga_horaria_semanal IS NOT DISTINCT FROM
             (SELECT CASE WHEN (o.carga_horaria,o.carga_horaria_semanal) IS DISTINCT FROM (m.carga_horaria,m.carga_horaria_semanal) THEN m.carga_horaria_semanal ELSE OLD.carga_horaria_semanal END FROM public.curso_matriz m JOIN public.curso_matriz o ON o.id=OLD.curso_matriz_id AND o.escola_id=m.escola_id WHERE m.escola_id=OLD.escola_id AND m.id=NEW.curso_matriz_id);
          IF NOT coalesce(v_load_rebind,false) THEN PERFORM public.horario_assert_writer(NEW.escola_id); END IF;
          IF current_setting('transaction_isolation')<>'read committed'
             OR NOT pg_try_advisory_xact_lock(hashtextextended('klasse:teacher-assign:'||NEW.escola_id::text,0))
          THEN RAISE EXCEPTION 'HORARIO_RETRY: recarregue e tente novamente' USING ERRCODE='40001'; END IF;
          PERFORM public.horario_guard_row_lock(NEW.escola_id);
          IF NOT coalesce(v_load_rebind,false) AND ((to_jsonb(NEW)-'curso_matriz_id') IS DISTINCT FROM (to_jsonb(OLD)-'curso_matriz_id')
             OR NOT EXISTS(
               SELECT 1 FROM public.curso_matriz om
               JOIN public.curso_curriculos oc ON oc.id=om.curso_curriculo_id AND oc.escola_id=om.escola_id AND oc.status='archived'
               JOIN public.curso_matriz nm ON nm.id=NEW.curso_matriz_id AND nm.escola_id=om.escola_id AND nm.ativo
               JOIN public.curso_curriculos nc ON nc.id=nm.curso_curriculo_id AND nc.escola_id=nm.escola_id AND nc.status='published'
                 AND nc.ano_letivo_id=oc.ano_letivo_id AND nc.curso_id=oc.curso_id AND nc.classe_id IS NOT DISTINCT FROM oc.classe_id
               JOIN public.turmas t ON t.id=NEW.turma_id AND t.escola_id=NEW.escola_id AND t.curso_id=nm.curso_id
                 AND t.classe_id=nm.classe_id AND t.ano_letivo_id=nc.ano_letivo_id AND t.session_id=nc.ano_letivo_id
               JOIN public.anos_letivos y ON y.id=t.ano_letivo_id AND y.escola_id=t.escola_id AND y.ativo
               WHERE om.id=OLD.curso_matriz_id AND om.escola_id=NEW.escola_id
                 AND om.disciplina_id=nm.disciplina_id AND om.curso_id=nm.curso_id AND om.classe_id=nm.classe_id
                 AND (to_jsonb(om)-ARRAY['id','curso_curriculo_id','created_at','ordem'])=(to_jsonb(nm)-ARRAY['id','curso_curriculo_id','created_at','ordem'])
                 AND NOT EXISTS(SELECT 1 FROM public.turma_disciplinas td WHERE td.escola_id=NEW.escola_id AND td.turma_id=NEW.turma_id AND td.curso_matriz_id=nm.id AND td.id<>OLD.id)
                 AND NOT EXISTS(
                   SELECT 1 FROM public.curso_matriz alt
                   JOIN public.curso_curriculos ac ON ac.id=alt.curso_curriculo_id AND ac.escola_id=alt.escola_id
                     AND ac.ano_letivo_id=nc.ano_letivo_id AND ac.status='published'
                   WHERE alt.escola_id=nm.escola_id AND alt.curso_id=nm.curso_id AND alt.classe_id=nm.classe_id
                     AND alt.disciplina_id=nm.disciplina_id AND alt.ativo AND alt.id<>nm.id
                 )
               FOR SHARE OF om,oc,nm,nc,t,y
             ))
          THEN RAISE EXCEPTION 'HORARIO_DOCENTE_IDENTIDADE' USING ERRCODE='23514'; END IF;
          RETURN NEW;
        END IF;
      ELSE
        IF NEW.disciplina_id IS DISTINCT FROM OLD.disciplina_id AND (v_old IS NOT NULL OR v_new IS NOT NULL)
        THEN RAISE EXCEPTION 'HORARIO_DOCENTE_IDENTIDADE' USING ERRCODE='23514'; END IF;
      END IF;
    END IF;
    IF TG_TABLE_NAME='turma_disciplinas' THEN v_matriz:=NEW.curso_matriz_id; ELSE v_subject:=NEW.disciplina_id; END IF;
  END IF;
  IF v_old IS NULL AND v_new IS NULL THEN
    IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
  END IF;
  -- Historical and unpublished curriculum data are never rewritten by sync.
  SELECT t.ano_letivo_id INTO v_year FROM public.turmas t
    JOIN public.anos_letivos y ON y.id=t.ano_letivo_id AND y.escola_id=t.escola_id AND y.ativo
    WHERE t.id=v_turma AND t.escola_id=v_escola AND t.session_id=y.id AND t.status_validacao='ativo';
  IF NOT FOUND THEN IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW; END IF;
  IF v_matriz IS NOT NULL THEN
    SELECT cm.disciplina_id INTO v_subject FROM public.curso_matriz cm
    JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id AND cc.ano_letivo_id=v_year AND cc.status='published'
    JOIN public.turmas t ON t.id=v_turma AND t.escola_id=cm.escola_id AND t.curso_id=cm.curso_id AND t.classe_id=cm.classe_id
    WHERE cm.id=v_matriz AND cm.escola_id=v_escola AND cm.ativo;
  END IF;
  IF v_subject IS NULL THEN IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW; END IF;
  -- DB operators doing offline maintenance must use the explicit service
  -- execution context if they intend this application workflow.
  IF current_setting('role',true) IS DISTINCT FROM 'service_role' AND klasse_private.pedagogical_domain_restricted(v_escola) THEN
    IF v_old IS NOT NULL AND v_new IS DISTINCT FROM v_old THEN
      PERFORM klasse_private.assert_pedagogical_assignment_change(v_escola,v_turma,v_subject,
        CASE WHEN v_new IS NULL THEN 'teachers.remove' ELSE 'teachers.replace' END);
    END IF;
    IF NOT klasse_private.pedagogical_assignment_allowed(v_escola,v_turma,v_year)
      OR EXISTS(SELECT 1 FROM public.quadro_horarios q JOIN public.horario_versoes hv
       ON hv.id=q.versao_id AND hv.escola_id=q.escola_id AND hv.turma_id=q.turma_id
       WHERE q.escola_id=v_escola AND q.turma_id=v_turma AND q.disciplina_id=v_subject AND ((hv.status='draft' AND EXISTS(SELECT 1 FROM public.horario_versoes official WHERE official.escola_id=v_escola AND official.turma_id=v_turma AND official.status='publicada')) OR (hv.status='publicada' AND NOT coalesce((public.klasse_institutional_membership_authority(v_escola)->'capabilities') ? 'schedules.sync_assignments',false))))
    THEN RAISE EXCEPTION 'PEDAGOGICAL_ASSIGNMENT_SYNC_REQUIRED' USING ERRCODE='42501'; END IF;
  ELSE
    PERFORM public.horario_assert_writer(v_escola);
  END IF;
  IF current_setting('transaction_isolation')<>'read committed'
     OR NOT pg_try_advisory_xact_lock(hashtextextended('klasse:teacher-assign:'||v_escola::text,0))
  THEN RAISE EXCEPTION 'HORARIO_RETRY: recarregue e tente novamente' USING ERRCODE='40001'; END IF;
  PERFORM public.horario_guard_row_lock(v_escola);
  -- If there is no published period yet, the publication guard will derive
  -- the confirmed owner when the first timetable is published.
  IF EXISTS(SELECT 1 FROM public.quadro_horarios q
      JOIN public.horario_versoes hv ON hv.id=q.versao_id AND hv.escola_id=q.escola_id AND hv.turma_id=q.turma_id AND hv.status='publicada'
      WHERE q.escola_id=v_escola AND q.turma_id=v_turma AND q.disciplina_id=v_subject
        AND (q.professor_id IS DISTINCT FROM v_new OR v_old IS DISTINCT FROM v_new)) THEN
    SELECT * INTO v_initial FROM internal.teacher_timetable_owners(v_escola,v_turma,v_subject);
    INSERT INTO internal.teacher_timetable_sync_queue(transaction_id,escola_id,turma_id,disciplina_id,old_canonical,old_legacy,old_canonical_count,old_legacy_count)
    VALUES(txid_current(),v_escola,v_turma,v_subject,v_initial.canonical_owner,v_initial.legacy_owner,v_initial.canonical_count,v_initial.legacy_count)
    ON CONFLICT (transaction_id,escola_id,turma_id,disciplina_id) DO NOTHING;
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.school_teacher_proposals_v1(p_escola_id uuid, p_year uuid, p_turma uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_turn text; v_regime text; v_titular uuid; v_items jsonb; v_dp boolean; v_manage boolean:=false; v_assigned jsonb; v_sync boolean:=false;
BEGIN
 IF auth.uid() IS NULL OR NOT coalesce(public.klasse_auth_session_live(),false)
 OR p_escola_id IS DISTINCT FROM public.current_tenant_escola_id()
 THEN RAISE EXCEPTION 'TEACHER_PROPOSAL_FORBIDDEN' USING ERRCODE='42501'; END IF;
 v_dp:=klasse_private.pedagogical_domain_restricted(p_escola_id);
 IF v_dp THEN
   v_sync:=coalesce((public.klasse_institutional_membership_authority(p_escola_id)->'capabilities') ? 'schedules.sync_assignments',false);
   v_manage:=coalesce((public.klasse_institutional_membership_authority(p_escola_id)->'capabilities') ? 'teachers.replace',false);
   IF NOT klasse_private.pedagogical_assignment_allowed(p_escola_id,p_turma,p_year) THEN
     RAISE EXCEPTION 'PEDAGOGICAL_ASSIGNMENT_FORBIDDEN' USING ERRCODE='42501';
   END IF;
 ELSE
   PERFORM public.horario_assert_writer(p_escola_id);
   v_manage:=true;
 END IF;
 SELECT t.turno,t.regime_docencia,t.professor_titular_id INTO v_turn,v_regime,v_titular
 FROM public.turmas t JOIN public.anos_letivos y ON y.id=t.session_id AND y.id=t.ano_letivo_id
 AND y.escola_id=t.escola_id AND y.ano=t.ano_letivo
 WHERE t.escola_id=p_escola_id AND t.id=p_turma AND y.id=p_year AND y.ativo AND y.arquivado_em IS NULL
 AND t.status_validacao='ativo' AND t.status_fecho='ABERTO'
 AND cc_security.allowed_turma(t.escola_id,t.id,t.ano_letivo);
 IF NOT FOUND THEN RAISE EXCEPTION 'TEACHER_PROPOSAL_SCOPE' USING ERRCODE='PT409'; END IF;
 WITH targets AS MATERIALIZED (
  SELECT td.curso_matriz_id,cm.disciplina_id,dc.nome,td.professor_id owner_id,coalesce(td.carga_horaria_semanal,cm.carga_horaria_semanal) carga
  FROM public.turma_disciplinas td JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id
  JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
    AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id AND cm.ativo
  JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=td.escola_id AND cc.ano_letivo_id=p_year AND cc.status='published'
  JOIN public.disciplinas_catalogo dc ON dc.id=cm.disciplina_id AND dc.escola_id=td.escola_id
  WHERE td.escola_id=p_escola_id AND td.turma_id=p_turma
  AND ((td.professor_id IS NULL AND NOT EXISTS(SELECT 1 FROM public.turma_disciplinas_professores x WHERE x.escola_id=p_escola_id AND x.turma_id=p_turma AND x.disciplina_id=cm.disciplina_id))
    OR (v_manage AND v_regime<>'monodocencia' AND td.professor_id IS NOT NULL AND td.professor_id IS DISTINCT FROM v_titular
       AND EXISTS(SELECT 1 FROM public.turma_disciplinas_professores x WHERE x.escola_id=p_escola_id AND x.turma_id=p_turma AND x.disciplina_id=cm.disciplina_id AND x.professor_id=td.professor_id)))
  AND NOT EXISTS(SELECT 1 FROM public.turma_disciplinas x JOIN public.curso_matriz xm ON xm.id=x.curso_matriz_id AND xm.escola_id=x.escola_id
    WHERE x.escola_id=p_escola_id AND x.turma_id=p_turma AND xm.disciplina_id=cm.disciplina_id AND x.id<>td.id)
  -- Drafts remain protected; official versions can be synchronized only under the separate rollout.
  AND NOT EXISTS(SELECT 1 FROM public.quadro_horarios q JOIN public.horario_versoes hv ON hv.id=q.versao_id AND hv.escola_id=q.escola_id AND hv.turma_id=q.turma_id
    WHERE q.escola_id=p_escola_id AND q.turma_id=p_turma AND q.disciplina_id=cm.disciplina_id AND ((hv.status='draft' AND EXISTS(SELECT 1 FROM public.horario_versoes official WHERE official.escola_id=p_escola_id AND official.turma_id=p_turma AND official.status='publicada')) OR (hv.status='publicada' AND NOT v_sync)))
 ), eligible AS MATERIALIZED (
  SELECT DISTINCT pr.id,pr.profile_id,te.nome_completo,te.carga_horaria_maxima,te.carga_lectiva_limite_minutos,
    pr.id IS NOT DISTINCT FROM v_titular AS titular,
    te.id AS teacher_id,te.turnos_disponiveis
  FROM public.teachers te JOIN public.professores pr ON pr.escola_id=te.escola_id AND pr.profile_id=te.profile_id
  JOIN public.profiles p ON p.user_id=pr.profile_id AND p.deleted_at IS NULL
  WHERE te.escola_id=p_escola_id
  AND EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=p_escola_id AND eu.user_id=pr.profile_id AND eu.papel='professor')
  AND EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=p_escola_id AND eu.user_id=pr.profile_id AND eu.tenant_type='k12' AND eu.papel='professor')
  AND NOT EXISTS(SELECT 1 FROM klasse_presence_private.school_staff_suspensions x WHERE x.school_id=p_escola_id AND x.user_id=pr.profile_id)
  AND (v_regime<>'monodocencia' OR pr.id=v_titular)

 ), loads AS MATERIALIZED (
  SELECT ids.id,w.tempos,w.minutos FROM (SELECT DISTINCT id FROM eligible) ids
  CROSS JOIN LATERAL public.teacher_weekly_load_internal(p_escola_id,p_year,ids.id) w
 ), candidates AS (
  SELECT d.curso_matriz_id,e.id,e.profile_id,e.nome_completo,e.titular,l.tempos,l.minutos,
    e.carga_horaria_maxima,e.carga_lectiva_limite_minutos,
    EXISTS(SELECT 1 FROM public.teacher_skills sk WHERE sk.escola_id=p_escola_id AND sk.teacher_id=e.teacher_id AND sk.disciplina_id=d.disciplina_id) AS recommended,
    EXISTS(SELECT 1 FROM unnest(e.turnos_disponiveis) shift WHERE lower(btrim(shift))=ANY(CASE upper(v_turn) WHEN 'M' THEN ARRAY['m','manhã','manha','matinal'] WHEN 'T' THEN ARRAY['t','tarde','vespertino'] WHEN 'N' THEN ARRAY['n','noite','noturno','nocturno'] ELSE ARRAY[]::text[] END)) AS preferred_shift,
    CASE WHEN d.carga IS NULL OR d.carga<=0 THEN 'unknown'
      WHEN e.carga_lectiva_limite_minutos IS NOT NULL THEN
        CASE WHEN l.minutos IS NULL OR public.teacher_period_minutes(p_escola_id,p_turma) IS NULL THEN 'unknown'
          WHEN l.minutos+d.carga::bigint*public.teacher_period_minutes(p_escola_id,p_turma)>e.carga_lectiva_limite_minutos THEN 'above' ELSE 'within' END
      WHEN e.carga_horaria_maxima>0 THEN CASE WHEN l.tempos+d.carga>e.carga_horaria_maxima THEN 'above' ELSE 'within' END
      ELSE 'unknown' END AS capacity,
    EXISTS(SELECT 1 FROM public.professor_disponibilidade a WHERE a.escola_id=p_escola_id AND a.professor_id=e.id) AS has_time_restrictions
  FROM targets d JOIN eligible e ON e.id IS DISTINCT FROM d.owner_id JOIN loads l ON l.id=e.id
 ), ranked AS (
  SELECT c.*,row_number() OVER(PARTITION BY c.curso_matriz_id ORDER BY c.titular DESC,c.recommended DESC,c.preferred_shift DESC,
    CASE c.capacity WHEN 'within' THEN 0 WHEN 'unknown' THEN 1 ELSE 2 END,
    c.has_time_restrictions,c.tempos,c.id) AS pos FROM candidates c
 )
 SELECT coalesce(jsonb_agg(jsonb_build_object('matrixId',d.curso_matriz_id,'subject',d.nome,'weeklyPeriods',d.carga,
   'subjectId',d.disciplina_id,'currentProfessorId',d.owner_id,'synchronizesOfficial',v_sync AND EXISTS(
     SELECT 1 FROM public.quadro_horarios q JOIN public.horario_versoes hv ON hv.id=q.versao_id AND hv.escola_id=q.escola_id AND hv.turma_id=q.turma_id
     WHERE q.escola_id=p_escola_id AND q.turma_id=p_turma AND q.disciplina_id=d.disciplina_id AND hv.status='publicada'),
   'currentProfessorName',
   (SELECT te.nome_completo FROM public.professores pr JOIN public.teachers te ON te.escola_id=pr.escola_id AND te.profile_id=pr.profile_id WHERE pr.escola_id=p_escola_id AND pr.id=d.owner_id LIMIT 1),
   'candidates',coalesce((SELECT jsonb_agg(jsonb_build_object('professorId',r.id,'profileId',r.profile_id,'name',r.nome_completo,
      'titular',r.titular,'assignedPeriods',r.tempos,'assignedMinutes',r.minutos,'limitPeriods',r.carga_horaria_maxima,
      'limitMinutes',r.carga_lectiva_limite_minutos,'capacity',r.capacity,'hasTimeRestrictions',r.has_time_restrictions,'recommended',r.recommended,'preferredShift',r.preferred_shift) ORDER BY r.pos)
      FROM ranked r WHERE r.curso_matriz_id=d.curso_matriz_id),'[]'::jsonb)) ORDER BY d.nome,d.curso_matriz_id),'[]'::jsonb)
 INTO v_items FROM targets d;
 SELECT coalesce(jsonb_agg(x - CASE WHEN v_sync THEN ARRAY[]::text[] ELSE ARRAY['synchronizesOfficial'] END ORDER BY ord),'[]'::jsonb) INTO v_assigned FROM jsonb_array_elements(v_items) WITH ORDINALITY AS q(x,ord) WHERE x->>'currentProfessorId' IS NOT NULL;
 SELECT coalesce(jsonb_agg((x-ARRAY['subjectId','currentProfessorId','currentProfessorName']) - CASE WHEN v_sync THEN ARRAY[]::text[] ELSE ARRAY['synchronizesOfficial'] END ORDER BY ord),'[]'::jsonb) INTO v_items FROM jsonb_array_elements(v_items) WITH ORDINALITY AS q(x,ord) WHERE x->>'currentProfessorId' IS NULL;
 RETURN jsonb_build_object('ok',true,'items',v_items,'turmaId',p_turma,'yearId',p_year)
   || CASE WHEN v_manage THEN jsonb_build_object('assignedItems',v_assigned) ELSE '{}'::jsonb END;
END $function$;

CREATE OR REPLACE FUNCTION klasse_private.assert_pedagogical_assignment_change(p_school uuid, p_turma uuid, p_subject uuid, p_cap text)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE y uuid; a jsonb;
BEGIN
 a:=public.klasse_institutional_membership_authority(p_school);
 IF p_cap NOT IN ('teachers.replace','teachers.remove') OR NOT coalesce(a->>'membership_role'='diretor_pedagogico' AND (a->'capabilities' ? p_cap),false)
 THEN RAISE EXCEPTION 'PEDAGOGICAL_ASSIGNMENT_CHANGE_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF NOT pg_try_advisory_xact_lock(hashtextextended('klasse:teacher-assign:'||p_school::text,0)) THEN RAISE EXCEPTION 'TEACHER_PROPOSAL_CHANGED' USING ERRCODE='PT409'; END IF;
 BEGIN PERFORM public.horario_guard_row_lock(p_school); EXCEPTION WHEN serialization_failure THEN RAISE EXCEPTION 'TEACHER_PROPOSAL_CHANGED' USING ERRCODE='PT409'; END;
 SELECT t.ano_letivo_id INTO y FROM public.turmas t WHERE t.escola_id=p_school AND t.id=p_turma;
 IF NOT coalesce(klasse_private.pedagogical_assignment_allowed(p_school,p_turma,y),false) THEN RAISE EXCEPTION 'PEDAGOGICAL_ASSIGNMENT_CHANGE_FORBIDDEN' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM public.anos_letivos WHERE id=y AND escola_id=p_school AND ativo AND arquivado_em IS NULL FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'TEACHER_PROPOSAL_CHANGED' USING ERRCODE='PT409'; END IF;
 PERFORM 1 FROM public.turmas t WHERE t.escola_id=p_school AND t.id=p_turma AND t.session_id=y AND t.ano_letivo_id=y AND t.status_fecho='ABERTO' AND t.status_validacao='ativo' FOR UPDATE;
 IF NOT FOUND OR NOT coalesce(klasse_private.pedagogical_assignment_allowed(p_school,p_turma,y),false) THEN RAISE EXCEPTION 'TEACHER_PROPOSAL_CHANGED' USING ERRCODE='PT409'; END IF;
 IF p_subject IS NOT NULL THEN
   PERFORM 1 FROM public.turma_disciplinas td
   JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id
   JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id AND cm.ativo AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id
   JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=td.escola_id AND cc.ano_letivo_id=y AND cc.status='published'
   WHERE td.escola_id=p_school AND td.turma_id=p_turma AND cm.disciplina_id=p_subject
   FOR SHARE OF cm,cc;
   IF NOT FOUND THEN RAISE EXCEPTION 'TEACHER_PROPOSAL_CHANGED' USING ERRCODE='PT409'; END IF;
 END IF;
 IF p_subject IS NOT NULL AND EXISTS(SELECT 1 FROM public.quadro_horarios q JOIN public.horario_versoes hv
   ON hv.id=q.versao_id AND hv.escola_id=q.escola_id AND hv.turma_id=q.turma_id
   WHERE q.escola_id=p_school AND q.turma_id=p_turma AND q.disciplina_id=p_subject AND ((hv.status='draft' AND EXISTS(SELECT 1 FROM public.horario_versoes official WHERE official.escola_id=p_school AND official.turma_id=p_turma AND official.status='publicada')) OR (hv.status='publicada' AND NOT coalesce((public.klasse_institutional_membership_authority(p_school)->'capabilities') ? 'schedules.sync_assignments',false))))
 THEN RAISE EXCEPTION 'PEDAGOGICAL_ASSIGNMENT_SYNC_REQUIRED' USING ERRCODE='PT409'; END IF;
END $function$;

NOTIFY pgrst,'reload schema';
COMMIT;
