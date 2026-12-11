-- Forward-only candidate after pedagogical_dashboard_authority.sql.
-- Reconcile only the existing authenticated metadata editor. No new grant,
-- no replay of any installed candidate, no changes to curriculum publication.
-- NOT release-authorized: full hosted JWT acceptance remains required.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL search_path=pg_catalog,public;
DO $preflight$
BEGIN
 IF NOT EXISTS (
  SELECT 1 FROM pg_policy p WHERE p.polrelid='public.turmas'::regclass
   AND p.polname='curriculum_director_no_structure_update' AND NOT p.polpermissive
   AND p.polcmd='w' AND cardinality(p.polroles)=2
   AND p.polroles @> ARRAY['authenticated'::regrole::oid,'klasse_curriculum_writer'::regrole::oid]
   AND pg_get_expr(p.polqual,p.polrelid)='true'
   AND pg_get_expr(p.polwithcheck,p.polrelid)='(NOT curriculo_actor_is_director_v1(escola_id))'
 ) OR EXISTS (
  SELECT 1 FROM pg_policy WHERE polrelid='public.turmas'::regclass
   AND polname='curriculum_writer_no_structure_update'
 ) OR NOT EXISTS (
  SELECT 1 FROM pg_class WHERE oid='public.turmas'::regclass AND relrowsecurity
 ) OR NOT EXISTS (
  SELECT 1 FROM pg_trigger WHERE tgrelid='public.turmas'::regclass
   AND tgname='trg_zy_pedagogical_class_metadata' AND tgenabled IN ('O','A')
   AND tgfoid=to_regprocedure('klasse_private.guard_pedagogical_class_metadata()')
   AND tgtype=19 AND tgqual IS NULL AND NOT tgisinternal
 ) OR NOT EXISTS (
  SELECT 1 FROM pg_proc WHERE oid=to_regprocedure('klasse_private.guard_pedagogical_class_metadata()')
   AND NOT prosecdef AND proconfig=ARRAY['search_path=""']
   AND md5(btrim(prosrc))='124be07e7056ce1ee183f6f1f8300cc2'
 ) OR NOT EXISTS (
  SELECT 1 FROM pg_proc WHERE oid=to_regprocedure('klasse_private.pedagogical_class_edit_allowed(uuid,uuid,uuid)')
   AND prosecdef AND proconfig=ARRAY['search_path=""']
   AND md5(btrim(prosrc))='c906c9e7cd14ef58854baf7488a7a11b'
 ) OR NOT EXISTS (
  SELECT 1 FROM pg_policy WHERE polrelid='public.turmas'::regclass
   AND polname='pedagogical_class_edit' AND polpermissive AND polcmd='w'
   AND polroles=ARRAY['authenticated'::regrole::oid]
 ) OR NOT EXISTS (
  SELECT 1 FROM pg_policy WHERE polrelid='public.turmas'::regclass
   AND polname='pedagogical_class_update_fence' AND NOT polpermissive AND polcmd='w'
   AND polroles=ARRAY['authenticated'::regrole::oid]
 ) OR pg_has_role('authenticated','klasse_curriculum_writer','MEMBER')
   OR pg_has_role('klasse_curriculum_writer','authenticated','MEMBER')
   OR NOT has_function_privilege('authenticated','klasse_private.pedagogical_class_edit_allowed(uuid,uuid,uuid)','EXECUTE')
 THEN RAISE EXCEPTION 'PEDAGOGICAL_METADATA_RLS_BASELINE_CHANGED'; END IF;
END $preflight$;

-- Keep the restricted curriculum writer's exact original boundary, without
-- requiring EXECUTE on the authenticated-only helper. Both policies remain
-- restrictive; the existing metadata trigger enforces the column allowlist.
ALTER POLICY curriculum_director_no_structure_update ON public.turmas
 TO authenticated
 WITH CHECK(NOT public.curriculo_actor_is_director_v1(escola_id)
   OR (current_user='authenticated'
       AND klasse_private.pedagogical_class_edit_allowed(escola_id,id,ano_letivo_id)));
CREATE POLICY curriculum_writer_no_structure_update ON public.turmas
 AS RESTRICTIVE FOR UPDATE TO klasse_curriculum_writer
 USING(true) WITH CHECK(NOT public.curriculo_actor_is_director_v1(escola_id));
COMMIT;
