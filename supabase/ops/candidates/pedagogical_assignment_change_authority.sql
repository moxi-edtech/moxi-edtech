-- Forward-only candidate after pedagogical_timetable_authority.
-- Reconcile the actual installed assignment/timetable triggers. Replacement and
-- removal only before an existing draft/official timetable references the subject.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $preflight$ BEGIN
 IF (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('klasse_private.institutional_membership_authority(uuid)')) IS DISTINCT FROM 'acd6c01a3db23d2685862c7fc67876d9'
 OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.school_teacher_proposals_v1(uuid,uuid,uuid)')) IS DISTINCT FROM '0331c1b789745de0a35d16f2dc2f5b99'
 OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.trocar_professor_turma_disciplina_atomic(uuid,uuid,uuid,uuid,uuid)')) IS DISTINCT FROM '22bb492a0fd6580e3aad706a87418fcc'
 OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.remove_teacher_assignment_atomic(uuid,uuid,uuid,uuid,text,uuid[])')) IS DISTINCT FROM '9b7f5c1d0ecfa43e386f33071f240375'
 OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('internal.capture_teacher_timetable_sync()')) IS DISTINCT FROM 'de5344b5c97fc21a17f42532e8740d91'
 OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('internal.guard_teacher_timetable_publication()')) IS DISTINCT FROM '5147f0cde254b1c0547ad9fabe4465f6'
 OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('internal.flush_teacher_timetable_sync()')) IS DISTINCT FROM '7cbdd304aaf20c6a734b43280167f318'
 OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('internal.assert_teacher_assignment_pair(uuid,uuid,uuid)')) IS DISTINCT FROM 'ff15ee72e63891cdd83e030a1e868170'
 OR NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.turma_disciplinas'::regclass AND tgname='trg_00_teacher_timetable_td' AND tgenabled='O' AND tgfoid='internal.capture_teacher_timetable_sync()'::regprocedure)
 OR NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.turma_disciplinas_professores'::regclass AND tgname='trg_00_teacher_timetable_tdp' AND tgenabled='O' AND tgfoid='internal.capture_teacher_timetable_sync()'::regprocedure)
 OR NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.horario_versoes'::regclass AND tgname='trg_01_teacher_timetable_publication' AND tgenabled='O' AND tgfoid='internal.guard_teacher_timetable_publication()'::regprocedure)
 THEN RAISE EXCEPTION 'PEDAGOGICAL_ASSIGNMENT_CHANGE_BASELINE_CHANGED'; END IF;
END $preflight$;
ALTER TABLE klasse_presence_private.institutional_staff_rollout
 ADD COLUMN pedagogical_assignment_changes_enabled boolean NOT NULL DEFAULT false,
 ADD CONSTRAINT pedagogical_changes_require_assignments CHECK (NOT pedagogical_assignment_changes_enabled OR pedagogical_assignments_enabled);
CREATE OR REPLACE FUNCTION klasse_private.institutional_membership_authority(p_school uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE
 v_uid uuid := auth.uid();
 v_state jsonb;
 v_role text;
 v_portal text;
 v_caps text[];
BEGIN
 IF v_uid IS NULL OR p_school IS NULL THEN RETURN NULL; END IF;
 -- This includes the live session generation check after hardening. Check
 -- the helper explicitly as defence against deploying an older status RPC.
 IF NOT coalesce(public.klasse_auth_session_live(),false) THEN RETURN NULL; END IF;
 v_state := public.klasse_password_rotation_status();
 IF (v_state->>'required') IS DISTINCT FROM 'false'
    OR (v_state->>'session_stale') IS DISTINCT FROM 'false' THEN RETURN NULL; END IF;
 SELECT eu.papel INTO v_role
 FROM public.escola_users eu JOIN public.escolas e ON e.id=eu.escola_id
 JOIN public.profiles p ON p.user_id=eu.user_id AND p.deleted_at IS NULL
 WHERE eu.user_id=v_uid AND eu.escola_id=p_school AND eu.tenant_type='k12'
   AND e.tenant_type='k12' AND e.status='ativa'
   AND p.role::text <> 'guest'
   AND NOT EXISTS (SELECT 1 FROM klasse_presence_private.school_staff_suspensions x
      WHERE x.school_id=p_school AND x.user_id=v_uid);
 IF NOT FOUND THEN RETURN NULL; END IF;
 -- Conservative bridge for existing staff. These capabilities are the
 -- initial presentation ceiling, NOT approval of a legacy API or route.
 -- Director capabilities are a presentation ceiling. No role assignment or domain grant here.
 CASE v_role
 WHEN 'admin','admin_escola','staff_admin' THEN
   v_portal := 'admin'; v_caps := ARRAY['dashboard.read','academic.summary','finance.summary','staff.summary','operations.summary'];
 WHEN 'admin_financeiro' THEN
   v_portal := 'operacoes'; v_caps := ARRAY['dashboard.read','academic.summary','finance.summary','staff.summary','operations.summary'];
 WHEN 'secretaria','admin_secretaria','admin_secretario' THEN
   v_portal := 'secretaria'; v_caps := ARRAY['dashboard.read','operations.summary'];
 WHEN 'secretaria_financeiro' THEN
   v_portal := 'secretaria'; v_caps := ARRAY['dashboard.read','operations.summary','finance.summary'];
 WHEN 'financeiro' THEN
   v_portal := 'financeiro'; v_caps := ARRAY['dashboard.read','finance.summary'];
 WHEN 'diretor' THEN
   v_portal := 'admin'; v_caps := ARRAY['dashboard.read','academic.summary','curriculum.read','curriculum.manage'];
 WHEN 'diretor_pedagogico' THEN
   v_portal := 'operacoes'; v_caps := ARRAY['dashboard.read','academic.summary','curriculum.read','curriculum.manage'];
   IF EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
       WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_exams_enabled) THEN
     v_caps:=v_caps||ARRAY['exams.read','exams.review','exams.approve'];
   END IF;
   IF EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
       WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_grades_enabled) THEN
     v_caps:=v_caps||ARRAY['grades.read'];
     IF EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
         WHERE g.school_id=p_school AND g.pedagogical_reopening_enabled) THEN
       v_caps:=v_caps||ARRAY['grades.reopen'];
     END IF;
   END IF;
   IF EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
       WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_assignments_enabled) THEN
     v_caps:=v_caps||ARRAY['classes.read','teachers.read','teachers.assign'];
   END IF;
   IF EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
     WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_assignments_enabled AND g.pedagogical_assignment_changes_enabled) THEN
     v_caps:=v_caps||ARRAY['teachers.replace','teachers.remove'];
   END IF;
   IF EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
       WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_assignments_enabled AND g.pedagogical_timetables_enabled) THEN
     v_caps:=v_caps||ARRAY['schedules.read','schedules.publish_initial'];
   END IF;
 ELSE RETURN NULL;
 END CASE;
 RETURN jsonb_build_object('user_id',v_uid,'school_id',p_school,'membership_role',v_role,
   'portal',v_portal,'capabilities',to_jsonb(v_caps),'approved_route_templates','[]'::jsonb);
END $$;
CREATE FUNCTION klasse_private.assert_pedagogical_assignment_change(p_school uuid,p_turma uuid,p_subject uuid,p_cap text)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $change$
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
   WHERE q.escola_id=p_school AND q.turma_id=p_turma AND q.disciplina_id=p_subject AND hv.status IN ('draft','publicada'))
 THEN RAISE EXCEPTION 'PEDAGOGICAL_ASSIGNMENT_SYNC_REQUIRED' USING ERRCODE='PT409'; END IF;
END $change$;
REVOKE ALL ON FUNCTION klasse_private.assert_pedagogical_assignment_change(uuid,uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION internal.capture_teacher_timetable_sync()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  v_escola uuid; v_turma uuid; v_matriz uuid; v_subject uuid;
  v_old uuid; v_new uuid; v_year uuid; v_initial record;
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
          PERFORM public.horario_assert_writer(NEW.escola_id);
          IF current_setting('transaction_isolation')<>'read committed'
             OR NOT pg_try_advisory_xact_lock(hashtextextended('klasse:teacher-assign:'||NEW.escola_id::text,0))
          THEN RAISE EXCEPTION 'HORARIO_RETRY: recarregue e tente novamente' USING ERRCODE='40001'; END IF;
          PERFORM public.horario_guard_row_lock(NEW.escola_id);
          IF (to_jsonb(NEW)-'curso_matriz_id') IS DISTINCT FROM (to_jsonb(OLD)-'curso_matriz_id')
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
             )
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
       WHERE q.escola_id=v_escola AND q.turma_id=v_turma AND q.disciplina_id=v_subject AND hv.status IN ('draft','publicada'))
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
END $$;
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
  IF current_setting('role',true) IS DISTINCT FROM 'service_role' AND klasse_private.pedagogical_domain_restricted(NEW.escola_id) THEN
    PERFORM klasse_private.assert_pedagogical_timetable(NEW.escola_id,NEW.turma_id);
  ELSE
    PERFORM public.horario_assert_writer(NEW.escola_id);
  END IF;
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
  IF current_setting('role',true) IS DISTINCT FROM 'service_role' AND klasse_private.pedagogical_domain_restricted(NEW.escola_id) THEN
    PERFORM klasse_private.assert_pedagogical_timetable_items(NEW.escola_id,NEW.turma_id,
      (SELECT coalesce(jsonb_agg(jsonb_build_object('disciplina_id',q.disciplina_id,'professor_id',q.professor_id,'slot_id',q.slot_id,'sala_id',q.sala_id)),'[]'::jsonb)
        FROM public.quadro_horarios q WHERE q.escola_id=NEW.escola_id AND q.turma_id=NEW.turma_id AND q.versao_id=NEW.id));
  END IF;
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
    JOIN public.teacher_skills sk ON sk.escola_id=te.escola_id AND sk.teacher_id=te.id AND sk.disciplina_id=v_disciplina_id
    JOIN public.turmas t ON t.id=p_turma_id AND t.escola_id=p_escola_id
    WHERE pr.escola_id=p_escola_id AND pr.id=p_professor_novo_id
    AND NOT EXISTS(SELECT 1 FROM klasse_presence_private.school_staff_suspensions z WHERE z.school_id=p_escola_id AND z.user_id=pr.profile_id)
    AND EXISTS(SELECT 1 FROM unnest(te.turnos_disponiveis) shift WHERE lower(btrim(shift))=ANY(
       CASE upper(t.turno) WHEN 'M' THEN ARRAY['m','manhã','manha','matinal'] WHEN 'T' THEN ARRAY['t','tarde','vespertino'] WHEN 'N' THEN ARRAY['n','noite','noturno','nocturno'] ELSE ARRAY[]::text[] END))
    FOR SHARE OF pr,te,p,eu,sk;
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
CREATE OR REPLACE FUNCTION public.remove_teacher_assignment_atomic(
  p_escola_id uuid,p_turma_id uuid,p_disciplina_id uuid,p_professor_anterior_id uuid,
  p_scope text DEFAULT 'subject',p_expected_matriz_ids uuid[] DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_t public.turmas%ROWTYPE; v_td public.turma_disciplinas%ROWTYPE;
  v_tdp public.turma_disciplinas_professores%ROWTYPE;
  v_ids uuid[]; v_subjects uuid[]:='{}'; v_matrix uuid; v_subject uuid;
  v_count int; v_removed int:=0; v_has_titular boolean; v_dp boolean;
BEGIN
  IF p_escola_id IS NULL OR p_turma_id IS NULL OR p_disciplina_id IS NULL OR p_professor_anterior_id IS NULL
    OR p_scope IS NULL OR p_scope NOT IN ('subject','titular')
  THEN RAISE EXCEPTION 'TEACHER_REMOVE_INVALID' USING ERRCODE='22023'; END IF;
  v_dp:=current_setting('role',true) IS DISTINCT FROM 'service_role' AND klasse_private.pedagogical_domain_restricted(p_escola_id);
  IF v_dp THEN
    IF p_scope IS DISTINCT FROM 'subject' THEN RAISE EXCEPTION 'TEACHER_REMOVE_FORBIDDEN' USING ERRCODE='42501'; END IF;
    PERFORM klasse_private.assert_pedagogical_assignment_change(p_escola_id,p_turma_id,p_disciplina_id,'teachers.remove');
  ELSE
    PERFORM public.horario_assert_writer(p_escola_id);
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('klasse:teacher-assign:'||p_escola_id::text,0));
  PERFORM public.horario_guard_row_lock(p_escola_id);
  SELECT t.* INTO STRICT v_t FROM public.turmas t
  JOIN public.anos_letivos y ON y.id=t.ano_letivo_id AND y.escola_id=t.escola_id AND y.ativo
  WHERE t.id=p_turma_id AND t.escola_id=p_escola_id AND t.session_id=y.id AND t.status_validacao='ativo'
  FOR UPDATE OF t;
  v_has_titular:=v_t.professor_titular_id IS NOT DISTINCT FROM p_professor_anterior_id;
  IF v_dp AND (v_has_titular OR v_t.regime_docencia='monodocencia') THEN RAISE EXCEPTION 'TEACHER_REMOVE_TITULAR' USING ERRCODE='PT409'; END IF;
  IF p_scope='titular' AND NOT v_has_titular THEN RAISE EXCEPTION 'TEACHER_REMOVE_PREVIOUS_MISMATCH' USING ERRCODE='23514'; END IF;
  IF p_scope='subject' AND p_expected_matriz_ids IS NOT NULL THEN RAISE EXCEPTION 'TEACHER_REMOVE_INVALID' USING ERRCODE='22023'; END IF;
  IF p_scope='subject' AND v_has_titular AND v_t.regime_docencia='monodocencia' THEN
    RAISE EXCEPTION 'TEACHER_REMOVE_TITULAR' USING ERRCODE='23514';
  END IF;
  SELECT array_agg(td.curso_matriz_id ORDER BY td.curso_matriz_id) INTO v_ids
  FROM public.turma_disciplinas td
  JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
    AND cm.curso_id=v_t.curso_id AND cm.classe_id=v_t.classe_id AND cm.ativo
  JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=td.escola_id
    AND cc.ano_letivo_id=v_t.ano_letivo_id AND cc.status='published'
  WHERE td.escola_id=p_escola_id AND td.turma_id=p_turma_id
    AND ((p_scope='subject' AND cm.disciplina_id=p_disciplina_id)
      OR (p_scope='titular' AND td.professor_id=p_professor_anterior_id));
  IF coalesce(cardinality(v_ids),0)=0 OR (p_scope='subject' AND cardinality(v_ids)<>1)
  THEN RAISE EXCEPTION 'TEACHER_REMOVE_OFFERING_INVALID' USING ERRCODE='23514'; END IF;
  IF p_scope='titular' THEN
    IF p_expected_matriz_ids IS NULL OR array_position(p_expected_matriz_ids,NULL) IS NOT NULL
      OR cardinality(v_ids)<>cardinality(p_expected_matriz_ids)
      OR NOT (v_ids <@ p_expected_matriz_ids AND v_ids @> p_expected_matriz_ids)
      OR NOT EXISTS(SELECT 1 FROM public.curso_matriz cm WHERE cm.id=ANY(v_ids) AND cm.disciplina_id=p_disciplina_id AND cm.escola_id=p_escola_id)
    THEN RAISE EXCEPTION 'TEACHER_REMOVE_PREVIOUS_MISMATCH' USING ERRCODE='23514'; END IF;
    -- No titular is compatible with pluridocência; only this explicit scope
    -- may clear titular identity. Specialist assignments remain untouched.
    UPDATE public.turmas SET regime_docencia='pluridocencia',professor_titular_id=NULL
      WHERE id=p_turma_id AND escola_id=p_escola_id;
  ELSIF v_has_titular AND NOT EXISTS(
    SELECT 1 FROM public.turma_disciplinas td JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
    JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=td.escola_id
      AND cc.ano_letivo_id=v_t.ano_letivo_id AND cc.status='published'
    WHERE td.escola_id=p_escola_id AND td.turma_id=p_turma_id AND td.professor_id=p_professor_anterior_id
      AND cm.ativo AND cm.curso_id=v_t.curso_id AND cm.classe_id=v_t.classe_id AND NOT td.curso_matriz_id=ANY(v_ids))
  THEN RAISE EXCEPTION 'TEACHER_REMOVE_TITULAR' USING ERRCODE='23514'; END IF;

  FOREACH v_matrix IN ARRAY v_ids LOOP
    SELECT td.* INTO STRICT v_td FROM public.turma_disciplinas td
      WHERE td.escola_id=p_escola_id AND td.turma_id=p_turma_id AND td.curso_matriz_id=v_matrix FOR UPDATE;
    SELECT cm.disciplina_id INTO STRICT v_subject FROM public.curso_matriz cm WHERE cm.id=v_matrix AND cm.escola_id=p_escola_id;
    SELECT tdp.* INTO v_tdp FROM public.turma_disciplinas_professores tdp
      WHERE tdp.escola_id=p_escola_id AND tdp.turma_id=p_turma_id AND tdp.disciplina_id=v_subject FOR UPDATE;
    IF p_scope='subject' AND v_td.professor_id IS NULL AND v_tdp.id IS NULL THEN
      IF EXISTS(SELECT 1 FROM public.quadro_horarios q JOIN public.horario_versoes hv
        ON hv.id=q.versao_id AND hv.escola_id=q.escola_id AND hv.turma_id=q.turma_id AND hv.status='publicada'
        WHERE q.escola_id=p_escola_id AND q.turma_id=p_turma_id AND q.disciplina_id=v_subject AND q.professor_id IS NOT NULL)
      THEN RAISE EXCEPTION 'TEACHER_REMOVE_TIMETABLE_PENDING' USING ERRCODE='23514'; END IF;
      RETURN jsonb_build_object('ok',true,'removed',false,'count',0);
    END IF;
    IF v_td.professor_id IS DISTINCT FROM p_professor_anterior_id OR v_tdp.professor_id IS DISTINCT FROM p_professor_anterior_id
    THEN RAISE EXCEPTION 'TEACHER_REMOVE_PREVIOUS_MISMATCH' USING ERRCODE='23514'; END IF;
    IF v_tdp.horarios IS NOT NULL OR v_tdp.planejamento IS NOT NULL OR v_tdp.syllabus_id IS NOT NULL
    THEN RAISE EXCEPTION 'TEACHER_REMOVE_METADATA_PROTECTED' USING ERRCODE='23514'; END IF;
    UPDATE public.turma_disciplinas SET professor_id=NULL WHERE id=v_td.id AND escola_id=p_escola_id AND professor_id=p_professor_anterior_id;
    GET DIAGNOSTICS v_count=ROW_COUNT;
    IF v_count<>1 THEN RAISE EXCEPTION 'TEACHER_REMOVE_PREVIOUS_MISMATCH' USING ERRCODE='23514'; END IF;
    DELETE FROM public.turma_disciplinas_professores WHERE id=v_tdp.id AND escola_id=p_escola_id AND professor_id=p_professor_anterior_id;
    GET DIAGNOSTICS v_count=ROW_COUNT;
    IF v_count<>1 THEN RAISE EXCEPTION 'TEACHER_REMOVE_PREVIOUS_MISMATCH' USING ERRCODE='23514'; END IF;
    PERFORM internal.assert_teacher_assignment_pair(p_escola_id,p_turma_id,v_subject);
    v_subjects:=array_append(v_subjects,v_subject);
    v_removed:=v_removed+1;
    INSERT INTO public.audit_logs(escola_id,user_id,actor_id,portal,acao,tabela,registro_id,details,before,after)
    VALUES(p_escola_id,auth.uid(),auth.uid(),'secretaria','TEACHER_ASSIGNMENT_REMOVED','turma_disciplinas',v_td.id::text,
      jsonb_build_object('turma_id',p_turma_id,'disciplina_id',v_subject,'scope',p_scope),
      jsonb_build_object('professor_id',p_professor_anterior_id,'legacy_id',v_tdp.id),
      jsonb_build_object('professor_id',NULL));
  END LOOP;
  -- Removal is stricter than assignment: do not report success with a stale
  -- official teacher. Force the existing versioned synchronization to finish
  -- and roll the entire operation back if any target still has an owner.
  SET CONSTRAINTS internal.trg_teacher_timetable_sync_flush IMMEDIATE;
  IF EXISTS (SELECT 1 FROM public.quadro_horarios q
    JOIN public.horario_versoes hv ON hv.id=q.versao_id AND hv.escola_id=q.escola_id AND hv.turma_id=q.turma_id AND hv.status='publicada'
    WHERE q.escola_id=p_escola_id AND q.turma_id=p_turma_id AND q.disciplina_id=ANY(v_subjects) AND q.professor_id IS NOT NULL)
  THEN RAISE EXCEPTION 'TEACHER_REMOVE_TIMETABLE_PENDING' USING ERRCODE='23514'; END IF;
  SET CONSTRAINTS internal.trg_teacher_timetable_sync_flush DEFERRED;
  RETURN jsonb_build_object('ok',true,'removed',true,'count',v_removed);
EXCEPTION WHEN NO_DATA_FOUND OR TOO_MANY_ROWS THEN
  RAISE EXCEPTION 'TEACHER_REMOVE_OFFERING_INVALID' USING ERRCODE='23514';
END;
$$;
CREATE OR REPLACE FUNCTION public.school_teacher_proposals_v1(p_escola_id uuid,p_year uuid,p_turma uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $proposals$
DECLARE v_turn text; v_regime text; v_titular uuid; v_items jsonb; v_dp boolean; v_manage boolean:=false; v_assigned jsonb;
BEGIN
 IF auth.uid() IS NULL OR NOT coalesce(public.klasse_auth_session_live(),false)
 OR p_escola_id IS DISTINCT FROM public.current_tenant_escola_id()
 THEN RAISE EXCEPTION 'TEACHER_PROPOSAL_FORBIDDEN' USING ERRCODE='42501'; END IF;
 v_dp:=klasse_private.pedagogical_domain_restricted(p_escola_id);
 IF v_dp THEN
   v_manage:=coalesce((public.klasse_institutional_membership_authority(p_escola_id)->'capabilities') ? 'teachers.replace',false);
   IF NOT klasse_private.pedagogical_assignment_allowed(p_escola_id,p_turma,p_year) THEN
     RAISE EXCEPTION 'PEDAGOGICAL_ASSIGNMENT_FORBIDDEN' USING ERRCODE='42501';
   END IF;
 ELSE
   PERFORM public.horario_assert_writer(p_escola_id);
 END IF;
 SELECT t.turno,t.regime_docencia,t.professor_titular_id INTO v_turn,v_regime,v_titular
 FROM public.turmas t JOIN public.anos_letivos y ON y.id=t.session_id AND y.id=t.ano_letivo_id
 AND y.escola_id=t.escola_id AND y.ano=t.ano_letivo
 WHERE t.escola_id=p_escola_id AND t.id=p_turma AND y.id=p_year AND y.ativo AND y.arquivado_em IS NULL
 AND t.status_validacao='ativo' AND t.status_fecho='ABERTO';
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
  -- Do not propose an ownership change over an existing timetable.
  AND NOT EXISTS(SELECT 1 FROM public.quadro_horarios q JOIN public.horario_versoes hv ON hv.id=q.versao_id AND hv.escola_id=q.escola_id AND hv.turma_id=q.turma_id
    WHERE q.escola_id=p_escola_id AND q.turma_id=p_turma AND q.disciplina_id=cm.disciplina_id AND hv.status IN ('draft','publicada'))
 ), eligible AS MATERIALIZED (
  SELECT DISTINCT pr.id,pr.profile_id,te.nome_completo,te.carga_horaria_maxima,te.carga_lectiva_limite_minutos,
    sk.disciplina_id,pr.id IS NOT DISTINCT FROM v_titular AS titular
  FROM public.teachers te JOIN public.professores pr ON pr.escola_id=te.escola_id AND pr.profile_id=te.profile_id
  JOIN public.profiles p ON p.user_id=pr.profile_id AND p.deleted_at IS NULL
  JOIN public.teacher_skills sk ON sk.teacher_id=te.id AND sk.escola_id=te.escola_id
  JOIN targets d ON d.disciplina_id=sk.disciplina_id
  WHERE te.escola_id=p_escola_id
  AND EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=p_escola_id AND eu.user_id=pr.profile_id AND eu.papel='professor')
  AND (NOT v_dp OR (
    EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=p_escola_id AND eu.user_id=pr.profile_id AND eu.tenant_type='k12' AND eu.papel='professor')
    AND NOT EXISTS(SELECT 1 FROM klasse_presence_private.school_staff_suspensions x WHERE x.school_id=p_escola_id AND x.user_id=pr.profile_id)
  ))
  AND (v_regime<>'monodocencia' OR pr.id=v_titular)
  AND EXISTS(SELECT 1 FROM unnest(te.turnos_disponiveis) shift
    WHERE lower(btrim(shift))=ANY(CASE upper(v_turn) WHEN 'M' THEN ARRAY['m','manhã','manha','matinal'] WHEN 'T' THEN ARRAY['t','tarde','vespertino'] WHEN 'N' THEN ARRAY['n','noite','noturno','nocturno'] ELSE ARRAY[]::text[] END))
 ), loads AS MATERIALIZED (
  SELECT ids.id,w.tempos,w.minutos FROM (SELECT DISTINCT id FROM eligible) ids
  CROSS JOIN LATERAL public.teacher_weekly_load_internal(p_escola_id,p_year,ids.id) w
 ), candidates AS (
  SELECT d.curso_matriz_id,e.id,e.profile_id,e.nome_completo,e.titular,l.tempos,l.minutos,
    e.carga_horaria_maxima,e.carga_lectiva_limite_minutos,
    CASE WHEN d.carga IS NULL OR d.carga<=0 THEN 'unknown'
      WHEN e.carga_lectiva_limite_minutos IS NOT NULL THEN
        CASE WHEN l.minutos IS NULL OR public.teacher_period_minutes(p_escola_id,p_turma) IS NULL THEN 'unknown'
          WHEN l.minutos+d.carga::bigint*public.teacher_period_minutes(p_escola_id,p_turma)>e.carga_lectiva_limite_minutos THEN 'above' ELSE 'within' END
      WHEN e.carga_horaria_maxima>0 THEN CASE WHEN l.tempos+d.carga>e.carga_horaria_maxima THEN 'above' ELSE 'within' END
      ELSE 'unknown' END AS capacity,
    EXISTS(SELECT 1 FROM public.professor_disponibilidade a WHERE a.escola_id=p_escola_id AND a.professor_id=e.id) AS has_time_restrictions
  FROM targets d JOIN eligible e ON e.disciplina_id=d.disciplina_id AND e.id IS DISTINCT FROM d.owner_id JOIN loads l ON l.id=e.id
 ), ranked AS (
  SELECT c.*,row_number() OVER(PARTITION BY c.curso_matriz_id ORDER BY c.titular DESC,
    CASE c.capacity WHEN 'within' THEN 0 WHEN 'unknown' THEN 1 ELSE 2 END,
    c.has_time_restrictions,c.tempos,c.id) AS pos FROM candidates c
 )
 SELECT coalesce(jsonb_agg(jsonb_build_object('matrixId',d.curso_matriz_id,'subject',d.nome,'weeklyPeriods',d.carga,
   'subjectId',d.disciplina_id,'currentProfessorId',d.owner_id,'currentProfessorName',
   (SELECT te.nome_completo FROM public.professores pr JOIN public.teachers te ON te.escola_id=pr.escola_id AND te.profile_id=pr.profile_id WHERE pr.escola_id=p_escola_id AND pr.id=d.owner_id LIMIT 1),
   'candidates',coalesce((SELECT jsonb_agg(jsonb_build_object('professorId',r.id,'profileId',r.profile_id,'name',r.nome_completo,
      'titular',r.titular,'assignedPeriods',r.tempos,'assignedMinutes',r.minutos,'limitPeriods',r.carga_horaria_maxima,
      'limitMinutes',r.carga_lectiva_limite_minutos,'capacity',r.capacity,'hasTimeRestrictions',r.has_time_restrictions) ORDER BY r.pos)
      FROM ranked r WHERE r.curso_matriz_id=d.curso_matriz_id AND r.pos<=3),'[]'::jsonb)) ORDER BY d.nome,d.curso_matriz_id),'[]'::jsonb)
 INTO v_items FROM targets d;
 SELECT coalesce(jsonb_agg(x ORDER BY ord),'[]'::jsonb) INTO v_assigned FROM jsonb_array_elements(v_items) WITH ORDINALITY AS q(x,ord) WHERE x->>'currentProfessorId' IS NOT NULL;
 SELECT coalesce(jsonb_agg(x-ARRAY['subjectId','currentProfessorId','currentProfessorName'] ORDER BY ord),'[]'::jsonb) INTO v_items FROM jsonb_array_elements(v_items) WITH ORDINALITY AS q(x,ord) WHERE x->>'currentProfessorId' IS NULL;
 RETURN jsonb_build_object('ok',true,'items',v_items,'turmaId',p_turma,'yearId',p_year)
   || CASE WHEN v_manage THEN jsonb_build_object('assignedItems',v_assigned) ELSE '{}'::jsonb END;
END $proposals$;
NOTIFY pgrst,'reload schema';
COMMIT;
