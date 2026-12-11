-- Forward-only dashboard projection following editor authority.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $preflight$ BEGIN
 IF (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('klasse_private.institutional_membership_authority(uuid)')) IS DISTINCT FROM '0eb47c340c979d520eada6a885800be8'
 THEN RAISE EXCEPTION 'PEDAGOGICAL_DASHBOARD_BASELINE_CHANGED'; END IF;
END $preflight$;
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
 ELSE RETURN NULL;
 END CASE;
 RETURN jsonb_build_object('user_id',v_uid,'school_id',p_school,'membership_role',v_role,
   'portal',v_portal,'capabilities',to_jsonb(v_caps),'approved_route_templates','[]'::jsonb);
END $$;

-- Exact-role academic projection only. Avoid legacy dashboard aggregate (its
-- teacher count is school-wide) and finance-bearing dashboard_core entirely.
CREATE FUNCTION public.pedagogical_dashboard_v1(p_school uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $dashboard$
DECLARE a jsonb; y uuid; yr integer; v_result jsonb;
BEGIN
 a:=public.klasse_institutional_membership_authority(p_school);
 IF p_school IS NULL OR p_school IS DISTINCT FROM public.current_tenant_escola_id()
 OR NOT coalesce(a->>'membership_role'='diretor_pedagogico' AND (a->'capabilities' ? 'academic.summary'),false)
 THEN RAISE EXCEPTION 'PEDAGOGICAL_DASHBOARD_FORBIDDEN' USING ERRCODE='42501'; END IF;
 SELECT id,ano INTO y,yr FROM public.anos_letivos WHERE escola_id=p_school AND ativo AND arquivado_em IS NULL
 ORDER BY data_inicio DESC NULLS LAST,ano DESC,id LIMIT 1;
 IF y IS NULL THEN RETURN jsonb_build_object('year',NULL,'counts',NULL); END IF;
 WITH scoped_classes AS MATERIALIZED (
   SELECT t.id,t.status_validacao FROM public.turmas t
   WHERE t.escola_id=p_school AND t.session_id=y AND t.ano_letivo_id=y AND t.ano_letivo=yr
    AND cc_security.allowed_turma(p_school,t.id,yr)
 ), scoped_enrolments AS MATERIALIZED (
   SELECT m.id,m.aluno_id,m.status FROM public.matriculas m JOIN scoped_classes t ON t.id=m.turma_id
   WHERE m.escola_id=p_school AND m.session_id=y AND m.ano_letivo=yr
 )
 SELECT jsonb_build_object('year',yr,'counts',jsonb_build_object(
   'turmas',(SELECT count(*) FROM scoped_classes WHERE status_validacao='ativo'),
   'alunos',(SELECT count(DISTINCT aluno_id) FROM scoped_enrolments WHERE status IN ('ativa','ativo','active')),
   'professores',(SELECT count(DISTINCT pr.profile_id) FROM scoped_classes t
     JOIN public.turma_disciplinas td ON td.escola_id=p_school AND td.turma_id=t.id
     JOIN public.professores pr ON pr.escola_id=p_school AND pr.id=td.professor_id
     JOIN public.profiles p ON p.user_id=pr.profile_id AND p.deleted_at IS NULL
     JOIN public.escola_users eu ON eu.escola_id=p_school AND eu.user_id=pr.profile_id AND eu.tenant_type='k12' AND eu.papel='professor'
     WHERE t.status_validacao='ativo' AND NOT EXISTS(SELECT 1 FROM klasse_presence_private.school_staff_suspensions s WHERE s.school_id=p_school AND s.user_id=pr.profile_id)),
   'avaliacoes',CASE WHEN a->'capabilities' ? 'grades.read' THEN
     (SELECT count(*) FROM public.notas n JOIN scoped_enrolments m ON m.id=n.matricula_id WHERE n.escola_id=p_school) ELSE NULL END
 )) INTO v_result;
 RETURN v_result;
END $dashboard$;
REVOKE ALL ON FUNCTION public.pedagogical_dashboard_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.pedagogical_dashboard_v1(uuid) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
