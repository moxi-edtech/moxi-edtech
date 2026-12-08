-- Candidate only. Install after curriculum_director_writer_authority_v1.sql
-- in a disposable clone. Do not widen user_has_role_in_school or disable
-- existing restrictive policies. Preserve all ACLs and history.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $preflight$
DECLARE r record;
BEGIN
 FOR r IN SELECT * FROM (VALUES
 ('curso_curriculos','curso_curriculos_delete_admin','641f1ba5c6db2e0de51059df9e5505c2'),
 ('curso_curriculos','curso_curriculos_insert_admin','66cc5031666af261384e351da97d6f78'),
 ('curso_curriculos','curso_curriculos_update_admin','f5e9b956531f437deb375002c84eae9d'),
 ('curso_matriz','curso_matriz_delete','641f1ba5c6db2e0de51059df9e5505c2'),
 ('curso_matriz','curso_matriz_insert','66cc5031666af261384e351da97d6f78'),
 ('curso_matriz','curso_matriz_update','f5e9b956531f437deb375002c84eae9d'),
 ('turma_disciplinas','turma_disciplinas_delete','641f1ba5c6db2e0de51059df9e5505c2'),
 ('turma_disciplinas','turma_disciplinas_insert','66cc5031666af261384e351da97d6f78'),
 ('turma_disciplinas','turma_disciplinas_update','f5e9b956531f437deb375002c84eae9d')
 ) AS expected(tablename,policyname,fingerprint) LOOP
  IF NOT EXISTS(SELECT 1 FROM pg_policy p JOIN pg_class c ON c.oid=p.polrelid
     WHERE c.relnamespace='public'::regnamespace AND c.relname=r.tablename
       AND p.polname=r.policyname AND p.polpermissive AND c.relrowsecurity
       AND md5(coalesce(pg_get_expr(p.polqual,p.polrelid),'')||'|'||
               coalesce(pg_get_expr(p.polwithcheck,p.polrelid),''))=r.fingerprint)
  THEN RAISE EXCEPTION 'DIRECTOR_CURRICULUM_RLS_DRIFT: %.%',r.tablename,r.policyname; END IF;
 END LOOP;
 IF NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=to_regprocedure('public.curriculo_self_service_allowed_v1(uuid)')
   AND prosrc LIKE '%cc_security.is_enforced%')
 THEN RAISE EXCEPTION 'DIRECTOR_CURRICULUM_WRITER_REQUIRED'; END IF;
END $preflight$;

-- Exact membership discriminator for restrictive boundaries, not an
-- independent authority or an alias. Session guards remain in force.
CREATE FUNCTION public.curriculo_actor_is_director_v1(p_school uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM public.escola_users eu
 WHERE eu.escola_id=p_school AND eu.user_id=auth.uid()
 AND eu.papel IN ('diretor','diretor_pedagogico'))
$$;
REVOKE ALL ON FUNCTION public.curriculo_actor_is_director_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.curriculo_actor_is_director_v1(uuid) TO authenticated;

ALTER POLICY curso_curriculos_insert_admin ON public.curso_curriculos
 WITH CHECK(public.curriculo_self_service_allowed_v1(escola_id));
ALTER POLICY curso_curriculos_update_admin ON public.curso_curriculos
 USING(public.curriculo_self_service_allowed_v1(escola_id))
 WITH CHECK(public.curriculo_self_service_allowed_v1(escola_id));
ALTER POLICY curso_curriculos_delete_admin ON public.curso_curriculos
 USING(public.curriculo_self_service_allowed_v1(escola_id) AND NOT public.curriculo_actor_is_director_v1(escola_id));
ALTER POLICY curso_matriz_insert ON public.curso_matriz
 WITH CHECK(public.curriculo_self_service_allowed_v1(escola_id));
ALTER POLICY curso_matriz_update ON public.curso_matriz
 USING(public.curriculo_self_service_allowed_v1(escola_id))
 WITH CHECK(public.curriculo_self_service_allowed_v1(escola_id));
ALTER POLICY curso_matriz_delete ON public.curso_matriz
 USING(public.curriculo_self_service_allowed_v1(escola_id));
ALTER POLICY turma_disciplinas_insert ON public.turma_disciplinas
 WITH CHECK(public.curriculo_self_service_allowed_v1(escola_id));
ALTER POLICY turma_disciplinas_update ON public.turma_disciplinas
 USING(public.curriculo_self_service_allowed_v1(escola_id))
 WITH CHECK(public.curriculo_self_service_allowed_v1(escola_id));
ALTER POLICY turma_disciplinas_delete ON public.turma_disciplinas
 USING(public.curriculo_self_service_allowed_v1(escola_id) AND NOT public.curriculo_actor_is_director_v1(escola_id));

-- The existing invoker writers lock courses and turmas with FOR UPDATE.
-- Visibility for locks is NOT permission to change the corresponding rows.
DO $locks$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['cursos','turmas'] LOOP
  EXECUTE format('CREATE POLICY curriculum_director_lock ON public.%I FOR UPDATE TO authenticated USING(public.curriculo_actor_is_director_v1(escola_id) AND public.curriculo_self_service_allowed_v1(escola_id)) WITH CHECK(false)',t);
 END LOOP;
 FOREACH t IN ARRAY ARRAY['cursos','turmas','classes'] LOOP
  EXECUTE format('CREATE POLICY curriculum_director_no_structure_update ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated USING(true) WITH CHECK(NOT public.curriculo_actor_is_director_v1(escola_id))',t);
  EXECUTE format('CREATE POLICY curriculum_director_no_structure_insert ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK(NOT public.curriculo_actor_is_director_v1(escola_id))',t);
  EXECUTE format('CREATE POLICY curriculum_director_no_structure_delete ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated USING(NOT public.curriculo_actor_is_director_v1(escola_id))',t);
 END LOOP;
END $locks$;

-- Shared identities are immutable to school-facing authenticated writers.
-- Existing authorized install and batch flows insert/reuse; class edits change
-- the draft matrix, never the catalogue identity. Keep row-lock visibility
-- for batch FOR SHARE, but prohibit direct mutation for every school role.
CREATE POLICY curriculum_catalogue_insert ON public.disciplinas_catalogo
 AS RESTRICTIVE FOR INSERT TO authenticated
 WITH CHECK(public.curriculo_self_service_allowed_v1(escola_id));
CREATE POLICY curriculum_catalogue_update ON public.disciplinas_catalogo
 AS RESTRICTIVE FOR UPDATE TO authenticated USING(true) WITH CHECK(false);
CREATE POLICY curriculum_catalogue_delete ON public.disciplinas_catalogo
 AS RESTRICTIVE FOR DELETE TO authenticated USING(false);
CREATE POLICY curriculum_catalogue_anon_insert ON public.disciplinas_catalogo
 AS RESTRICTIVE FOR INSERT TO anon WITH CHECK(false);
CREATE POLICY curriculum_catalogue_anon_update ON public.disciplinas_catalogo
 AS RESTRICTIVE FOR UPDATE TO anon USING(false) WITH CHECK(false);
CREATE POLICY curriculum_catalogue_anon_delete ON public.disciplinas_catalogo
 AS RESTRICTIVE FOR DELETE TO anon USING(false);
-- Privileged maintenance is not granted by this candidate; reconcile its
-- installed writers separately before promotion.

-- Do not grant directors new rights to write grades, attendance or existing
-- assessment records. The existing assessment INSERT policies already include
-- both exact director roles through internal.klasse_grade_staff.
DO $evidence$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['notas','frequencias','avaliacoes'] LOOP
  EXECUTE format('CREATE POLICY curriculum_director_evidence_update ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated USING(NOT public.curriculo_actor_is_director_v1(escola_id)) WITH CHECK(NOT public.curriculo_actor_is_director_v1(escola_id))',t);
  EXECUTE format('CREATE POLICY curriculum_director_evidence_delete ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated USING(NOT public.curriculo_actor_is_director_v1(escola_id))',t);
 END LOOP;
 FOREACH t IN ARRAY ARRAY['notas','frequencias'] LOOP
  EXECUTE format('CREATE POLICY curriculum_director_evidence_insert ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK(NOT public.curriculo_actor_is_director_v1(escola_id))',t);
 END LOOP;
END $evidence$;
CREATE POLICY curriculum_director_assessment_insert ON public.avaliacoes AS RESTRICTIVE FOR INSERT TO authenticated
 WITH CHECK(NOT public.curriculo_actor_is_director_v1(escola_id) OR (
  public.curriculo_self_service_allowed_v1(escola_id)
  AND tipo::text IN ('MAC','NPP','NPT') AND nome=tipo::text AND peso=1 AND nota_max=20
  AND EXISTS(SELECT 1 FROM public.turma_disciplinas td
   JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id
   JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id AND cm.ativo
   JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id AND cc.status='published'
   JOIN public.anos_letivos y ON y.id=t.ano_letivo_id AND y.escola_id=t.escola_id AND y.ativo
   JOIN public.periodos_letivos p ON p.escola_id=y.escola_id AND p.ano_letivo_id=y.id AND p.tipo='TRIMESTRE'
   WHERE td.id=avaliacoes.turma_disciplina_id AND td.escola_id=avaliacoes.escola_id
     AND t.status_fecho='ABERTO' AND t.status_validacao='ativo' AND t.session_id=y.id
     AND cc.ano_letivo_id=y.id AND cc.curso_id=t.curso_id AND cm.classe_id=t.classe_id
     AND avaliacoes.ano_letivo=y.ano AND avaliacoes.trimestre=p.numero
     AND avaliacoes.periodo_letivo_id=p.id AND p.numero=ANY(coalesce(td.periodos_ativos,ARRAY[1,2,3]))
     AND CASE WHEN td.avaliacao_modelo_snapshot IS NOT NULL THEN td.avaliacao_modelo_snapshot->>'tipo'='trimestral'
       ELSE internal.raa_offering_assessment_type_v1(td.escola_id,cm.id)='trimestral' END)
 ));
-- Existing materialization/immutable matrix/teacher guard triggers remain
-- authoritative. Further direct-DML boundaries on turma_disciplinas and
-- curricular version transitions require effective-schema tests before release.
COMMIT;
