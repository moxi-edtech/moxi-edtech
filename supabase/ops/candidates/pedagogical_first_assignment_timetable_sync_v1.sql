-- Incremental candidate: first assignment AND teacher swap with an existing
-- working timetable (Director Pedagogico, own school, same screens).
-- Swap coverage added on top of the first-assignment candidate: the swap RPC
-- itself is unchanged (digest-guarded below); only the capture/flush sync
-- barriers learn the swap case (old owner -> new owner). Removal stays
-- blocked when a draft coexists with a published version.
-- Keeps the scoped authority and canonical deferred publication; no data backfill.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $check$
BEGIN
IF (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.assign_professor_turma_disciplina_atomic(uuid,uuid,uuid,uuid,jsonb,jsonb)')) IS DISTINCT FROM 'ac2a6a8b224f82ad99833466d4bf1cec'
 OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('internal.capture_teacher_timetable_sync()')) IS DISTINCT FROM 'f4d59dfc445976e61412322b43217b03'
 OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('internal.flush_teacher_timetable_sync()')) IS DISTINCT FROM 'bfae887283ae8b097448acf3ca6dea7c'
 OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.trocar_professor_turma_disciplina_atomic(uuid,uuid,uuid,uuid,uuid)')) IS DISTINCT FROM '2afaa74b77901dd506778dcb506068f5'
 THEN RAISE EXCEPTION 'TEACHER_TIMETABLE_DRAFT_BASELINE_DRIFT'; END IF;
END $check$;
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
      AND NOT coalesce((public.klasse_institutional_membership_authority(p_escola_id)->'capabilities') ? 'schedules.sync_assignments',false)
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
       WHERE q.escola_id=v_escola AND q.turma_id=v_turma AND q.disciplina_id=v_subject AND ((hv.status='draft' AND v_new IS NULL AND EXISTS(SELECT 1 FROM public.horario_versoes official WHERE official.escola_id=v_escola AND official.turma_id=v_turma AND official.status='publicada')) OR (hv.status='publicada' AND NOT coalesce((public.klasse_institutional_membership_authority(v_escola)->'capabilities') ? 'schedules.sync_assignments',false))))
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
      JOIN public.horario_versoes hv ON hv.id=q.versao_id AND hv.escola_id=q.escola_id AND hv.turma_id=q.turma_id AND (hv.status='publicada' OR (hv.status='draft' AND v_new IS NOT NULL AND klasse_private.pedagogical_domain_restricted(v_escola)))
      WHERE q.escola_id=v_escola AND q.turma_id=v_turma AND q.disciplina_id=v_subject
        AND (q.professor_id IS DISTINCT FROM v_new OR v_old IS DISTINCT FROM v_new)) THEN
    SELECT * INTO v_initial FROM internal.teacher_timetable_owners(v_escola,v_turma,v_subject);
    INSERT INTO internal.teacher_timetable_sync_queue(transaction_id,escola_id,turma_id,disciplina_id,old_canonical,old_legacy,old_canonical_count,old_legacy_count)
    VALUES(txid_current(),v_escola,v_turma,v_subject,v_initial.canonical_owner,v_initial.legacy_owner,v_initial.canonical_count,v_initial.legacy_count)
    ON CONFLICT (transaction_id,escola_id,turma_id,disciplina_id) DO NOTHING;
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION internal.flush_teacher_timetable_sync()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_version uuid; v_new uuid; v_items jsonb; v_result jsonb; v_changed integer;
  v_queued record; v_final record; v_reason text; v_subjects jsonb:='[]'::jsonb;
  v_map jsonb:='{}'::jsonb; v_previous uuid; v_rows integer; v_dp boolean; v_anchor uuid; v_year uuid;
BEGIN
  IF NOT EXISTS(SELECT 1 FROM internal.teacher_timetable_sync_queue x
      WHERE x.transaction_id=NEW.transaction_id AND x.escola_id=NEW.escola_id AND x.turma_id=NEW.turma_id) THEN RETURN NULL; END IF;
  IF NEW.transaction_id<>txid_current() THEN RAISE EXCEPTION 'HORARIO_SYNC_TX_MISMATCH'; END IF;
  v_dp:=current_setting('role',true) IS DISTINCT FROM 'service_role' AND klasse_private.pedagogical_domain_restricted(NEW.escola_id);
  IF v_dp THEN
    SELECT t.ano_letivo_id INTO v_year FROM public.turmas t WHERE t.escola_id=NEW.escola_id AND t.id=NEW.turma_id;
    IF NOT coalesce((public.klasse_institutional_membership_authority(NEW.escola_id)->'capabilities') ? 'schedules.sync_assignments',false)
      OR NOT coalesce(klasse_private.pedagogical_assignment_allowed(NEW.escola_id,NEW.turma_id,v_year),false)
    THEN RAISE EXCEPTION 'HORARIO_UPSERT_FORBIDDEN' USING ERRCODE='42501'; END IF;
    IF NOT pg_try_advisory_xact_lock(hashtextextended('klasse:teacher-assign:'||NEW.escola_id::text,0))
    THEN RAISE EXCEPTION 'HORARIO_RETRY' USING ERRCODE='PT409'; END IF;
  ELSE
    PERFORM public.horario_assert_writer(NEW.escola_id);
  END IF;
  PERFORM public.horario_guard_row_lock(NEW.escola_id);
  SELECT hv.id INTO v_version FROM public.horario_versoes hv
    JOIN public.turmas t ON t.id=hv.turma_id AND t.escola_id=hv.escola_id AND t.session_id=t.ano_letivo_id
    JOIN public.anos_letivos y ON y.id=t.ano_letivo_id AND y.escola_id=t.escola_id AND y.ativo
    WHERE hv.escola_id=NEW.escola_id AND hv.turma_id=NEW.turma_id AND hv.status='publicada' AND t.status_validacao='ativo' FOR UPDATE OF hv;
  -- First assignment and swap: update only the teacher cell in the working version.
  -- The regular deferred writer separately versions and validates the official schedule.
  IF v_dp THEN
    FOR v_queued IN SELECT * FROM internal.teacher_timetable_sync_queue x
      WHERE x.transaction_id=NEW.transaction_id AND x.escola_id=NEW.escola_id AND x.turma_id=NEW.turma_id
        AND ((x.old_canonical IS NULL AND x.old_legacy IS NULL)
          OR (x.old_canonical IS NOT NULL AND x.old_canonical IS NOT DISTINCT FROM x.old_legacy))
      ORDER BY x.disciplina_id
    LOOP
      SELECT * INTO v_final FROM internal.teacher_timetable_owners(NEW.escola_id,NEW.turma_id,v_queued.disciplina_id);
      IF v_final.canonical_count<>1 OR v_final.canonical_owner IS NULL
         OR v_final.legacy_count<>1 OR v_final.canonical_owner IS DISTINCT FROM v_final.legacy_owner
      THEN RAISE EXCEPTION 'HORARIO_SYNC_CONFLICT: vínculo docente divergente' USING ERRCODE='PT409'; END IF;
      IF EXISTS (
        SELECT 1 FROM public.quadro_horarios q
        JOIN public.horario_versoes hv ON hv.id=q.versao_id AND hv.escola_id=q.escola_id AND hv.turma_id=q.turma_id
        WHERE q.escola_id=NEW.escola_id AND q.turma_id=NEW.turma_id AND q.disciplina_id=v_queued.disciplina_id
          AND hv.status='draft' AND q.professor_id IS NOT NULL AND q.professor_id IS DISTINCT FROM v_final.canonical_owner
          AND q.professor_id IS DISTINCT FROM v_queued.old_canonical
      ) THEN RAISE EXCEPTION 'HORARIO_SYNC_CONFLICT: o rascunho já tem outro docente' USING ERRCODE='PT409'; END IF;
      IF EXISTS (
        SELECT 1 FROM public.quadro_horarios q
        JOIN public.horario_versoes hv ON hv.id=q.versao_id AND hv.escola_id=q.escola_id AND hv.turma_id=q.turma_id AND hv.status='draft'
        JOIN public.horario_slots qs ON qs.id=q.slot_id AND qs.escola_id=q.escola_id
        JOIN public.quadro_horarios other ON other.escola_id=q.escola_id AND other.id<>q.id
        JOIN public.horario_versoes ov ON ov.id=other.versao_id AND ov.escola_id=other.escola_id AND ov.turma_id=other.turma_id
        JOIN public.horario_slots os ON os.id=other.slot_id AND os.escola_id=other.escola_id
        JOIN public.turmas ot ON ot.id=other.turma_id AND ot.escola_id=other.escola_id AND ot.session_id=v_year AND ot.ano_letivo_id=v_year AND ot.status_validacao='ativo'
        WHERE q.escola_id=NEW.escola_id AND q.turma_id=NEW.turma_id AND q.disciplina_id=v_queued.disciplina_id
          AND other.professor_id=v_final.canonical_owner
          AND (other.versao_id=q.versao_id OR (other.turma_id<>q.turma_id AND ov.status='publicada'))
          AND qs.dia_semana=os.dia_semana AND qs.inicio<os.fim AND os.inicio<qs.fim
      ) THEN RAISE EXCEPTION 'HORARIO_SYNC_CONFLICT: professor ocupado no horário do rascunho' USING ERRCODE='PT409'; END IF;
      WITH changed AS (
        UPDATE public.quadro_horarios q SET professor_id=v_final.canonical_owner
        FROM public.horario_versoes hv
        WHERE q.versao_id=hv.id AND hv.escola_id=q.escola_id AND hv.turma_id=q.turma_id AND hv.status='draft'
          AND q.escola_id=NEW.escola_id AND q.turma_id=NEW.turma_id AND q.disciplina_id=v_queued.disciplina_id
          AND (q.professor_id IS NULL OR q.professor_id=v_queued.old_canonical)
        RETURNING q.versao_id
      )
      UPDATE public.horario_versoes h SET updated_at=clock_timestamp(),updated_by=auth.uid()
      WHERE h.escola_id=NEW.escola_id AND h.turma_id=NEW.turma_id AND h.status='draft'
        AND h.id IN(SELECT versao_id FROM changed);
    END LOOP;
  END IF;
  IF v_version IS NOT NULL THEN
    FOR v_queued IN SELECT * FROM internal.teacher_timetable_sync_queue x
      WHERE x.transaction_id=NEW.transaction_id AND x.escola_id=NEW.escola_id AND x.turma_id=NEW.turma_id ORDER BY x.disciplina_id
    LOOP
      SELECT * INTO v_final FROM internal.teacher_timetable_owners(NEW.escola_id,NEW.turma_id,v_queued.disciplina_id);
      v_subjects:=v_subjects||jsonb_build_array(v_queued.disciplina_id);
      IF v_final.canonical_count<>1 OR v_final.legacy_count>1 OR v_final.canonical_owner IS DISTINCT FROM v_final.legacy_owner
      THEN v_reason:='HORARIO_DOCENTE_VINCULO_DIVERGENTE'; EXIT; END IF;
      -- Do not replace a third scheduled teacher. Only a previously
      -- concordant owner (or legacy-only/canonical-only same owner) is trusted.
      v_previous:=NULL;
      IF v_queued.old_canonical_count<=1 AND v_queued.old_legacy_count<=1
        AND (v_queued.old_canonical IS NULL OR v_queued.old_legacy IS NULL OR v_queued.old_canonical=v_queued.old_legacy)
      THEN v_previous:=coalesce(v_queued.old_canonical,v_queued.old_legacy); END IF;
      IF EXISTS(SELECT 1 FROM public.quadro_horarios q WHERE q.escola_id=NEW.escola_id AND q.turma_id=NEW.turma_id
        AND q.versao_id=v_version AND q.disciplina_id=v_queued.disciplina_id AND q.professor_id IS NOT NULL
        AND q.professor_id IS DISTINCT FROM v_final.canonical_owner AND q.professor_id IS DISTINCT FROM v_previous)
      THEN v_reason:='HORARIO_DOCENTE_DIVERGENTE'; EXIT; END IF;
      v_map:=v_map||jsonb_build_object(v_queued.disciplina_id::text,v_final.canonical_owner);
    END LOOP;
    IF v_reason IS NULL THEN
      SELECT count(*)::integer,count(*) FILTER(WHERE v_map ? q.disciplina_id::text AND q.professor_id IS DISTINCT FROM (v_map->>q.disciplina_id::text)::uuid)::integer,
        jsonb_agg(jsonb_build_object('slot_id',q.slot_id,'disciplina_id',q.disciplina_id,'sala_id',q.sala_id,
          'professor_id',CASE WHEN v_map ? q.disciplina_id::text THEN (v_map->>q.disciplina_id::text)::uuid ELSE q.professor_id END) ORDER BY q.slot_id)
      INTO v_rows,v_changed,v_items
      FROM public.quadro_horarios q WHERE q.escola_id=NEW.escola_id AND q.turma_id=NEW.turma_id AND q.versao_id=v_version;
      IF v_changed>0 THEN
        BEGIN
          IF v_dp THEN
            -- Mark one existing private queue row as the in-flight canonical
            -- writer context. No authenticated table access or caller GUC.
            SELECT q.disciplina_id INTO STRICT v_anchor FROM internal.teacher_timetable_sync_queue q
              WHERE q.transaction_id=NEW.transaction_id AND q.escola_id=NEW.escola_id AND q.turma_id=NEW.turma_id
              ORDER BY q.disciplina_id LIMIT 1;
            UPDATE internal.teacher_timetable_sync_queue SET sync_source_version=v_version,sync_actor_id=auth.uid(),sync_payload=v_items
              WHERE transaction_id=NEW.transaction_id AND escola_id=NEW.escola_id AND turma_id=NEW.turma_id AND disciplina_id=v_anchor;
          END IF;
          v_new:=public.ensure_horario_versao(NEW.escola_id,NEW.turma_id,NULL,'draft');
          IF v_dp THEN
            UPDATE internal.teacher_timetable_sync_queue SET sync_target_version=v_new
              WHERE transaction_id=NEW.transaction_id AND escola_id=NEW.escola_id AND turma_id=NEW.turma_id AND disciplina_id=v_anchor;
          END IF;
          v_result:=public.upsert_quadro_horarios_versao_atomic(NEW.escola_id,NEW.turma_id,v_new,v_items,true);
          IF (v_result->>'published_id')::uuid IS DISTINCT FROM v_new OR (v_result->>'inserted')::integer IS DISTINCT FROM v_rows
          THEN RAISE EXCEPTION 'HORARIO_SYNC_PUBLICATION_INCOMPLETE'; END IF;
        EXCEPTION WHEN check_violation THEN
          IF v_dp THEN
            IF SQLERRM ~ '^HORARIO_(CONFLICT|INVALID_YEAR_OR_SHIFT|INVALID_CURRICULUM_OR_SLOT|INVALID_CURRICULUM_OR_ASSIGNMENT|DOCENTE_DIVERGENTE|DOCENTE_VINCULO_DIVERGENTE|DOCENTE_CARGA_INDEFINIDA|DOCENTE_SEM_CARGA)(:|$)'
            THEN RAISE EXCEPTION 'HORARIO_SYNC_CONFLICT' USING ERRCODE='PT409'; ELSE RAISE; END IF;
          END IF;
          -- Only known policy failures are pending. Unexpected constraint
          -- failures must surface; never hide a broken DB behind a warning.
          IF SQLERRM ~ '^HORARIO_(CONFLICT|INVALID_YEAR_OR_SHIFT|INVALID_CURRICULUM_OR_SLOT|DOCENTE_DIVERGENTE|DOCENTE_VINCULO_DIVERGENTE|DOCENTE_CARGA_EXCEDIDA|DOCENTE_CARGA_INDEFINIDA|DOCENTE_SEM_CARGA)(:|$)'
          THEN v_reason:=split_part(SQLERRM,':',1); v_new:=NULL; ELSE RAISE; END IF;
        END;
      END IF;
    END IF;
    IF v_dp AND v_reason IS NOT NULL THEN RAISE EXCEPTION 'HORARIO_SYNC_CONFLICT' USING ERRCODE='PT409'; END IF;
    IF v_reason IS NOT NULL OR v_new IS NOT NULL THEN
      INSERT INTO public.audit_logs(escola_id,user_id,actor_id,portal,acao,tabela,registro_id,details,before,after)
      VALUES(NEW.escola_id,auth.uid(),auth.uid(),'secretaria',
        CASE WHEN v_reason IS NULL THEN 'HORARIO_DOCENTE_SYNC' ELSE 'HORARIO_DOCENTE_SYNC_PENDING' END,
        'quadro_horarios',NEW.turma_id::text,
        jsonb_build_object('ano_lectivo_activo',true,'disciplinas',v_subjects,'reason',v_reason,'source_version',v_version,'new_version',v_new,'changed_slots',CASE WHEN v_reason IS NULL THEN v_changed ELSE 0 END),
        jsonb_build_object('version',v_version),jsonb_build_object('version',coalesce(v_new,v_version),'status',CASE WHEN v_reason IS NULL THEN 'synchronised' ELSE 'pending' END));
    END IF;
  END IF;
  DELETE FROM internal.teacher_timetable_sync_queue x
  WHERE x.transaction_id=NEW.transaction_id AND x.escola_id=NEW.escola_id AND x.turma_id=NEW.turma_id;
  RETURN NULL;
END $function$;
COMMIT;