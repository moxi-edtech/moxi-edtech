-- Candidate only: install after curriculum_director_rls_v1.sql in disposable PG17.
-- The database role is the execution boundary. No session flag, JWT role alias,
-- service_role, table ownership or BYPASSRLS is used to authorize writes.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL search_path=pg_catalog,public;
DO $preflight$
DECLARE t text; f text;
BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='klasse_curriculum_writer') THEN
  RAISE EXCEPTION 'CURRICULUM_WRITER_ROLE_ALREADY_EXISTS';
 END IF;
 FOREACH t IN ARRAY ARRAY['escola_users','cursos','classes','turmas','anos_letivos','periodos_letivos',
 'modelos_avaliacao','curriculum_preset_subjects','curriculum_presets','school_subjects','disciplinas_catalogo','curso_curriculos','curso_matriz','turma_disciplinas','avaliacoes'] LOOP
  IF NOT EXISTS(SELECT 1 FROM pg_class WHERE oid=to_regclass('public.'||t) AND relrowsecurity)
  THEN RAISE EXCEPTION 'CURRICULUM_WRITER_REQUIRES_RLS: %',t; END IF;
 END LOOP;
 FOREACH f IN ARRAY ARRAY['public.curriculo_self_service_batch_v1(uuid,uuid,jsonb,uuid,jsonb,text)',
 'public.curriculo_prepare_missing_batch_v1(uuid,uuid,jsonb)',
 'public.curriculo_ensure_editable_class(uuid,uuid,uuid,uuid)',
 'public.curriculo_ensure_editable_class(uuid,uuid,uuid,uuid,text)',
 'public.curriculo_publish_atomic_v2(uuid,uuid,uuid,integer,boolean,uuid)',
 'public.curriculo_sync_published_offerings(uuid,uuid,uuid,uuid)',
 'public.curriculo_create_avaliacoes_for_turmas(uuid,uuid,uuid,uuid)'] LOOP
  IF NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=to_regprocedure(f) AND NOT prosecdef)
  THEN RAISE EXCEPTION 'CURRICULUM_WRITER_DEFINITION_DRIFT: %',f; END IF;
 END LOOP;
 IF to_regprocedure('public.klasse_auth_session_live()') IS NULL
 OR to_regprocedure('public.safe_auth_uid()') IS NULL
 OR to_regprocedure('public.curriculo_actor_is_director_v1(uuid)') IS NULL
 THEN RAISE EXCEPTION 'CURRICULUM_WRITER_PREREQUISITES_MISSING'; END IF;
END $preflight$;
CREATE ROLE klasse_curriculum_writer NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
-- The migration principal alone must be able to maintain the function owner.
-- Avoid the Supabase supautils GrantRoleStmt crash on RoleSpec CURRENT_USER
-- (supabase/postgres#2348). The recipient is still the exact migration
-- principal, quoted as an identifier; membership options are unchanged.
DO $grant_migration_principal$
BEGIN
 EXECUTE format('GRANT klasse_curriculum_writer TO %I WITH INHERIT FALSE, SET TRUE',current_user);
 IF NOT EXISTS(SELECT 1 FROM pg_auth_members m
   WHERE m.roleid='klasse_curriculum_writer'::regrole AND m.member=current_user::regrole
     AND m.set_option AND NOT m.inherit_option)
 THEN RAISE EXCEPTION 'CURRICULUM_WRITER_MIGRATION_MEMBERSHIP_INVALID'; END IF;
END $grant_migration_principal$;
GRANT USAGE ON SCHEMA public,internal,cc_security,extensions TO klasse_curriculum_writer;
-- Hosted postgres does not have grant option on schema auth. The existing
-- safe_auth_uid + live-session helpers provide the identity, not a custom GUC.
DO $helpers$
DECLARE f text; p oid;
BEGIN
 IF to_regnamespace('klasse_private') IS NOT NULL THEN
  GRANT USAGE ON SCHEMA klasse_private TO klasse_curriculum_writer;
 END IF;
 FOREACH f IN ARRAY ARRAY[
  'public.safe_auth_uid()','public.current_tenant_escola_id()','public.klasse_auth_session_live()',
  'public.check_super_admin_role()','public.user_has_role_in_school(uuid,text[])',
  'public.curriculo_actor_is_director_v1(uuid)','public.curriculo_self_service_allowed_v1(uuid)',
  'public.klasse_institutional_membership_authority(uuid)','cc_security.is_enforced(uuid)',
  'public.immutable_unaccent(text)','public.sum_component_pesos(jsonb)',
  'internal.curricular_cohort_matrix_ids_v1(uuid,uuid,uuid)',
  'internal.raa_offering_assessment_type_v1(uuid,uuid)',
  'internal.curriculo_publish_single(uuid,uuid,uuid,integer,boolean,uuid)',
  'internal.curriculo_publish_legacy(uuid,uuid,uuid,integer,boolean)'
 ] LOOP
  IF to_regprocedure(f) IS NULL THEN RAISE EXCEPTION 'CURRICULUM_WRITER_HELPER_MISSING: %',f; END IF;
  EXECUTE 'GRANT EXECUTE ON FUNCTION '||f||' TO klasse_curriculum_writer';
 END LOOP;
 -- These helpers exist in the hosted schema; the fixture has doubles for
 -- their consumers. Do not grant any wildcard schema-level EXECUTE.
 FOREACH f IN ARRAY ARRAY['klasse_private.institutional_membership_authority(uuid)',
 'internal.raa_technical_preset_descriptor_v1(text,text,integer)'] LOOP
  IF to_regprocedure(f) IS NOT NULL THEN
   EXECUTE 'GRANT EXECUTE ON FUNCTION '||f||' TO klasse_curriculum_writer';
  END IF;
 END LOOP;
END $helpers$;
GRANT SELECT ON public.escola_users,public.cursos,public.classes,public.turmas,public.anos_letivos,
 public.periodos_letivos,public.modelos_avaliacao,public.curriculum_preset_subjects,public.curriculum_presets,public.school_subjects,public.disciplinas_catalogo,
 public.curso_curriculos,public.curso_matriz,public.turma_disciplinas,public.avaliacoes TO klasse_curriculum_writer;
-- FOR SHARE/UPDATE requires UPDATE on at least one column. A policy with
-- WITH CHECK(false) gives lock visibility, not permission to modify.
GRANT UPDATE(id) ON public.cursos,public.turmas,public.disciplinas_catalogo TO klasse_curriculum_writer;
GRANT INSERT ON public.disciplinas_catalogo,public.curso_curriculos,public.curso_matriz,
 public.turma_disciplinas,public.avaliacoes TO klasse_curriculum_writer;
GRANT UPDATE(status) ON public.curso_curriculos TO klasse_curriculum_writer;
GRANT UPDATE(curso_curriculo_id) ON public.curso_matriz TO klasse_curriculum_writer;
GRANT DELETE ON public.curso_matriz TO klasse_curriculum_writer;
GRANT UPDATE(curso_matriz_id) ON public.turma_disciplinas TO klasse_curriculum_writer;
-- Keep every existing restrictive policy that applied to authenticated on
-- this narrow set of relations, including live sessions, polo and grades.
-- Do not inherit the authenticated role (which would inherit unrelated ACLs).
DO $preserve$
DECLARE r record; deps record; role_list text;
BEGIN
 FOR r IN SELECT p.oid,p.polname,p.polrelid,p.polroles FROM pg_policy p
 WHERE NOT p.polpermissive AND 'authenticated'::regrole::oid=ANY(p.polroles)
 AND p.polrelid IN (SELECT c.oid FROM pg_class c WHERE c.relnamespace='public'::regnamespace
 AND c.relname IN ('escola_users','cursos','classes','turmas','anos_letivos','periodos_letivos','modelos_avaliacao',
 'curriculum_preset_subjects','curriculum_presets','school_subjects','disciplinas_catalogo','curso_curriculos','curso_matriz','turma_disciplinas','avaliacoes'))
 LOOP
  -- Existing policy expressions may reference explicitly ACL-protected
  -- helpers. Grant only the exact function dependencies of those policies.
  FOR deps IN SELECT DISTINCT proc.oid,proc.oid::regprocedure AS signature,n.nspname
   FROM pg_depend d JOIN pg_proc proc ON proc.oid=d.refobjid
   JOIN pg_namespace n ON n.oid=proc.pronamespace
   WHERE d.classid='pg_policy'::regclass AND d.objid=r.oid AND d.refclassid='pg_proc'::regclass
  LOOP
   IF NOT has_function_privilege('klasse_curriculum_writer',deps.oid,'EXECUTE') THEN
    IF deps.nspname NOT IN ('public','internal','cc_security','klasse_private')
      OR NOT has_function_privilege('authenticated',deps.oid,'EXECUTE')
    THEN RAISE EXCEPTION 'CURRICULUM_WRITER_POLICY_HELPER_DRIFT: %',deps.signature; END IF;
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO klasse_curriculum_writer',deps.signature);
   END IF;
  END LOOP;
  SELECT string_agg(CASE WHEN x=0 THEN 'PUBLIC' ELSE quote_ident(pg_get_userbyid(x)) END,', ')
   INTO role_list FROM unnest(r.polroles) AS x;
  IF NOT (0=ANY(r.polroles)) THEN
   EXECUTE format('ALTER POLICY %I ON %s TO %s, klasse_curriculum_writer',r.polname,r.polrelid::regclass,role_list);
  END IF;
 END LOOP;
END $preserve$;
-- Restrictive tenant/session ceiling also applies when a permissive PUBLIC
-- policy exists. Membership lookup is only the caller's own exact row.
DO $reads$
DECLARE t text; predicate text;
BEGIN
 FOREACH t IN ARRAY ARRAY['escola_users','cursos','classes','turmas','anos_letivos','periodos_letivos',
 'modelos_avaliacao','curriculum_preset_subjects','curriculum_presets','school_subjects','disciplinas_catalogo','curso_curriculos','curso_matriz','turma_disciplinas','avaliacoes'] LOOP
  predicate:=CASE WHEN t IN ('curriculum_preset_subjects','curriculum_presets') THEN '(SELECT public.klasse_auth_session_live())'
   WHEN t='escola_users' THEN 'escola_id=(SELECT public.current_tenant_escola_id()) AND user_id=(SELECT public.safe_auth_uid()) AND (SELECT public.klasse_auth_session_live())'
   ELSE 'escola_id=(SELECT public.current_tenant_escola_id()) AND (SELECT public.klasse_auth_session_live())' END;
  EXECUTE format('CREATE POLICY curriculum_writer_scope ON public.%I AS RESTRICTIVE FOR ALL TO klasse_curriculum_writer USING(%s) WITH CHECK(%s)',t,predicate,predicate);
  EXECUTE format('CREATE POLICY curriculum_writer_read ON public.%I FOR SELECT TO klasse_curriculum_writer USING(true)',t);
 END LOOP;
 FOREACH t IN ARRAY ARRAY['cursos','turmas','disciplinas_catalogo'] LOOP
  EXECUTE format('CREATE POLICY curriculum_writer_lock ON public.%I FOR UPDATE TO klasse_curriculum_writer USING(public.curriculo_self_service_allowed_v1(escola_id)) WITH CHECK(false)',t);
 END LOOP;
END $reads$;
CREATE POLICY curriculum_writer_catalogue_insert ON public.disciplinas_catalogo FOR INSERT TO klasse_curriculum_writer
 WITH CHECK(public.curriculo_self_service_allowed_v1(escola_id));
CREATE POLICY curriculum_writer_version_insert ON public.curso_curriculos FOR INSERT TO klasse_curriculum_writer
 WITH CHECK(public.curriculo_self_service_allowed_v1(escola_id) AND status='draft'
 AND created_by=public.safe_auth_uid()
 AND EXISTS(SELECT 1 FROM public.anos_letivos y WHERE y.id=ano_letivo_id AND y.escola_id=curso_curriculos.escola_id AND y.ativo));
CREATE POLICY curriculum_writer_version_update ON public.curso_curriculos FOR UPDATE TO klasse_curriculum_writer
 USING(public.curriculo_self_service_allowed_v1(escola_id))
 WITH CHECK(public.curriculo_self_service_allowed_v1(escola_id) AND status IN ('published','archived')
 AND EXISTS(SELECT 1 FROM public.anos_letivos y WHERE y.id=ano_letivo_id AND y.escola_id=curso_curriculos.escola_id AND y.ativo));
CREATE POLICY curriculum_writer_matrix_insert ON public.curso_matriz FOR INSERT TO klasse_curriculum_writer
 WITH CHECK(public.curriculo_self_service_allowed_v1(escola_id)
 AND EXISTS(SELECT 1 FROM public.curso_curriculos c WHERE c.id=curso_curriculo_id AND c.escola_id=curso_matriz.escola_id AND c.status='draft'));
-- Only the legacy publisher can use the single writable parent column. The
-- existing immutable-matrix trigger protects the OLD parent in production.
CREATE POLICY curriculum_writer_matrix_update ON public.curso_matriz FOR UPDATE TO klasse_curriculum_writer
 USING(public.curriculo_self_service_allowed_v1(escola_id))
 WITH CHECK(public.curriculo_self_service_allowed_v1(escola_id)
 AND NOT public.curriculo_actor_is_director_v1(escola_id)
 AND EXISTS(SELECT 1 FROM public.curso_curriculos c WHERE c.id=curso_curriculo_id AND c.escola_id=curso_matriz.escola_id AND c.status='draft'));
CREATE POLICY curriculum_writer_matrix_delete ON public.curso_matriz FOR DELETE TO klasse_curriculum_writer
 USING(public.curriculo_self_service_allowed_v1(escola_id)
 AND EXISTS(SELECT 1 FROM public.curso_curriculos c WHERE c.id=curso_curriculo_id AND c.escola_id=curso_matriz.escola_id AND c.status='draft'));
CREATE POLICY curriculum_writer_offering_insert ON public.turma_disciplinas FOR INSERT TO klasse_curriculum_writer
 WITH CHECK(public.curriculo_self_service_allowed_v1(escola_id) AND professor_id IS NULL);
CREATE POLICY curriculum_writer_offering_update ON public.turma_disciplinas FOR UPDATE TO klasse_curriculum_writer
 USING(public.curriculo_self_service_allowed_v1(escola_id))
 WITH CHECK(public.curriculo_self_service_allowed_v1(escola_id));
CREATE POLICY curriculum_writer_assessment_insert ON public.avaliacoes FOR INSERT TO klasse_curriculum_writer
 WITH CHECK(public.curriculo_self_service_allowed_v1(escola_id));
-- For the execution role, version transitions are one-way, even when a
-- canonical or legacy function mistakenly selects an archived version.
CREATE FUNCTION internal.guard_curriculum_writer_version_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $guard$
BEGIN
 IF current_user='klasse_curriculum_writer'
 AND OLD.status IS DISTINCT FROM NEW.status
 AND NOT ((OLD.status='draft' AND NEW.status='published') OR (OLD.status='published' AND NEW.status='archived'))
 THEN RAISE EXCEPTION 'CURRICULUM_VERSION_TRANSITION_FORBIDDEN' USING ERRCODE='42501'; END IF;
 RETURN NEW;
END $guard$;
REVOKE ALL ON FUNCTION internal.guard_curriculum_writer_version_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER trg_curriculum_writer_version_v1 BEFORE UPDATE OF status ON public.curso_curriculos
 FOR EACH ROW EXECUTE FUNCTION internal.guard_curriculum_writer_version_v1();
-- Direct institutional DML is always denied, including draft rows, even
-- if another permissive legacy policy is present. Other existing roles
-- retain their established paths until their consumers are reconciled.
DO $direct$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['curso_curriculos','curso_matriz','turma_disciplinas'] LOOP
  EXECUTE format('CREATE POLICY curriculum_director_no_direct_insert ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK(NOT public.curriculo_actor_is_director_v1(escola_id))',t);
  EXECUTE format('CREATE POLICY curriculum_director_no_direct_update ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated USING(NOT public.curriculo_actor_is_director_v1(escola_id)) WITH CHECK(NOT public.curriculo_actor_is_director_v1(escola_id))',t);
  EXECUTE format('CREATE POLICY curriculum_director_no_direct_delete ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated USING(NOT public.curriculo_actor_is_director_v1(escola_id))',t);
  EXECUTE format('REVOKE TRUNCATE ON public.%I FROM PUBLIC,anon,authenticated',t);
 END LOOP;
END $direct$;
-- Existing SECURITY DEFINER writers (e.g. teacher assignment, year
-- preparation) can bypass RLS. The invoker trigger also fences those
-- paths using the real SQL execution identity and the caller's live
-- membership, not a claimed role or a writable session flag.
CREATE FUNCTION internal.guard_curriculum_director_execution_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $boundary$
BEGIN
 IF current_user <> 'klasse_curriculum_writer' AND public.safe_auth_uid() IS NOT NULL THEN
  IF TG_OP IN ('UPDATE','DELETE') THEN
   IF public.curriculo_actor_is_director_v1(OLD.escola_id) THEN
    RAISE EXCEPTION 'DIRECTOR_REQUIRES_CANONICAL_CURRICULUM_WRITER' USING ERRCODE='42501';
   END IF;
  END IF;
  IF TG_OP IN ('UPDATE','INSERT') THEN
   IF public.curriculo_actor_is_director_v1(NEW.escola_id) THEN
    RAISE EXCEPTION 'DIRECTOR_REQUIRES_CANONICAL_CURRICULUM_WRITER' USING ERRCODE='42501';
   END IF;
  END IF;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $boundary$;
REVOKE ALL ON FUNCTION internal.guard_curriculum_director_execution_v1() FROM PUBLIC,anon,authenticated,service_role;
DO $trigger$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['curso_curriculos','curso_matriz','turma_disciplinas'] LOOP
  EXECUTE format('CREATE TRIGGER trg_00_curriculum_director_execution_v1 BEFORE INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION internal.guard_curriculum_director_execution_v1()',t);
 END LOOP;
END $trigger$;
-- Preserve the original canonical bodies/signatures and nested calls.
-- Only these five fixed operations run as the non-owner, RLS-bound writer.
-- The internal publishers remain invoker; callers cannot invoke a partial
-- publication outside the atomic orchestrator.
REVOKE EXECUTE ON FUNCTION internal.curriculo_publish_single(uuid,uuid,uuid,integer,boolean,uuid),
 internal.curriculo_publish_legacy(uuid,uuid,uuid,integer,boolean) FROM PUBLIC,anon,authenticated;
GRANT CREATE ON SCHEMA public TO klasse_curriculum_writer;
DO $entrypoints$
DECLARE f text;
BEGIN
 FOREACH f IN ARRAY ARRAY['public.curriculo_self_service_batch_v1(uuid,uuid,jsonb,uuid,jsonb,text)',
 'public.curriculo_prepare_missing_batch_v1(uuid,uuid,jsonb)',
 'public.curriculo_ensure_editable_class(uuid,uuid,uuid,uuid)',
 'public.curriculo_ensure_editable_class(uuid,uuid,uuid,uuid,text)',
 'public.curriculo_publish_atomic_v2(uuid,uuid,uuid,integer,boolean,uuid)',
 'public.curriculo_sync_published_offerings(uuid,uuid,uuid,uuid)',
 'public.curriculo_create_avaliacoes_for_turmas(uuid,uuid,uuid,uuid)'] LOOP
  EXECUTE 'ALTER FUNCTION '||f||' SECURITY DEFINER';
  EXECUTE 'ALTER FUNCTION '||f||' SET search_path = pg_catalog';
  EXECUTE 'REVOKE EXECUTE ON FUNCTION '||f||' FROM PUBLIC,anon';
  EXECUTE 'GRANT EXECUTE ON FUNCTION '||f||' TO authenticated';
  EXECUTE 'ALTER FUNCTION '||f||' OWNER TO klasse_curriculum_writer';
 END LOOP;
END $entrypoints$;
REVOKE CREATE ON SCHEMA public FROM klasse_curriculum_writer;
DO $verify$
DECLARE r record; t text;
BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='klasse_curriculum_writer'
 AND (rolcanlogin OR rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication))
 OR pg_has_role('authenticated','klasse_curriculum_writer','MEMBER')
 OR pg_has_role('anon','klasse_curriculum_writer','MEMBER')
 OR pg_has_role('service_role','klasse_curriculum_writer','MEMBER')
 OR pg_has_role('klasse_curriculum_writer','authenticated','MEMBER')
 OR has_schema_privilege('klasse_curriculum_writer','public','CREATE')
 THEN RAISE EXCEPTION 'CURRICULUM_WRITER_ROLE_ESCALATION'; END IF;
 IF to_regrole('authenticator') IS NOT NULL THEN
  IF pg_has_role('authenticator','klasse_curriculum_writer','MEMBER') THEN
   RAISE EXCEPTION 'CURRICULUM_WRITER_EXPOSED_TO_AUTHENTICATOR'; END IF;
 END IF;
 IF has_column_privilege('klasse_curriculum_writer','public.turma_disciplinas','professor_id','UPDATE')
 OR has_table_privilege('klasse_curriculum_writer','public.turma_disciplinas','DELETE')
 OR has_table_privilege('klasse_curriculum_writer','public.curso_curriculos','DELETE')
 OR has_table_privilege('klasse_curriculum_writer','public.notas','INSERT,UPDATE,DELETE')
 OR has_table_privilege('klasse_curriculum_writer','public.frequencias','INSERT,UPDATE,DELETE')
 THEN RAISE EXCEPTION 'CURRICULUM_WRITER_PRIVILEGE_ESCALATION'; END IF;
 FOREACH t IN ARRAY ARRAY['curso_curriculos','curso_matriz','turma_disciplinas','avaliacoes'] LOOP
  IF EXISTS(SELECT 1 FROM pg_class WHERE oid=to_regclass('public.'||t) AND relowner='klasse_curriculum_writer'::regrole)
  THEN RAISE EXCEPTION 'CURRICULUM_WRITER_TABLE_OWNER: %',t; END IF;
 END LOOP;
END $verify$;
NOTIFY pgrst,'reload schema';
COMMIT;
