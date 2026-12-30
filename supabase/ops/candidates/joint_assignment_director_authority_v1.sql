-- Incremental joint assignment authority; no table grants or historical replay.
BEGIN;
SET LOCAL lock_timeout='4s';
-- This bridge is private and applies only to the existing joint assignment contracts.
CREATE FUNCTION internal.joint_assignment_capabilities_v1(p_school uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $auth$
DECLARE a jsonb;
BEGIN
 IF current_setting('role', true) IS DISTINCT FROM 'authenticated' OR auth.uid() IS NULL
 OR p_school IS NULL OR p_school IS DISTINCT FROM public.current_tenant_escola_id()
 OR NOT coalesce(public.klasse_auth_session_live(),false) THEN RETURN NULL; END IF;
 a:=public.klasse_institutional_membership_authority(p_school);
 IF a->>'membership_role'='diretor' THEN
   -- Reuse the existing timetable writer authority. The verified membership
   -- above excludes global-only actors, suspended users and stale sessions.
   PERFORM public.horario_assert_writer(p_school);
   RETURN '["teachers.assign","schedules.sync_assignments","schedules.manage"]'::jsonb;
 ELSIF a->>'membership_role'='diretor_pedagogico'
       AND coalesce(klasse_private.pedagogical_domain_restricted(p_school),false) THEN
   RETURN a->'capabilities';
 END IF;
 RETURN NULL;
END $auth$;
REVOKE ALL ON FUNCTION internal.joint_assignment_capabilities_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION internal.joint_assignment_class_allowed_v1(p_school uuid,p_turma uuid,p_year uuid)
RETURNS boolean LANGUAGE sql SET search_path='' AS $scope$
 SELECT coalesce((internal.joint_assignment_capabilities_v1(p_school) ? 'teachers.assign')
   AND EXISTS(SELECT 1 FROM public.turmas t JOIN public.anos_letivos y ON y.id=t.session_id
       AND y.id=t.ano_letivo_id AND y.escola_id=t.escola_id AND y.ano=t.ano_letivo
       WHERE t.id=p_turma AND t.escola_id=p_school AND y.id=p_year
         AND y.ativo AND y.arquivado_em IS NULL AND t.status_fecho='ABERTO' AND t.status_validacao='ativo'
         AND cc_security.allowed_turma(t.escola_id,t.id,t.ano_letivo)),false)
$scope$;
REVOKE ALL ON FUNCTION internal.joint_assignment_class_allowed_v1(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Enter the existing private curricular writer context only for the exact
-- initial assignment named by the already confirmed joint plan.
CREATE FUNCTION internal.apply_joint_teacher_assignment_v1(p_school uuid,p_turma uuid,p_year uuid,p_matrix uuid,p_professor uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $writer$
DECLARE v_result jsonb; v_director boolean;
BEGIN
 IF NOT internal.joint_assignment_class_allowed_v1(p_school,p_turma,p_year)
 THEN RAISE EXCEPTION 'JOINT_ASSIGNMENT_FORBIDDEN' USING ERRCODE='42501'; END IF;
 v_director:=coalesce((public.klasse_institutional_membership_authority(p_school)->>'membership_role')='diretor',false);
 IF v_director THEN
    PERFORM 1 FROM public.anos_letivos y WHERE y.id=p_year AND y.escola_id=p_school
      AND y.ativo AND y.arquivado_em IS NULL FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'JOINT_ASSIGNMENT_CHANGED' USING ERRCODE='PT409'; END IF;
    PERFORM 1 FROM public.turma_disciplinas td WHERE td.escola_id=p_school AND td.turma_id=p_turma
      AND td.curso_matriz_id=p_matrix AND td.professor_id IS NULL FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'JOINT_ASSIGNMENT_CHANGED' USING ERRCODE='PT409'; END IF;
    PERFORM 1 FROM public.teachers te JOIN public.professores pr ON pr.escola_id=te.escola_id AND pr.profile_id=te.profile_id
      JOIN public.profiles p ON p.user_id=pr.profile_id AND p.deleted_at IS NULL
      JOIN public.escola_users eu ON eu.escola_id=pr.escola_id AND eu.user_id=pr.profile_id AND eu.papel='professor' AND eu.tenant_type='k12'
      WHERE pr.escola_id=p_school AND pr.id=p_professor
      AND NOT EXISTS(SELECT 1 FROM klasse_presence_private.school_staff_suspensions x WHERE x.school_id=p_school AND x.user_id=pr.profile_id)
      FOR SHARE OF te,pr,p,eu;
    IF NOT FOUND THEN RAISE EXCEPTION 'JOINT_ASSIGNMENT_CHANGED' USING ERRCODE='PT409'; END IF;
    INSERT INTO internal.pedagogical_curricular_execution_context(transaction_id,actor_id,escola_id,turma_id,year_id,capability,matrix_id,new_professor)
    VALUES(txid_current(),auth.uid(),p_school,p_turma,p_year,'teachers.assign',p_matrix,p_professor);
 END IF;
 SELECT to_jsonb(r) INTO STRICT v_result FROM public.assign_professor_turma_disciplina_atomic(p_school,p_turma,p_matrix,p_professor) r;
 IF v_director THEN
   DELETE FROM internal.pedagogical_curricular_execution_context WHERE transaction_id=txid_current() AND actor_id=auth.uid()
     AND escola_id=p_school AND turma_id=p_turma AND matrix_id=p_matrix;
 END IF;
 RETURN v_result;
END $writer$;
REVOKE ALL ON FUNCTION internal.apply_joint_teacher_assignment_v1(uuid,uuid,uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

DO $apply$
DECLARE f regprocedure; ddl text; before_text text; after_text text; previous_acl aclitem[];
BEGIN
 IF NOT coalesce((SELECT md5(p.prosrc)=ANY(ARRAY['4aa541edf464443ff82cc798e31268ab','a3aa94c41a9e630323d90953cc885a5e']) FROM pg_proc p WHERE p.oid=to_regprocedure('public.pedagogical_joint_first_assignment_v1(uuid,uuid,uuid,uuid,jsonb)')),false) THEN RAISE EXCEPTION 'Joint assignment predecessor changed: pedagogical_joint_first_assignment_v1'; END IF;
 IF NOT coalesce((SELECT md5(p.prosrc)=ANY(ARRAY['c0f9a1d54ea1a8353139661f13a3f3a9']) FROM pg_proc p WHERE p.oid=to_regprocedure('public.pedagogical_joint_coordinated_v1(uuid,uuid,uuid,uuid,text)')),false) THEN RAISE EXCEPTION 'Joint assignment predecessor changed: pedagogical_joint_coordinated_v1'; END IF;
 IF NOT coalesce((SELECT md5(p.prosrc)=ANY(ARRAY['8d5fa1e9c1e2098b8baf0e56c050f79f']) FROM pg_proc p WHERE p.oid=to_regprocedure('internal.pedagogical_joint_coordinated_apply_v1(uuid,uuid,uuid,uuid,uuid,uuid,jsonb,jsonb)')),false) THEN RAISE EXCEPTION 'Joint assignment predecessor changed: pedagogical_joint_coordinated_apply_v1'; END IF;
 IF NOT coalesce((SELECT md5(p.prosrc)=ANY(ARRAY['e96f1c42de78475814bcca7e3788f139']) FROM pg_proc p WHERE p.oid=to_regprocedure('internal.pedagogical_joint_coordinated_moves_v1(uuid,uuid,uuid,uuid,uuid,uuid)')),false) THEN RAISE EXCEPTION 'Joint assignment predecessor changed: pedagogical_joint_coordinated_moves_v1'; END IF;
 IF NOT coalesce((SELECT md5(p.prosrc)=ANY(ARRAY['0bfbe61d7b175306f8c8b590cd5dc9e2','8268af5fc7529e4f1bad50283dab29fe']) FROM pg_proc p WHERE p.oid=to_regprocedure('internal.flush_teacher_timetable_sync()')),false) THEN RAISE EXCEPTION 'Joint assignment predecessor changed: flush_teacher_timetable_sync'; END IF;
 IF NOT coalesce((SELECT md5(p.prosrc)=ANY(ARRAY['1cbcbe4556c67e5c5039c6d33396178a']) FROM pg_proc p WHERE p.oid=to_regprocedure('internal.guard_curriculum_director_execution_v1()')),false) THEN RAISE EXCEPTION 'Joint assignment predecessor changed: guard_curriculum_director_execution_v1'; END IF;

 f:=to_regprocedure('public.pedagogical_joint_first_assignment_v1(uuid,uuid,uuid,uuid,jsonb)');
 SELECT pg_get_functiondef(f),proacl INTO ddl,previous_acl FROM pg_proc WHERE oid=f;
 before_text:=$old$ IF auth.uid() IS NULL OR NOT coalesce(public.klasse_auth_session_live(),false)
 OR p_escola_id IS DISTINCT FROM public.current_tenant_escola_id()
 OR NOT coalesce(klasse_private.pedagogical_domain_restricted(p_escola_id),false) THEN
   RAISE EXCEPTION 'JOINT_ASSIGNMENT_FORBIDDEN' USING ERRCODE='42501';
 END IF;
 v_caps:=public.klasse_institutional_membership_authority(p_escola_id)->'capabilities';
 IF NOT coalesce(v_caps ?& array['teachers.assign','schedules.sync_assignments'],false) THEN
$old$;
 after_text:=$new$ IF auth.uid() IS NULL OR NOT coalesce(public.klasse_auth_session_live(),false)
 OR p_escola_id IS DISTINCT FROM public.current_tenant_escola_id() THEN
   RAISE EXCEPTION 'JOINT_ASSIGNMENT_FORBIDDEN' USING ERRCODE='42501';
 END IF;
 v_caps:=internal.joint_assignment_capabilities_v1(p_escola_id);
 IF NOT coalesce(v_caps ?& array['teachers.assign','schedules.sync_assignments'],false) THEN
$new$;
 IF (length(ddl)-length(replace(ddl,before_text,'')))<>length(before_text) THEN
   RAISE EXCEPTION 'Expected exactly one joint authority fragment in %',f; END IF;
 ddl:=replace(ddl,before_text,after_text);
 before_text:=$old$ AND cc_security.allowed_turma(t.escola_id,t.id,t.ano_letivo)
 AND klasse_private.pedagogical_assignment_allowed(t.escola_id,t.id,y.id)
 AND NOT EXISTS(SELECT 1 FROM public.turma_disciplinas_professores d WHERE d.escola_id=t.escola_id AND d.turma_id=t.id AND d.disciplina_id=cm.disciplina_id);
$old$;
 after_text:=$new$ AND cc_security.allowed_turma(t.escola_id,t.id,t.ano_letivo)
 AND internal.joint_assignment_class_allowed_v1(t.escola_id,t.id,y.id)
 AND NOT EXISTS(SELECT 1 FROM public.turma_disciplinas_professores d WHERE d.escola_id=t.escola_id AND d.turma_id=t.id AND d.disciplina_id=cm.disciplina_id);
$new$;
 IF (length(ddl)-length(replace(ddl,before_text,'')))<>length(before_text) THEN
   RAISE EXCEPTION 'Expected exactly one joint authority fragment in %',f; END IF;
 ddl:=replace(ddl,before_text,after_text);
 before_text:=$old$      AND klasse_private.pedagogical_assignment_allowed(ot.escola_id,ot.id,v_year)
$old$;
 after_text:=$new$      AND internal.joint_assignment_class_allowed_v1(ot.escola_id,ot.id,v_year)
$new$;
 IF (length(ddl)-length(replace(ddl,before_text,'')))<>length(before_text) THEN
   RAISE EXCEPTION 'Expected exactly one joint authority fragment in %',f; END IF;
 ddl:=replace(ddl,before_text,after_text);
 before_text:=$old$ SET CONSTRAINTS internal.trg_teacher_timetable_sync_flush DEFERRED;
 SELECT to_jsonb(r) INTO STRICT v_result FROM public.assign_professor_turma_disciplina_atomic(p_escola_id,p_turma_id,p_matrix,p_professor) r;
 UPDATE internal.teacher_timetable_sync_queue j SET joint_intent=v_plan,joint_actor_id=auth.uid()
$old$;
 after_text:=$new$ SET CONSTRAINTS internal.trg_teacher_timetable_sync_flush DEFERRED;
 v_result:=internal.apply_joint_teacher_assignment_v1(p_escola_id,p_turma_id,v_year,p_matrix,p_professor);
 UPDATE internal.teacher_timetable_sync_queue j SET joint_intent=v_plan,joint_actor_id=auth.uid()
$new$;
 IF (length(ddl)-length(replace(ddl,before_text,'')))<>length(before_text) THEN
   RAISE EXCEPTION 'Expected exactly one joint authority fragment in %',f; END IF;
 ddl:=replace(ddl,before_text,after_text);
 EXECUTE ddl;
 IF (SELECT proacl FROM pg_proc WHERE oid=f) IS DISTINCT FROM previous_acl THEN
   RAISE EXCEPTION 'Joint assignment ACL changed for %',f; END IF;

 f:=to_regprocedure('public.pedagogical_joint_coordinated_v1(uuid,uuid,uuid,uuid,text)');
 SELECT pg_get_functiondef(f),proacl INTO ddl,previous_acl FROM pg_proc WHERE oid=f;
 before_text:=$old$  OR NOT coalesce(public.klasse_auth_session_live(),false) OR p_school IS DISTINCT FROM public.current_tenant_escola_id()
  OR NOT coalesce(klasse_private.pedagogical_domain_restricted(p_school),false)
  OR NOT coalesce((public.klasse_institutional_membership_authority(p_school)->'capabilities')
    ?& ARRAY['teachers.assign','schedules.manage','schedules.sync_assignments'],false)
$old$;
 after_text:=$new$  OR NOT coalesce(public.klasse_auth_session_live(),false) OR p_school IS DISTINCT FROM public.current_tenant_escola_id()
  OR NOT coalesce(internal.joint_assignment_capabilities_v1(p_school)
    ?& ARRAY['teachers.assign','schedules.manage','schedules.sync_assignments'],false)
$new$;
 IF (length(ddl)-length(replace(ddl,before_text,'')))<>length(before_text) THEN
   RAISE EXCEPTION 'Expected exactly one joint authority fragment in %',f; END IF;
 ddl:=replace(ddl,before_text,after_text);
 before_text:=$old$ FOR v_t IN SELECT p_turma UNION SELECT v_peer UNION SELECT turma_id FROM jsonb_to_recordset(v_moves) m(turma_id uuid) LOOP
   IF NOT coalesce(klasse_private.pedagogical_assignment_allowed(p_school,v_t,v_year),false)
   THEN RAISE EXCEPTION 'JOINT_REPAIR_FORBIDDEN' USING ERRCODE='42501'; END IF;
$old$;
 after_text:=$new$ FOR v_t IN SELECT p_turma UNION SELECT v_peer UNION SELECT turma_id FROM jsonb_to_recordset(v_moves) m(turma_id uuid) LOOP
   IF NOT coalesce(internal.joint_assignment_class_allowed_v1(p_school,v_t,v_year),false)
   THEN RAISE EXCEPTION 'JOINT_REPAIR_FORBIDDEN' USING ERRCODE='42501'; END IF;
$new$;
 IF (length(ddl)-length(replace(ddl,before_text,'')))<>length(before_text) THEN
   RAISE EXCEPTION 'Expected exactly one joint authority fragment in %',f; END IF;
 ddl:=replace(ddl,before_text,after_text);
 EXECUTE ddl;
 IF (SELECT proacl FROM pg_proc WHERE oid=f) IS DISTINCT FROM previous_acl THEN
   RAISE EXCEPTION 'Joint assignment ACL changed for %',f; END IF;

 f:=to_regprocedure('internal.pedagogical_joint_coordinated_apply_v1(uuid,uuid,uuid,uuid,uuid,uuid,jsonb,jsonb)');
 SELECT pg_get_functiondef(f),proacl INTO ddl,previous_acl FROM pg_proc WHERE oid=f;
 before_text:=$old$ OR p_school IS DISTINCT FROM public.current_tenant_escola_id()
 OR NOT coalesce(klasse_private.pedagogical_domain_restricted(p_school),false)
 OR NOT coalesce((public.klasse_institutional_membership_authority(p_school)->'capabilities')
     ?& ARRAY['teachers.assign','schedules.manage','schedules.sync_assignments'],false)
$old$;
 after_text:=$new$ OR p_school IS DISTINCT FROM public.current_tenant_escola_id()
 OR NOT coalesce(internal.joint_assignment_capabilities_v1(p_school)
     ?& ARRAY['teachers.assign','schedules.manage','schedules.sync_assignments'],false)
$new$;
 IF (length(ddl)-length(replace(ddl,before_text,'')))<>length(before_text) THEN
   RAISE EXCEPTION 'Expected exactly one joint authority fragment in %',f; END IF;
 ddl:=replace(ddl,before_text,after_text);
 before_text:=$old$   AND cc_security.allowed_turma(p_school,t.id,t.ano_letivo)
   AND coalesce(klasse_private.pedagogical_assignment_allowed(p_school,t.id,p_year),false) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'JOINT_REPAIR_FORBIDDEN' USING ERRCODE='42501'; END IF;
$old$;
 after_text:=$new$   AND cc_security.allowed_turma(p_school,t.id,t.ano_letivo)
   AND coalesce(internal.joint_assignment_class_allowed_v1(p_school,t.id,p_year),false) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'JOINT_REPAIR_FORBIDDEN' USING ERRCODE='42501'; END IF;
$new$;
 IF (length(ddl)-length(replace(ddl,before_text,'')))<>length(before_text) THEN
   RAISE EXCEPTION 'Expected exactly one joint authority fragment in %',f; END IF;
 ddl:=replace(ddl,before_text,after_text);
 before_text:=$old$ SET CONSTRAINTS internal.trg_teacher_timetable_sync_flush DEFERRED;
 SELECT to_jsonb(r) INTO STRICT v_assignment FROM public.assign_professor_turma_disciplina_atomic(p_school,p_turma,p_matrix,p_professor) r;
 -- Keep original rows exactly where they are; replace only official pointers.
$old$;
 after_text:=$new$ SET CONSTRAINTS internal.trg_teacher_timetable_sync_flush DEFERRED;
 v_assignment:=internal.apply_joint_teacher_assignment_v1(p_school,p_turma,p_year,p_matrix,p_professor);
 -- For this director's confirmed coordinated write, the existing queue
 -- must update the teacher on the preserved draft as well as both links.
 IF (public.klasse_institutional_membership_authority(p_school)->>'membership_role')='diretor' THEN
   UPDATE internal.teacher_timetable_sync_queue j SET joint_intent='[]'::jsonb,joint_actor_id=auth.uid()
   WHERE j.transaction_id=txid_current() AND j.escola_id=p_school AND j.turma_id=p_turma AND j.disciplina_id=v_subject
     AND j.old_canonical IS NULL AND j.old_legacy IS NULL;
   IF NOT FOUND THEN RAISE EXCEPTION 'JOINT_ASSIGNMENT_NOT_QUEUED' USING ERRCODE='PT409'; END IF;
 END IF;
 -- Keep original rows exactly where they are; replace only official pointers.
$new$;
 IF (length(ddl)-length(replace(ddl,before_text,'')))<>length(before_text) THEN
   RAISE EXCEPTION 'Expected exactly one joint authority fragment in %',f; END IF;
 ddl:=replace(ddl,before_text,after_text);
 EXECUTE ddl;
 IF (SELECT proacl FROM pg_proc WHERE oid=f) IS DISTINCT FROM previous_acl THEN
   RAISE EXCEPTION 'Joint assignment ACL changed for %',f; END IF;

 f:=to_regprocedure('internal.pedagogical_joint_coordinated_moves_v1(uuid,uuid,uuid,uuid,uuid,uuid)');
 SELECT pg_get_functiondef(f),proacl INTO ddl,previous_acl FROM pg_proc WHERE oid=f;
 before_text:=$old$   AND NOT EXISTS(SELECT 1 FROM group_rows g WHERE g.turma_id=p_peer OR g.status_fecho IS DISTINCT FROM 'ABERTO'
     OR NOT coalesce(klasse_private.pedagogical_assignment_allowed(p_school,g.turma_id,p_year),false)
     OR NOT coalesce(cc_security.allowed_turma(p_school,g.turma_id,g.ano_letivo),false))
$old$;
 after_text:=$new$   AND NOT EXISTS(SELECT 1 FROM group_rows g WHERE g.turma_id=p_peer OR g.status_fecho IS DISTINCT FROM 'ABERTO'
     OR NOT coalesce(internal.joint_assignment_class_allowed_v1(p_school,g.turma_id,p_year),false)
     OR NOT coalesce(cc_security.allowed_turma(p_school,g.turma_id,g.ano_letivo),false))
$new$;
 IF (length(ddl)-length(replace(ddl,before_text,'')))<>length(before_text) THEN
   RAISE EXCEPTION 'Expected exactly one joint authority fragment in %',f; END IF;
 ddl:=replace(ddl,before_text,after_text);
 EXECUTE ddl;
 IF (SELECT proacl FROM pg_proc WHERE oid=f) IS DISTINCT FROM previous_acl THEN
   RAISE EXCEPTION 'Joint assignment ACL changed for %',f; END IF;

 f:=to_regprocedure('internal.flush_teacher_timetable_sync()');
 SELECT pg_get_functiondef(f),proacl INTO ddl,previous_acl FROM pg_proc WHERE oid=f;
 before_text:=$old$  v_queued record; v_final record; v_reason text; v_subjects jsonb:='[]'::jsonb;
  v_map jsonb:='{}'::jsonb; v_previous uuid; v_rows integer; v_dp boolean; v_anchor uuid; v_year uuid; v_joint_draft uuid; v_snapshot jsonb;
BEGIN
$old$;
 after_text:=$new$  v_queued record; v_final record; v_reason text; v_subjects jsonb:='[]'::jsonb;
  v_map jsonb:='{}'::jsonb; v_previous uuid; v_rows integer; v_dp boolean; v_joint_intent boolean:=false; v_anchor uuid; v_year uuid; v_joint_draft uuid; v_snapshot jsonb;
BEGIN
$new$;
 IF (length(ddl)-length(replace(ddl,before_text,'')))<>length(before_text) THEN
   RAISE EXCEPTION 'Expected exactly one joint authority fragment in %',f; END IF;
 ddl:=replace(ddl,before_text,after_text);
 before_text:=$old$  v_dp:=current_setting('role',true) IS DISTINCT FROM 'service_role' AND klasse_private.pedagogical_domain_restricted(NEW.escola_id);
  IF v_dp THEN
    SELECT t.ano_letivo_id INTO v_year FROM public.turmas t WHERE t.escola_id=NEW.escola_id AND t.id=NEW.turma_id;
    IF NOT coalesce((public.klasse_institutional_membership_authority(NEW.escola_id)->'capabilities') ? 'schedules.sync_assignments',false)
      OR NOT coalesce(klasse_private.pedagogical_assignment_allowed(NEW.escola_id,NEW.turma_id,v_year),false)
    THEN RAISE EXCEPTION 'HORARIO_UPSERT_FORBIDDEN' USING ERRCODE='42501'; END IF;
$old$;
 after_text:=$new$  v_dp:=current_setting('role',true) IS DISTINCT FROM 'service_role' AND klasse_private.pedagogical_domain_restricted(NEW.escola_id);
  -- Only a confirmed, actor-bound first joint assignment enters this
  -- branch for the director. Ordinary teacher writes keep their old path.
  IF NOT v_dp THEN
    SELECT EXISTS (SELECT 1 FROM internal.teacher_timetable_sync_queue x
      WHERE x.transaction_id=NEW.transaction_id AND x.escola_id=NEW.escola_id AND x.turma_id=NEW.turma_id
        AND x.joint_actor_id=auth.uid() AND x.joint_intent IS NOT NULL
        AND x.old_canonical IS NULL AND x.old_legacy IS NULL) INTO v_joint_intent;
    IF v_joint_intent THEN
      v_joint_intent:=coalesce(internal.joint_assignment_capabilities_v1(NEW.escola_id) ? 'schedules.sync_assignments',false);
      IF NOT v_joint_intent THEN RAISE EXCEPTION 'HORARIO_UPSERT_FORBIDDEN' USING ERRCODE='42501'; END IF;
    END IF;
  END IF;
  IF v_dp OR v_joint_intent THEN
    SELECT t.ano_letivo_id INTO v_year FROM public.turmas t WHERE t.escola_id=NEW.escola_id AND t.id=NEW.turma_id;
    IF NOT coalesce((CASE WHEN v_dp THEN
        coalesce((public.klasse_institutional_membership_authority(NEW.escola_id)->'capabilities') ? 'schedules.sync_assignments',false)
        AND klasse_private.pedagogical_assignment_allowed(NEW.escola_id,NEW.turma_id,v_year)
      ELSE internal.joint_assignment_class_allowed_v1(NEW.escola_id,NEW.turma_id,v_year) END),false)
    THEN RAISE EXCEPTION 'HORARIO_UPSERT_FORBIDDEN' USING ERRCODE='42501'; END IF;
$new$;
 IF (length(ddl)-length(replace(ddl,before_text,'')))<>length(before_text) THEN
   RAISE EXCEPTION 'Expected exactly one joint authority fragment in %',f; END IF;
 ddl:=replace(ddl,before_text,after_text);
 before_text:=$old$  -- The regular deferred writer separately versions and validates the official schedule.
  IF v_dp THEN
    FOR v_queued IN SELECT * FROM internal.teacher_timetable_sync_queue x
$old$;
 after_text:=$new$  -- The regular deferred writer separately versions and validates the official schedule.
  IF v_dp OR v_joint_intent THEN
    FOR v_queued IN SELECT * FROM internal.teacher_timetable_sync_queue x
$new$;
 IF (length(ddl)-length(replace(ddl,before_text,'')))<>length(before_text) THEN
   RAISE EXCEPTION 'Expected exactly one joint authority fragment in %',f; END IF;
 ddl:=replace(ddl,before_text,after_text);
 before_text:=$old$  -- The normal sync would otherwise re-publish the obsolete lesson times.
  IF v_dp AND v_version IS NOT NULL AND EXISTS (
    SELECT 1 FROM internal.teacher_timetable_sync_queue x
$old$;
 after_text:=$new$  -- The normal sync would otherwise re-publish the obsolete lesson times.
  IF (v_dp OR v_joint_intent) AND v_version IS NOT NULL AND EXISTS (
    SELECT 1 FROM internal.teacher_timetable_sync_queue x
$new$;
 IF (length(ddl)-length(replace(ddl,before_text,'')))<>length(before_text) THEN
   RAISE EXCEPTION 'Expected exactly one joint authority fragment in %',f; END IF;
 ddl:=replace(ddl,before_text,after_text);
 before_text:=$old$    END IF;
    IF v_dp AND v_reason IS NOT NULL THEN RAISE EXCEPTION 'HORARIO_SYNC_CONFLICT' USING ERRCODE='PT409'; END IF;
    IF v_reason IS NOT NULL OR v_new IS NOT NULL THEN
$old$;
 after_text:=$new$    END IF;
    IF (v_dp OR v_joint_intent) AND v_reason IS NOT NULL THEN RAISE EXCEPTION 'HORARIO_SYNC_CONFLICT' USING ERRCODE='PT409'; END IF;
    IF v_reason IS NOT NULL OR v_new IS NOT NULL THEN
$new$;
 IF (length(ddl)-length(replace(ddl,before_text,'')))<>length(before_text) THEN
   RAISE EXCEPTION 'Expected exactly one joint authority fragment in %',f; END IF;
 ddl:=replace(ddl,before_text,after_text);
 EXECUTE ddl;
 IF (SELECT proacl FROM pg_proc WHERE oid=f) IS DISTINCT FROM previous_acl THEN
   RAISE EXCEPTION 'Joint assignment ACL changed for %',f; END IF;

 f:=to_regprocedure('internal.guard_curriculum_director_execution_v1()');
 SELECT pg_get_functiondef(f),proacl INTO ddl,previous_acl FROM pg_proc WHERE oid=f;
 before_text:=$old$AS $function$
DECLARE ctx record; a jsonb;
BEGIN
$old$;
 after_text:=$new$AS $function$
DECLARE ctx record; a jsonb; v_joint_director boolean;
BEGIN
$new$;
 IF (length(ddl)-length(replace(ddl,before_text,'')))<>length(before_text) THEN
   RAISE EXCEPTION 'Expected exactly one joint authority fragment in %',f; END IF;
 ddl:=replace(ddl,before_text,after_text);
 before_text:=$old$   a:=public.klasse_institutional_membership_authority(ctx.escola_id);
   IF ctx.actor_id IS DISTINCT FROM public.safe_auth_uid()
$old$;
 after_text:=$new$   a:=public.klasse_institutional_membership_authority(ctx.escola_id);
   v_joint_director:=coalesce(a->>'membership_role'='diretor' AND ctx.capability='teachers.assign'
     AND TG_OP='UPDATE' AND ctx.old_professor IS NULL
     AND (internal.joint_assignment_capabilities_v1(ctx.escola_id) ? 'teachers.assign'),false);
   IF ctx.actor_id IS DISTINCT FROM public.safe_auth_uid()
$new$;
 IF (length(ddl)-length(replace(ddl,before_text,'')))<>length(before_text) THEN
   RAISE EXCEPTION 'Expected exactly one joint authority fragment in %',f; END IF;
 ddl:=replace(ddl,before_text,after_text);
 before_text:=$old$    OR NOT public.klasse_auth_session_live()
    OR NOT coalesce(a->>'membership_role'='diretor_pedagogico'
       AND a->>'user_id'=ctx.actor_id::text AND a->>'school_id'=ctx.escola_id::text
       AND (a->'capabilities' ? ctx.capability),false)
   THEN RAISE EXCEPTION 'PEDAGOGICAL_EXECUTION_CONTEXT_MISMATCH' USING ERRCODE='42501'; END IF;
$old$;
 after_text:=$new$    OR NOT public.klasse_auth_session_live()
    OR NOT coalesce(a->>'user_id'=ctx.actor_id::text AND a->>'school_id'=ctx.escola_id::text
       AND (v_joint_director OR (a->>'membership_role'='diretor_pedagogico'
         AND (a->'capabilities' ? ctx.capability))),false)
   THEN RAISE EXCEPTION 'PEDAGOGICAL_EXECUTION_CONTEXT_MISMATCH' USING ERRCODE='42501'; END IF;
$new$;
 IF (length(ddl)-length(replace(ddl,before_text,'')))<>length(before_text) THEN
   RAISE EXCEPTION 'Expected exactly one joint authority fragment in %',f; END IF;
 ddl:=replace(ddl,before_text,after_text);
 before_text:=$old$     OR (to_jsonb(NEW)-'professor_id') IS DISTINCT FROM (to_jsonb(OLD)-'professor_id')
     OR NOT coalesce(klasse_private.pedagogical_assignment_allowed(ctx.escola_id,ctx.turma_id,ctx.year_id),false)
    THEN RAISE EXCEPTION 'PEDAGOGICAL_ASSIGNMENT_CONTEXT_MISMATCH' USING ERRCODE='42501'; END IF;
$old$;
 after_text:=$new$     OR (to_jsonb(NEW)-'professor_id') IS DISTINCT FROM (to_jsonb(OLD)-'professor_id')
     OR NOT (CASE WHEN v_joint_director THEN internal.joint_assignment_class_allowed_v1(ctx.escola_id,ctx.turma_id,ctx.year_id)
        ELSE coalesce(klasse_private.pedagogical_assignment_allowed(ctx.escola_id,ctx.turma_id,ctx.year_id),false) END)
    THEN RAISE EXCEPTION 'PEDAGOGICAL_ASSIGNMENT_CONTEXT_MISMATCH' USING ERRCODE='42501'; END IF;
$new$;
 IF (length(ddl)-length(replace(ddl,before_text,'')))<>length(before_text) THEN
   RAISE EXCEPTION 'Expected exactly one joint authority fragment in %',f; END IF;
 ddl:=replace(ddl,before_text,after_text);
 EXECUTE ddl;
 IF (SELECT proacl FROM pg_proc WHERE oid=f) IS DISTINCT FROM previous_acl THEN
   RAISE EXCEPTION 'Joint assignment ACL changed for %',f; END IF;
END $apply$;
COMMIT;
