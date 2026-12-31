-- Exact read-only installed authority definitions (production/stage readback 28/12).
-- ONLY loaded by disposable HTTP fixture, never a migration or activation.
-- public.klasse_auth_session_live: 43156b5714c7e8a6f1e7ed98c4f4c18e
CREATE OR REPLACE FUNCTION public.klasse_auth_session_live()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 SELECT EXISTS (
   SELECT 1 FROM auth.sessions s
   JOIN auth.users u ON u.id=s.user_id
   WHERE s.id=CASE WHEN auth.jwt()->>'session_id' ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
       THEN (auth.jwt()->>'session_id')::uuid ELSE NULL END
     AND s.user_id=auth.uid()
     AND u.deleted_at IS NULL
     AND (u.banned_until IS NULL OR u.banned_until<=now())
     AND (s.not_after IS NULL OR s.not_after>now())
 )
$function$;

-- public.current_tenant_escola_id: 94c71bb5a28834b68543e55118027a5b
CREATE OR REPLACE FUNCTION public.current_tenant_escola_id()
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_claims jsonb := '{}'::jsonb;
  v_escola uuid := null;
  v_profile_escola uuid := null;
  v_uid uuid := public.safe_auth_uid();
BEGIN
  begin
    v_claims := current_setting('request.jwt.claims', true)::jsonb;
  exception when others then
    v_claims := '{}'::jsonb;
  end;

  if (v_claims ? 'escola_id') then
    begin
      v_escola := nullif(v_claims->>'escola_id', '')::uuid;
    exception when others then
      v_escola := null;
    end;
    if v_escola is not null then
      return v_escola;
    end if;
  end if;

  if (v_claims ? 'app_metadata') and ((v_claims->'app_metadata') ? 'escola_id') then
    begin
      v_escola := nullif((v_claims->'app_metadata')->>'escola_id', '')::uuid;
    exception when others then
      v_escola := null;
    end;
    if v_escola is not null then
      return v_escola;
    end if;
  end if;

  if v_uid is not null then
    begin
      select coalesce(p.current_escola_id, p.escola_id)::uuid
        into v_profile_escola
      from public.profiles p
      where p.user_id = v_uid
      order by p.created_at desc
      limit 1;
    exception when others then
      v_profile_escola := null;
    end;

    if v_profile_escola is not null then
      begin
        select eu.escola_id::uuid
          into v_escola
        from public.escola_usuarios eu
        where eu.user_id = v_uid
          and eu.escola_id = v_profile_escola
        order by eu.created_at nulls first
        limit 1;
      exception when others then
        v_escola := null;
      end;

      if v_escola is not null then
        return v_escola;
      end if;

      begin
        select eu.escola_id::uuid
          into v_escola
        from public.escola_users eu
        where eu.user_id = v_uid
          and eu.escola_id = v_profile_escola
        order by eu.created_at nulls first
        limit 1;
      exception when others then
        v_escola := null;
      end;

      if v_escola is not null then
        return v_escola;
      end if;
    end if;

    begin
      select eu.escola_id::uuid
        into v_escola
      from public.escola_usuarios eu
      where eu.user_id = v_uid
      order by eu.created_at nulls first
      limit 1;
    exception when others then
      v_escola := null;
    end;

    if v_escola is not null then
      return v_escola;
    end if;

    begin
      select eu.escola_id::uuid
        into v_escola
      from public.escola_users eu
      where eu.user_id = v_uid
      order by eu.created_at nulls first
      limit 1;
    exception when others then
      v_escola := null;
    end;

    if v_escola is not null then
      return v_escola;
    end if;
  end if;

  return null;
end;
$function$;

-- klasse_private.institutional_membership_authority: ddb1bd88352a45849665fa53cc8ee6dd
CREATE OR REPLACE FUNCTION klasse_private.institutional_membership_authority(p_school uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
   IF NOT EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g WHERE g.school_id=p_school AND g.enabled) THEN RETURN NULL; END IF;
   v_portal := 'operacoes'; v_caps := ARRAY['dashboard.read','academic.summary','curriculum.read','curriculum.manage'];
   IF EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
       WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_exams_enabled) THEN
     v_caps:=v_caps||ARRAY['exams.read','exams.review','exams.approve'];
   END IF;
   IF EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
       WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_grades_enabled) THEN
     v_caps:=v_caps||ARRAY['grades.read'];
     IF EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_grades_enabled AND g.pedagogical_grade_write_enabled) THEN
       v_caps:=v_caps||ARRAY['grades.write'];
     END IF;
     IF EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
         WHERE g.school_id=p_school AND g.pedagogical_reopening_enabled) THEN
       v_caps:=v_caps||ARRAY['grades.reopen'];
     END IF;
   END IF;
   IF EXISTS (SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
       WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_assignments_enabled AND g.pedagogical_students_enabled) THEN
     v_caps:=v_caps||ARRAY['students.read'];
   END IF;
   IF EXISTS (SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
       WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_assignments_enabled AND g.pedagogical_attendance_enabled) THEN
     v_caps:=v_caps||ARRAY['attendance.read'];
   END IF;
   IF EXISTS (SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
       WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_assignments_enabled AND g.pedagogical_lessons_enabled) THEN
     v_caps:=v_caps||ARRAY['lessons.review'];
   END IF;
   IF EXISTS (SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
       WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_assignments_enabled AND g.pedagogical_academic_close_enabled AND g.pedagogical_grades_enabled AND g.pedagogical_attendance_enabled) THEN
     v_caps:=v_caps||ARRAY['academic.close'];
   END IF;
   IF EXISTS (SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
       WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_assignments_enabled AND g.pedagogical_reports_enabled) THEN
     v_caps:=v_caps||ARRAY['reports.academic'];
   END IF;
   IF EXISTS (SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
       WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_assignments_enabled AND g.pedagogical_calendar_read_enabled) THEN
     v_caps:=v_caps||ARRAY['calendar.read'];
   END IF;
   IF EXISTS (SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
       WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_assignments_enabled AND g.pedagogical_calendar_manage_enabled AND g.pedagogical_calendar_read_enabled) THEN
     v_caps:=v_caps||ARRAY['calendar.manage'];
   END IF;
   IF EXISTS (SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
       WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_assignments_enabled AND g.pedagogical_preferences_enabled) THEN
     v_caps:=v_caps||ARRAY['academic.settings.manage'];
   END IF;
   IF EXISTS (SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
       WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_assignments_enabled AND g.pedagogical_teacher_workload_enabled) THEN
     v_caps:=v_caps||ARRAY['teachers.workload.manage'];
   END IF;
   IF EXISTS (SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
       WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_assignments_enabled AND g.pedagogical_teacher_regimes_enabled) THEN
     v_caps:=v_caps||ARRAY['teachers.regime.manage'];
   END IF;
   IF EXISTS (SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
       WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_assignments_enabled AND g.pedagogical_academic_documents_enabled) THEN
     v_caps:=v_caps||ARRAY['documents.academic.read','documents.academic.issue'];
   END IF;
   IF EXISTS (SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
       WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_assignments_enabled AND g.pedagogical_exam_authoring_enabled AND g.pedagogical_exams_enabled) THEN
     v_caps:=v_caps||ARRAY['exams.author','exams.distribute','exams.print'];
   END IF;
 ELSE RETURN NULL;
 END CASE;
 IF v_role IN ('diretor','diretor_pedagogico') THEN
   IF EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
       WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_assignments_enabled) THEN
     v_caps:=v_caps||ARRAY['classes.read','teachers.read','teachers.assign'];
   END IF;
   IF EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
       WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_assignments_enabled AND g.pedagogical_classes_enabled) THEN
     v_caps:=v_caps||ARRAY['classes.create','classes.edit'];
   END IF;
   IF EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
     WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_assignments_enabled AND g.pedagogical_assignment_changes_enabled) THEN
     v_caps:=v_caps||ARRAY['teachers.replace','teachers.remove'];
   END IF;
   IF EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
       WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_assignments_enabled AND g.pedagogical_timetables_enabled) THEN
     v_caps:=v_caps||ARRAY['schedules.read','schedules.publish_initial'];
   END IF;
   IF EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
     WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_assignments_enabled
       AND g.pedagogical_assignment_changes_enabled AND g.pedagogical_timetables_enabled AND g.pedagogical_timetable_sync_enabled) THEN
     v_caps:=v_caps||ARRAY['schedules.sync_assignments'];
     IF EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g WHERE g.school_id=p_school AND g.pedagogical_timetable_editor_enabled) THEN
       v_caps:=v_caps||ARRAY['schedules.manage'];
     END IF;
   END IF;
 END IF;
 RETURN jsonb_build_object('user_id',v_uid,'school_id',p_school,'membership_role',v_role,
   'portal',v_portal,'capabilities',to_jsonb(v_caps),'approved_route_templates','[]'::jsonb);
END $function$;

-- klasse_private.institutional_membership_context: 973c99327c0be98413e6fb8288304ecf
CREATE OR REPLACE FUNCTION klasse_private.institutional_membership_context(p_school uuid, p_context_only boolean, p_roles text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
 v_uid uuid := auth.uid();
 v_state jsonb;
 v_role text;
 v_profile_role text;
 v_global boolean;
BEGIN
 IF v_uid IS NULL OR p_school IS NULL OR p_context_only IS DISTINCT FROM true THEN RETURN NULL; END IF;
 -- This includes the live session generation check after hardening. Check
 -- the helper explicitly as defence against deploying an older status RPC.
 IF NOT coalesce(public.klasse_auth_session_live(),false) THEN RETURN NULL; END IF;
 v_state := public.klasse_password_rotation_status();
 IF (v_state->>'required') IS DISTINCT FROM 'false'
    OR (v_state->>'session_stale') IS DISTINCT FROM 'false' THEN RETURN NULL; END IF;
 -- One live source for every K12 guard, including global actor verification.
 -- A global profile is never a substitute for a school membership.
 SELECT eu.papel,p.role::text, p.role::text IN ('super_admin','global_admin')
 INTO v_role,v_profile_role,v_global
 FROM public.profiles p
 JOIN public.escolas e ON e.id=p_school AND e.tenant_type='k12'
 LEFT JOIN public.escola_users eu ON eu.user_id=p.user_id AND eu.escola_id=e.id AND eu.tenant_type='k12'
 WHERE p.user_id=v_uid AND p.deleted_at IS NULL AND p.role::text <> 'guest'
   AND e.status='ativa'
   AND NOT EXISTS (SELECT 1 FROM klasse_presence_private.school_staff_suspensions x
      WHERE x.school_id=p_school AND x.user_id=v_uid);
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF v_role IS NULL AND NOT (p_context_only IS TRUE AND v_global) THEN RETURN NULL; END IF;
 -- A recovered managed membership never regains legacy role authority.
 -- Capability-based domain cutover is separate; no permissive bridge here.
 IF to_regclass('klasse_identity.membership_state') IS NOT NULL THEN
   IF EXISTS(SELECT 1 FROM klasse_identity.membership_state st
     JOIN public.escola_users eu ON eu.id=st.membership_id
     WHERE eu.escola_id=p_school AND eu.user_id=v_uid AND st.legacy_blocked) THEN RETURN NULL; END IF;
 END IF;
 IF v_role IS NOT NULL AND v_role NOT IN ('admin','admin_escola','staff_admin','admin_financeiro','admin_secretaria','admin_secretario','diretor','secretaria','secretaria_financeiro','financeiro','professor','aluno','encarregado','diretor_pedagogico') THEN RETURN NULL; END IF;
 IF v_role IN ('diretor','diretor_pedagogico') AND NOT EXISTS (
   SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
   WHERE g.school_id=p_school AND g.enabled
 ) THEN RETURN NULL; END IF;
 IF p_context_only IS TRUE THEN
   -- The SQL role resolver is canonical for inherited legacy role allowlists.
   -- New directors have exact identity only, without legacy inheritance.
   RETURN jsonb_build_object('user_id',v_uid,'school_id',p_school,'membership_role',v_role,
      'global_actor',v_global,'profile_role',CASE WHEN v_global THEN v_profile_role ELSE NULL END,
      'role_allowed',CASE WHEN p_roles IS NULL THEN NULL
       WHEN v_global THEN true
       WHEN v_role IN ('diretor','diretor_pedagogico') THEN coalesce(v_role=ANY(p_roles),false)
       ELSE coalesce(public.user_has_role_in_school(p_school,p_roles),false) END);
 END IF;
 RETURN NULL;
END $function$;

-- public.klasse_institutional_membership_authority: d874b00cd3f13c0b5c96eb26b25b07a1
CREATE OR REPLACE FUNCTION public.klasse_institutional_membership_authority(p_school uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 SELECT CASE WHEN (klasse_private.institutional_membership_context(p_school,true,NULL)->>'global_actor') = 'false'
 THEN klasse_private.institutional_membership_authority(p_school) ELSE NULL END
$function$;

-- klasse_private.has_academic_capability: 1b3763681564997cec14e4174a27ef9b
CREATE OR REPLACE FUNCTION klasse_private.has_academic_capability(p_school uuid, p_cap text)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 SELECT coalesce(p_school=public.current_tenant_escola_id()
   AND p_cap IN ('dashboard.read','academic.summary','curriculum.read','curriculum.manage','classes.read','classes.create','classes.edit','teachers.read','teachers.assign','teachers.replace','teachers.remove','teachers.workload.manage','teachers.regime.manage','schedules.read','schedules.publish_initial','schedules.sync_assignments','schedules.manage','grades.read','grades.reopen','grades.write','exams.read','exams.review','exams.approve','exams.author','exams.distribute','exams.print','students.read','attendance.read','lessons.review','academic.close','reports.academic','calendar.read','calendar.manage','academic.settings.manage','documents.academic.read','documents.academic.issue')
   AND a->>'user_id'=auth.uid()::text AND a->>'school_id'=p_school::text
   AND a->>'membership_role'='diretor_pedagogico' AND a->'capabilities' ? p_cap,false)
 FROM (SELECT public.klasse_institutional_membership_authority(p_school) a) q
$function$;

-- cc_security.allowed_turma: 0f9433323d3a3f9ec08148881162dc86
CREATE OR REPLACE FUNCTION cc_security.allowed_turma(p_escola_id uuid, p_turma_id uuid, p_ano_letivo integer)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  IF auth.uid() IS NULL THEN RETURN false; END IF;
  IF NOT cc_security.is_enforced(p_escola_id) THEN RETURN true; END IF;
  IF cc_security.is_school_admin(p_escola_id) THEN RETURN true; END IF;
  IF p_turma_id IS NULL OR p_ano_letivo IS NULL THEN RETURN false; END IF;
  RETURN EXISTS (
    SELECT 1 FROM public.escola_turma_polos tp
    JOIN public.escola_user_polos up
      ON up.escola_id=tp.escola_id AND up.polo_id=tp.polo_id
    JOIN public.escola_polos p
      ON p.escola_id=tp.escola_id AND p.id=tp.polo_id
    JOIN public.escola_users eu
      ON eu.escola_id=up.escola_id AND eu.user_id=up.user_id
    WHERE tp.escola_id=p_escola_id AND tp.turma_id=p_turma_id
      AND tp.ano_letivo=p_ano_letivo
      AND up.user_id=auth.uid() AND p.ativo IS TRUE
  );
END;
$function$;

-- cc_security.allowed_aluno: d97b77d3d9d298fbbaa33f5bf4ca5f39
CREATE OR REPLACE FUNCTION cc_security.allowed_aluno(p_escola_id uuid, p_aluno_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE v_polo uuid;
BEGIN
  IF auth.uid() IS NULL THEN RETURN false; END IF;
  IF NOT cc_security.is_enforced(p_escola_id) THEN RETURN true; END IF;
  IF cc_security.is_school_admin(p_escola_id) THEN RETURN true; END IF;
  SELECT CASE
    WHEN count(*)>0 AND count(*)=count(tp.polo_id)
       AND count(DISTINCT tp.polo_id)=1
    THEN min(tp.polo_id::text)::uuid
    ELSE NULL::uuid END INTO v_polo
  FROM public.matriculas m
  LEFT JOIN public.escola_turma_polos tp
    ON tp.escola_id=m.escola_id AND tp.turma_id=m.turma_id
      AND tp.ano_letivo=m.ano_letivo
  WHERE m.escola_id=p_escola_id AND m.aluno_id=p_aluno_id
    AND m.ativo IS TRUE AND m.status='ativo';
  IF v_polo IS NULL THEN RETURN false; END IF;
  RETURN EXISTS (
    SELECT 1 FROM public.escola_user_polos up
    JOIN public.escola_polos p
      ON p.escola_id=up.escola_id AND p.id=up.polo_id
    WHERE up.escola_id=p_escola_id AND up.user_id=auth.uid()
      AND up.polo_id=v_polo AND p.ativo IS TRUE
  );
END;
$function$;
