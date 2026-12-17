-- Proposed p667: isolated whole-school draft installation on enforced polos.
-- Forward-only, after the exact 0667 and c667 candidates. Approval required.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL search_path=pg_catalog,public;
DO $preflight$
BEGIN
 IF to_regprocedure('public.klasse_pedagogical_course_install_allowed_v1(uuid)') IS NOT NULL
 OR to_regclass('klasse_private.pedagogical_course_install_context') IS NOT NULL
 OR to_regprocedure('klasse_private.pedagogical_course_install_context_allowed_v1(uuid,uuid,text,uuid)') IS NOT NULL
 OR to_regprocedure('klasse_private.pedagogical_class_definition_scope(uuid,uuid,uuid)') IS NULL
 OR (SELECT prosrc FROM pg_proc WHERE oid=to_regprocedure('klasse_private.pedagogical_course_install_scope_v1(uuid,uuid)')) IS DISTINCT FROM $expected_scope$
 SELECT coalesce(p_school=public.current_tenant_escola_id() AND public.curriculo_self_service_allowed_v1(p_school)
   AND klasse_private.pedagogical_class_definition_scope(p_school,p_year,NULL)
   AND EXISTS(SELECT 1 FROM public.anos_letivos y WHERE y.id=p_year AND y.escola_id=p_school AND y.ativo AND y.arquivado_em IS NULL AND y.ano>=2026),false)
$expected_scope$
 OR (SELECT prosrc FROM pg_proc WHERE oid=to_regprocedure('public.klasse_pedagogical_course_install_v1(uuid,text,uuid,jsonb)')) IS DISTINCT FROM $expected_wrapper$
BEGIN
 IF NOT klasse_private.pedagogical_course_install_scope_v1(p_school,p_year) THEN
   RAISE EXCEPTION 'PEDAGOGICAL_INSTALL_FORBIDDEN' USING ERRCODE='42501';
 END IF;
 RETURN klasse_private.curriculo_install_core_v1(p_school,p_preset,p_year,false,false,NULL,jsonb_build_object('classes',p_classes),NULL);
END
$expected_wrapper$
 OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.curriculo_self_service_allowed_v1(uuid)')) IS DISTINCT FROM 'f6bca7622b2684758c8ceb29694aa78b'
 OR NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=to_regprocedure('public.klasse_pedagogical_course_install_v1(uuid,text,uuid,jsonb)') AND prosecdef AND pg_get_userbyid(proowner)='klasse_curriculum_writer')
 OR NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='klasse_curriculum_writer' AND NOT(rolcanlogin OR rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication))
 OR pg_has_role('authenticated','klasse_curriculum_writer','MEMBER') OR pg_has_role('anon','klasse_curriculum_writer','MEMBER') OR pg_has_role('service_role','klasse_curriculum_writer','MEMBER')
 OR pg_has_role('klasse_curriculum_writer','authenticated','MEMBER') OR pg_has_role('klasse_curriculum_writer','anon','MEMBER') OR pg_has_role('klasse_curriculum_writer','service_role','MEMBER')
 OR NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=to_regprocedure('klasse_private.curriculo_install_core_v1(uuid,text,uuid,boolean,boolean,jsonb,jsonb,text)') AND NOT prosecdef)
 OR NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=to_regprocedure('klasse_private.ensure_k12_course_offering_core_v1(uuid,uuid,text)') AND NOT prosecdef)
 OR (SELECT count(*) FROM pg_policies WHERE schemaname='public' AND roles=ARRAY['klasse_curriculum_writer']::name[] AND permissive='PERMISSIVE'
 AND ((tablename='cursos' AND policyname='curriculum_writer_official_course_insert' AND cmd='INSERT')
 OR (tablename='school_education_offerings' AND policyname='curriculum_writer_offering_read' AND cmd='SELECT')
 OR (tablename='school_education_offerings' AND policyname='curriculum_writer_offering_insert' AND cmd='INSERT')))<>3
 THEN RAISE EXCEPTION 'COURSE_INSTALL_POLO_BASELINE_CHANGED'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='curso_curriculos' AND policyname='curriculum_writer_version_insert' AND permissive='PERMISSIVE' AND cmd='INSERT' AND roles=ARRAY['klasse_curriculum_writer']::name[] AND qual IS NOT DISTINCT FROM NULL AND with_check IS NOT DISTINCT FROM '(curriculo_self_service_allowed_v1(escola_id) AND (status = ''draft''::curriculo_status) AND (created_by = safe_auth_uid()) AND (EXISTS ( SELECT 1
   FROM anos_letivos y
  WHERE ((y.id = curso_curriculos.ano_letivo_id) AND (y.escola_id = curso_curriculos.escola_id) AND y.ativo))))') THEN RAISE EXCEPTION 'COURSE_INSTALL_POLO_POLICY_DRIFT: curso_curriculos.curriculum_writer_version_insert'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='curso_matriz' AND policyname='curriculum_writer_matrix_insert' AND permissive='PERMISSIVE' AND cmd='INSERT' AND roles=ARRAY['klasse_curriculum_writer']::name[] AND qual IS NOT DISTINCT FROM NULL AND with_check IS NOT DISTINCT FROM '(curriculo_self_service_allowed_v1(escola_id) AND (EXISTS ( SELECT 1
   FROM curso_curriculos c
  WHERE ((c.id = curso_matriz.curso_curriculo_id) AND (c.escola_id = curso_matriz.escola_id) AND (c.status = ''draft''::curriculo_status)))))') THEN RAISE EXCEPTION 'COURSE_INSTALL_POLO_POLICY_DRIFT: curso_matriz.curriculum_writer_matrix_insert'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='cursos' AND policyname='curriculum_writer_lock' AND permissive='PERMISSIVE' AND cmd='UPDATE' AND roles=ARRAY['klasse_curriculum_writer']::name[] AND qual IS NOT DISTINCT FROM 'curriculo_self_service_allowed_v1(escola_id)' AND with_check IS NOT DISTINCT FROM 'false') THEN RAISE EXCEPTION 'COURSE_INSTALL_POLO_POLICY_DRIFT: cursos.curriculum_writer_lock'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='disciplinas_catalogo' AND policyname='curriculum_catalogue_insert' AND permissive='RESTRICTIVE' AND cmd='INSERT' AND roles=ARRAY['authenticated','klasse_curriculum_writer']::name[] AND qual IS NOT DISTINCT FROM NULL AND with_check IS NOT DISTINCT FROM 'curriculo_self_service_allowed_v1(escola_id)') THEN RAISE EXCEPTION 'COURSE_INSTALL_POLO_POLICY_DRIFT: disciplinas_catalogo.curriculum_catalogue_insert'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='disciplinas_catalogo' AND policyname='curriculum_writer_catalogue_insert' AND permissive='PERMISSIVE' AND cmd='INSERT' AND roles=ARRAY['klasse_curriculum_writer']::name[] AND qual IS NOT DISTINCT FROM NULL AND with_check IS NOT DISTINCT FROM 'curriculo_self_service_allowed_v1(escola_id)') THEN RAISE EXCEPTION 'COURSE_INSTALL_POLO_POLICY_DRIFT: disciplinas_catalogo.curriculum_writer_catalogue_insert'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='disciplinas_catalogo' AND policyname='curriculum_writer_lock' AND permissive='PERMISSIVE' AND cmd='UPDATE' AND roles=ARRAY['klasse_curriculum_writer']::name[] AND qual IS NOT DISTINCT FROM 'curriculo_self_service_allowed_v1(escola_id)' AND with_check IS NOT DISTINCT FROM 'false') THEN RAISE EXCEPTION 'COURSE_INSTALL_POLO_POLICY_DRIFT: disciplinas_catalogo.curriculum_writer_lock'; END IF;
END $preflight$;

-- Boolean-only authorization, from the existing canonical whole-school guard.
-- SECURITY DEFINER for checking the complete topology, not for business DML.
CREATE FUNCTION public.klasse_pedagogical_course_install_allowed_v1(p_school uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $allowed$
 SELECT coalesce(p_school IS NOT NULL AND auth.uid() IS NOT NULL
 AND p_school=public.current_tenant_escola_id() AND public.klasse_auth_session_live()
 AND a->>'user_id'=auth.uid()::text AND a->>'school_id'=p_school::text
 AND a->>'membership_role'='diretor_pedagogico'
 AND a->'capabilities' ?& ARRAY['classes.read','classes.create','classes.edit','curriculum.read','curriculum.manage']
 AND (NOT cc_security.is_enforced(p_school) OR NOT cc_security.is_school_admin(p_school))
 AND klasse_private.pedagogical_class_definition_scope(p_school,NULL,NULL)
 AND EXISTS(SELECT 1 FROM public.anos_letivos y WHERE y.escola_id=p_school AND y.ativo AND y.arquivado_em IS NULL AND y.ano>=2026),false)
 FROM (SELECT klasse_private.institutional_membership_authority(p_school) a) q
$allowed$;
REVOKE ALL ON FUNCTION public.klasse_pedagogical_course_install_allowed_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_pedagogical_course_install_allowed_v1(uuid) TO authenticated,klasse_curriculum_writer;

-- Ephemeral execution context (NOT an authorization source or assignment store).
-- Rows are created/deleted within the installing transaction, never committed.
-- No GUC, temp table, HTTP role or client-supplied authorization can mint it.
CREATE TABLE klasse_private.pedagogical_course_install_context(
 transaction_id bigint PRIMARY KEY,
 school_id uuid NOT NULL,
 actor_id uuid NOT NULL,
 year_id uuid NOT NULL,
 preset_key text NOT NULL
);
ALTER TABLE klasse_private.pedagogical_course_install_context ENABLE ROW LEVEL SECURITY;
ALTER TABLE klasse_private.pedagogical_course_install_context FORCE ROW LEVEL SECURITY;
REVOKE ALL ON klasse_private.pedagogical_course_install_context FROM PUBLIC,anon,authenticated,service_role,klasse_curriculum_writer;
GRANT SELECT,INSERT,DELETE ON klasse_private.pedagogical_course_install_context TO klasse_curriculum_writer;
CREATE POLICY course_install_context_select ON klasse_private.pedagogical_course_install_context FOR SELECT TO klasse_curriculum_writer
 USING(transaction_id=pg_catalog.txid_current() AND actor_id=auth.uid() AND school_id=public.current_tenant_escola_id());
CREATE POLICY course_install_context_insert ON klasse_private.pedagogical_course_install_context FOR INSERT TO klasse_curriculum_writer
 WITH CHECK(transaction_id=pg_catalog.txid_current() AND actor_id=auth.uid() AND school_id=public.current_tenant_escola_id()
 AND public.klasse_pedagogical_course_install_allowed_v1(school_id));
CREATE POLICY course_install_context_delete ON klasse_private.pedagogical_course_install_context FOR DELETE TO klasse_curriculum_writer
 USING(transaction_id=pg_catalog.txid_current() AND actor_id=auth.uid() AND school_id=public.current_tenant_escola_id());

CREATE FUNCTION klasse_private.pedagogical_course_install_context_allowed_v1(p_school uuid,p_year uuid,p_preset text,p_course uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $context$
 SELECT coalesce(current_user='klasse_curriculum_writer'
 AND public.klasse_pedagogical_course_install_allowed_v1(p_school)
 AND EXISTS(SELECT 1 FROM klasse_private.pedagogical_course_install_context x
 JOIN public.anos_letivos y ON y.id=x.year_id AND y.escola_id=x.school_id AND y.ativo AND y.arquivado_em IS NULL
 WHERE x.transaction_id=pg_catalog.txid_current() AND x.school_id=p_school AND x.actor_id=auth.uid()
 AND (p_year IS NULL OR x.year_id=p_year) AND (p_preset IS NULL OR x.preset_key=p_preset)
 AND (p_course IS NULL OR EXISTS(SELECT 1 FROM public.cursos c
 WHERE c.id=p_course AND c.escola_id=x.school_id AND c.curriculum_key=x.preset_key))),false)
$context$;
REVOKE ALL ON FUNCTION klasse_private.pedagogical_course_install_context_allowed_v1(uuid,uuid,text,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_private.pedagogical_course_install_context_allowed_v1(uuid,uuid,text,uuid) TO klasse_curriculum_writer;

CREATE OR REPLACE FUNCTION klasse_private.pedagogical_course_install_scope_v1(p_school uuid,p_year uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $scope$
 SELECT coalesce(p_year IS NOT NULL AND klasse_private.pedagogical_course_install_context_allowed_v1(p_school,p_year,NULL,NULL),false)
$scope$;

-- Original gate is not changed. No UPDATE/DELETE business authorization.
-- All pre-existing tenant/session/draft, author and parent constraints stay.
ALTER POLICY curriculum_writer_official_course_insert ON public.cursos
 WITH CHECK(escola_id=public.current_tenant_escola_id()
 AND klasse_private.pedagogical_course_install_context_allowed_v1(escola_id,NULL,curriculum_key,NULL)
 AND klasse_private.pedagogical_class_definition_scope(escola_id,NULL,NULL)
 AND is_custom IS FALSE AND status_aprovacao='aprovado'
 AND EXISTS(SELECT 1 FROM public.curriculum_presets cp
   WHERE cp.id=curriculum_key AND upper(trim(cp.course_code))=codigo
     AND upper(trim(cp.course_code))=course_code AND nome=coalesce(nullif(trim(cp.name),''),codigo)));
ALTER POLICY curriculum_writer_offering_read ON public.school_education_offerings
 USING(klasse_private.pedagogical_course_install_context_allowed_v1(escola_id,NULL,NULL,course_id) AND klasse_private.pedagogical_class_definition_scope(escola_id,NULL,NULL));
ALTER POLICY curriculum_writer_offering_insert ON public.school_education_offerings
 WITH CHECK(klasse_private.pedagogical_course_install_context_allowed_v1(escola_id,NULL,curriculum_preset_id,course_id)
 AND klasse_private.pedagogical_class_definition_scope(escola_id,NULL,NULL)
 AND status='active' AND classification_source='KLASSE_GLOBAL_CATALOG'
 AND EXISTS(SELECT 1 FROM public.cursos c JOIN public.curriculum_preset_calendar_contract m ON m.preset_id=c.curriculum_key
 JOIN public.calendario_templates t ON t.subsistema=m.education_subsystem
 JOIN public.calendarios_oficiais_anos parent ON parent.ano_base=t.calendario_canonico_ano
 JOIN public.anos_letivos y ON y.escola_id=c.escola_id AND y.ano=t.ano_base AND y.ativo AND y.arquivado_em IS NULL
 WHERE c.id=course_id AND c.escola_id=school_education_offerings.escola_id
 AND c.curriculum_key=curriculum_preset_id AND m.education_subsystem=school_education_offerings.education_subsystem
 AND m.education_level=school_education_offerings.education_level AND t.id=calendar_profile_id
 AND t.is_oficial AND t.estado='PUBLICADO' AND parent.estado='PUBLICADO'
 AND t.data_inicio=parent.data_inicio AND t.data_fim=parent.data_fim AND t.versao_documento=parent.versao_documento));
ALTER POLICY curriculum_writer_lock ON public.cursos
 USING(public.curriculo_self_service_allowed_v1(escola_id) OR klasse_private.pedagogical_course_install_context_allowed_v1(escola_id,NULL,curriculum_key,id))
 WITH CHECK(false);
ALTER POLICY curriculum_writer_version_insert ON public.curso_curriculos
 WITH CHECK((public.curriculo_self_service_allowed_v1(escola_id)
 OR klasse_private.pedagogical_course_install_context_allowed_v1(escola_id,ano_letivo_id,NULL,curso_id))
 AND status='draft' AND created_by=public.safe_auth_uid()
 AND EXISTS(SELECT 1 FROM public.anos_letivos y WHERE y.id=curso_curriculos.ano_letivo_id AND y.escola_id=curso_curriculos.escola_id AND y.ativo));
ALTER POLICY curriculum_writer_matrix_insert ON public.curso_matriz
 WITH CHECK(EXISTS(SELECT 1 FROM public.curso_curriculos c WHERE c.id=curso_matriz.curso_curriculo_id AND c.escola_id=curso_matriz.escola_id AND c.status='draft'
 AND (public.curriculo_self_service_allowed_v1(curso_matriz.escola_id)
 OR (c.curso_id=curso_matriz.curso_id AND c.classe_id=curso_matriz.classe_id
 AND klasse_private.pedagogical_course_install_context_allowed_v1(curso_matriz.escola_id,c.ano_letivo_id,NULL,c.curso_id)))));

-- Preserve the direct authenticated restriction exactly; only the restricted
-- execution role receives a context-bound additional INSERT alternative.
ALTER POLICY curriculum_catalogue_insert ON public.disciplinas_catalogo TO authenticated;
CREATE POLICY curriculum_catalogue_install_writer_fence ON public.disciplinas_catalogo AS RESTRICTIVE FOR INSERT TO klasse_curriculum_writer
 WITH CHECK(public.curriculo_self_service_allowed_v1(escola_id) OR klasse_private.pedagogical_course_install_context_allowed_v1(escola_id,NULL,NULL,NULL));
ALTER POLICY curriculum_writer_catalogue_insert ON public.disciplinas_catalogo
 WITH CHECK(public.curriculo_self_service_allowed_v1(escola_id) OR klasse_private.pedagogical_course_install_context_allowed_v1(escola_id,NULL,NULL,NULL));

GRANT CREATE ON SCHEMA public TO klasse_curriculum_writer;
SET LOCAL ROLE klasse_curriculum_writer;
CREATE OR REPLACE FUNCTION public.klasse_pedagogical_course_install_v1(p_school uuid,p_preset text,p_year uuid,p_classes jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $restricted$
DECLARE result jsonb;
BEGIN
 IF current_setting('transaction_isolation')<>'read committed'
 THEN RAISE EXCEPTION 'PEDAGOGICAL_INSTALL_RETRY' USING ERRCODE='40001'; END IF;
 IF NOT public.klasse_pedagogical_course_install_allowed_v1(p_school)
 OR p_year IS NULL OR p_preset IS NULL OR p_preset!~'^[a-z0-9_]{1,80}$'
 OR NOT EXISTS(SELECT 1 FROM public.anos_letivos y WHERE y.id=p_year AND y.escola_id=p_school AND y.ativo AND y.arquivado_em IS NULL)
 THEN RAISE EXCEPTION 'PEDAGOGICAL_INSTALL_FORBIDDEN' USING ERRCODE='42501'; END IF;
 -- Same canonical lock as the original installer. Revalidate after waiting.
 PERFORM public.lock_curriculo_install(p_school,p_preset,p_year);
 IF NOT public.klasse_pedagogical_course_install_allowed_v1(p_school)
 THEN RAISE EXCEPTION 'PEDAGOGICAL_INSTALL_FORBIDDEN' USING ERRCODE='42501'; END IF;
 INSERT INTO klasse_private.pedagogical_course_install_context(transaction_id,school_id,actor_id,year_id,preset_key)
 VALUES(pg_catalog.txid_current(),p_school,auth.uid(),p_year,p_preset);
 IF NOT klasse_private.pedagogical_course_install_scope_v1(p_school,p_year)
 THEN RAISE EXCEPTION 'PEDAGOGICAL_INSTALL_FORBIDDEN' USING ERRCODE='42501'; END IF;
 result:=klasse_private.curriculo_install_core_v1(p_school,p_preset,p_year,false,false,NULL,jsonb_build_object('classes',p_classes),NULL);
 IF NOT klasse_private.pedagogical_course_install_scope_v1(p_school,p_year)
 THEN RAISE EXCEPTION 'PEDAGOGICAL_INSTALL_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF result->>'ok' IS DISTINCT FROM 'true' OR result->>'offering_id' IS NULL OR result->'applied'->>'status' IS DISTINCT FROM 'draft'
 THEN RAISE EXCEPTION 'PEDAGOGICAL_INSTALL_INCOMPLETE' USING ERRCODE='23514'; END IF;
 DELETE FROM klasse_private.pedagogical_course_install_context WHERE transaction_id=pg_catalog.txid_current();
 IF NOT FOUND THEN RAISE EXCEPTION 'PEDAGOGICAL_INSTALL_CONTEXT_LOST' USING ERRCODE='42501'; END IF;
 RETURN result;
END
$restricted$;
RESET ROLE;
REVOKE CREATE ON SCHEMA public FROM klasse_curriculum_writer;
-- Existing wrapper owner, grants, legacy entry points and general gate preserved.
NOTIFY pgrst,'reload schema';
COMMIT;
