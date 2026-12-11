-- Forward-only: default availability for active K12 schools, no role conversion.
-- Existing explicit opt-outs are preserved; no access to private rollout table is granted.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL search_path=pg_catalog,public;
DO $preflight$
BEGIN
 IF current_user <> 'postgres'
 OR to_regclass('klasse_presence_private.institutional_staff_rollout') IS NULL
 OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('klasse_presence_private.institutional_membership_authority(uuid)')) IS DISTINCT FROM '0d02524144fef548de6987d36c6181c8'
 OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('klasse_presence_private.require_institutional_staff_rollout_v1(uuid,text)')) IS DISTINCT FROM '43ee65529a032c04df40164cab0e6c2d'
 OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('klasse_presence_private.school_staff_authorized_v1(uuid,uuid,text,text)')) IS DISTINCT FROM 'd00ae4f5bd26f22dc3aa64b8936866cf'
 OR to_regprocedure('public.institutional_staff_provision_available_v1(uuid)') IS NOT NULL
 OR to_regprocedure('klasse_presence_private.seed_institutional_staff_rollout_v1()') IS NOT NULL
 OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid='klasse_presence_private.institutional_staff_rollout'::regclass)
 THEN RAISE EXCEPTION 'INSTITUTIONAL_GLOBAL_ROLLOUT_BASELINE_DRIFT'; END IF;
END $preflight$;
CREATE FUNCTION klasse_presence_private.seed_institutional_staff_rollout_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NEW.tenant_type='k12' AND NEW.status='ativa' THEN
  INSERT INTO klasse_presence_private.institutional_staff_rollout(
   school_id,enabled,pedagogical_exams_enabled,pedagogical_grades_enabled,pedagogical_reopening_enabled,
   pedagogical_assignments_enabled,pedagogical_timetables_enabled,pedagogical_assignment_changes_enabled,
   pedagogical_timetable_sync_enabled,pedagogical_classes_enabled,pedagogical_timetable_editor_enabled)
  VALUES(NEW.id,true,true,true,true,true,true,true,true,true,true)
  ON CONFLICT(school_id) DO NOTHING;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION klasse_presence_private.seed_institutional_staff_rollout_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER trg_seed_institutional_staff_rollout_v1
 AFTER INSERT OR UPDATE OF status,tenant_type ON public.escolas
 FOR EACH ROW EXECUTE FUNCTION klasse_presence_private.seed_institutional_staff_rollout_v1();
INSERT INTO klasse_presence_private.institutional_staff_rollout(
 school_id,enabled,pedagogical_exams_enabled,pedagogical_grades_enabled,pedagogical_reopening_enabled,
 pedagogical_assignments_enabled,pedagogical_timetables_enabled,pedagogical_assignment_changes_enabled,
 pedagogical_timetable_sync_enabled,pedagogical_classes_enabled,pedagogical_timetable_editor_enabled)
SELECT id,true,true,true,true,true,true,true,true,true,true FROM public.escolas
WHERE tenant_type='k12' AND status='ativa'
ON CONFLICT(school_id) DO NOTHING;
-- Read-only preflight, using the session identity, never a caller-supplied actor.
-- The canonical transactional writer rechecks the gate at commit.
CREATE FUNCTION public.institutional_staff_provision_available_v1(p_school uuid)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=auth.uid(); rotation jsonb;
BEGIN
 IF actor IS NULL OR p_school IS NULL OR NOT coalesce(public.klasse_auth_session_live(),false) THEN RETURN false; END IF;
 rotation:=public.klasse_password_rotation_status();
 IF (rotation->>'required') IS DISTINCT FROM 'false' OR (rotation->>'session_stale') IS DISTINCT FROM 'false' THEN RETURN false; END IF;
 RETURN EXISTS (
  SELECT 1 FROM public.escolas e JOIN klasse_presence_private.institutional_staff_rollout g ON g.school_id=e.id AND g.enabled
  JOIN public.profiles p ON p.user_id=actor AND p.deleted_at IS NULL
  WHERE e.id=p_school AND e.tenant_type='k12' AND e.status='ativa'
   AND (p.role::text IN ('super_admin','global_admin') OR EXISTS (
    SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=e.id AND eu.user_id=actor AND eu.tenant_type='k12'
     AND eu.papel IN ('admin','admin_escola','staff_admin')
     AND NOT EXISTS(SELECT 1 FROM klasse_presence_private.school_staff_suspensions s WHERE s.school_id=e.id AND s.user_id=actor)
   ))
 );
END $$;
REVOKE ALL ON FUNCTION public.institutional_staff_provision_available_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.institutional_staff_provision_available_v1(uuid) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
