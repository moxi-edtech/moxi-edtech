-- Proposed full institutional profile. Apply only with the complete academic release.
-- No administrative role alias; the live membership/session checks remain canonical.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $preflight$ BEGIN
 IF (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('klasse_private.institutional_membership_authority(uuid)'))
     IS DISTINCT FROM '78afd245f4472f32147d59532f51ee4d'
 OR to_regprocedure('klasse_private.has_academic_capability(uuid,text)') IS NULL
 OR to_regprocedure('klasse_private.pedagogical_closure_scope(uuid,uuid,uuid[],uuid[])') IS NULL
 OR to_regprocedure('klasse_private.guard_pedagogical_closure_queue_write()') IS NULL
 OR to_regprocedure('klasse_private.guard_trusted_closure_metadata()') IS NULL
 OR to_regprocedure('public.klasse_pedagogical_closure_reserve_v1(uuid,uuid,text,uuid,uuid[],text)') IS NULL
 OR to_regprocedure('public.klasse_pedagogical_closure_retry_v1(uuid,uuid)') IS NULL
 OR to_regprocedure('public.klasse_pedagogical_closure_verify_v1(uuid,uuid)') IS NULL
 OR to_regprocedure('public.klasse_trusted_closure_claim_v1(uuid,uuid,uuid)') IS NULL
 OR to_regprocedure('public.klasse_trusted_closure_queue_write_v1(uuid,uuid,uuid,text,jsonb)') IS NULL
 OR (SELECT count(*) FROM pg_policies WHERE schemaname='public' AND roles=ARRAY['authenticated']::name[]
   AND permissive='RESTRICTIVE' AND cmd='SELECT'
   AND policyname IN ('pedagogical_closure_jobs_read_scope','pedagogical_closure_steps_read_scope'))<>2
 OR EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND policyname IN
   ('pedagogical_closure_jobs_insert','pedagogical_closure_jobs_update','pedagogical_closure_steps_insert'))
 OR to_regprocedure('public.klasse_pedagogical_document_job_v1(uuid,uuid,text,uuid,uuid[])') IS NULL
 THEN RAISE EXCEPTION 'PEDAGOGICAL_FULL_PROFILE_BASELINE_CHANGED'; END IF;
 IF NOT klasse_private.pedagogical_read_boundary_ready() THEN
  RAISE EXCEPTION 'PEDAGOGICAL_PRIVATE_BOUNDARY_NOT_READY'; END IF;
 -- Release stop: the trusted queue passed disposable PG17; the approved
 -- read-policy cutover, real annual business chain and JWT HTTP remain unverified.
 RAISE EXCEPTION 'PEDAGOGICAL_CLOSURE_QUEUE_HOSTED_HOMOLOGATION_REQUIRED';
END $preflight$;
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
   -- Institutional role: one complete academic capability bundle.
   -- Domain gates were migration controls, not permanent role limitations.
   v_portal := 'operacoes'; v_caps := ARRAY['dashboard.read','academic.summary','curriculum.read','curriculum.manage','classes.read','classes.create','classes.edit','teachers.read','teachers.assign','teachers.replace','teachers.remove','teachers.workload.manage','teachers.regime.manage','schedules.read','schedules.publish_initial','schedules.sync_assignments','schedules.manage','grades.read','grades.reopen','exams.read','exams.review','exams.approve','exams.author','exams.distribute','exams.print','students.read','attendance.read','lessons.review','academic.close','reports.academic','calendar.read','calendar.manage','academic.settings.manage','documents.academic.read','documents.academic.issue'];
 ELSE RETURN NULL;
 END CASE;
 RETURN jsonb_build_object('user_id',v_uid,'school_id',p_school,'membership_role',v_role,
   'portal',v_portal,'capabilities',to_jsonb(v_caps),'approved_route_templates','[]'::jsonb);
END $function$;

NOTIFY pgrst,'reload schema';
COMMIT;
