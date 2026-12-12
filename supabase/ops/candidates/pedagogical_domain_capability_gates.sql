-- PROPOSED ONLY: next authority increment; no enabling gates or membership changes.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $preflight$
BEGIN
 IF (SELECT md5(btrim(prosrc)) FROM pg_proc
     WHERE oid=to_regprocedure('klasse_private.institutional_membership_authority(uuid)'))
     IS DISTINCT FROM '0d02524144fef548de6987d36c6181c8'
 OR has_table_privilege('authenticated','klasse_presence_private.institutional_staff_rollout','INSERT,UPDATE,DELETE')
 OR (SELECT count(*) FROM pg_policies WHERE schemaname='public'
     AND tablename IN ('planos_aula','configuracoes_escola','configuracoes_pedagogicas','pautas_lote_jobs','pautas_lote_itens')
     AND policyname IN ('pedagogical_direct_insert_fence','pedagogical_direct_update_fence','pedagogical_direct_delete_fence')
     AND permissive='RESTRICTIVE' AND roles=ARRAY['authenticated']::name[]) <> 15
 THEN RAISE EXCEPTION 'PEDAGOGICAL_DOMAIN_AUTHORITY_BASELINE_CHANGED'; END IF;
END $preflight$;
ALTER TABLE klasse_presence_private.institutional_staff_rollout
 ADD COLUMN pedagogical_students_enabled boolean NOT NULL DEFAULT false,
 ADD COLUMN pedagogical_attendance_enabled boolean NOT NULL DEFAULT false,
 ADD COLUMN pedagogical_lessons_enabled boolean NOT NULL DEFAULT false,
 ADD COLUMN pedagogical_academic_close_enabled boolean NOT NULL DEFAULT false,
 ADD COLUMN pedagogical_reports_enabled boolean NOT NULL DEFAULT false,
 ADD COLUMN pedagogical_calendar_read_enabled boolean NOT NULL DEFAULT false,
 ADD COLUMN pedagogical_calendar_manage_enabled boolean NOT NULL DEFAULT false,
 ADD COLUMN pedagogical_preferences_enabled boolean NOT NULL DEFAULT false,
 ADD COLUMN pedagogical_teacher_workload_enabled boolean NOT NULL DEFAULT false,
 ADD COLUMN pedagogical_teacher_regimes_enabled boolean NOT NULL DEFAULT false,
 ADD COLUMN pedagogical_academic_documents_enabled boolean NOT NULL DEFAULT false,
 ADD COLUMN pedagogical_exam_authoring_enabled boolean NOT NULL DEFAULT false,
 ADD CONSTRAINT pedagogical_domain_gates_require_assignments CHECK (
   NOT (pedagogical_students_enabled OR pedagogical_attendance_enabled OR pedagogical_lessons_enabled OR pedagogical_academic_close_enabled OR pedagogical_reports_enabled OR pedagogical_calendar_read_enabled OR pedagogical_calendar_manage_enabled OR pedagogical_preferences_enabled OR pedagogical_teacher_workload_enabled OR pedagogical_teacher_regimes_enabled OR pedagogical_academic_documents_enabled OR pedagogical_exam_authoring_enabled) OR pedagogical_assignments_enabled),
 ADD CONSTRAINT pedagogical_calendar_manage_requires_read CHECK (
   NOT pedagogical_calendar_manage_enabled OR pedagogical_calendar_read_enabled),
 ADD CONSTRAINT pedagogical_close_requires_evidence_reads CHECK (
   NOT pedagogical_academic_close_enabled OR (pedagogical_grades_enabled AND pedagogical_attendance_enabled)),
 ADD CONSTRAINT pedagogical_authoring_requires_exams CHECK (
   NOT pedagogical_exam_authoring_enabled OR pedagogical_exams_enabled);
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
 RETURN jsonb_build_object('user_id',v_uid,'school_id',p_school,'membership_role',v_role,
   'portal',v_portal,'capabilities',to_jsonb(v_caps),'approved_route_templates','[]'::jsonb);
END $function$;
-- CREATE OR REPLACE preserves the existing owner/ACL.
-- No policy, table grant, gate row, role alias, or business data is changed.
NOTIFY pgrst,'reload schema';
COMMIT;
