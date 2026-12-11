-- Candidate only: separate forward-only fix. Do not modify the installed or
-- SHA256-approved operational_school_settings migration.
-- Supabase owns auth; postgres has USAGE but not USAGE WITH GRANT OPTION.
-- Reuse the already-authorized live-session helper rather than broaden grants.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $patch$
DECLARE
  v_oid oid:='public.klasse_sugerir_irmaos_v1(uuid,uuid)'::regprocedure;
  v_definition text;
  v_body text;
  v_old constant text:='IF auth.uid() IS NULL OR NOT coalesce(public.user_has_role_in_school(p_escola_id,';
  v_new constant text:='IF public.klasse_auth_session_live() IS DISTINCT FROM true
 OR p_escola_id IS DISTINCT FROM public.current_tenant_escola_id()
 OR NOT coalesce(public.user_has_role_in_school(p_escola_id,';
BEGIN
  SELECT pg_get_functiondef(p.oid),p.prosrc INTO STRICT v_definition,v_body
  FROM pg_proc p
  WHERE p.oid=v_oid AND p.prosecdef AND p.proowner=(SELECT oid FROM pg_roles WHERE rolname='klasse_family_lookup_executor')
    AND p.proconfig=ARRAY['search_path=""'];
  IF md5(v_body)<>'2eb1f7951f09917c401c61d013e39828'
    OR (length(v_definition)-length(replace(v_definition,v_old,'')))/length(v_old)<>1
  THEN RAISE EXCEPTION 'FAMILY_LOOKUP_BASELINE_DRIFT'; END IF;
  IF NOT has_function_privilege('klasse_family_lookup_executor','public.klasse_auth_session_live()','EXECUTE')
    OR NOT has_function_privilege('klasse_family_lookup_executor','public.current_tenant_escola_id()','EXECUTE')
    OR NOT has_function_privilege('klasse_family_lookup_executor','public.user_has_role_in_school(uuid,text[])','EXECUTE')
  THEN RAISE EXCEPTION 'FAMILY_LOOKUP_HELPER_PERMISSION_DRIFT'; END IF;
  EXECUTE replace(v_definition,v_old,v_new);
  IF NOT EXISTS(SELECT 1 FROM pg_proc p WHERE p.oid=v_oid AND p.prosecdef
    AND p.proowner=(SELECT oid FROM pg_roles WHERE rolname='klasse_family_lookup_executor')
    AND p.proconfig=ARRAY['search_path=""'])
    OR EXISTS(SELECT 1 FROM pg_roles WHERE rolname='klasse_family_lookup_executor' AND (rolcanlogin OR rolbypassrls OR rolsuper OR rolcreaterole OR rolcreatedb))
    OR has_table_privilege('klasse_family_lookup_executor','auth.users','SELECT')
    OR has_table_privilege('klasse_family_lookup_executor','auth.sessions','SELECT')
    OR has_function_privilege('anon',v_oid,'EXECUTE')
    OR NOT has_function_privilege('authenticated',v_oid,'EXECUTE')
    OR pg_has_role('authenticated','klasse_family_lookup_executor','MEMBER')
    OR has_column_privilege('authenticated','public.alunos','family_pai_key','SELECT')
  THEN RAISE EXCEPTION 'FAMILY_LOOKUP_AUTHORITY_DRIFT'; END IF;
END $patch$;
COMMIT;
