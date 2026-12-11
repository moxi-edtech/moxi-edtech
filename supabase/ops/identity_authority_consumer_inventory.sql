-- KLASSE ID: read-only authority consumer inventory (first-pass triage).
-- Run as an authorised operator in homologation; this is NOT a migration.
-- Only catalog metadata is returned; no user rows, credentials or definitions.
-- Flags are independent and may overlap. A helper reference is NOT proof of
-- coverage, a direct reference is NOT proof of bypass. Dynamic SQL, indirect
-- dependencies, other schemas and app/Worker consumers require separate review.
-- Realtime publication membership does not establish authorization.
WITH definitions AS (
  SELECT 'policy'::text AS kind, schemaname AS schema_name,
         tablename || '.' || policyname AS object_name,
         concat_ws(' ', qual, with_check) AS definition
  FROM pg_policies WHERE schemaname IN ('public','storage')
  UNION ALL
  SELECT 'routine', n.nspname, p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')',
         CASE WHEN p.prokind IN ('f','p') THEN pg_get_functiondef(p.oid) END
  FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname IN ('public','internal','storage') AND p.prokind IN ('f','p')
  UNION ALL
  SELECT 'view', n.nspname, c.relname, pg_get_viewdef(c.oid, true)
  FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname IN ('public','internal','storage') AND c.relkind IN ('v','m')
), flags AS (
  SELECT kind, schema_name, object_name,
         definition ~* '\m(user_has_role_in_school|has_access_to_escola_fast)\M' AS fenced_helper,
         definition ~* '\m(escola_users|escola_usuarios|escola_administradores|school_staff_suspensions)\M' AS direct_membership,
         definition ~* '\m(profiles|auth\.jwt|raw_app_meta_data|raw_user_meta_data|app_metadata|user_metadata)\M' AS profile_or_claim,
         definition ~* '\m(klasse_institutional_membership_authority|klasse_identity_lifecycle)\M' AS institutional
  FROM definitions
), inventory AS (
  SELECT kind,schema_name,object_name,fenced_helper,direct_membership,profile_or_claim,institutional
  FROM flags WHERE fenced_helper OR direct_membership OR profile_or_claim OR institutional
  UNION ALL
  SELECT 'publication', schemaname, pubname || ':' || tablename, false,false,false,false
  FROM pg_publication_tables WHERE pubname='supabase_realtime'
)
SELECT * FROM inventory ORDER BY kind,schema_name,object_name;
