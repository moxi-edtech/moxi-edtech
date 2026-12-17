-- This marker MUST be installed last, within the same transaction as all three candidates.
-- The RPC exposes no tenant data and grants no write capability.
DO $release$ BEGIN
  IF NOT has_function_privilege('authenticated','public.curriculo_publication_impact_v1(uuid,uuid,uuid,integer,uuid)','EXECUTE')
    OR NOT has_function_privilege('authenticated','public.curriculo_publish_reviewed_v1(uuid,uuid,uuid,integer,uuid,text)','EXECUTE')
    OR has_function_privilege('authenticated','public.curriculo_publish_atomic_v2(uuid,uuid,uuid,integer,boolean,uuid)','EXECUTE')
    OR to_regprocedure('internal.apply_school_tuition_due_policy_v1(uuid,uuid,integer,integer,integer,jsonb,uuid)') IS NULL
    OR NOT has_function_privilege('service_role','public.klasse_onboarding_finalize_v1(uuid,integer,uuid,uuid,uuid,text,text,jsonb,jsonb,jsonb)','EXECUTE')
    OR has_function_privilege('authenticated','public.klasse_onboarding_finalize_v1(uuid,integer,uuid,uuid,uuid,text,text,jsonb,jsonb,jsonb)','EXECUTE')
    OR has_function_privilege('authenticated','public.auto_assign_school_teachers_by_specialty(uuid)','EXECUTE')
    OR has_function_privilege('anon','public.auto_assign_school_teachers_by_specialty(uuid)','EXECUTE')
    OR has_function_privilege('service_role','public.auto_assign_school_teachers_by_specialty(uuid)','EXECUTE')
  THEN RAISE EXCEPTION 'ACADEMIC_FINANCE_RELEASE_CONTRACT_INVALID'; END IF;
END $release$;
CREATE FUNCTION public.klasse_academic_finance_release_v1()
RETURNS text LANGUAGE sql STABLE SECURITY INVOKER SET search_path=''
AS $ready$ SELECT 'assist-academic-finance-v1'::text $ready$;
REVOKE ALL ON FUNCTION public.klasse_academic_finance_release_v1() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_academic_finance_release_v1() TO authenticated,service_role;
NOTIFY pgrst,'reload schema';
