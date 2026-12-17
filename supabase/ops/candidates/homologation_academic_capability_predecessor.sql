-- Homologation-only catalog repair: exact existing production contract.
-- Never replay the historical candidates or activate grades.write here.
DO $preflight$
BEGIN
 IF current_user <> 'postgres' OR to_regprocedure('klasse_private.has_academic_capability(uuid,text)') IS NOT NULL THEN RAISE EXCEPTION 'ACADEMIC_CAPABILITY_REPAIR_BASELINE_CHANGED'; END IF;
 IF (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.klasse_institutional_membership_authority(uuid)')) IS DISTINCT FROM '3f7e45916ec58f293d034aa7a5909376'
 OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('klasse_private.institutional_membership_authority(uuid)')) IS DISTINCT FROM '78afd245f4472f32147d59532f51ee4d'
 OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.current_tenant_escola_id()')) IS DISTINCT FROM '40665cdf393711476bd8d8f58da930f9'
 OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.klasse_auth_session_live()')) IS DISTINCT FROM 'a5edd921bed4b13d6f2ca15b814c79b3'
 OR NOT has_schema_privilege('authenticated','klasse_private','USAGE')
 OR has_schema_privilege('anon','klasse_private','USAGE')
 THEN RAISE EXCEPTION 'ACADEMIC_CAPABILITY_DEPENDENCY_CHANGED'; END IF;
END $preflight$;
CREATE FUNCTION klasse_private.has_academic_capability(p_school uuid, p_cap text)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 SELECT coalesce(p_school=public.current_tenant_escola_id()
   AND p_cap IN ('dashboard.read','academic.summary','curriculum.read','curriculum.manage','classes.read','classes.create','classes.edit','teachers.read','teachers.assign','teachers.replace','teachers.remove','teachers.workload.manage','teachers.regime.manage','schedules.read','schedules.publish_initial','schedules.sync_assignments','schedules.manage','grades.read','grades.reopen','exams.read','exams.review','exams.approve','exams.author','exams.distribute','exams.print','students.read','attendance.read','lessons.review','academic.close','reports.academic','calendar.read','calendar.manage','academic.settings.manage','documents.academic.read','documents.academic.issue')
   AND a->>'user_id'=auth.uid()::text AND a->>'school_id'=p_school::text
   AND a->>'membership_role'='diretor_pedagogico' AND a->'capabilities' ? p_cap,false)
 FROM (SELECT public.klasse_institutional_membership_authority(p_school) a) q
$function$;
REVOKE ALL ON FUNCTION klasse_private.has_academic_capability(uuid,text) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION klasse_private.has_academic_capability(uuid,text) TO authenticated;
DO $verify$
DECLARE f oid:=to_regprocedure('klasse_private.has_academic_capability(uuid,text)');
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=f AND md5(btrim(prosrc))='988d373ea28ca0297e46c228fee83277' AND pg_get_userbyid(proowner)='postgres' AND NOT prosecdef AND provolatile='s' AND proacl::text='{postgres=X/postgres,authenticated=X/postgres}')
 OR NOT has_function_privilege('authenticated',f,'EXECUTE') OR has_function_privilege('anon',f,'EXECUTE') OR has_function_privilege('service_role',f,'EXECUTE')
 THEN RAISE EXCEPTION 'ACADEMIC_CAPABILITY_REPAIR_VERIFICATION_FAILED'; END IF;
END $verify$;
