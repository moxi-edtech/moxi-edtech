-- Forward-only ACL repair for the existing curriculum writer.
-- No role inheritance, table grants, policy changes, new functions or data writes.
-- Promotion requires independent hosted authentication evidence; do not replay history.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $preflight$
BEGIN
 IF NOT EXISTS (
   SELECT 1 FROM pg_roles WHERE rolname='klasse_curriculum_writer'
   AND NOT (rolcanlogin OR rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication)
 ) OR pg_has_role('authenticated','klasse_curriculum_writer','MEMBER')
   OR pg_has_role('anon','klasse_curriculum_writer','MEMBER')
   OR pg_has_role('service_role','klasse_curriculum_writer','MEMBER')
   OR has_schema_privilege('klasse_curriculum_writer','public','CREATE')
   OR NOT has_schema_privilege('klasse_curriculum_writer','klasse_private','USAGE')
 THEN RAISE EXCEPTION 'PEDAGOGICAL_AUTHORITY_WRITER_BOUNDARY_DRIFT'; END IF;
 IF NOT EXISTS (
   SELECT 1 FROM pg_proc WHERE oid=to_regprocedure('klasse_private.institutional_membership_context(uuid,boolean,text[])')
   AND prosecdef AND proowner='postgres'::regrole
   AND proconfig @> ARRAY['search_path=""']::text[]
   AND md5(btrim(prosrc))='0253a1013dde4fd142a9babbe6e91fd6'
 ) OR NOT EXISTS (
   SELECT 1 FROM pg_proc WHERE oid=to_regprocedure('public.klasse_institutional_membership_authority(uuid)')
   AND NOT prosecdef AND md5(btrim(prosrc))='3f7e45916ec58f293d034aa7a5909376'
 ) THEN RAISE EXCEPTION 'PEDAGOGICAL_AUTHORITY_CONTEXT_BASELINE_DRIFT'; END IF;
 IF NOT has_function_privilege('klasse_curriculum_writer','public.klasse_institutional_membership_authority(uuid)','EXECUTE')
 OR NOT has_function_privilege('klasse_curriculum_writer','klasse_private.institutional_membership_authority(uuid)','EXECUTE')
 OR NOT has_function_privilege('authenticated','klasse_private.institutional_membership_context(uuid,boolean,text[])','EXECUTE')
 OR has_function_privilege('anon','klasse_private.institutional_membership_context(uuid,boolean,text[])','EXECUTE')
 OR has_function_privilege('service_role','klasse_private.institutional_membership_context(uuid,boolean,text[])','EXECUTE')
 THEN RAISE EXCEPTION 'PEDAGOGICAL_AUTHORITY_ACL_BASELINE_DRIFT'; END IF;
END $preflight$;
-- The invoker wrapper acquired this additional dependency after the restricted
-- writer had already been granted EXECUTE on the wrapper and private projection.
GRANT EXECUTE ON FUNCTION klasse_private.institutional_membership_context(uuid,boolean,text[]) TO klasse_curriculum_writer;
DO $verify$
BEGIN
 IF NOT has_function_privilege('klasse_curriculum_writer','klasse_private.institutional_membership_context(uuid,boolean,text[])','EXECUTE')
 OR has_function_privilege('klasse_curriculum_writer','klasse_private.institutional_membership_context(uuid,boolean,text[])','EXECUTE WITH GRANT OPTION')
 OR has_function_privilege('anon','klasse_private.institutional_membership_context(uuid,boolean,text[])','EXECUTE')
 OR has_function_privilege('service_role','klasse_private.institutional_membership_context(uuid,boolean,text[])','EXECUTE')
 THEN RAISE EXCEPTION 'PEDAGOGICAL_AUTHORITY_ACL_VERIFICATION_FAILED'; END IF;
END $verify$;
COMMIT;
