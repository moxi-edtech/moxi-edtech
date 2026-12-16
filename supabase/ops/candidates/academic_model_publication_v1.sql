-- Candidate only. School-level quarterly publication; no existing offering
-- or grade/document rewrite. Install with the reviewed predecessor and ACL.
-- Unsupported/regulated models fail closed pending their publication contract.
BEGIN;
SET LOCAL lock_timeout='3s';
DO $preflight$
BEGIN
 IF (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('internal.raa_offering_model_contract_v1(uuid,uuid)'))
 IS DISTINCT FROM '5a3bb8b42d300bc9fda2e3b8600271e9'
 THEN RAISE EXCEPTION 'ACADEMIC_PUBLICATION_RESOLVER_PREDECESSOR_CHANGED'; END IF;
END $preflight$;
CREATE TABLE internal.academic_model_publications (
 school_id uuid NOT NULL REFERENCES public.escolas(id),
 publication_version bigint NOT NULL CHECK(publication_version>0),
 model_id uuid NOT NULL REFERENCES public.modelos_avaliacao(id),
 snapshot jsonb NOT NULL CHECK(jsonb_typeof(snapshot)='object'),
 digest text NOT NULL CHECK(digest ~ '^[0-9a-f]{64}$'),
 published_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 published_by uuid NOT NULL,
 PRIMARY KEY(school_id,publication_version)
);
ALTER TABLE internal.academic_model_publications ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE internal.academic_model_publications FROM PUBLIC,anon,authenticated,service_role,klasse_curriculum_writer;
-- The resolver needs only these columns, not the publishing actor or digest.
GRANT SELECT (school_id,publication_version,snapshot) ON TABLE internal.academic_model_publications TO authenticated,service_role,klasse_curriculum_writer;
CREATE POLICY academic_model_publications_school_read ON internal.academic_model_publications
 FOR SELECT TO authenticated,klasse_curriculum_writer
 USING(school_id=public.current_tenant_escola_id());

-- Match the existing school-preferences authority and whole-polo fence.
-- Never accept an actor or tenant override from the request.
CREATE FUNCTION internal.academic_model_publication_actor_v1(p_school uuid)
RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $actor$
DECLARE a uuid:=auth.uid(); ped boolean; rotation jsonb;
BEGIN
 SELECT EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=p_school
  AND eu.user_id=a AND eu.tenant_type='k12' AND eu.papel='diretor_pedagogico') INTO ped;
 IF a IS NULL OR p_school IS NULL OR public.current_tenant_escola_id() IS DISTINCT FROM p_school
  OR public.klasse_auth_session_live() IS DISTINCT FROM true
  OR NOT EXISTS(SELECT 1 FROM public.profiles p WHERE p.user_id=a AND p.deleted_at IS NULL)
  OR NOT (CASE WHEN ped THEN coalesce(klasse_private.has_academic_capability(p_school,'academic.settings.manage'),false)
   ELSE coalesce(public.raa_has_exact_school_role(p_school,ARRAY['admin','staff_admin','admin_escola','secretaria','admin_financeiro']::text[]),false)
    OR EXISTS(SELECT 1 FROM public.profiles p WHERE p.user_id=a AND p.deleted_at IS NULL AND p.role::text IN ('super_admin','global_admin'))
    OR EXISTS(SELECT 1 FROM public.escola_administradores x WHERE x.escola_id=p_school AND x.user_id=a) END)
 THEN RAISE EXCEPTION 'ACADEMIC_PUBLICATION_FORBIDDEN' USING ERRCODE='42501'; END IF;
 rotation:=public.klasse_password_rotation_status();
 IF coalesce((rotation->>'required')::boolean,true) OR coalesce((rotation->>'session_stale')::boolean,true)
 THEN RAISE EXCEPTION 'PASSWORD_ROTATION_REQUIRED' USING ERRCODE='42501'; END IF;
 IF ped AND cc_security.is_enforced(p_school) IS DISTINCT FROM false AND (
   NOT EXISTS(SELECT 1 FROM public.escola_polos p WHERE p.escola_id=p_school AND p.ativo)
   OR EXISTS(SELECT 1 FROM public.escola_polos p WHERE p.escola_id=p_school AND p.ativo
    AND NOT EXISTS(SELECT 1 FROM public.escola_user_polos u WHERE u.escola_id=p_school AND u.polo_id=p.id AND u.user_id=a))
   OR EXISTS(SELECT 1 FROM public.turmas t JOIN public.anos_letivos y ON y.id=t.session_id AND y.escola_id=t.escola_id AND y.ativo AND y.arquivado_em IS NULL
    WHERE t.escola_id=p_school AND NOT coalesce(cc_security.allowed_turma(t.escola_id,t.id,t.ano_letivo),false)))
 THEN RAISE EXCEPTION 'ACADEMIC_PUBLICATION_FORBIDDEN' USING ERRCODE='42501'; END IF;
 RETURN a;
END $actor$;
REVOKE ALL ON FUNCTION internal.academic_model_publication_actor_v1(uuid) FROM PUBLIC,anon,authenticated,service_role,klasse_curriculum_writer;

-- Only the exact selected school default can be published. Restrict this
-- increment to the canonical weighted formula created by preferences.
CREATE FUNCTION internal.academic_model_publication_draft_v1(p_school uuid,p_model uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path='' AS $draft$
DECLARE m public.modelos_avaliacao%ROWTYPE; components jsonb; expected_formula jsonb;
BEGIN
 SELECT * INTO m FROM public.modelos_avaliacao WHERE id=p_model AND escola_id=p_school
   AND curso_id IS NULL AND tipo='trimestral' AND is_default IS TRUE;
 IF NOT FOUND THEN RAISE EXCEPTION 'ACADEMIC_PUBLICATION_MODEL_NOT_SELECTED' USING ERRCODE='22023'; END IF;
 IF (SELECT count(*) FROM public.modelos_avaliacao WHERE escola_id=p_school AND curso_id IS NULL AND tipo='trimestral' AND is_default)<>1
 THEN RAISE EXCEPTION 'ACADEMIC_PUBLICATION_MODEL_AMBIGUOUS' USING ERRCODE='23514'; END IF;
 IF coalesce(m.formula ? 'raa_106_26_periods',false) OR coalesce(m.regras ? 'raa_profile',false)
 THEN RAISE EXCEPTION 'ACADEMIC_PUBLICATION_REGULATED_REVIEW_REQUIRED' USING ERRCODE='23514'; END IF;
 components:=CASE WHEN jsonb_typeof(m.componentes)='array' THEN m.componentes ELSE m.componentes->'componentes' END;
 IF jsonb_typeof(components) IS DISTINCT FROM 'array' THEN
  RAISE EXCEPTION 'ACADEMIC_PUBLICATION_COMPONENTS_INVALID' USING ERRCODE='22023'; END IF;
 IF jsonb_array_length(components) NOT BETWEEN 1 AND 3 OR EXISTS(
   SELECT 1 FROM jsonb_array_elements(components) c WHERE jsonb_typeof(c) IS DISTINCT FROM 'object'
    OR c->>'code' IS NULL OR c->>'code' NOT IN ('MAC','NPP','NPT')
    OR jsonb_typeof(c->'ativo') IS DISTINCT FROM 'boolean'
    OR CASE WHEN jsonb_typeof(c->'peso')='number' THEN (c->>'peso')::numeric NOT BETWEEN 0 AND 100
       OR trunc((c->>'peso')::numeric)<>(c->>'peso')::numeric
       OR ((c->>'ativo')='true' AND (c->>'peso')::numeric<=0) ELSE true END
  ) OR EXISTS(SELECT 1 FROM jsonb_array_elements(components) c GROUP BY c->>'code' HAVING count(*)<>1)
 THEN RAISE EXCEPTION 'ACADEMIC_PUBLICATION_COMPONENTS_INVALID' USING ERRCODE='22023'; END IF;
 IF coalesce((SELECT sum((c->>'peso')::numeric) FROM jsonb_array_elements(components)c WHERE (c->>'ativo')::boolean),0)<>100
 THEN RAISE EXCEPTION 'ACADEMIC_PUBLICATION_WEIGHTS_INVALID' USING ERRCODE='22023'; END IF;
 SELECT jsonb_build_object('tipo','ponderada','mt_formula',jsonb_agg(c->>'code' ORDER BY ord),
   'pesos',jsonb_object_agg(c->>'code',(c->>'peso')::integer))
 INTO expected_formula FROM jsonb_array_elements(components) WITH ORDINALITY AS t(c,ord) WHERE (c->>'ativo')::boolean;
 IF m.formula IS DISTINCT FROM expected_formula THEN
  RAISE EXCEPTION 'ACADEMIC_PUBLICATION_FORMULA_REVIEW_REQUIRED' USING ERRCODE='23514'; END IF;
 RETURN jsonb_build_object('version',1,'tipo','trimestral','estado','resolvido','origem','escola',
    'modelo_id',m.id,'componentes',m.componentes,'regras',m.regras,'formula',m.formula);
END $draft$;
REVOKE ALL ON FUNCTION internal.academic_model_publication_draft_v1(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role,klasse_curriculum_writer;

CREATE FUNCTION internal.academic_model_publication_digest_v1(p_school uuid,p_snapshot jsonb,p_previous bigint)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path='' AS $digest$
 SELECT encode(sha256(convert_to(jsonb_build_array(p_school,p_previous,p_snapshot)::text,'UTF8')),'hex')
$digest$;
REVOKE ALL ON FUNCTION internal.academic_model_publication_digest_v1(uuid,jsonb,bigint) FROM PUBLIC,anon,authenticated,service_role,klasse_curriculum_writer;

CREATE FUNCTION public.academic_model_publication_preview_v1(p_school uuid,p_model uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $preview$
DECLARE draft jsonb; previous bigint;
BEGIN
 PERFORM internal.academic_model_publication_actor_v1(p_school);
 draft:=internal.academic_model_publication_draft_v1(p_school,p_model);
 SELECT coalesce(max(publication_version),0) INTO previous FROM internal.academic_model_publications WHERE school_id=p_school;
 RETURN jsonb_build_object('ok',true,'modelo_avaliacao_id',p_model,'previous_version',previous,
   'digest',internal.academic_model_publication_digest_v1(p_school,draft,previous),'snapshot',draft);
END $preview$;

CREATE FUNCTION public.academic_model_publish_v1(p_school uuid,p_model uuid,p_expected_digest text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $publish$
DECLARE a uuid; draft jsonb; previous internal.academic_model_publications%ROWTYPE; d text; next_version bigint;
BEGIN
 a:=internal.academic_model_publication_actor_v1(p_school);
 IF p_expected_digest IS NULL OR p_expected_digest !~ '^[0-9a-f]{64}$'
 THEN RAISE EXCEPTION 'ACADEMIC_PUBLICATION_CONFIRM_REQUIRED' USING ERRCODE='22023'; END IF;
 IF current_setting('transaction_isolation')<>'read committed'
 THEN RAISE EXCEPTION 'ACADEMIC_PUBLICATION_RETRY' USING ERRCODE='40001'; END IF;
 -- Same school then preferences lock order as the existing model writer.
 PERFORM 1 FROM public.escolas WHERE id=p_school FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'ACADEMIC_PUBLICATION_FORBIDDEN' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('academic_preferences:'||p_school::text,0));
 PERFORM 1 FROM public.modelos_avaliacao WHERE id=p_model AND escola_id=p_school FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'ACADEMIC_PUBLICATION_STALE' USING ERRCODE='40001'; END IF;
 a:=internal.academic_model_publication_actor_v1(p_school);
 BEGIN
  draft:=internal.academic_model_publication_draft_v1(p_school,p_model);
 EXCEPTION WHEN invalid_parameter_value OR check_violation THEN
  RAISE EXCEPTION 'ACADEMIC_PUBLICATION_STALE' USING ERRCODE='40001';
 END;
 SELECT * INTO previous FROM internal.academic_model_publications WHERE school_id=p_school ORDER BY publication_version DESC LIMIT 1;
 d:=internal.academic_model_publication_digest_v1(p_school,draft,coalesce(previous.publication_version,0));
 IF previous.snapshot IS NOT DISTINCT FROM draft AND (p_expected_digest=d OR p_expected_digest=previous.digest)
 THEN RETURN jsonb_build_object('ok',true,'modelo_avaliacao_id',p_model,'version',previous.publication_version,'unchanged',true); END IF;
 IF d IS DISTINCT FROM p_expected_digest THEN RAISE EXCEPTION 'ACADEMIC_PUBLICATION_STALE' USING ERRCODE='40001'; END IF;
 next_version:=coalesce(previous.publication_version,0)+1;
 INSERT INTO internal.academic_model_publications(school_id,publication_version,model_id,snapshot,digest,published_by)
 VALUES(p_school,next_version,p_model,draft,d,a);
 RETURN jsonb_build_object('ok',true,'modelo_avaliacao_id',p_model,'version',next_version,'unchanged',false);
END $publish$;
REVOKE ALL ON FUNCTION public.academic_model_publication_preview_v1(uuid,uuid),public.academic_model_publish_v1(uuid,uuid,text)
 FROM PUBLIC,anon,authenticated,service_role,klasse_curriculum_writer;
GRANT EXECUTE ON FUNCTION public.academic_model_publication_preview_v1(uuid,uuid),public.academic_model_publish_v1(uuid,uuid,text) TO authenticated;

-- Same existing resolver, with the published default ahead of mutable
-- school preferences only. No trigger changes and no UPDATE of offerings.
-- Exact deployed definition captured for disposable regression fixture.
CREATE OR REPLACE FUNCTION internal.raa_offering_model_contract_v1(p_school uuid, p_matrix uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
DECLARE cm public.curso_matriz%ROWTYPE; cu public.cursos%ROWTYPE;
 chosen public.modelos_avaliacao%ROWTYPE; candidate_id uuid; source text; target text:='trimestral'; config public.configuracoes_escola%ROWTYPE;
 inherited_count integer; published_snapshot jsonb;
BEGIN
 SELECT * INTO cm FROM public.curso_matriz WHERE id=p_matrix AND escola_id=p_school;
 IF NOT FOUND THEN RAISE EXCEPTION 'RAA_MODEL_MATRIX_INVALID' USING ERRCODE='23514'; END IF;
 SELECT * INTO cu FROM public.cursos WHERE id=cm.curso_id AND escola_id=p_school;
 IF NOT FOUND THEN RAISE EXCEPTION 'RAA_MODEL_COURSE_INVALID' USING ERRCODE='23514'; END IF;
 target:=internal.raa_offering_assessment_type_v1(p_school,p_matrix);
 IF target='por_confirmar' THEN
   RETURN jsonb_build_object('version',1,'tipo','por_confirmar','estado','pendente_vinculo','modelo_id',NULL);
 END IF;
 IF cm.avaliacao_mode='custom' THEN
   candidate_id:=cm.avaliacao_modelo_id; source:='disciplina';
 ELSIF cm.avaliacao_mode='inherit_disciplina' THEN
   SELECT count(*)::integer INTO inherited_count FROM public.curso_matriz base
   WHERE base.escola_id=p_school AND base.curso_id=cm.curso_id AND base.classe_id=cm.classe_id
    AND base.curso_curriculo_id=cm.curso_curriculo_id AND base.ativo AND base.disciplina_id=cm.avaliacao_disciplina_id;
   IF inherited_count<>1 THEN RAISE EXCEPTION 'RAA_MODEL_INHERITANCE_AMBIGUOUS' USING ERRCODE='23514'; END IF;
   SELECT base.avaliacao_modelo_id INTO candidate_id FROM public.curso_matriz base
   WHERE base.escola_id=p_school AND base.curso_id=cm.curso_id AND base.classe_id=cm.classe_id
    AND base.curso_curriculo_id=cm.curso_curriculo_id AND base.ativo AND base.disciplina_id=cm.avaliacao_disciplina_id;
   IF candidate_id IS NOT NULL THEN source:='disciplina_herdada'; END IF;
 END IF;
 IF source IS NOT NULL THEN
   SELECT * INTO chosen FROM public.modelos_avaliacao m WHERE m.id=candidate_id AND m.escola_id=p_school
    AND (m.curso_id IS NULL OR m.curso_id=cm.curso_id)
    AND (m.tipo=target OR (target='trimestral' AND m.tipo IN ('isencao','final_unica')));
   IF NOT FOUND THEN RAISE EXCEPTION 'RAA_MODEL_EXPLICIT_TARGET_INVALID' USING ERRCODE='23514'; END IF;
 ELSE
   SELECT * INTO chosen FROM public.modelos_avaliacao m WHERE m.escola_id=p_school AND m.curso_id=cm.curso_id
     AND m.tipo=target AND m.is_default;
   IF FOUND THEN source:='curso';
   ELSE
     IF target='trimestral' THEN
       -- Once a school publishes, preference edits are drafts for this
       -- default path. Course and explicit discipline precedence is unchanged.
       SELECT p.snapshot INTO published_snapshot
       FROM internal.academic_model_publications p
       WHERE p.school_id=p_school ORDER BY p.publication_version DESC LIMIT 1;
       IF FOUND THEN RETURN published_snapshot; END IF;
       SELECT * INTO config FROM public.configuracoes_escola WHERE escola_id=p_school;
       SELECT * INTO chosen FROM public.modelos_avaliacao m WHERE m.escola_id=p_school AND m.curso_id IS NULL AND m.tipo=target
       AND (m.id::text=config.modelo_avaliacao OR m.nome=config.modelo_avaliacao)
       ORDER BY (m.id::text=config.modelo_avaliacao) DESC,m.id LIMIT 1;
       IF FOUND THEN source:='configuracao_escola'; END IF;
     END IF;
     IF chosen.id IS NULL THEN
       SELECT * INTO chosen FROM public.modelos_avaliacao m WHERE m.escola_id=p_school AND m.curso_id IS NULL
        AND m.tipo=target AND m.is_default;
       IF FOUND THEN source:='escola'; END IF;
     END IF;
   END IF;
 END IF;
 IF chosen.id IS NOT NULL THEN
   RETURN jsonb_build_object('version',1,'tipo',chosen.tipo,'estado','resolvido','origem',source,
     'modelo_id',chosen.id,'componentes',chosen.componentes,'regras',chosen.regras,'formula',chosen.formula);
 END IF;
 IF target='trimestral' THEN
   -- Preserve the existing school configuration fallback. Never use it for stage.
   RETURN jsonb_build_object('version',1,'tipo','trimestral','estado','configuracao_legada','modelo_id',NULL,
     'modelo_legado',coalesce(config.modelo_avaliacao,'SIMPLIFICADO'),
     'componentes',coalesce(config.avaliacao_config,'{}'::jsonb),'regras','{}'::jsonb,
     'formula','{"tipo":"aritmetica_simples","mt_formula":["MAC","NPP","PT"]}'::jsonb);
 END IF;
 RETURN jsonb_build_object('version',1,'tipo',target,'estado','pendente_modelo','modelo_id',NULL);
END $function$;

COMMIT;
