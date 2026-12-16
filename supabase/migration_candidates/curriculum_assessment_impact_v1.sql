-- Candidate: read-only projection of assessments for the exact course/class/version.
-- Reuse frozen offering contracts and canonical instrument resolvers. No simulated DML.
-- Keep candidate out of the migration ledger until all legacy and concurrency cases pass.
-- Reuse the exact production scale semantics, also used by the projection.
CREATE OR REPLACE FUNCTION internal.curriculum_assessment_scale_v1(p_snapshot jsonb,p_class integer)
RETURNS integer LANGUAGE sql IMMUTABLE SET search_path=''
AS $function$ SELECT CASE WHEN p_snapshot->'formula' ? 'raa_106_26_periods'
 THEN CASE WHEN p_class IN (5,6) THEN 10 WHEN p_class BETWEEN 7 AND 12 THEN 20 END
 ELSE 20 END $function$;
REVOKE ALL ON FUNCTION internal.curriculum_assessment_scale_v1(jsonb,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION internal.curriculum_assessment_scale_v1(jsonb,integer) TO klasse_curriculum_writer;
GRANT CREATE ON SCHEMA internal, public TO klasse_curriculum_writer;
SET LOCAL ROLE klasse_curriculum_writer;
CREATE OR REPLACE FUNCTION internal.curriculum_assessment_impact_v1(p_school uuid,p_course uuid,p_year uuid,p_version integer,p_class uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=''
AS $fn$
DECLARE targets uuid[]; classes uuid[]; legacy boolean:=false; year_number integer; impact jsonb; scope_count integer; matrix_count integer; matrix_digest text; scope_digest text; offering_digest text; period_digest text;
BEGIN
 IF public.safe_auth_uid() IS NULL OR public.current_tenant_escola_id() IS DISTINCT FROM p_school
 OR public.klasse_auth_session_live() IS DISTINCT FROM true
 OR public.curriculo_self_service_allowed_v1(p_school) IS DISTINCT FROM true
 THEN RAISE EXCEPTION 'ACADEMIC_CONTEXT_FORBIDDEN' USING ERRCODE='42501'; END IF;
 SELECT ano INTO year_number FROM public.anos_letivos WHERE escola_id=p_school AND id=p_year AND ativo;
 IF year_number IS NULL OR p_version IS NULL OR p_version<1 OR NOT EXISTS(SELECT 1 FROM public.cursos WHERE id=p_course AND escola_id=p_school)
 THEN RAISE EXCEPTION 'CURRICULUM_IMPACT_CONTEXT_INVALID' USING ERRCODE='23514'; END IF;
 SELECT array_agg(cc.id ORDER BY cc.id),array_agg(DISTINCT cc.classe_id ORDER BY cc.classe_id)
 INTO targets,classes FROM public.curso_curriculos cc
 WHERE cc.escola_id=p_school AND cc.curso_id=p_course AND cc.ano_letivo_id=p_year AND cc.version=p_version
 AND cc.classe_id IS NOT NULL AND (p_class IS NULL OR cc.classe_id=p_class);
 IF targets IS NULL THEN
   IF p_class IS NOT NULL THEN RAISE EXCEPTION 'CURRICULUM_IMPACT_TARGET_MISSING' USING ERRCODE='23514'; END IF;
   SELECT array_agg(cc.id ORDER BY cc.id) INTO targets FROM public.curso_curriculos cc
   WHERE cc.escola_id=p_school AND cc.curso_id=p_course AND cc.ano_letivo_id=p_year AND cc.version=p_version AND cc.classe_id IS NULL;
   IF coalesce(cardinality(targets),0)<>1 THEN RAISE EXCEPTION 'CURRICULUM_IMPACT_TARGET_MISSING' USING ERRCODE='23514'; END IF;
   legacy:=true;
   SELECT array_agg(DISTINCT t.classe_id ORDER BY t.classe_id) INTO classes FROM public.turmas t
   WHERE t.escola_id=p_school AND t.curso_id=p_course AND t.ano_letivo_id=p_year;
 ELSE
   IF cardinality(targets)<>cardinality(classes) THEN RAISE EXCEPTION 'CURRICULUM_IMPACT_AMBIGUOUS' USING ERRCODE='23514'; END IF;
 END IF;
 IF cardinality(targets)>200 OR EXISTS(SELECT 1 FROM public.curso_curriculos cc WHERE cc.id=ANY(targets)
    AND (cc.status NOT IN ('draft','published') OR NOT EXISTS(SELECT 1 FROM public.curso_matriz cm WHERE cm.escola_id=p_school
    AND cm.curso_curriculo_id=cc.id AND (cc.classe_id IS NULL OR cm.classe_id=cc.classe_id))))
 THEN RAISE EXCEPTION 'CURRICULUM_IMPACT_REVIEW_REQUIRED' USING ERRCODE='23514'; END IF;
 -- A legacy/global and a class-specific publication may coexist. Do not
 -- predict the old writer's ambiguous archiving/fallback behavior.
 IF EXISTS(SELECT 1 FROM public.curso_curriculos cc WHERE cc.escola_id=p_school AND cc.curso_id=p_course
 AND cc.ano_letivo_id=p_year AND cc.status='published' AND NOT cc.id=ANY(targets)
 AND ((legacy AND cc.classe_id IS NOT NULL) OR (NOT legacy AND cc.classe_id IS NULL)))
 THEN RAISE EXCEPTION 'CURRICULUM_IMPACT_MIXED_SCOPE' USING ERRCODE='23514'; END IF;
 SELECT count(*) INTO scope_count FROM public.turmas t WHERE t.escola_id=p_school AND t.curso_id=p_course
 AND t.ano_letivo_id=p_year AND t.status_validacao='ativo' AND t.status_fecho='ABERTO'
 AND (legacy OR t.classe_id=ANY(classes));
 IF scope_count>500 OR EXISTS(SELECT 1 FROM public.turmas t WHERE t.escola_id=p_school AND t.curso_id=p_course
 AND t.ano_letivo_id=p_year AND t.status_validacao='ativo' AND t.status_fecho='ABERTO' AND (legacy OR t.classe_id=ANY(classes))
 AND (t.session_id IS DISTINCT FROM p_year OR t.ano_letivo IS DISTINCT FROM year_number OR t.classe_id IS NULL
 OR (klasse_private.pedagogical_domain_restricted(p_school) AND NOT cc_security.allowed_turma(p_school,t.id,t.ano_letivo))))
 THEN RAISE EXCEPTION 'CURRICULUM_IMPACT_SCOPE_REVIEW_REQUIRED' USING ERRCODE='23514'; END IF;
 IF EXISTS(SELECT 1 FROM public.curso_matriz cm WHERE cm.escola_id=p_school AND cm.curso_curriculo_id=ANY(targets) AND cm.ativo
 GROUP BY cm.classe_id,cm.disciplina_id HAVING count(*)<>1)
 THEN RAISE EXCEPTION 'CURRICULUM_IMPACT_AMBIGUOUS_MATRIX' USING ERRCODE='23514'; END IF;
 -- Match the existing cohort resolver. The draft is not yet published, so
 -- the published-only resolver cannot be invoked for that version.
 IF EXISTS(
 SELECT 1 FROM public.turmas t WHERE t.escola_id=p_school AND t.curso_id=p_course AND t.ano_letivo_id=p_year
 AND t.status_validacao='ativo' AND t.status_fecho='ABERTO' AND (legacy OR t.classe_id=ANY(classes))
 AND (EXISTS(SELECT 1 FROM public.curso_matriz cm WHERE cm.escola_id=p_school AND cm.curso_curriculo_id=ANY(targets)
 AND cm.classe_id=t.classe_id AND cm.ativo AND cm.grupo_opcao_turma IS NOT NULL
 GROUP BY cm.grupo_opcao_turma HAVING count(*) FILTER(WHERE cm.disciplina_id::text=t.opcoes_curriculares_turma->>cm.grupo_opcao_turma)<>1)
 OR EXISTS(SELECT 1 FROM jsonb_object_keys(t.opcoes_curriculares_turma) g(key) WHERE NOT EXISTS(
 SELECT 1 FROM public.curso_matriz cm WHERE cm.escola_id=p_school AND cm.curso_curriculo_id=ANY(targets)
 AND cm.classe_id=t.classe_id AND cm.ativo AND cm.grupo_opcao_turma=g.key))))
 THEN RAISE EXCEPTION 'CURRICULAR_COHORT_CHOICE_REQUIRED_OR_INVALID' USING ERRCODE='23514'; END IF;
 IF EXISTS(
 SELECT 1 FROM public.turmas t JOIN public.curso_matriz cm ON cm.escola_id=t.escola_id AND cm.curso_id=t.curso_id
 AND cm.classe_id=t.classe_id AND cm.ativo AND cm.curso_curriculo_id=ANY(targets)
 JOIN public.turma_disciplinas td ON td.escola_id=t.escola_id AND td.turma_id=t.id
 JOIN public.curso_matriz oldm ON oldm.escola_id=td.escola_id AND oldm.id=td.curso_matriz_id AND oldm.disciplina_id=cm.disciplina_id
 WHERE t.escola_id=p_school AND t.curso_id=p_course AND t.ano_letivo_id=p_year AND t.status_validacao='ativo' AND t.status_fecho='ABERTO'
 AND (legacy OR t.classe_id=ANY(classes))
 AND (cm.grupo_opcao_turma IS NULL OR cm.disciplina_id::text=t.opcoes_curriculares_turma->>cm.grupo_opcao_turma)
 AND NOT EXISTS(SELECT 1 FROM public.turma_disciplinas exact WHERE exact.escola_id=t.escola_id AND exact.turma_id=t.id AND exact.curso_matriz_id=cm.id)
 GROUP BY t.id,cm.id HAVING count(*)>1)
 THEN RAISE EXCEPTION 'CURRICULUM_OFFERING_REVIEW_REQUIRED' USING ERRCODE='23514'; END IF;
 -- Bind review to version, matrix, eligible cohorts and period configuration.
 SELECT count(*) INTO matrix_count FROM public.curso_matriz cm WHERE cm.escola_id=p_school AND cm.curso_curriculo_id=ANY(targets);
 IF matrix_count>20000 THEN RAISE EXCEPTION 'CURRICULUM_IMPACT_SCOPE_REVIEW_REQUIRED' USING ERRCODE='23514'; END IF;
 SELECT md5(jsonb_build_array(
 (SELECT jsonb_agg(to_jsonb(cc) ORDER BY cc.id) FROM public.curso_curriculos cc WHERE cc.escola_id=p_school AND cc.id=ANY(targets)),
 (SELECT jsonb_agg(to_jsonb(cm) ORDER BY cm.id) FROM public.curso_matriz cm WHERE cm.escola_id=p_school AND cm.curso_curriculo_id=ANY(targets)))::text) INTO matrix_digest;
 SELECT md5(coalesce(jsonb_agg(to_jsonb(t) ORDER BY t.id),'[]'::jsonb)::text) INTO scope_digest FROM public.turmas t
 WHERE t.escola_id=p_school AND t.curso_id=p_course AND t.ano_letivo_id=p_year AND t.status_validacao='ativo' AND t.status_fecho='ABERTO' AND (legacy OR t.classe_id=ANY(classes));
 SELECT md5(jsonb_build_array(
 (SELECT to_jsonb(y) FROM public.anos_letivos y WHERE y.escola_id=p_school AND y.id=p_year),
 (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM public.periodos_letivos p WHERE p.escola_id=p_school AND p.ano_letivo_id=p_year))::text) INTO period_digest;
 WITH desired AS (
 SELECT t.id turma_id,t.nome turma_nome,cl.numero class_number,cm.id matrix_id,cm.disciplina_id,dc.nome disciplina_nome,
 cm.periodos_ativos matrix_periods
 FROM public.turmas t JOIN public.classes cl ON cl.id=t.classe_id AND cl.escola_id=t.escola_id AND cl.curso_id=t.curso_id
 JOIN public.curso_matriz cm ON cm.escola_id=t.escola_id AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id
 AND cm.ativo AND cm.curso_curriculo_id=ANY(targets)
 JOIN public.disciplinas_catalogo dc ON dc.id=cm.disciplina_id AND dc.escola_id=cm.escola_id
 WHERE t.escola_id=p_school AND t.curso_id=p_course AND t.ano_letivo_id=p_year AND t.status_validacao='ativo' AND t.status_fecho='ABERTO'
 AND (legacy OR t.classe_id=ANY(classes))
 AND (cm.grupo_opcao_turma IS NULL OR cm.disciplina_id::text=t.opcoes_curriculares_turma->>cm.grupo_opcao_turma)
 ), offers AS (
 SELECT d.*,old.id offering_id,
   CASE WHEN old.id IS NULL THEN internal.raa_offering_model_contract_v1(p_school,d.matrix_id) ELSE old.avaliacao_modelo_snapshot END snapshot,
   CASE WHEN old.id IS NULL THEN d.matrix_periods ELSE old.periodos_ativos END active_periods
 FROM desired d LEFT JOIN LATERAL (
 SELECT td.id,td.avaliacao_modelo_snapshot,td.periodos_ativos FROM public.turma_disciplinas td
 JOIN public.curso_matriz om ON om.id=td.curso_matriz_id AND om.escola_id=td.escola_id
 WHERE td.escola_id=p_school AND td.turma_id=d.turma_id AND om.disciplina_id=d.disciplina_id
 ORDER BY (td.curso_matriz_id=d.matrix_id) DESC,td.id LIMIT 1
 ) old ON true
 ), base AS (
 SELECT o.*,unnest(coalesce(o.active_periods,ARRAY[1,2,3])) AS trimestre,
 internal.curriculum_assessment_scale_v1(o.snapshot,class_number) AS nota_max
 FROM offers o WHERE CASE WHEN o.snapshot IS NOT NULL THEN o.snapshot->>'tipo'='trimestral'
 ELSE internal.raa_offering_assessment_type_v1(p_school,o.matrix_id)='trimestral' END
 ), missing AS (
 SELECT DISTINCT b.turma_id,b.turma_nome,b.disciplina_id,b.disciplina_nome,p.id periodo_letivo_id,b.trimestre,k.tipo,b.nota_max,1 peso
 FROM base b JOIN public.periodos_letivos p ON p.escola_id=p_school AND p.ano_letivo_id=p_year AND p.tipo='TRIMESTRE' AND p.numero=b.trimestre
 CROSS JOIN LATERAL (
 SELECT unnest(internal.raa_general_period_components_v1(b.snapshot,b.trimestre)) AS tipo WHERE b.snapshot->'formula' ? 'raa_106_26_periods'
 UNION ALL SELECT x.tipo FROM internal.raa_quarterly_instrument_codes_v1(b.snapshot) AS x(tipo)
 WHERE NOT coalesce(b.snapshot->'formula' ? 'raa_106_26_periods',false)
 ) k
 WHERE NOT EXISTS(SELECT 1 FROM public.avaliacoes a WHERE a.escola_id=p_school AND a.turma_disciplina_id=b.offering_id
 AND a.ano_letivo=year_number AND a.trimestre=b.trimestre AND a.tipo=k.tipo)
 LIMIT 20001
 )
 SELECT coalesce(jsonb_agg(to_jsonb(m) ORDER BY m.turma_id,m.disciplina_id,m.trimestre,m.tipo,m.periodo_letivo_id),'[]'::jsonb),
 (SELECT md5(coalesce(jsonb_agg(to_jsonb(o) ORDER BY o.turma_id,o.disciplina_id,o.matrix_id),'[]'::jsonb)::text) FROM offers o)
 INTO impact,offering_digest FROM missing m;
 IF jsonb_array_length(impact)>20000 OR EXISTS(SELECT 1 FROM jsonb_array_elements(impact) e WHERE e->'nota_max'='null'::jsonb)
 THEN RAISE EXCEPTION 'CURRICULUM_IMPACT_SCOPE_REVIEW_REQUIRED' USING ERRCODE='23514'; END IF;
 RETURN jsonb_build_object('ok',true,'course_id',p_course,'year_id',p_year,'version',p_version,'class_id',p_class,
 'turmas',scope_count,'classes',CASE WHEN legacy THEN NULL ELSE cardinality(classes) END,'discipline_rows',matrix_count,
 'assessments_created',jsonb_array_length(impact),'items',impact,
 'digest',md5(jsonb_build_array(p_school,p_course,p_year,p_version,p_class,targets,matrix_digest,scope_digest,offering_digest,period_digest,impact)::text));
END $fn$;
REVOKE ALL ON FUNCTION internal.curriculum_assessment_impact_v1(uuid,uuid,uuid,integer,uuid) FROM PUBLIC,anon,authenticated,service_role;
-- Narrow authorized preview exposed to PostgREST.
CREATE OR REPLACE FUNCTION public.curriculo_publication_impact_v1(p_school uuid,p_course uuid,p_year uuid,p_version integer,p_class uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=''
AS $preview$ SELECT internal.curriculum_assessment_impact_v1(p_school,p_course,p_year,p_version,p_class) $preview$;

CREATE OR REPLACE FUNCTION public.curriculo_publish_reviewed_v1(p_school uuid, p_course uuid, p_year uuid, p_version integer, p_class uuid, p_expected_digest text)
 RETURNS TABLE(ok boolean, message text, published_curriculo_id uuid, previous_published_curriculo_id uuid, pendencias jsonb, pendencias_count integer, sync_summary jsonb)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE impact jsonb; result record; before_ids uuid[]; actual jsonb; school uuid:=public.current_tenant_escola_id(); year_number integer;
BEGIN
 IF school IS DISTINCT FROM p_school OR school IS NULL OR public.safe_auth_uid() IS NULL
 OR public.klasse_auth_session_live() IS DISTINCT FROM true
 OR public.curriculo_self_service_allowed_v1(school) IS DISTINCT FROM true
 THEN RAISE EXCEPTION 'ACADEMIC_CONTEXT_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_expected_digest IS NULL OR p_expected_digest !~ '^[0-9a-f]{32}$'
 THEN RAISE EXCEPTION 'CURRICULUM_IMPACT_CONFIRM_REQUIRED' USING ERRCODE='22023'; END IF;
 IF current_setting('transaction_isolation') <> 'read committed'
 THEN RAISE EXCEPTION 'ACADEMIC_CONTEXT_RETRY' USING ERRCODE='40001'; END IF;
 -- Same lock order and exact keys as curriculo_publish_atomic_v2.
 IF NOT pg_try_advisory_xact_lock(hashtextextended(school::text||':'||p_course::text||':'||p_year::text,0))
 THEN RAISE EXCEPTION 'ACADEMIC_CONTEXT_RETRY' USING ERRCODE='40001'; END IF;
 IF NOT pg_try_advisory_xact_lock(hashtextextended('klasse:teacher-assign:'||school::text,0))
 THEN RAISE EXCEPTION 'ACADEMIC_CONTEXT_RETRY' USING ERRCODE='40001'; END IF;
 impact:=internal.curriculum_assessment_impact_v1(school,p_course,p_year,p_version,p_class);
 IF impact->>'digest' IS DISTINCT FROM p_expected_digest
 THEN RAISE EXCEPTION 'CURRICULUM_IMPACT_STALE' USING ERRCODE='40001'; END IF;
 SELECT ano INTO STRICT year_number FROM public.anos_letivos WHERE id=p_year AND escola_id=school AND ativo;
 WITH cohorts AS MATERIALIZED (
  SELECT t.id FROM public.turmas t WHERE t.escola_id=school AND t.curso_id=p_course AND t.ano_letivo_id=p_year AND (p_class IS NULL OR t.classe_id=p_class)
 ), offerings AS MATERIALIZED (
  SELECT td.id FROM public.turma_disciplinas td JOIN cohorts t ON t.id=td.turma_id WHERE td.escola_id=school
 ), existing AS MATERIALIZED (
  SELECT a.id FROM public.avaliacoes a JOIN offerings td ON td.id=a.turma_disciplina_id
  WHERE a.escola_id=school AND a.ano_letivo=year_number LIMIT 100001
 )
 SELECT coalesce(array_agg(id),ARRAY[]::uuid[]) INTO before_ids FROM existing;
 IF cardinality(before_ids)>100000 THEN RAISE EXCEPTION 'CURRICULUM_IMPACT_SCOPE_REVIEW_REQUIRED' USING ERRCODE='23514'; END IF;
 SELECT * INTO STRICT result FROM public.curriculo_publish_atomic_v2(school,p_course,p_year,p_version,false,p_class);
 IF result.ok IS TRUE THEN
  WITH cohorts AS MATERIALIZED (
   SELECT t.id,t.nome FROM public.turmas t WHERE t.escola_id=school AND t.curso_id=p_course AND t.ano_letivo_id=p_year AND (p_class IS NULL OR t.classe_id=p_class)
  ), offerings AS MATERIALIZED (
   SELECT td.id,td.turma_id,td.curso_matriz_id FROM public.turma_disciplinas td JOIN cohorts t ON t.id=td.turma_id WHERE td.escola_id=school
  ), created AS MATERIALIZED (
   SELECT a.turma_disciplina_id,a.periodo_letivo_id,a.trimestre,a.tipo,a.nota_max,a.peso FROM public.avaliacoes a JOIN offerings td ON td.id=a.turma_disciplina_id
   WHERE a.escola_id=school AND a.ano_letivo=year_number AND NOT a.id=ANY(before_ids)
  )
  SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.turma_id,q.disciplina_id,q.trimestre,q.tipo,q.periodo_letivo_id),'[]'::jsonb) INTO actual FROM (
   SELECT t.id turma_id,t.nome turma_nome,cm.disciplina_id,dc.nome disciplina_nome,a.periodo_letivo_id,a.trimestre,a.tipo,a.nota_max,a.peso
   FROM created a JOIN offerings td ON td.id=a.turma_disciplina_id JOIN cohorts t ON t.id=td.turma_id
   JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=school
   JOIN public.disciplinas_catalogo dc ON dc.id=cm.disciplina_id AND dc.escola_id=school
  ) q;
  IF actual IS DISTINCT FROM impact->'items' OR (result.sync_summary->>'assessments_created')::integer IS DISTINCT FROM jsonb_array_length(actual)
  THEN RAISE EXCEPTION 'CURRICULUM_IMPACT_CHANGED' USING ERRCODE='40001'; END IF;
 END IF;
 RETURN QUERY SELECT result.ok,result.message,result.published_curriculo_id,result.previous_published_curriculo_id,result.pendencias,result.pendencias_count,result.sync_summary;
END $function$;

REVOKE ALL ON FUNCTION public.curriculo_publication_impact_v1(uuid,uuid,uuid,integer,uuid) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.curriculo_publish_reviewed_v1(uuid,uuid,uuid,integer,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.curriculo_publication_impact_v1(uuid,uuid,uuid,integer,uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.curriculo_publish_reviewed_v1(uuid,uuid,uuid,integer,uuid,text) TO authenticated;

-- Generic direct publication retired for browser roles; preserve the owner
-- and privileged service contracts. Specialized writers below use reviewed publication.
REVOKE EXECUTE ON FUNCTION public.curriculo_publish_atomic_v2(uuid,uuid,uuid,integer,boolean,uuid) FROM PUBLIC,anon,authenticated;
-- Bind specialized replacement to the exact hosted baseline; never overwrite
-- a divergent writer. This candidate is applied incrementally and once.
DO $specialized_baseline$
BEGIN
 IF md5(pg_get_functiondef('public.curriculo_atomic_edit_v1(uuid,uuid,uuid,uuid,uuid,uuid,integer,integer[],boolean,boolean,text,text,jsonb)'::regprocedure)) IS DISTINCT FROM 'f4530d280ab627ab27fbe9b5359e78d3'
 OR md5(pg_get_functiondef('public.curriculo_self_service_batch_v1(uuid,uuid,jsonb,uuid,jsonb,text)'::regprocedure)) NOT IN ('e41205cb4d4611adf3c0fa8e0a3ef4ca','dd83e34ae5d83eb6847ba1373c33ea5d')
 THEN RAISE EXCEPTION 'CURRICULUM_SPECIALIZED_BASELINE_DRIFT'; END IF;
END $specialized_baseline$;

CREATE OR REPLACE FUNCTION public.curriculo_atomic_edit_v1(p_escola_id uuid, p_ano_letivo_id uuid, p_curso_id uuid, p_classe_id uuid, p_matrix_id uuid, p_expected_curriculo_id uuid, p_carga integer, p_periodos integer[], p_horario boolean, p_media boolean, p_classificacao text, p_action text DEFAULT 'edit'::text, p_options jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_old public.curso_matriz%ROWTYPE; v_draft jsonb; v_draft_id uuid;
 v_version integer; v_pub record; v_count integer; v_catalog record;
 v_subject uuid; v_name text; v_norm text; v_sigla text; v_area text; v_evaluable boolean;
 v_mode text; v_model uuid; v_base uuid; v_group text; v_ids uuid[]; v_group_result jsonb; v_exits jsonb; v_removed uuid[]; v_exit_count integer; v_pending uuid; v_review_impact jsonb;
BEGIN
 IF public.safe_auth_uid() IS NULL OR public.klasse_auth_session_live() IS DISTINCT FROM true
 OR p_escola_id IS NULL OR public.current_tenant_escola_id() IS DISTINCT FROM p_escola_id
 OR public.curriculo_self_service_allowed_v1(p_escola_id) IS DISTINCT FROM true
 THEN RAISE EXCEPTION 'CURRICULO_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_action IS NULL OR p_action NOT IN ('edit','create','remove','group','load') OR jsonb_typeof(p_options) IS DISTINCT FROM 'object'
 OR p_ano_letivo_id IS NULL OR p_curso_id IS NULL OR p_classe_id IS NULL OR p_expected_curriculo_id IS NULL
 OR (p_action IN ('edit','remove') AND p_matrix_id IS NULL)
 OR (p_action IN ('edit','create') AND (p_carga IS NULL OR p_carga NOT BETWEEN 1 AND 40
 OR p_horario IS NULL OR p_media IS NULL OR p_classificacao IS NULL
 OR p_classificacao NOT IN ('core','complementar','optativa')
 OR p_periodos IS NULL OR cardinality(p_periodos) NOT BETWEEN 1 AND 3
 OR array_ndims(p_periodos) IS DISTINCT FROM 1
 OR EXISTS(SELECT 1 FROM unnest(p_periodos) n WHERE n IS NULL OR n NOT BETWEEN 1 AND 3)
 OR cardinality(p_periodos)<>(SELECT count(DISTINCT n) FROM unnest(p_periodos) n)))
 THEN RAISE EXCEPTION 'CURRICULO_INPUT_INVALID' USING ERRCODE='22023'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.anos_letivos y WHERE y.id=p_ano_letivo_id AND y.escola_id=p_escola_id AND y.ativo)
 OR NOT EXISTS(SELECT 1 FROM public.classes c WHERE c.id=p_classe_id AND c.escola_id=p_escola_id
   AND c.curso_id=p_curso_id AND (c.ano_letivo_id IS NULL OR c.ano_letivo_id=p_ano_letivo_id))
 THEN RAISE EXCEPTION 'CURRICULO_SCOPE_INVALID' USING ERRCODE='23514'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_escola_id::text||':'||p_curso_id::text||':'||p_ano_letivo_id::text,0));
 IF NOT pg_try_advisory_xact_lock(hashtextextended('klasse:teacher-assign:'||p_escola_id::text,0))
 THEN RAISE EXCEPTION 'ACADEMIC_CONTEXT_RETRY' USING ERRCODE='PT409'; END IF;

 IF p_action='load' THEN
  -- Scope, live session and canonical locks have already been checked.
  IF p_matrix_id IS NULL OR p_carga IS NULL OR p_carga NOT BETWEEN 1 AND 40
   OR p_periodos IS NOT NULL OR p_horario IS NOT NULL OR p_media IS NOT NULL OR p_classificacao IS NOT NULL
   OR NOT (p_options ? 'actorId') OR (SELECT count(*) FROM jsonb_object_keys(p_options))<>1
   OR (p_options->>'actorId')::uuid IS DISTINCT FROM public.safe_auth_uid()
  THEN RAISE EXCEPTION 'CURRICULO_INPUT_INVALID' USING ERRCODE='22023'; END IF;
  -- Only the current official matrix is a source. Never select a pending draft.
  SELECT m.* INTO v_old FROM public.curso_matriz m
   JOIN public.curso_curriculos cc ON cc.id=m.curso_curriculo_id AND cc.escola_id=m.escola_id
   WHERE m.id=p_matrix_id AND m.escola_id=p_escola_id AND m.curso_id=p_curso_id AND m.classe_id=p_classe_id
    AND m.ativo AND m.entra_no_horario IS TRUE AND cc.id=p_expected_curriculo_id
    AND cc.status='published' AND cc.curso_id=p_curso_id AND cc.classe_id=p_classe_id AND cc.ano_letivo_id=p_ano_letivo_id
   FOR SHARE OF m,cc;
  IF NOT FOUND THEN RAISE EXCEPTION 'CURRICULO_CHANGED' USING ERRCODE='PT409'; END IF;
  IF v_old.carga_horaria_semanal IS NOT DISTINCT FROM p_carga AND v_old.carga_horaria IS NOT DISTINCT FROM p_carga
  THEN RETURN jsonb_build_object('ok',true,'unchanged',true); END IF;
  IF (SELECT count(*) FROM public.curso_curriculos cc WHERE cc.escola_id=p_escola_id AND cc.curso_id=p_curso_id
   AND cc.classe_id=p_classe_id AND cc.ano_letivo_id=p_ano_letivo_id AND cc.status='draft')>1
  THEN RAISE EXCEPTION 'CURRICULO_DRAFT_PENDING' USING ERRCODE='23514'; END IF;
  SELECT cc.id INTO v_pending FROM public.curso_curriculos cc WHERE cc.escola_id=p_escola_id AND cc.curso_id=p_curso_id
   AND cc.classe_id=p_classe_id AND cc.ano_letivo_id=p_ano_letivo_id AND cc.status='draft' FOR UPDATE;
  -- Keep the existing draft identity and its matrix IDs. A second draft is
  -- transient and invisible outside this locked transaction.
  SELECT coalesce(max(cc.version),0)+1 INTO v_version FROM public.curso_curriculos cc
   WHERE cc.escola_id=p_escola_id AND cc.curso_id=p_curso_id AND cc.classe_id=p_classe_id AND cc.ano_letivo_id=p_ano_letivo_id;
  INSERT INTO public.curso_curriculos(escola_id,curso_id,classe_id,ano_letivo_id,version,status,created_by)
   VALUES(p_escola_id,p_curso_id,p_classe_id,p_ano_letivo_id,v_version,'draft',public.safe_auth_uid()) RETURNING id INTO v_draft_id;
  -- Same columns as the canonical ensure-editable clone, including choice
  -- group, preset and all evaluation semantics. Only the selected load changes.
  INSERT INTO public.curso_matriz(escola_id,curso_id,classe_id,disciplina_id,curso_curriculo_id,
   carga_horaria,obrigatoria,ordem,ativo,carga_horaria_semanal,classificacao,periodos_ativos,
   entra_no_horario,avaliacao_mode,avaliacao_modelo_id,avaliacao_disciplina_id,status_completude,
   status_horario,status_avaliacao,conta_para_media_med,preset_subject_id,modelo_excecao_id,grupo_opcao_turma)
  SELECT m.escola_id,m.curso_id,m.classe_id,m.disciplina_id,v_draft_id,
   CASE WHEN m.id=p_matrix_id THEN p_carga ELSE m.carga_horaria END,
   m.obrigatoria,m.ordem,m.ativo,CASE WHEN m.id=p_matrix_id THEN p_carga ELSE m.carga_horaria_semanal END,
   m.classificacao,m.periodos_ativos,m.entra_no_horario,m.avaliacao_mode,m.avaliacao_modelo_id,m.avaliacao_disciplina_id,
   m.status_completude,m.status_horario,m.status_avaliacao,m.conta_para_media_med,m.preset_subject_id,m.modelo_excecao_id,m.grupo_opcao_turma
  FROM public.curso_matriz m WHERE m.escola_id=p_escola_id AND m.curso_id=p_curso_id
   AND m.classe_id=p_classe_id AND m.curso_curriculo_id=p_expected_curriculo_id;
  GET DIAGNOSTICS v_count=ROW_COUNT;
  IF v_count<1 OR v_count<>(SELECT count(*) FROM public.curso_matriz WHERE escola_id=p_escola_id AND curso_curriculo_id=p_expected_curriculo_id)
   OR EXISTS(
     SELECT 1 FROM public.curso_matriz o FULL JOIN public.curso_matriz n
      ON n.curso_curriculo_id=v_draft_id AND n.escola_id=o.escola_id AND n.disciplina_id=o.disciplina_id
     WHERE o.curso_curriculo_id=p_expected_curriculo_id
      AND (n.id IS NULL OR
      (to_jsonb(o)-ARRAY['id','curso_curriculo_id','created_at','carga_horaria','carga_horaria_semanal','status_completude','status_horario','status_avaliacao'])
      IS DISTINCT FROM
      (to_jsonb(n)-ARRAY['id','curso_curriculo_id','created_at','carga_horaria','carga_horaria_semanal','status_completude','status_horario','status_avaliacao'])
      OR (n.carga_horaria,n.carga_horaria_semanal) IS DISTINCT FROM
      (CASE WHEN o.id=p_matrix_id THEN p_carga ELSE o.carga_horaria END,
       CASE WHEN o.id=p_matrix_id THEN p_carga ELSE o.carga_horaria_semanal END)))
  THEN RAISE EXCEPTION 'CURRICULO_CHANGED' USING ERRCODE='PT409'; END IF;
  -- Never invoke the broad publication path or bypass offering/evidence guards.
  v_review_impact:=internal.curriculum_assessment_impact_v1(p_escola_id,p_curso_id,p_ano_letivo_id,v_version,p_classe_id);
  IF (v_review_impact->>'assessments_created')::integer IS DISTINCT FROM 0 THEN
   RAISE EXCEPTION 'CURRICULUM_IMPACT_CONFIRM_REQUIRED' USING ERRCODE='23514';
  END IF;
  SELECT * INTO STRICT v_pub FROM public.curriculo_publish_reviewed_v1(p_escola_id,p_curso_id,p_ano_letivo_id,v_version,p_classe_id,v_review_impact->>'digest');
  IF v_pub.ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'CURRICULO_PUBLICATION_REJECTED' USING ERRCODE='23514'; END IF;
  IF v_pub.published_curriculo_id IS DISTINCT FROM v_draft_id THEN RAISE EXCEPTION 'CURRICULO_CHANGED' USING ERRCODE='PT409'; END IF;
  IF v_pending IS NOT NULL THEN
   -- Rebase only unchanged load fields. A deliberately edited pending value
   -- or removed subject remains pending, not overwritten or published.
   UPDATE public.curso_matriz m SET carga_horaria=p_carga,carga_horaria_semanal=p_carga
    WHERE m.escola_id=p_escola_id AND m.curso_curriculo_id=v_pending AND m.disciplina_id=v_old.disciplina_id
     AND (m.carga_horaria,m.carga_horaria_semanal) IS NOT DISTINCT FROM (v_old.carga_horaria,v_old.carga_horaria_semanal);
   UPDATE public.curso_curriculos cc SET version=v_version+1
    WHERE cc.id=v_pending AND cc.escola_id=p_escola_id AND cc.status='draft';
   GET DIAGNOSTICS v_count=ROW_COUNT;
   IF v_count<>1 THEN RAISE EXCEPTION 'CURRICULO_CHANGED' USING ERRCODE='PT409'; END IF;
  END IF;
  RETURN jsonb_build_object('ok',true,'unchanged',false,'version',v_version,'publishedId',v_draft_id,
   'pendingPreserved',v_pending IS NOT NULL,'sync',v_pub.sync_summary);
 END IF;
 IF EXISTS(SELECT 1 FROM public.curso_curriculos cc WHERE cc.escola_id=p_escola_id AND cc.curso_id=p_curso_id
 AND cc.classe_id=p_classe_id AND cc.ano_letivo_id=p_ano_letivo_id AND cc.status='draft')
 THEN RAISE EXCEPTION 'CURRICULO_DRAFT_PENDING' USING ERRCODE='23514'; END IF;
 IF (SELECT count(*) FROM public.curso_curriculos cc WHERE cc.escola_id=p_escola_id AND cc.curso_id=p_curso_id
 AND cc.classe_id=p_classe_id AND cc.ano_letivo_id=p_ano_letivo_id AND cc.status='published')<>1
 OR NOT EXISTS(SELECT 1 FROM public.curso_curriculos cc WHERE cc.id=p_expected_curriculo_id
 AND cc.escola_id=p_escola_id AND cc.curso_id=p_curso_id AND cc.classe_id=p_classe_id
 AND cc.ano_letivo_id=p_ano_letivo_id AND cc.status='published')
 THEN RAISE EXCEPTION 'CURRICULO_CHANGED' USING ERRCODE='PT409'; END IF;
 IF p_action IN ('edit','remove') THEN
 SELECT m.* INTO v_old FROM public.curso_matriz m
 JOIN public.curso_curriculos cc ON cc.id=m.curso_curriculo_id AND cc.escola_id=m.escola_id
 JOIN public.disciplinas_catalogo d ON d.id=m.disciplina_id AND d.escola_id=m.escola_id
 LEFT JOIN public.curriculum_preset_subjects ps ON ps.id=m.preset_subject_id
 WHERE m.id=p_matrix_id AND m.escola_id=p_escola_id AND m.curso_id=p_curso_id AND m.classe_id=p_classe_id
 AND cc.id=p_expected_curriculo_id AND cc.status='published' AND cc.curso_id=p_curso_id
 AND cc.classe_id=p_classe_id AND cc.ano_letivo_id=p_ano_letivo_id AND m.ativo
 AND coalesce(ps.subject_type,'core') IN ('core','eletivo','eletiva','optativa','complementar');
 IF NOT FOUND THEN RAISE EXCEPTION 'CURRICULO_SOURCE_REVIEW_REQUIRED' USING ERRCODE='23514'; END IF;
 v_subject:=v_old.disciplina_id;
 -- Lock all operational rows before deciding that removal has no live links.
 IF p_action='remove' THEN
  PERFORM 1 FROM public.turmas t WHERE t.escola_id=p_escola_id AND t.curso_id=p_curso_id
   AND t.classe_id=p_classe_id AND t.ano_letivo_id=p_ano_letivo_id ORDER BY t.id FOR UPDATE;
  PERFORM 1 FROM public.turma_disciplinas td JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id
   WHERE t.escola_id=p_escola_id AND t.curso_id=p_curso_id AND t.classe_id=p_classe_id AND t.ano_letivo_id=p_ano_letivo_id
   ORDER BY td.id FOR UPDATE OF td;
 END IF;
 IF p_action='remove' AND (v_old.grupo_opcao_turma IS NOT NULL OR EXISTS(
  SELECT 1 FROM public.curso_matriz m WHERE m.escola_id=p_escola_id AND m.curso_curriculo_id=p_expected_curriculo_id
  AND m.ativo AND m.avaliacao_disciplina_id=v_subject AND m.id<>v_old.id)
  OR EXISTS(SELECT 1 FROM public.turma_disciplinas td JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id
  JOIN public.curso_matriz m ON m.id=td.curso_matriz_id AND m.escola_id=td.escola_id
  WHERE t.escola_id=p_escola_id AND t.curso_id=p_curso_id AND t.classe_id=p_classe_id AND t.ano_letivo_id=p_ano_letivo_id
  AND t.status_validacao='ativo' AND t.status_fecho='ABERTO' AND m.disciplina_id=v_subject))
 THEN RAISE EXCEPTION 'CURRICULO_REMOVAL_REVIEW_REQUIRED' USING ERRCODE='23514'; END IF;
 END IF;
 IF p_action='create' THEN
  v_name:=btrim(p_options->>'nome'); v_sigla:=p_options->>'sigla'; v_area:=p_options->>'area';
  IF v_name IS NULL OR length(v_name) NOT BETWEEN 3 AND 180 OR v_sigla IS NULL OR v_sigla !~ '^[A-Z0-9_-]{2,12}$'
   OR length(coalesce(v_area,''))>180 OR jsonb_typeof(p_options->'isAvaliavel') IS DISTINCT FROM 'boolean'
  THEN RAISE EXCEPTION 'CURRICULO_INPUT_INVALID' USING ERRCODE='22023'; END IF;
  v_evaluable:=(p_options->>'isAvaliavel')::boolean;
  v_norm:=lower(regexp_replace(public.immutable_unaccent(v_name),'\s+',' ','g'));
  SELECT d.id,d.sigla,d.area,d.is_avaliavel INTO v_catalog FROM public.disciplinas_catalogo d
   WHERE d.escola_id=p_escola_id AND d.nome_norm=v_norm FOR SHARE;
  IF FOUND THEN
   IF (v_catalog.sigla,v_catalog.area,v_catalog.is_avaliavel) IS DISTINCT FROM (v_sigla,v_area,v_evaluable)
   THEN RAISE EXCEPTION 'CURRICULO_CATALOGUE_REVIEW_REQUIRED' USING ERRCODE='23514'; END IF;
   v_subject:=v_catalog.id;
  ELSE
   INSERT INTO public.disciplinas_catalogo(escola_id,nome,sigla,area,is_avaliavel)
   VALUES(p_escola_id,v_name,v_sigla,v_area,v_evaluable) ON CONFLICT(escola_id,nome_norm) DO NOTHING RETURNING id INTO v_subject;
   IF v_subject IS NULL THEN RAISE EXCEPTION 'CURRICULO_CHANGED' USING ERRCODE='PT409'; END IF;
  END IF;
  IF EXISTS(SELECT 1 FROM public.curso_matriz m WHERE m.escola_id=p_escola_id AND m.curso_curriculo_id=p_expected_curriculo_id AND m.disciplina_id=v_subject)
  THEN RAISE EXCEPTION 'CURRICULO_SUBJECT_ALREADY_PRESENT' USING ERRCODE='23514'; END IF;
 END IF;
 IF p_action IN ('edit','create') THEN
  v_mode:=coalesce(p_options->>'mode',CASE WHEN p_action='edit' THEN v_old.avaliacao_mode ELSE 'inherit_school' END);
  v_model:=CASE WHEN p_options ? 'mode' THEN (p_options->>'modelId')::uuid ELSE coalesce(v_old.modelo_excecao_id,v_old.avaliacao_modelo_id) END;
  v_base:=CASE WHEN p_options ? 'mode' THEN (p_options->>'baseId')::uuid ELSE v_old.avaliacao_disciplina_id END;
  IF v_mode IS NULL OR v_mode NOT IN ('inherit_school','custom','inherit_disciplina')
   OR (v_mode='inherit_school' AND (v_model IS NOT NULL OR v_base IS NOT NULL))
   OR (v_mode='custom' AND (v_base IS NOT NULL OR v_model IS NULL OR NOT EXISTS(
      SELECT 1 FROM public.modelos_avaliacao ma WHERE ma.id=v_model AND ma.escola_id=p_escola_id
      AND (ma.curso_id IS NULL OR ma.curso_id=p_curso_id) AND ma.tipo='trimestral'
      AND public.sum_component_pesos(ma.componentes)=100)))
   OR (v_mode='inherit_disciplina' AND (v_model IS NOT NULL OR v_base IS NULL OR v_base=v_subject OR NOT EXISTS(
      SELECT 1 FROM public.curso_matriz m JOIN public.disciplinas_catalogo d ON d.id=m.disciplina_id AND d.escola_id=m.escola_id
      WHERE m.escola_id=p_escola_id AND m.curso_curriculo_id=p_expected_curriculo_id AND m.ativo
      AND m.disciplina_id=v_base AND m.avaliacao_mode IN ('inherit_school','custom') AND d.is_avaliavel IS TRUE)))
  THEN RAISE EXCEPTION 'CURRICULO_EVALUATION_REVIEW_REQUIRED' USING ERRCODE='23514'; END IF;
  IF p_options ? 'mode' AND v_mode='inherit_disciplina' AND EXISTS(
     SELECT 1 FROM public.curso_matriz m WHERE m.escola_id=p_escola_id AND m.curso_curriculo_id=p_expected_curriculo_id
     AND m.ativo AND m.avaliacao_disciplina_id=v_subject)
  THEN RAISE EXCEPTION 'CURRICULO_EVALUATION_REVIEW_REQUIRED' USING ERRCODE='23514'; END IF;
  IF p_action='edit' AND v_old.grupo_opcao_turma IS NOT NULL AND p_classificacao<>'optativa'
  THEN RAISE EXCEPTION 'CURRICULAR_CHOICE_INVALID' USING ERRCODE='23514'; END IF;
  IF p_action='edit' AND v_old.carga_horaria_semanal IS NOT DISTINCT FROM p_carga AND v_old.carga_horaria IS NOT DISTINCT FROM p_carga
   AND v_old.periodos_ativos IS NOT DISTINCT FROM p_periodos AND v_old.entra_no_horario IS NOT DISTINCT FROM p_horario
   AND v_old.conta_para_media_med IS NOT DISTINCT FROM p_media AND v_old.classificacao IS NOT DISTINCT FROM p_classificacao
   AND v_old.avaliacao_mode IS NOT DISTINCT FROM v_mode
   AND v_old.modelo_excecao_id IS NOT DISTINCT FROM v_model AND v_old.avaliacao_disciplina_id IS NOT DISTINCT FROM v_base
  THEN RETURN jsonb_build_object('ok',true,'unchanged',true); END IF;
 END IF;
 IF p_action='group' THEN
  v_group:=p_options->>'group';
  IF jsonb_typeof(p_options->'disciplineIds') IS DISTINCT FROM 'array' OR v_group IS NULL OR v_group !~ '^[a-z][a-z0-9_-]{0,63}$'
  THEN RAISE EXCEPTION 'CURRICULAR_CHOICE_INVALID' USING ERRCODE='23514'; END IF;
  SELECT coalesce(array_agg(x::uuid),'{}'::uuid[]) INTO v_ids FROM jsonb_array_elements_text(p_options->'disciplineIds') x;
  IF cardinality(v_ids)>64 OR cardinality(v_ids)=1 OR (cardinality(v_ids)=0 AND NOT (p_options ? 'exits')) OR array_position(v_ids,NULL::uuid) IS NOT NULL
   OR cardinality(v_ids)<>(SELECT count(DISTINCT x) FROM unnest(v_ids) x)
  THEN RAISE EXCEPTION 'CURRICULAR_CHOICE_INVALID' USING ERRCODE='23514'; END IF;
  IF (SELECT count(*) FROM public.curso_matriz m LEFT JOIN public.curriculum_preset_subjects ps ON ps.id=m.preset_subject_id
    WHERE m.escola_id=p_escola_id AND m.curso_curriculo_id=p_expected_curriculo_id AND m.classe_id=p_classe_id AND m.ativo
    AND m.disciplina_id=ANY(v_ids) AND (m.grupo_opcao_turma IS NULL OR m.grupo_opcao_turma=v_group)
    AND coalesce(ps.subject_type,'core') IN ('core','eletivo','eletiva','optativa','complementar'))<>cardinality(v_ids)
  THEN RAISE EXCEPTION 'CURRICULAR_CHOICE_SUBJECT_INVALID' USING ERRCODE='23514'; END IF;
  -- Legacy callers remain additive; exact composition requires explicit exit dispositions.
  v_removed:='{}'::uuid[];
  IF p_options ? 'exits' THEN
   v_exits:=p_options->'exits';
   IF jsonb_typeof(v_exits) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'CURRICULAR_GROUP_EXIT_REQUIRED' USING ERRCODE='23514'; END IF;
   SELECT coalesce(array_agg(m.disciplina_id),'{}'::uuid[]) INTO v_removed
   FROM public.curso_matriz m WHERE m.escola_id=p_escola_id AND m.curso_curriculo_id=p_expected_curriculo_id
    AND m.classe_id=p_classe_id AND m.ativo AND m.grupo_opcao_turma=v_group AND NOT (m.disciplina_id=ANY(v_ids));
   SELECT count(*) INTO v_exit_count FROM jsonb_each_text(v_exits);
   IF cardinality(v_removed)>64 OR v_exit_count<>cardinality(v_removed)
    OR (cardinality(v_ids)=0 AND cardinality(v_removed)=0)
    OR EXISTS(SELECT 1 FROM jsonb_each_text(v_exits) e WHERE e.value IS NULL OR e.value NOT IN ('core','complementar','optativa','remove')
     OR NOT EXISTS(SELECT 1 FROM unnest(v_removed) d WHERE d::text=e.key))
   THEN RAISE EXCEPTION 'CURRICULAR_GROUP_EXIT_REQUIRED' USING ERRCODE='23514'; END IF;
   IF cardinality(v_removed)>0 THEN
    IF EXISTS(SELECT 1 FROM public.curso_matriz m LEFT JOIN public.curriculum_preset_subjects ps ON ps.id=m.preset_subject_id
     WHERE m.escola_id=p_escola_id AND m.curso_curriculo_id=p_expected_curriculo_id AND m.disciplina_id=ANY(v_removed)
     AND m.ativo AND coalesce(ps.subject_type,'core') NOT IN ('core','eletivo','eletiva','optativa','complementar'))
    THEN RAISE EXCEPTION 'CURRICULO_SOURCE_REVIEW_REQUIRED' USING ERRCODE='23514'; END IF;
    PERFORM 1 FROM public.turmas t WHERE t.escola_id=p_escola_id AND t.curso_id=p_curso_id
     AND t.classe_id=p_classe_id AND t.ano_letivo_id=p_ano_letivo_id ORDER BY t.id FOR UPDATE;
    PERFORM 1 FROM public.turma_disciplinas td JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id
     WHERE t.escola_id=p_escola_id AND t.curso_id=p_curso_id AND t.classe_id=p_classe_id AND t.ano_letivo_id=p_ano_letivo_id
     ORDER BY td.id FOR UPDATE OF td;
    -- Dissolution changes the choice contract of every live turma. A selected
    -- or offered outgoing alternative also requires explicit institutional review.
    IF EXISTS(SELECT 1 FROM public.turmas t WHERE t.escola_id=p_escola_id AND t.curso_id=p_curso_id
     AND t.classe_id=p_classe_id AND t.ano_letivo_id=p_ano_letivo_id AND t.status_validacao='ativo' AND t.status_fecho='ABERTO'
     AND (cardinality(v_ids)=0 OR EXISTS(SELECT 1 FROM unnest(v_removed) d WHERE d::text=t.opcoes_curriculares_turma->>v_group)
      OR EXISTS(SELECT 1 FROM public.turma_disciplinas td JOIN public.curso_matriz m ON m.id=td.curso_matriz_id AND m.escola_id=td.escola_id
       WHERE td.escola_id=t.escola_id AND td.turma_id=t.id AND m.disciplina_id=ANY(v_removed))))
    THEN RAISE EXCEPTION 'CURRICULAR_GROUP_LIVE_REVIEW_REQUIRED' USING ERRCODE='23514'; END IF;
    IF EXISTS(SELECT 1 FROM public.curso_matriz m WHERE m.escola_id=p_escola_id AND m.curso_curriculo_id=p_expected_curriculo_id
     AND m.ativo AND m.avaliacao_disciplina_id=ANY(v_removed) AND v_exits->>m.avaliacao_disciplina_id::text='remove'
     AND coalesce(v_exits->>m.disciplina_id::text,'')<>'remove')
    THEN RAISE EXCEPTION 'CURRICULO_REMOVAL_REVIEW_REQUIRED' USING ERRCODE='23514'; END IF;
   END IF;
  END IF;
  IF cardinality(v_removed)=0 AND NOT EXISTS(SELECT 1 FROM public.curso_matriz m WHERE m.escola_id=p_escola_id AND m.curso_curriculo_id=p_expected_curriculo_id
   AND m.disciplina_id=ANY(v_ids) AND (m.grupo_opcao_turma IS DISTINCT FROM v_group OR m.classificacao IS DISTINCT FROM 'optativa' OR m.obrigatoria IS DISTINCT FROM false))
  THEN RETURN jsonb_build_object('ok',true,'unchanged',true); END IF;
 END IF;
 v_draft:=public.curriculo_ensure_editable_class(p_escola_id,p_curso_id,p_classe_id,p_ano_letivo_id);
 IF (v_draft->>'createdDraft')::boolean IS DISTINCT FROM true
 THEN RAISE EXCEPTION 'CURRICULO_CHANGED' USING ERRCODE='PT409'; END IF;
 v_draft_id:=(v_draft->>'draftCurriculoId')::uuid;
 SELECT version INTO STRICT v_version FROM public.curso_curriculos cc WHERE cc.id=v_draft_id
 AND cc.escola_id=p_escola_id AND cc.curso_id=p_curso_id AND cc.classe_id=p_classe_id
 AND cc.ano_letivo_id=p_ano_letivo_id AND cc.status='draft';
 IF p_action='edit' THEN
  UPDATE public.curso_matriz SET carga_horaria=p_carga,carga_horaria_semanal=p_carga,
   periodos_ativos=p_periodos,entra_no_horario=p_horario,conta_para_media_med=p_media,
   classificacao=p_classificacao,obrigatoria=(p_classificacao='core'),status_completude='completo',
   avaliacao_mode=v_mode,avaliacao_modelo_id=CASE WHEN p_options ? 'mode' THEN v_model ELSE v_old.avaliacao_modelo_id END,
   modelo_excecao_id=v_model,avaliacao_disciplina_id=v_base
  WHERE escola_id=p_escola_id AND curso_id=p_curso_id AND classe_id=p_classe_id
   AND curso_curriculo_id=v_draft_id AND disciplina_id=v_subject AND ativo;
  GET DIAGNOSTICS v_count=ROW_COUNT;
  IF v_count<>1 THEN RAISE EXCEPTION 'CURRICULO_CHANGED' USING ERRCODE='PT409'; END IF;
 ELSIF p_action='create' THEN
  INSERT INTO public.curso_matriz(escola_id,curso_id,classe_id,curso_curriculo_id,disciplina_id,carga_horaria,carga_horaria_semanal,
   periodos_ativos,entra_no_horario,conta_para_media_med,classificacao,obrigatoria,ativo,status_completude,
   avaliacao_mode,avaliacao_modelo_id,modelo_excecao_id,avaliacao_disciplina_id)
  VALUES(p_escola_id,p_curso_id,p_classe_id,v_draft_id,v_subject,p_carga,p_carga,p_periodos,p_horario,p_media,
   p_classificacao,p_classificacao='core',true,'completo',v_mode,v_model,v_model,v_base);
 ELSIF p_action='remove' THEN
  DELETE FROM public.curso_matriz WHERE escola_id=p_escola_id AND curso_id=p_curso_id AND classe_id=p_classe_id
   AND curso_curriculo_id=v_draft_id AND disciplina_id=v_subject AND ativo;
  GET DIAGNOSTICS v_count=ROW_COUNT;
  IF v_count<>1 OR NOT EXISTS(SELECT 1 FROM public.curso_matriz m WHERE m.escola_id=p_escola_id AND m.curso_curriculo_id=v_draft_id AND m.ativo)
  THEN RAISE EXCEPTION 'CURRICULO_REMOVAL_REVIEW_REQUIRED' USING ERRCODE='23514'; END IF;
 ELSE
  IF cardinality(v_removed)>0 THEN
   -- Only the new draft is changed. Archived matrices and catalogue stay intact.
   UPDATE public.curso_matriz m SET grupo_opcao_turma=NULL,classificacao=v_exits->>m.disciplina_id::text,
    obrigatoria=(v_exits->>m.disciplina_id::text='core')
   WHERE m.escola_id=p_escola_id AND m.curso_id=p_curso_id AND m.classe_id=p_classe_id
    AND m.curso_curriculo_id=v_draft_id AND m.ativo AND m.grupo_opcao_turma=v_group
    AND m.disciplina_id=ANY(v_removed) AND v_exits->>m.disciplina_id::text<>'remove';
   GET DIAGNOSTICS v_count=ROW_COUNT;
   DELETE FROM public.curso_matriz m WHERE m.escola_id=p_escola_id AND m.curso_id=p_curso_id AND m.classe_id=p_classe_id
    AND m.curso_curriculo_id=v_draft_id AND m.ativo AND m.grupo_opcao_turma=v_group
    AND m.disciplina_id=ANY(v_removed) AND v_exits->>m.disciplina_id::text='remove';
   GET DIAGNOSTICS v_exit_count=ROW_COUNT;
   IF v_count+v_exit_count<>cardinality(v_removed) OR NOT EXISTS(SELECT 1 FROM public.curso_matriz m
    WHERE m.escola_id=p_escola_id AND m.curso_curriculo_id=v_draft_id AND m.ativo)
   THEN RAISE EXCEPTION 'CURRICULO_REMOVAL_REVIEW_REQUIRED' USING ERRCODE='23514'; END IF;
  END IF;
  IF cardinality(v_ids)>0 THEN
   v_group_result:=public.curriculo_assign_cohort_group(p_escola_id,p_curso_id,p_classe_id,p_ano_letivo_id,v_draft_id,v_group,v_ids);
   IF v_group_result->>'ok' IS DISTINCT FROM 'true' OR (v_group_result->>'draftCurriculoId')::uuid IS DISTINCT FROM v_draft_id
   THEN RAISE EXCEPTION 'CURRICULAR_CHOICE_SUBJECT_INVALID' USING ERRCODE='23514'; END IF;
  END IF;
 END IF;
 v_review_impact:=internal.curriculum_assessment_impact_v1(p_escola_id,p_curso_id,p_ano_letivo_id,v_version,p_classe_id);
 IF (v_review_impact->>'assessments_created')::integer>0 THEN
  RETURN jsonb_build_object('ok',true,'unchanged',false,'reviewRequired',true,'draftId',v_draft_id,'version',v_version,'assessments',v_review_impact->'assessments_created');
 END IF;
 SELECT * INTO STRICT v_pub FROM public.curriculo_publish_reviewed_v1(p_escola_id,p_curso_id,p_ano_letivo_id,v_version,p_classe_id,v_review_impact->>'digest');
 IF v_pub.ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'CURRICULO_PUBLICATION_REJECTED' USING ERRCODE='23514'; END IF;
 IF v_pub.published_curriculo_id IS DISTINCT FROM v_draft_id THEN RAISE EXCEPTION 'CURRICULO_CHANGED' USING ERRCODE='PT409'; END IF;
 RETURN jsonb_build_object('ok',true,'unchanged',false,'version',v_version,'publishedId',v_pub.published_curriculo_id,'sync',v_pub.sync_summary);
END $function$;
CREATE OR REPLACE FUNCTION public.curriculo_self_service_batch_v1(p_escola_id uuid, p_ano_letivo_id uuid, p_scopes jsonb, p_source_id uuid, p_subjects jsonb, p_expected text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
 s record; n record; v_curr uuid; v_draft uuid; v_version integer;
 v_scope_count integer; v_subject_count integer; v_count integer;
 v_published jsonb:='[]'::jsonb; v_preview jsonb:='[]'::jsonb; v_token text; v_target uuid; v_pub record;
 v_inserted integer:=0; v_updated integer:=0; v_retained integer:=0;
 v_subjects jsonb; v_scope_list jsonb; v_catalogue jsonb; v_draft_result jsonb;
 v_draft_only boolean; v_prepared jsonb:='[]'::jsonb; v_review_impact jsonb; v_review_required boolean:=false;
BEGIN
 IF NOT public.curriculo_self_service_allowed_v1(p_escola_id)
 THEN RAISE EXCEPTION 'CURRICULO_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.anos_letivos WHERE id=p_ano_letivo_id AND escola_id=p_escola_id AND ativo)
 THEN RAISE EXCEPTION 'CURRICULUM_YEAR_NOT_ACTIVE' USING ERRCODE='23514'; END IF;
 IF jsonb_typeof(p_scopes) IS DISTINCT FROM 'array' OR jsonb_typeof(p_subjects) IS DISTINCT FROM 'array'
 THEN RAISE EXCEPTION 'CURRICULO_INPUT_INVALID' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_scopes) x WHERE x ? 'draftOnly' AND jsonb_typeof(x->'draftOnly') IS DISTINCT FROM 'boolean')
 THEN RAISE EXCEPTION 'CURRICULO_INPUT_INVALID' USING ERRCODE='22023'; END IF;
 v_draft_only:=coalesce((p_scopes->0->>'draftOnly')::boolean,false);
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_scopes) x WHERE coalesce((x->>'draftOnly')::boolean,false) IS DISTINCT FROM v_draft_only)
 THEN RAISE EXCEPTION 'CURRICULO_INPUT_INVALID' USING ERRCODE='22023'; END IF;
 v_scope_count:=jsonb_array_length(p_scopes); v_subject_count:=jsonb_array_length(p_subjects);
 IF v_scope_count NOT BETWEEN 1 AND 30 OR v_subject_count NOT BETWEEN 1 AND 8
 THEN RAISE EXCEPTION 'CURRICULO_INPUT_INVALID' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_to_recordset(p_scopes) AS x("cursoId" uuid,"classeId" uuid)
 WHERE x."cursoId" IS NULL OR x."classeId" IS NULL)
 OR (SELECT count(DISTINCT x."classeId") FROM jsonb_to_recordset(p_scopes) AS x("classeId" uuid))<>v_scope_count
 THEN RAISE EXCEPTION 'CURRICULO_SCOPE_INVALID' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_to_recordset(p_subjects) AS x(nome text,carga integer,classificacao text)
 WHERE nome IS NULL OR length(btrim(nome)) NOT BETWEEN 3 AND 180 OR carga IS NULL OR carga NOT BETWEEN 1 AND 40
 OR classificacao IS NULL OR classificacao NOT IN ('core','optativa','complementar'))
 THEN RAISE EXCEPTION 'CURRICULO_SUBJECT_INVALID' USING ERRCODE='22023'; END IF;
 SELECT jsonb_agg(jsonb_build_object('nome',btrim(x.nome),'norm',lower(regexp_replace(public.immutable_unaccent(btrim(x.nome)),'\s+',' ','g')),
 'carga',x.carga,'classificacao',x.classificacao) ORDER BY lower(regexp_replace(public.immutable_unaccent(btrim(x.nome)),'\s+',' ','g')))
 INTO v_subjects FROM jsonb_to_recordset(p_subjects) AS x(nome text,carga integer,classificacao text);
 IF (SELECT count(DISTINCT x->>'norm') FROM jsonb_array_elements(v_subjects) x)<>v_subject_count
 THEN RAISE EXCEPTION 'CURRICULO_SUBJECT_DUPLICATE' USING ERRCODE='22023'; END IF;
 SELECT jsonb_agg(to_jsonb(x) ORDER BY x."cursoId",x."classeId") INTO v_scope_list
 FROM jsonb_to_recordset(p_scopes) AS x("cursoId" uuid,"classeId" uuid);
 -- Match existing canonical lock order across all courses before any write.
 IF p_expected IS NOT NULL THEN
  FOR s IN SELECT DISTINCT x."cursoId" AS curso FROM jsonb_to_recordset(v_scope_list) AS x("cursoId" uuid) ORDER BY 1 LOOP
   PERFORM pg_advisory_xact_lock(hashtextextended(p_escola_id::text||':'||s.curso::text||':'||p_ano_letivo_id::text,0));
  END LOOP;
  IF NOT pg_try_advisory_xact_lock(hashtextextended('klasse:teacher-assign:'||p_escola_id::text,0))
  THEN RAISE EXCEPTION 'ACADEMIC_CONTEXT_RETRY' USING ERRCODE='40001'; END IF;
  -- Existing catalogue identities must not change between review and materialization.
  PERFORM 1 FROM public.disciplinas_catalogo d WHERE d.escola_id=p_escola_id
    AND (d.id=p_source_id OR d.nome_norm IN (SELECT x->>'norm' FROM jsonb_array_elements(v_subjects) x))
    ORDER BY d.id FOR SHARE;
 END IF;
 IF p_source_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.disciplinas_catalogo WHERE id=p_source_id AND escola_id=p_escola_id)
 THEN RAISE EXCEPTION 'CURRICULO_SOURCE_INVALID' USING ERRCODE='22023'; END IF;
 FOR s IN SELECT x."cursoId" AS curso,x."classeId" AS classe FROM jsonb_to_recordset(v_scope_list) AS x("cursoId" uuid,"classeId" uuid) ORDER BY 1,2 LOOP
  IF NOT EXISTS(SELECT 1 FROM public.classes c WHERE c.id=s.classe AND c.curso_id=s.curso AND c.escola_id=p_escola_id
    AND (c.ano_letivo_id IS NULL OR c.ano_letivo_id=p_ano_letivo_id))
  THEN RAISE EXCEPTION 'CURRICULO_SCOPE_INVALID' USING ERRCODE='23514',DETAIL=s.classe::text; END IF;
  IF NOT v_draft_only AND EXISTS(SELECT 1 FROM public.curso_curriculos cc WHERE cc.escola_id=p_escola_id AND cc.curso_id=s.curso
   AND cc.classe_id=s.classe AND cc.ano_letivo_id=p_ano_letivo_id AND cc.status='draft')
  THEN RAISE EXCEPTION 'CURRICULO_DRAFT_PENDING' USING ERRCODE='23514',DETAIL=s.classe::text; END IF;
  SELECT cc.id INTO v_curr FROM public.curso_curriculos cc WHERE cc.escola_id=p_escola_id AND cc.curso_id=s.curso
   AND cc.classe_id=s.classe AND cc.ano_letivo_id=p_ano_letivo_id AND cc.status=CASE WHEN v_draft_only THEN 'draft'::public.curriculo_status ELSE 'published'::public.curriculo_status END;
  IF v_curr IS NULL OR (SELECT count(*) FROM public.curso_curriculos cc WHERE cc.escola_id=p_escola_id AND cc.curso_id=s.curso AND cc.classe_id=s.classe AND cc.ano_letivo_id=p_ano_letivo_id AND cc.status=CASE WHEN v_draft_only THEN 'draft'::public.curriculo_status ELSE 'published'::public.curriculo_status END)<>1 THEN RAISE EXCEPTION 'CURRICULO_SCOPE_INVALID' USING ERRCODE='23514',DETAIL=s.classe::text; END IF;
  IF p_source_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.curso_matriz m
    JOIN public.disciplinas_catalogo d ON d.id=m.disciplina_id AND d.escola_id=m.escola_id
    LEFT JOIN public.curriculum_preset_subjects ps ON ps.id=m.preset_subject_id
    WHERE m.escola_id=p_escola_id AND m.curso_curriculo_id=v_curr AND m.classe_id=s.classe AND m.curso_id=s.curso
    AND m.disciplina_id=p_source_id AND m.ativo AND m.grupo_opcao_turma IS NULL
    AND m.avaliacao_mode='inherit_school' AND m.modelo_excecao_id IS NULL
    AND coalesce(ps.subject_type,'core') IN ('core','eletivo','eletiva','optativa','complementar'))
  THEN RAISE EXCEPTION 'CURRICULO_SOURCE_REVIEW_REQUIRED' USING ERRCODE='23514',DETAIL=s.classe::text; END IF;
  IF EXISTS(SELECT 1 FROM public.curso_matriz m JOIN public.disciplinas_catalogo d ON d.id=m.disciplina_id AND d.escola_id=m.escola_id
    JOIN jsonb_array_elements(v_subjects) j ON d.nome_norm=j->>'norm'
    WHERE m.escola_id=p_escola_id AND m.curso_curriculo_id=v_curr)
  THEN RAISE EXCEPTION 'CURRICULO_SUBJECT_ALREADY_PRESENT' USING ERRCODE='23514',DETAIL=s.classe::text; END IF;
  IF p_source_id IS NOT NULL AND EXISTS(SELECT 1 FROM public.curso_matriz m WHERE m.escola_id=p_escola_id
    AND m.curso_curriculo_id=v_curr AND m.ativo AND m.avaliacao_disciplina_id=p_source_id AND m.disciplina_id<>p_source_id)
  THEN RAISE EXCEPTION 'CURRICULO_SOURCE_REVIEW_REQUIRED' USING ERRCODE='23514',DETAIL=s.classe::text; END IF;
  SELECT count(*)::integer INTO v_count FROM public.turmas t WHERE t.escola_id=p_escola_id AND t.curso_id=s.curso
    AND t.classe_id=s.classe AND t.ano_letivo_id=p_ano_letivo_id AND t.status_validacao='ativo' AND t.status_fecho='ABERTO';
  v_preview:=v_preview||jsonb_build_array(jsonb_build_object('cursoId',s.curso,'classeId',s.classe,'curriculoId',v_curr,'turmas',v_count,
    'matrixRevision',(SELECT md5(coalesce(jsonb_agg(to_jsonb(m) ORDER BY m.id),'[]'::jsonb)::text)
      FROM public.curso_matriz m WHERE m.escola_id=p_escola_id AND m.curso_curriculo_id=v_curr)));
 END LOOP;
 -- Include catalogue resolution in revision, so a changed target cannot be silently substituted.
 SELECT coalesce(jsonb_agg(to_jsonb(d) ORDER BY d.id),'[]'::jsonb) INTO v_catalogue
 FROM public.disciplinas_catalogo d WHERE d.escola_id=p_escola_id AND (d.id=p_source_id OR d.nome_norm IN
  (SELECT x->>'norm' FROM jsonb_array_elements(v_subjects) x));
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(v_catalogue) d JOIN jsonb_array_elements(v_subjects) j ON d->>'nome_norm'=j->>'norm'
 WHERE (d->>'is_avaliavel')::boolean IS DISTINCT FROM true)
 THEN RAISE EXCEPTION 'CURRICULO_CATALOGUE_REVIEW_REQUIRED' USING ERRCODE='23514'; END IF;
 v_token:=md5(jsonb_build_object('school',p_escola_id,'year',p_ano_letivo_id,'source',p_source_id,
   'subjects',v_subjects,'scopes',v_preview,'catalogue',v_catalogue,'draftOnly',v_draft_only)::text);
 IF p_expected IS NULL THEN
  RETURN jsonb_build_object('ok',true,'revision',v_token,'scopes',v_preview,'sourceId',p_source_id,'draftOnly',v_draft_only,
   'subjects',(SELECT jsonb_agg(jsonb_build_object('nome',coalesce(d->>'nome',j->>'nome'),'carga',(j->>'carga')::integer,
   'classificacao',j->>'classificacao','existing',d IS NOT NULL) ORDER BY j->>'norm')
   FROM jsonb_array_elements(v_subjects) j LEFT JOIN jsonb_array_elements(v_catalogue) d ON d->>'nome_norm'=j->>'norm'));
 END IF;
 IF p_expected IS DISTINCT FROM v_token THEN RAISE EXCEPTION 'CURRICULO_CHANGED' USING ERRCODE='40001'; END IF;
 -- Reuse names only for exact local identity. Never rename or change metadata of existing subjects.
 FOR n IN SELECT * FROM jsonb_to_recordset(v_subjects) AS x(nome text,norm text,carga integer,classificacao text) ORDER BY norm LOOP
  SELECT (d->>'id')::uuid INTO v_target FROM jsonb_array_elements(v_catalogue) d WHERE d->>'nome_norm'=n.norm;
  IF v_target IS NULL THEN
   INSERT INTO public.disciplinas_catalogo(escola_id,nome,is_avaliavel)
   VALUES(p_escola_id,n.nome,true) ON CONFLICT(escola_id,nome_norm) DO NOTHING RETURNING id INTO v_target;
   IF v_target IS NULL THEN RAISE EXCEPTION 'CURRICULO_CHANGED' USING ERRCODE='40001'; END IF;
  END IF;
  IF v_target=p_source_id THEN RAISE EXCEPTION 'CURRICULO_SOURCE_INVALID' USING ERRCODE='23514'; END IF;
 END LOOP;
 FOR s IN SELECT x."cursoId" AS curso,x."classeId" AS classe FROM jsonb_to_recordset(v_scope_list) AS x("cursoId" uuid,"classeId" uuid) ORDER BY 1,2 LOOP
  v_draft_result:=public.curriculo_ensure_editable_class(p_escola_id,s.curso,s.classe,p_ano_letivo_id);
  IF (v_draft_result->>'createdDraft')::boolean IS DISTINCT FROM NOT v_draft_only THEN RAISE EXCEPTION 'CURRICULO_CHANGED' USING ERRCODE='40001',DETAIL=s.classe::text; END IF;
  v_draft:=(v_draft_result->>'draftCurriculoId')::uuid;
  IF v_draft_only AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(v_preview) x WHERE x->>'classeId'=s.classe::text AND x->>'curriculoId'=v_draft::text)
  THEN RAISE EXCEPTION 'CURRICULO_CHANGED' USING ERRCODE='40001',DETAIL=s.classe::text; END IF;
  SELECT version INTO STRICT v_version FROM public.curso_curriculos WHERE id=v_draft AND escola_id=p_escola_id AND status='draft';
  IF p_source_id IS NOT NULL THEN
   -- Remove only the cloned row. Never delete the official matrix or operational offering.
   DELETE FROM public.curso_matriz WHERE escola_id=p_escola_id AND curso_curriculo_id=v_draft AND disciplina_id=p_source_id;
   GET DIAGNOSTICS v_count=ROW_COUNT;
   IF v_count<>1 THEN RAISE EXCEPTION 'CURRICULO_CHANGED' USING ERRCODE='40001'; END IF;
  END IF;
  FOR n IN SELECT * FROM jsonb_to_recordset(v_subjects) AS x(nome text,norm text,carga integer,classificacao text) ORDER BY norm LOOP
   SELECT id INTO STRICT v_target FROM public.disciplinas_catalogo WHERE escola_id=p_escola_id AND nome_norm=n.norm AND is_avaliavel IS TRUE;
   INSERT INTO public.curso_matriz(escola_id,curso_id,classe_id,curso_curriculo_id,disciplina_id,carga_horaria,
    carga_horaria_semanal,obrigatoria,classificacao,ativo,periodos_ativos,entra_no_horario,avaliacao_mode,status_completude,conta_para_media_med)
   VALUES(p_escola_id,s.curso,s.classe,v_draft,v_target,n.carga,n.carga,n.classificacao='core',n.classificacao,true,
    ARRAY[1,2,3],true,'inherit_school','completo',true);
  END LOOP;
  IF NOT v_draft_only THEN
   v_review_impact:=internal.curriculum_assessment_impact_v1(p_escola_id,s.curso,p_ano_letivo_id,v_version,s.classe);
   v_review_required:=v_review_required OR (v_review_impact->>'assessments_created')::integer>0;
   v_prepared:=v_prepared||jsonb_build_array(jsonb_build_object('cursoId',s.curso,'classeId',s.classe,'version',v_version,'draftId',v_draft,'digest',v_review_impact->>'digest'));
  END IF;
 END LOOP;
 -- Prepare all classes before any official publication. An impact in one
 -- class leaves the entire batch as drafts; no partial official changes.
 IF v_review_required THEN
  RETURN jsonb_build_object('ok',true,'classes',v_scope_count,'inserted',0,'updated',0,'archivedRetained',0,'published','[]'::jsonb,
   'draftOnly',true,'reviewRequired',true,'prepared',v_prepared);
 END IF;
 IF NOT v_draft_only THEN
 FOR s IN SELECT x."cursoId" curso,x."classeId" classe,x.version,x.digest FROM jsonb_to_recordset(v_prepared) x("cursoId" uuid,"classeId" uuid,version integer,digest text) ORDER BY 1,2 LOOP
  v_version:=s.version;
  SELECT * INTO STRICT v_pub FROM public.curriculo_publish_reviewed_v1(p_escola_id,s.curso,p_ano_letivo_id,v_version,s.classe,s.digest);
  IF v_pub.ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'CURRICULO_PUBLICATION_REJECTED' USING ERRCODE='23514',DETAIL=coalesce(v_pub.message,''); END IF;
  v_published:=v_published||jsonb_build_array(jsonb_build_object('cursoId',s.curso,'classeId',s.classe,'version',v_version,'publishedId',v_pub.published_curriculo_id));
  v_inserted:=v_inserted+coalesce((v_pub.sync_summary->>'inserted')::integer,0);
  v_updated:=v_updated+coalesce((v_pub.sync_summary->>'updated')::integer,0);
  v_retained:=v_retained+coalesce((v_pub.sync_summary->>'archived_retained')::integer,0);
 END LOOP;
 END IF;
 RETURN jsonb_build_object('ok',true,'classes',v_scope_count,'inserted',v_inserted,'updated',v_updated,'archivedRetained',v_retained,'published',v_published,'draftOnly',v_draft_only);
END $function$;
RESET ROLE;
REVOKE CREATE ON SCHEMA internal, public FROM klasse_curriculum_writer;
REVOKE EXECUTE ON FUNCTION public.curriculo_publish(uuid,uuid,uuid,integer,boolean) FROM PUBLIC,anon,authenticated;
REVOKE EXECUTE ON FUNCTION public.curriculo_publish(uuid,uuid,uuid,integer,boolean,uuid) FROM PUBLIC,anon,authenticated;
REVOKE EXECUTE ON FUNCTION public.curriculo_publish_legacy(uuid,uuid,uuid,integer,boolean) FROM PUBLIC,anon,authenticated;
REVOKE EXECUTE ON FUNCTION public.curriculo_publish_single(uuid,uuid,uuid,integer,boolean,uuid) FROM PUBLIC,anon,authenticated;


-- Bootstrap installer keeps its owner and existing privilege checks. It may
-- publish only a scope without active classes; existing class changes require
-- the reviewed publication path. No-op retries of already published classes
-- remain supported. The lock key is shared with canonical class generation.
DO $install_baseline$
BEGIN
 IF md5(pg_get_functiondef('klasse_private.curriculo_install_core_v1(uuid,text,uuid,boolean,boolean,jsonb,jsonb,text)'::regprocedure)) NOT IN ('e9187b42320a87b8a47e558bef07b5a1','1cdf82f001a028c78bb1941186cdf8f0')
 THEN RAISE EXCEPTION 'CURRICULUM_INSTALL_BASELINE_DRIFT'; END IF;
END $install_baseline$;
CREATE OR REPLACE FUNCTION klasse_private.curriculo_install_core_v1(p_escola_id uuid, p_preset_key text, p_ano_letivo_id uuid, p_auto_publish boolean DEFAULT false, p_generate_turmas boolean DEFAULT true, p_custom_data jsonb DEFAULT NULL::jsonb, p_advanced_config jsonb DEFAULT NULL::jsonb, p_idempotency_key text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_escola_id uuid := public.current_tenant_escola_id();
  v_actor_id uuid := public.safe_auth_uid();
  v_has_permission boolean := false;
  v_pedagogical boolean := current_user='klasse_curriculum_writer';
  v_offering_id uuid;

  v_ano_letivo integer;
  v_course_code text;
  v_course_name text;
  v_course_type text;
  v_class_count integer;
  v_subject_count integer;
  v_matrix_count integer;
  v_label text;
  v_curso_id uuid;

  v_published_exists boolean := false;
  v_resume record;
  v_resumed_count integer := 0;
  v_last_published uuid;
  v_new_version integer;
  v_new_curriculo_id uuid;

  v_subject_name text;
  v_disciplina_id uuid;

  v_apply_rows integer := 0;
  v_backfill_inserted integer := 0;
  v_turmas_existing integer := 0;

  v_publish record;
  v_publish_payload jsonb := NULL;
  v_matriz_payload jsonb := NULL;
  v_turmas_payload jsonb := NULL;

  v_turnos jsonb := '["M"]'::jsonb;
  v_classes_payload jsonb := '[]'::jsonb;
  v_generation_params jsonb;

  v_step_apply jsonb := jsonb_build_object('stage', 'apply', 'status', 'pending');
  v_step_publish jsonb := jsonb_build_object('stage', 'publish', 'status', 'skipped');
  v_step_backfill jsonb := jsonb_build_object('stage', 'backfill_matriz', 'status', 'pending');
  v_step_generate jsonb := jsonb_build_object('stage', 'generate_turmas', 'status', 'skipped');
BEGIN
  IF v_actor_id IS NULL OR v_escola_id IS NULL OR p_escola_id IS DISTINCT FROM v_escola_id THEN
    RAISE EXCEPTION 'AUTH: escola_id inválido.' USING ERRCODE='42501';
  END IF;

  IF v_pedagogical THEN
    IF p_auto_publish IS DISTINCT FROM false OR p_generate_turmas IS DISTINCT FROM false
       OR p_custom_data IS NOT NULL
       OR NOT klasse_private.pedagogical_course_install_scope_v1(v_escola_id,p_ano_letivo_id)
    THEN RAISE EXCEPTION 'PEDAGOGICAL_INSTALL_FORBIDDEN' USING ERRCODE='42501'; END IF;
    IF jsonb_typeof(p_advanced_config) IS DISTINCT FROM 'object'
       OR p_advanced_config-ARRAY['classes'] <> '{}'::jsonb
       OR jsonb_typeof(p_advanced_config->'classes') IS DISTINCT FROM 'array'
    THEN RAISE EXCEPTION 'PEDAGOGICAL_INSTALL_CLASSES_REQUIRED' USING ERRCODE='22023'; END IF;
    IF jsonb_array_length(p_advanced_config->'classes') NOT BETWEEN 1 AND 13
       OR EXISTS(SELECT 1 FROM jsonb_array_elements(p_advanced_config->'classes') g WHERE jsonb_typeof(g) <> 'string')
       OR (SELECT count(DISTINCT g) FROM jsonb_array_elements_text(p_advanced_config->'classes') g) <> jsonb_array_length(p_advanced_config->'classes')
    THEN RAISE EXCEPTION 'PEDAGOGICAL_INSTALL_CLASSES_INVALID' USING ERRCODE='22023'; END IF;
  ELSE
  SELECT public.user_has_role_in_school(v_escola_id, ARRAY['admin_escola', 'secretaria', 'admin'])
    INTO v_has_permission;
  IF v_has_permission IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'AUTH: Permissão negada.' USING ERRCODE='42501';
  END IF;
  END IF;

  IF p_auto_publish AND NOT coalesce(public.user_has_role_in_school(v_escola_id,
      ARRAY['admin_escola','admin','admin_financeiro','admin_secretaria','diretor','super_admin','global_admin']),false)
  THEN RAISE EXCEPTION 'AUTH: Publicação não autorizada.' USING ERRCODE='42501'; END IF;
  PERFORM public.lock_curriculo_install(v_escola_id, p_preset_key, p_ano_letivo_id);

  SELECT al.ano
    INTO v_ano_letivo
    FROM public.anos_letivos al
   WHERE al.escola_id = v_escola_id
     AND al.id = p_ano_letivo_id
   LIMIT 1;

  IF v_ano_letivo IS NULL THEN
    RAISE EXCEPTION 'DATA: Ano letivo não encontrado para a escola.';
  END IF;

  SELECT trim(upper(coalesce(cp.course_code, ''))), cp.name,
    CASE cp.category::text
      WHEN 'PRIMARIO' THEN 'primario'
      WHEN 'ESG_CICLO1' THEN 'ciclo1'
      WHEN 'ESG_PUNIV' THEN 'puniv'
      WHEN 'TECNICO_SAUDE' THEN 'tecnico_saude'
      WHEN 'TECNICO' THEN CASE WHEN cp.id IN (
        'tec_construcao_civil','tec_energia_eletrica','tec_mecanica_manut','tec_informatica_sistemas',
        'tec_desenhador_projectista','tec_energias_renovaveis','tec_electronica_telecom',
        'tec_electronica_automacao','tec_geologia_petroleo','tec_perfuracao_producao',
        'tec_minas','tec_producao_metalomecanica','tec_informatica'
      ) THEN 'tecnico_ind' ELSE 'tecnico' END
      ELSE 'geral'
    END
    INTO v_course_code, v_course_name, v_course_type
    FROM public.curriculum_presets cp
   WHERE cp.id = p_preset_key
   LIMIT 1;

  IF coalesce(v_course_code, '') = '' THEN
    RAISE EXCEPTION 'DATA: Preset inválido (course_code ausente).';
  END IF;

  v_label := coalesce(nullif(trim(p_custom_data->>'label'), ''), nullif(trim(v_course_name), ''), v_course_code);

  -- Resolve the existing school course by its stable model or official code.
  -- Reject ambiguity rather than attach a global model to an unrelated course.
  IF (SELECT count(*) FROM public.cursos c
      WHERE c.escola_id=v_escola_id AND
        (c.curriculum_key=p_preset_key OR c.codigo=v_course_code OR c.course_code=v_course_code)) > 1
  THEN RAISE EXCEPTION 'DATA: Identidade de curso ambígua.'; END IF;

  SELECT c.id INTO v_curso_id FROM public.cursos c
    WHERE c.escola_id=v_escola_id AND
      (c.curriculum_key=p_preset_key OR c.codigo=v_course_code OR c.course_code=v_course_code)
    ;
  IF v_pedagogical AND v_curso_id IS NOT NULL THEN
    RAISE EXCEPTION 'PEDAGOGICAL_INSTALL_COURSE_EXISTS' USING ERRCODE='PT409';
  END IF;
  IF v_curso_id IS NULL THEN
  INSERT INTO public.cursos (
    escola_id,
    nome,
    tipo,
    codigo,
    course_code,
    curriculum_key,
    status_aprovacao,
    is_custom,
    created_at,
    updated_at
  ) VALUES (
    v_escola_id,
    v_label,
    v_course_type,
    v_course_code,
    v_course_code,
    p_preset_key,
    'aprovado',
    COALESCE((p_custom_data IS NOT NULL), false),
    now(),
    now()
  )
  ON CONFLICT (escola_id, codigo) DO NOTHING
  RETURNING id INTO v_curso_id;
    IF v_pedagogical AND v_curso_id IS NULL THEN
      RAISE EXCEPTION 'PEDAGOGICAL_INSTALL_COURSE_EXISTS' USING ERRCODE='PT409';
    END IF;

    SELECT c.id INTO v_curso_id FROM public.cursos c
      WHERE c.escola_id=v_escola_id AND c.codigo=v_course_code;
  END IF;
  IF EXISTS(SELECT 1 FROM public.cursos c WHERE c.id=v_curso_id
    AND c.curriculum_key IS NOT NULL AND c.curriculum_key<>p_preset_key)
  THEN RAISE EXCEPTION 'DATA: Curso associado a outro modelo.'; END IF;
  IF v_curso_id IS NULL THEN RAISE EXCEPTION 'DATA: Curso não encontrado.'; END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(v_escola_id::text||':'||v_curso_id::text||':'||p_ano_letivo_id::text,0));

  PERFORM 1 FROM public.cursos c WHERE c.id=v_curso_id AND c.escola_id=v_escola_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'DATA: Curso não encontrado.'; END IF;

  -- Coordinate bootstrap publication with the canonical course writer.
  IF p_auto_publish AND NOT pg_try_advisory_xact_lock(hashtextextended(v_escola_id::text||':'||v_curso_id::text||':'||p_ano_letivo_id::text,0))
  THEN RAISE EXCEPTION 'ACADEMIC_CONTEXT_RETRY' USING ERRCODE='PT409'; END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.curso_curriculos cc
    WHERE cc.escola_id = v_escola_id AND cc.curso_id = v_curso_id
      AND cc.ano_letivo_id = p_ano_letivo_id AND cc.status = 'published'
  ) INTO v_published_exists;

  -- Onboarding requests publication without generation: use saved matrices.
  IF p_auto_publish AND NOT p_generate_turmas AND EXISTS (
    SELECT 1 FROM public.curso_curriculos cc WHERE cc.escola_id=v_escola_id
      AND cc.curso_id=v_curso_id AND cc.ano_letivo_id=p_ano_letivo_id
  ) THEN
    IF NOT EXISTS(SELECT 1 FROM public.anos_letivos y WHERE y.id=p_ano_letivo_id AND y.escola_id=v_escola_id AND y.ativo)
    THEN RAISE EXCEPTION 'CURRICULUM_YEAR_NOT_ACTIVE'; END IF;
    IF EXISTS(SELECT 1 FROM public.curso_curriculos cc WHERE cc.escola_id=v_escola_id AND cc.curso_id=v_curso_id
      AND cc.ano_letivo_id=p_ano_letivo_id AND cc.classe_id IS NULL AND cc.status IN ('draft','published'))
    THEN RAISE EXCEPTION 'CURRICULO_LEGADO_REQUER_RECONCILIACAO'; END IF;
    IF p_advanced_config ? 'classes' AND EXISTS (
      SELECT 1 FROM jsonb_array_elements_text(p_advanced_config->'classes') g(name)
      WHERE NOT EXISTS(SELECT 1 FROM public.classes c JOIN public.curso_curriculos cc
        ON cc.escola_id=c.escola_id AND cc.curso_id=c.curso_id AND cc.classe_id=c.id
        WHERE c.escola_id=v_escola_id AND c.curso_id=v_curso_id AND c.nome=g.name
          AND cc.ano_letivo_id=p_ano_letivo_id AND cc.status IN ('draft','published'))
    ) THEN RAISE EXCEPTION 'CURRICULO_CLASSES_PENDENTES'; END IF;
    FOR v_resume IN
      SELECT cc.classe_id, count(*) FILTER (WHERE cc.status='draft') AS draft_count,
        count(*) FILTER (WHERE cc.status='published') AS published_count,
        max(cc.version) FILTER (WHERE cc.status='draft') AS draft_version
      FROM public.curso_curriculos cc JOIN public.classes c ON c.id=cc.classe_id
        AND c.escola_id=cc.escola_id AND c.curso_id=cc.curso_id
      WHERE cc.escola_id=v_escola_id AND cc.curso_id=v_curso_id AND cc.ano_letivo_id=p_ano_letivo_id
        AND cc.status IN ('draft','published')
        AND (NOT coalesce(p_advanced_config ? 'classes',false)
          OR c.nome IN (SELECT jsonb_array_elements_text(p_advanced_config->'classes')))
      GROUP BY cc.classe_id ORDER BY cc.classe_id
    LOOP
      IF v_resume.published_count>1 OR v_resume.draft_count>1
      THEN RAISE EXCEPTION 'CURRICULO_VERSOES_AMBIGUAS'; END IF;
      -- Retry must not publish later edits to a class already published.
      IF v_resume.published_count=1 THEN CONTINUE; END IF;
      IF NOT EXISTS (SELECT 1 FROM public.curso_curriculos cc JOIN public.curso_matriz cm
        ON cm.curso_curriculo_id=cc.id AND cm.escola_id=cc.escola_id
          AND cm.curso_id=cc.curso_id AND cm.classe_id=cc.classe_id
        WHERE cc.escola_id=v_escola_id AND cc.curso_id=v_curso_id AND cc.ano_letivo_id=p_ano_letivo_id
          AND cc.classe_id=v_resume.classe_id AND cc.version=v_resume.draft_version AND cc.status='draft' AND cm.ativo)
      THEN RAISE EXCEPTION 'CURRICULO_RASCUNHO_VAZIO_REQUER_RECONCILIACAO'; END IF;
      IF EXISTS(SELECT 1 FROM public.turmas t WHERE t.escola_id=v_escola_id AND t.curso_id=v_curso_id
        AND t.ano_letivo_id=p_ano_letivo_id AND t.classe_id=v_resume.classe_id AND t.status_validacao='ativo' AND t.status_fecho='ABERTO')
      THEN RAISE EXCEPTION 'CURRICULUM_IMPACT_CONFIRM_REQUIRED' USING ERRCODE='PT409'; END IF;
      SELECT * INTO STRICT v_publish FROM public.curriculo_publish(
        v_escola_id,v_curso_id,p_ano_letivo_id,v_resume.draft_version,false,v_resume.classe_id);
      IF v_publish.ok IS DISTINCT FROM true THEN
        RAISE EXCEPTION 'PUBLISH: %',coalesce(v_publish.message,'Falha ao publicar rascunho escolar.');
      END IF;
      v_last_published:=v_publish.published_curriculo_id;
      v_resumed_count:=v_resumed_count+1;
    END LOOP;
    IF v_resumed_count>0 THEN
      RETURN jsonb_build_object('ok',true,'status','success','partial_failed',false,
        'applied',jsonb_build_object('curso_id',v_curso_id,'skipped',true,'status','published',
          'curso_curriculo_id',v_last_published,'reason','existing_school_draft'),
        'publish',jsonb_build_object('ok',true,'published_curriculo_id',v_last_published,'classes_published',v_resumed_count),
        'operation_status',jsonb_build_object('apply',jsonb_build_object('stage','apply','status','skipped'),
          'publish',jsonb_build_object('stage','publish','status','success'),
          'backfill_matriz',jsonb_build_object('stage','backfill_matriz','status','skipped'),
          'generate_turmas',jsonb_build_object('stage','generate_turmas','status','skipped')),
        'message','Currículo escolar publicado sem reinstalar o modelo.');
    END IF;
  END IF;

  IF v_published_exists OR EXISTS (
    SELECT 1 FROM public.curso_curriculos cc
    WHERE cc.escola_id = v_escola_id AND cc.curso_id = v_curso_id
      AND cc.ano_letivo_id = p_ano_letivo_id
  ) OR EXISTS (
    SELECT 1 FROM public.curso_matriz cm
    WHERE cm.escola_id = v_escola_id AND cm.curso_id = v_curso_id
      AND cm.curso_curriculo_id IS NULL
  ) THEN
    RETURN jsonb_build_object(
      'ok', false,
      'step', CASE WHEN v_published_exists THEN 'already_published' ELSE 'already_configured' END,
      'code', CASE WHEN v_published_exists THEN 'CURRICULO_JA_PUBLICADO' ELSE 'CURRICULO_JA_CONFIGURADO' END,
      'message', 'Currículo escolar existente. Abra o editor para continuar; nenhuma personalização foi alterada.',
      'error', 'Currículo escolar existente. Abra o editor para continuar.',
      'partial_failed', false,
      'applied', jsonb_build_object('skipped', true, 'curso_id', v_curso_id,
        'reason', CASE WHEN v_published_exists THEN 'already_published' ELSE 'already_configured' END),
      'operation_status', jsonb_build_object(
        'apply', jsonb_build_object('stage','apply','status','skipped'),
        'publish', jsonb_build_object('stage','publish','status','skipped'),
        'backfill_matriz', jsonb_build_object('stage','backfill_matriz','status','skipped'),
        'generate_turmas', jsonb_build_object('stage','generate_turmas','status','skipped')
      )
    );
  END IF;

  CREATE TEMP TABLE pg_temp.tmp_selected_subjects (
    preset_subject_id uuid,
    grade_level text,
    subject_name text,
    weekly_hours numeric,
    conta_para_media_med boolean,
    grupo_opcao_turma text,
    classificacao text NOT NULL
  ) ON COMMIT DROP;

  -- Explicit school intent keyed by stable preset subject UUID, never names.
  IF p_advanced_config ? 'subjectOptionsByPresetId' AND
     jsonb_typeof(p_advanced_config->'subjectOptionsByPresetId') IS DISTINCT FROM 'object'
  THEN RAISE EXCEPTION 'CURRICULAR_COHORT_CONFIG_INVALID' USING ERRCODE='23514'; END IF;
  INSERT INTO pg_temp.tmp_selected_subjects (preset_subject_id, grade_level, subject_name, weekly_hours, conta_para_media_med, grupo_opcao_turma, classificacao)
  WITH base AS (
    SELECT
      cps.id AS preset_subject_id,
      trim(cps.grade_level) AS grade_level,
      trim(coalesce(nullif(ss.custom_name, ''), cps.name)) AS subject_name,
      coalesce(ss.custom_weekly_hours, cps.weekly_hours, 0) AS weekly_hours,
      coalesce(ss.conta_para_media_med, cps.conta_para_media_med, true) AS conta_para_media_med,
      (cps.is_active IS TRUE AND coalesce(ss.is_active, true)) AS is_active
    FROM public.curriculum_preset_subjects cps
    LEFT JOIN public.school_subjects ss
      ON ss.escola_id = v_escola_id
     AND ss.preset_subject_id = cps.id
    WHERE cps.preset_id = p_preset_key
  )
  SELECT
    b.preset_subject_id,
    b.grade_level,
    b.subject_name,
    coalesce(
      (p_advanced_config->'cargaByClass'->>(b.subject_name || '::' || b.grade_level))::numeric,
      b.weekly_hours
    ),
    b.conta_para_media_med,
    p_advanced_config->'subjectOptionsByPresetId'->b.preset_subject_id::text->>'group',
    coalesce(p_advanced_config->'subjectOptionsByPresetId'->b.preset_subject_id::text->>'classification','core')
  FROM base b
  WHERE b.is_active = true
    AND (
      p_advanced_config IS NULL
      OR NOT (p_advanced_config ? 'classes')
      OR b.grade_level IN (
        SELECT jsonb_array_elements_text(p_advanced_config->'classes')
      )
    )
    AND (
      p_advanced_config IS NULL
      OR NOT (p_advanced_config ? 'subjects')
      OR b.subject_name IN (
        SELECT jsonb_array_elements_text(p_advanced_config->'subjects')
      )
    )
    AND (
      p_advanced_config IS NULL
      OR NOT (p_advanced_config ? 'matrix')
      OR coalesce((p_advanced_config->'matrix'->>(b.subject_name || '::' || b.grade_level || '::M'))::boolean, false)
      OR coalesce((p_advanced_config->'matrix'->>(b.subject_name || '::' || b.grade_level || '::T'))::boolean, false)
      OR coalesce((p_advanced_config->'matrix'->>(b.subject_name || '::' || b.grade_level || '::N'))::boolean, false)
    );

  IF EXISTS (
    SELECT 1 FROM jsonb_each(coalesce(p_advanced_config->'subjectOptionsByPresetId','{}'::jsonb)) o
    WHERE jsonb_typeof(o.value) IS DISTINCT FROM 'object'
       OR NOT EXISTS(SELECT 1 FROM pg_temp.tmp_selected_subjects t WHERE t.preset_subject_id::text=o.key)
       OR (o.value - ARRAY['group','classification']) <> '{}'::jsonb
       OR (o.value ? 'group' AND jsonb_typeof(o.value->'group') NOT IN ('string','null'))
       OR (o.value ? 'classification' AND jsonb_typeof(o.value->'classification') <> 'string')
  ) OR EXISTS (
    SELECT 1 FROM pg_temp.tmp_selected_subjects t
    WHERE t.classificacao NOT IN ('core','complementar','optativa')
       OR (t.grupo_opcao_turma IS NOT NULL AND
           (t.grupo_opcao_turma !~ '^[a-z][a-z0-9_-]{0,63}$' OR t.classificacao<>'optativa'))
  ) THEN RAISE EXCEPTION 'CURRICULAR_COHORT_CONFIG_INVALID' USING ERRCODE='23514'; END IF;
  -- Generic class/turn generation has no explicit per-turma choice. Do not
  -- generate grouped offerings until the canonical generator receives choices.
  IF p_auto_publish AND p_generate_turmas AND EXISTS (
    SELECT 1 FROM pg_temp.tmp_selected_subjects WHERE grupo_opcao_turma IS NOT NULL
  ) THEN RAISE EXCEPTION 'CURRICULAR_COHORT_EXPLICIT_GENERATION_REQUIRED' USING ERRCODE='23514'; END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_temp.tmp_selected_subjects) THEN
    RAISE EXCEPTION 'DATA: Nenhuma disciplina/classe ativa para aplicar.';
  END IF;

  IF EXISTS (SELECT 1 FROM pg_temp.tmp_selected_subjects
    WHERE weekly_hours IS NULL OR weekly_hours < 0 OR weekly_hours <> trunc(weekly_hours))
  THEN RAISE EXCEPTION 'DATA: Carga horária inválida.'; END IF;
  IF p_advanced_config ? 'classes' AND EXISTS (
    SELECT 1 FROM jsonb_array_elements_text(p_advanced_config->'classes') g(name)
    WHERE NOT EXISTS (SELECT 1 FROM pg_temp.tmp_selected_subjects s WHERE s.grade_level=g.name)
  ) THEN RAISE EXCEPTION 'DATA: Classe seleccionada sem disciplinas activas.'; END IF;

  INSERT INTO public.classes (escola_id, curso_id, nome, numero, ordem)
  SELECT DISTINCT
    v_escola_id,
    v_curso_id,
    t.grade_level,
    public.klasse_class_number_from_name_v1(t.grade_level),
    CASE WHEN t.grade_level ~* '^pré[-[:space:]]*escolar$' THEN 0
         ELSE public.klasse_class_number_from_name_v1(t.grade_level) END
  FROM pg_temp.tmp_selected_subjects t
  ON CONFLICT (escola_id, curso_id, nome) DO NOTHING;

  SELECT coalesce(max(cc.version), 0) + 1
    INTO v_new_version
    FROM public.curso_curriculos cc
   WHERE cc.escola_id = v_escola_id
     AND cc.curso_id = v_curso_id
     AND cc.ano_letivo_id = p_ano_letivo_id;

  CREATE TEMP TABLE pg_temp.tmp_curriculos (
    classe_id uuid PRIMARY KEY,
    curriculo_id uuid NOT NULL
  ) ON COMMIT DROP;

  WITH inserted_curriculos AS (
    INSERT INTO public.curso_curriculos (
      escola_id,
      curso_id,
      ano_letivo_id,
      status,
      version,
      classe_id,
      created_by
    )
    SELECT
      v_escola_id,
      v_curso_id,
      p_ano_letivo_id,
      'draft',
      v_new_version,
      c.id,
      v_actor_id
    FROM public.classes c
    JOIN (
      SELECT DISTINCT grade_level FROM pg_temp.tmp_selected_subjects
    ) g ON g.grade_level = c.nome
    WHERE c.escola_id = v_escola_id
      AND c.curso_id = v_curso_id
    RETURNING classe_id, id
  )
  INSERT INTO pg_temp.tmp_curriculos (classe_id, curriculo_id)
  SELECT classe_id, id
  FROM inserted_curriculos;

  SELECT tc.curriculo_id
    INTO v_new_curriculo_id
    FROM pg_temp.tmp_curriculos tc
   ORDER BY tc.classe_id LIMIT 1;

  IF v_new_curriculo_id IS NULL THEN
    RAISE EXCEPTION 'DATA: Falha ao criar rascunho de currículo.';
  END IF;

  CREATE TEMP TABLE pg_temp.tmp_disciplinas (
    nome text PRIMARY KEY,
    disciplina_id uuid NOT NULL
  ) ON COMMIT DROP;

  FOR v_subject_name IN
    SELECT DISTINCT subject_name
      FROM pg_temp.tmp_selected_subjects
  LOOP
    SELECT dc.id
      INTO v_disciplina_id
      FROM public.disciplinas_catalogo dc
     WHERE dc.escola_id = v_escola_id
       AND lower(trim(dc.nome)) = lower(trim(v_subject_name))
     LIMIT 1;

    IF v_disciplina_id IS NULL THEN
      INSERT INTO public.disciplinas_catalogo (escola_id, nome)
      VALUES (v_escola_id, v_subject_name)
      RETURNING id INTO v_disciplina_id;
    END IF;

    INSERT INTO pg_temp.tmp_disciplinas (nome, disciplina_id)
    VALUES (v_subject_name, v_disciplina_id)
    ON CONFLICT (nome) DO UPDATE SET disciplina_id = EXCLUDED.disciplina_id;
  END LOOP;

  -- Fresh course: no UPDATE grant for preset_subject_id/ativo, no silent duplicate.
  IF v_pedagogical THEN
  INSERT INTO public.curso_matriz (
    escola_id,
    curso_id,
    classe_id,
    disciplina_id,
    curso_curriculo_id,
    preset_subject_id,
    carga_horaria,
    carga_horaria_semanal,
    obrigatoria,
    classificacao,
    ordem,
    ativo,
    periodos_ativos,
    entra_no_horario,
    avaliacao_mode,
    status_completude,
    conta_para_media_med,
    grupo_opcao_turma
  )
  SELECT
    v_escola_id,
    v_curso_id,
    c.id,
    d.disciplina_id,
    tc.curriculo_id,
    t.preset_subject_id,
    NULL,
    NULLIF(t.weekly_hours,0),
    t.classificacao <> 'optativa',
    t.classificacao,
    row_number() OVER (PARTITION BY c.id ORDER BY t.subject_name),
    true,
    ARRAY[1,2,3],
    true,
    'inherit_school',
    'incompleto',
    coalesce(t.conta_para_media_med, true),
    t.grupo_opcao_turma
  FROM pg_temp.tmp_selected_subjects t
  JOIN public.classes c
    ON c.escola_id = v_escola_id
   AND c.curso_id = v_curso_id
   AND c.nome = t.grade_level
  JOIN pg_temp.tmp_curriculos tc
    ON tc.classe_id = c.id
  JOIN pg_temp.tmp_disciplinas d
    ON d.nome = t.subject_name;
    GET DIAGNOSTICS v_apply_rows = ROW_COUNT;
  ELSE
  INSERT INTO public.curso_matriz (
    escola_id,
    curso_id,
    classe_id,
    disciplina_id,
    curso_curriculo_id,
    preset_subject_id,
    carga_horaria,
    carga_horaria_semanal,
    obrigatoria,
    classificacao,
    ordem,
    ativo,
    periodos_ativos,
    entra_no_horario,
    avaliacao_mode,
    status_completude,
    conta_para_media_med,
    grupo_opcao_turma
  )
  SELECT
    v_escola_id,
    v_curso_id,
    c.id,
    d.disciplina_id,
    tc.curriculo_id,
    t.preset_subject_id,
    NULL,
    NULLIF(t.weekly_hours,0),
    t.classificacao <> 'optativa',
    t.classificacao,
    row_number() OVER (PARTITION BY c.id ORDER BY t.subject_name),
    true,
    ARRAY[1,2,3],
    true,
    'inherit_school',
    'incompleto',
    coalesce(t.conta_para_media_med, true),
    t.grupo_opcao_turma
  FROM pg_temp.tmp_selected_subjects t
  JOIN public.classes c
    ON c.escola_id = v_escola_id
   AND c.curso_id = v_curso_id
   AND c.nome = t.grade_level
  JOIN pg_temp.tmp_curriculos tc
    ON tc.classe_id = c.id
  JOIN pg_temp.tmp_disciplinas d
    ON d.nome = t.subject_name
  ON CONFLICT (escola_id, curso_id, classe_id, disciplina_id, curso_curriculo_id)
  DO UPDATE SET
    carga_horaria_semanal = EXCLUDED.carga_horaria_semanal,
    preset_subject_id = EXCLUDED.preset_subject_id,
    grupo_opcao_turma = EXCLUDED.grupo_opcao_turma,
    classificacao = EXCLUDED.classificacao,
    obrigatoria = EXCLUDED.obrigatoria,
    conta_para_media_med = EXCLUDED.conta_para_media_med,
    ativo = true,
    entra_no_horario = true,
    periodos_ativos = EXCLUDED.periodos_ativos,
    avaliacao_mode = EXCLUDED.avaliacao_mode,
    status_completude = EXCLUDED.status_completude;
    GET DIAGNOSTICS v_apply_rows = ROW_COUNT;
  END IF;
  IF v_apply_rows = 0 THEN
    RAISE EXCEPTION 'DATA: Falha ao aplicar matriz do currículo.';
  END IF;

  v_matrix_count := v_apply_rows;
  SELECT count(*) INTO v_class_count FROM pg_temp.tmp_curriculos;
  SELECT count(DISTINCT disciplina_id) INTO v_subject_count FROM pg_temp.tmp_disciplinas;
  v_step_apply := jsonb_build_object('stage', 'apply', 'status', 'success');

  IF p_auto_publish THEN
    IF EXISTS(SELECT 1 FROM public.turmas t WHERE t.escola_id=v_escola_id AND t.curso_id=v_curso_id
      AND t.ano_letivo_id=p_ano_letivo_id AND t.status_validacao='ativo' AND t.status_fecho='ABERTO')
    THEN RAISE EXCEPTION 'CURRICULUM_IMPACT_CONFIRM_REQUIRED' USING ERRCODE='PT409'; END IF;
    SELECT *
      INTO v_publish
      FROM public.curriculo_publish(
        v_escola_id,
        v_curso_id,
        p_ano_letivo_id,
        v_new_version,
        false,
        NULL
      )
     LIMIT 1;

    IF coalesce(v_publish.ok, false) IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'PUBLISH: %', coalesce(v_publish.message, 'Falha ao publicar currículo.');
    END IF;

    v_publish_payload := jsonb_build_object(
      'ok', v_publish.ok,
      'message', v_publish.message,
      'published_curriculo_id', v_publish.published_curriculo_id,
      'previous_published_curriculo_id', v_publish.previous_published_curriculo_id,
      'pendencias', v_publish.pendencias,
      'pendencias_count', v_publish.pendencias_count
    );
    v_step_publish := jsonb_build_object('stage', 'publish', 'status', 'success');
  ELSE
    v_step_publish := jsonb_build_object('stage', 'publish', 'status', 'skipped');
  END IF;

  SELECT count(*)
    INTO v_apply_rows
    FROM public.curso_matriz cm
   WHERE cm.escola_id = v_escola_id
     AND cm.curso_id = v_curso_id;

  IF v_apply_rows = 0 THEN
    IF v_pedagogical THEN
      RAISE EXCEPTION 'PEDAGOGICAL_INSTALL_MATRIX_EMPTY' USING ERRCODE='23514';
    END IF;
    v_backfill_inserted := public.curriculo_backfill_matriz_from_preset(v_escola_id, v_curso_id);
    IF coalesce(v_backfill_inserted, 0) <= 0 THEN
      RAISE EXCEPTION 'BACKFILL: Nenhuma disciplina gerada para o currículo.';
    END IF;
    v_matriz_payload := jsonb_build_object('ok', true, 'inserted', v_backfill_inserted);
    v_step_backfill := jsonb_build_object('stage', 'backfill_matriz', 'status', 'success');
  ELSE
    v_matriz_payload := NULL;
    v_step_backfill := jsonb_build_object('stage', 'backfill_matriz', 'status', 'skipped');
  END IF;

  IF p_generate_turmas THEN
    IF NOT p_auto_publish THEN
      v_turmas_payload := jsonb_build_object(
        'ok', true,
        'skipped', true,
        'message', 'Geração de turmas depende de currículo publicado (autoPublish=false).'
      );
      v_step_generate := jsonb_build_object('stage', 'generate_turmas', 'status', 'skipped');
    ELSE
      SELECT count(*)
        INTO v_turmas_existing
        FROM public.turmas t
       WHERE t.escola_id = v_escola_id
         AND t.curso_id = v_curso_id
         AND t.ano_letivo = v_ano_letivo;

      IF v_turmas_existing > 0 THEN
        v_turmas_payload := jsonb_build_object(
          'ok', true,
          'skipped', true,
          'message', 'Turmas já existentes.'
        );
        v_step_generate := jsonb_build_object('stage', 'generate_turmas', 'status', 'skipped');
      ELSE
        IF p_advanced_config IS NOT NULL AND (p_advanced_config ? 'turnos') THEN
          SELECT coalesce(jsonb_agg(x.turno), '["M"]'::jsonb)
            INTO v_turnos
            FROM (
              SELECT 'M'::text AS turno WHERE coalesce((p_advanced_config->'turnos'->>'manha')::boolean, false)
              UNION ALL
              SELECT 'T'::text AS turno WHERE coalesce((p_advanced_config->'turnos'->>'tarde')::boolean, false)
              UNION ALL
              SELECT 'N'::text AS turno WHERE coalesce((p_advanced_config->'turnos'->>'noite')::boolean, false)
            ) x;
          IF jsonb_array_length(v_turnos) = 0 THEN
            v_turnos := '["M"]'::jsonb;
          END IF;
        END IF;

        SELECT coalesce(
          jsonb_agg(
            jsonb_build_object(
              'classeId', c.id,
              'nome', c.nome,
              'quantidade', 1
            )
          ),
          '[]'::jsonb
        )
          INTO v_classes_payload
          FROM public.classes c
          JOIN (
            SELECT DISTINCT grade_level FROM pg_temp.tmp_selected_subjects
          ) g ON g.grade_level = c.nome
         WHERE c.escola_id = v_escola_id
           AND c.curso_id = v_curso_id;

        IF jsonb_array_length(v_classes_payload) = 0 THEN
          RAISE EXCEPTION 'GENERATE_TURMAS: Sem classes elegíveis para geração.';
        END IF;

        v_generation_params := jsonb_build_object(
          'cursoId', v_curso_id,
          'anoLetivo', v_ano_letivo,
          'classes', v_classes_payload,
          'turnos', v_turnos
        );

        v_turmas_payload := public.gerar_turmas_from_curriculo(
          v_escola_id,
          v_curso_id,
          v_ano_letivo,
          v_generation_params,
          coalesce(nullif(p_idempotency_key, ''), gen_random_uuid()::text)
        );

        IF coalesce((v_turmas_payload->>'ok')::boolean, false) IS DISTINCT FROM true THEN
          RAISE EXCEPTION 'GENERATE_TURMAS: %', coalesce(v_turmas_payload->>'message', 'Falha ao gerar turmas.');
        END IF;

        v_step_generate := jsonb_build_object('stage', 'generate_turmas', 'status', 'success');
      END IF;
    END IF;
  ELSE
    v_step_generate := jsonb_build_object('stage', 'generate_turmas', 'status', 'skipped');
  END IF;

  IF v_pedagogical THEN
    IF NOT klasse_private.pedagogical_course_install_scope_v1(v_escola_id,p_ano_letivo_id) THEN
      RAISE EXCEPTION 'PEDAGOGICAL_INSTALL_FORBIDDEN' USING ERRCODE='42501';
    END IF;
    v_offering_id := klasse_private.ensure_k12_course_offering_core_v1(v_escola_id,v_curso_id,p_preset_key);
    IF v_offering_id IS NULL THEN RAISE EXCEPTION 'PEDAGOGICAL_INSTALL_OFFERING_REQUIRED' USING ERRCODE='23514'; END IF;
    PERFORM public.create_audit_event(v_escola_id,'PEDAGOGICAL_COURSE_INSTALLED','cursos',v_curso_id::text,NULL,
      jsonb_build_object('preset',p_preset_key,'year_id',p_ano_letivo_id,'offering_id',v_offering_id),
      'direccao',NULL);
  END IF;
  RETURN jsonb_build_object(
    'ok', true,
    'status', 'success',
    'partial_failed', false,
    'offering_id', v_offering_id,
    'presetKey', p_preset_key,
    'ano_letivo_id', p_ano_letivo_id,
    'applied', jsonb_build_object(
      'curso_id', v_curso_id,
      'curso_curriculo_id', v_new_curriculo_id,
      'version', v_new_version,
      'status', CASE WHEN p_auto_publish THEN 'published' ELSE 'draft' END,
      'curso_nome', (SELECT c.nome FROM public.cursos c WHERE c.id=v_curso_id AND c.escola_id=v_escola_id),
      'course_code', (SELECT c.course_code FROM public.cursos c WHERE c.id=v_curso_id AND c.escola_id=v_escola_id),
      'classes_count', v_class_count,
      'subjects_count', v_subject_count,
      'matrix_count', v_matrix_count
    ),
    'publish', v_publish_payload,
    'turmas', v_turmas_payload,
    'matriz', v_matriz_payload,
    'operation_status', jsonb_build_object(
      'apply', v_step_apply,
      'publish', v_step_publish,
      'backfill_matriz', v_step_backfill,
      'generate_turmas', v_step_generate
    ),
    'message', 'Instalação concluída com sucesso.'
  );
END;
$function$;

-- Assessment creation stays internal; generation is scoped to newly inserted
-- classes while reviewed publication uses the existing full-scope contract.
DO $assessment_boundary$
BEGIN
 IF md5(pg_get_functiondef('public.curriculo_create_avaliacoes_for_turmas(uuid,uuid,uuid,uuid)'::regprocedure)) NOT IN ('db4e6c18d8a6da1780b1688b7ac214e7','d9773ab322f737b7756d75bf0d8f29ff')
 OR md5(pg_get_functiondef('public.gerar_turmas_from_curriculo(uuid,uuid,integer,jsonb,text)'::regprocedure)) IS DISTINCT FROM '1acdf45d0677252bc8461ccf1e979703'
 THEN RAISE EXCEPTION 'CURRICULUM_ASSESSMENT_BASELINE_DRIFT'; END IF;
END $assessment_boundary$;
GRANT CREATE ON SCHEMA internal,public TO klasse_curriculum_writer;
SET LOCAL ROLE klasse_curriculum_writer;
CREATE OR REPLACE FUNCTION internal.curriculum_create_assessments_scoped_v1(p_escola_id uuid, p_curso_id uuid, p_ano_letivo_id uuid, p_classe_id uuid, p_turma_ids uuid[])
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE v_school uuid:=public.current_tenant_escola_id(); v_rows integer; v_dp boolean;
BEGIN
  v_dp:=klasse_private.pedagogical_domain_restricted(v_school);
  IF v_school IS NULL OR p_escola_id IS DISTINCT FROM v_school
    OR (CASE WHEN v_dp THEN NOT coalesce(
      (public.klasse_institutional_membership_authority(v_school)->'capabilities') ? 'classes.create',false)
      AND NOT coalesce(public.curriculo_self_service_allowed_v1(v_school),false)
    ELSE NOT coalesce(public.curriculo_self_service_allowed_v1(v_school),false) END)
  THEN RAISE EXCEPTION 'ACADEMIC_CONTEXT_FORBIDDEN' USING ERRCODE='42501'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.anos_letivos y WHERE y.id=p_ano_letivo_id AND y.escola_id=v_school AND y.ativo)
  THEN RAISE EXCEPTION 'ASSESSMENT_ACADEMIC_CONTEXT_INVALID' USING ERRCODE='23514'; END IF;
  IF EXISTS(
    SELECT 1 FROM public.turma_disciplinas td
    JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id
    JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id AND cm.ativo
    JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id AND cc.status='published'
      AND cc.ano_letivo_id=p_ano_letivo_id
    WHERE t.status_validacao='ativo' AND t.status_fecho='ABERTO' AND t.escola_id=v_school AND t.curso_id=p_curso_id AND t.ano_letivo_id=p_ano_letivo_id
      AND (p_classe_id IS NULL OR t.classe_id=p_classe_id)
      AND (p_turma_ids IS NULL OR t.id=ANY(p_turma_ids))
      AND (NOT v_dp OR cc_security.allowed_turma(t.escola_id,t.id,t.ano_letivo))
    GROUP BY td.turma_id,cm.disciplina_id HAVING count(*)>1
  ) THEN RAISE EXCEPTION 'ASSESSMENT_OFFERING_AMBIGUOUS' USING ERRCODE='23514'; END IF;
  WITH cohorts AS MATERIALIZED (
    SELECT t.id,t.escola_id,t.curso_id,t.classe_id,t.ano_letivo_id,t.ano_letivo,t.session_id
    FROM public.turmas t
    WHERE t.escola_id=v_school AND t.curso_id=p_curso_id AND t.ano_letivo_id=p_ano_letivo_id
      AND t.status_validacao='ativo' AND t.status_fecho='ABERTO'
      AND (p_classe_id IS NULL OR t.classe_id=p_classe_id)
      AND (p_turma_ids IS NULL OR t.id=ANY(p_turma_ids))
      AND (NOT v_dp OR cc_security.allowed_turma(t.escola_id,t.id,t.ano_letivo))
  ), offers AS MATERIALIZED (
    SELECT td.* FROM public.turma_disciplinas td JOIN cohorts t ON t.id=td.turma_id AND t.escola_id=td.escola_id
    WHERE td.escola_id=v_school
  ), base AS MATERIALIZED (
    SELECT td.id AS turma_disciplina_id,td.avaliacao_modelo_snapshot,y.ano,unnest(coalesce(td.periodos_ativos,ARRAY[1,2,3])) AS trimestre,
      internal.curriculum_assessment_scale_v1(td.avaliacao_modelo_snapshot,cl.numero) AS nota_max
    FROM offers td
    JOIN cohorts t ON t.id=td.turma_id AND t.escola_id=td.escola_id AND t.session_id=t.ano_letivo_id
    JOIN public.anos_letivos y ON y.id=t.ano_letivo_id AND y.escola_id=t.escola_id AND y.ano=t.ano_letivo
    LEFT JOIN public.classes cl ON cl.id=t.classe_id AND cl.escola_id=t.escola_id
    JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
      AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id AND cm.ativo
    JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=td.escola_id AND cc.curso_id=t.curso_id
      AND (cc.classe_id IS NULL OR cc.classe_id=t.classe_id) AND cc.ano_letivo_id=y.id AND cc.status='published'
    WHERE td.escola_id=v_school AND t.curso_id=p_curso_id AND y.id=p_ano_letivo_id
      AND (p_classe_id IS NULL OR t.classe_id=p_classe_id)
      AND (p_turma_ids IS NULL OR t.id=ANY(p_turma_ids))
      AND (NOT v_dp OR cc_security.allowed_turma(t.escola_id,t.id,t.ano_letivo))
      AND CASE WHEN td.avaliacao_modelo_snapshot IS NOT NULL THEN td.avaliacao_modelo_snapshot->>'tipo'='trimestral'
        ELSE internal.raa_offering_assessment_type_v1(v_school,cm.id)='trimestral' END
  ), existing AS MATERIALIZED (
    SELECT a.turma_disciplina_id,a.ano_letivo,a.trimestre,a.tipo FROM public.avaliacoes a
    JOIN offers td ON td.id=a.turma_disciplina_id AND td.escola_id=a.escola_id
    WHERE a.escola_id=v_school
  ), periodos AS (
    SELECT id,numero FROM public.periodos_letivos WHERE escola_id=v_school AND ano_letivo_id=p_ano_letivo_id AND tipo='TRIMESTRE'
  )
  INSERT INTO public.avaliacoes(escola_id,turma_disciplina_id,periodo_letivo_id,ano_letivo,trimestre,nome,tipo,peso,nota_max)
  SELECT v_school,base.turma_disciplina_id,p.id,base.ano,base.trimestre,k.tipo,k.tipo,1,base.nota_max
  FROM base JOIN periodos p ON p.numero=base.trimestre CROSS JOIN LATERAL (
    SELECT unnest(internal.raa_general_period_components_v1(base.avaliacao_modelo_snapshot,base.trimestre)) AS tipo
    WHERE base.avaliacao_modelo_snapshot->'formula' ? 'raa_106_26_periods'
    UNION ALL
    SELECT x.tipo FROM internal.raa_quarterly_instrument_codes_v1(base.avaliacao_modelo_snapshot) AS x(tipo)
    WHERE NOT coalesce(base.avaliacao_modelo_snapshot->'formula' ? 'raa_106_26_periods',false)
  ) k
  WHERE NOT EXISTS(SELECT 1 FROM existing WHERE existing.turma_disciplina_id=base.turma_disciplina_id AND existing.ano_letivo=base.ano AND existing.trimestre=base.trimestre AND existing.tipo=k.tipo)
  ON CONFLICT(escola_id,turma_disciplina_id,ano_letivo,trimestre,tipo) DO NOTHING;
  GET DIAGNOSTICS v_rows=ROW_COUNT;
  RETURN v_rows;
END $function$;
REVOKE ALL ON FUNCTION internal.curriculum_create_assessments_scoped_v1(uuid,uuid,uuid,uuid,uuid[]) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION internal.curriculum_create_assessments_scoped_v1(uuid,uuid,uuid,uuid,uuid[]) TO postgres;
CREATE OR REPLACE FUNCTION public.curriculo_create_avaliacoes_for_turmas(p_escola_id uuid,p_curso_id uuid,p_ano_letivo_id uuid,p_classe_id uuid DEFAULT NULL::uuid)
RETURNS integer LANGUAGE sql SECURITY DEFINER SET search_path='pg_catalog'
AS $scope$ SELECT internal.curriculum_create_assessments_scoped_v1(p_escola_id,p_curso_id,p_ano_letivo_id,p_classe_id,NULL) $scope$;
REVOKE EXECUTE ON FUNCTION public.curriculo_create_avaliacoes_for_turmas(uuid,uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;
RESET ROLE;
REVOKE CREATE ON SCHEMA internal,public FROM klasse_curriculum_writer;
CREATE OR REPLACE FUNCTION public.gerar_turmas_from_curriculo(p_escola_id uuid, p_curso_id uuid, p_ano_letivo integer, p_generation_params jsonb, p_idempotency_key text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_ano_letivo_id uuid;
  v_published_curriculo_id uuid;
  v_turma_data jsonb;
  v_turma_id uuid;
  v_new_turmas_count integer := 0;
  v_new_turma_disciplinas_count integer := 0;
  v_actor_id uuid := auth.uid();
  v_turno text;
  v_turma_letter text;
  v_turma_nome_final text;
  v_quantidade int;
  v_capacidade_maxima int := (p_generation_params->>'capacidadeMaxima')::int;
  v_existing_audit bigint;
  v_existing_details jsonb;
  v_missing_classes text[];
  v_choices jsonb;
  v_group_key text;
  v_offsets jsonb := '{}'::jsonb;
  v_offset integer;
  v_generated jsonb := '[]'::jsonb;
  v_after_offers integer;
  v_course_code text;
  v_class_name text;
  v_class_number text;
  v_identity_class_num integer;
  v_identity_class_token text;
  v_identity_code text;
  v_dp boolean;
  v_polo uuid;
  v_auth jsonb;
  letters text[] := ARRAY['A','B','C','D','E','F','G','H','I','J','K','L','M','N','O','P','Q','R','S','T','U','V','W','X','Y','Z'];
BEGIN
  IF v_actor_id IS NULL OR p_escola_id IS NULL OR p_escola_id IS DISTINCT FROM public.current_tenant_escola_id() THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE='42501';
  END IF;

  v_dp:=klasse_private.pedagogical_domain_restricted(p_escola_id);
  IF v_dp THEN
    v_auth:=public.klasse_institutional_membership_authority(p_escola_id);
    IF NOT coalesce(v_auth->>'membership_role'='diretor_pedagogico' AND (v_auth->'capabilities' ? 'classes.create'),false)
    THEN RAISE EXCEPTION 'PEDAGOGICAL_CLASS_CREATE_FORBIDDEN' USING ERRCODE='42501'; END IF;
    IF p_idempotency_key IS NULL OR length(p_idempotency_key) NOT BETWEEN 1 AND 128
       OR jsonb_typeof(p_generation_params) IS DISTINCT FROM 'object'
       OR jsonb_typeof(p_generation_params->'turmas') IS DISTINCT FROM 'array'
       OR jsonb_array_length(p_generation_params->'turmas') NOT BETWEEN 1 AND 26
       OR v_capacidade_maxima IS NOT NULL AND v_capacidade_maxima NOT BETWEEN 1 AND 80
       OR EXISTS(SELECT 1 FROM jsonb_array_elements(p_generation_params->'turmas') i
         WHERE coalesce((i->>'quantidade')::int,1) NOT BETWEEN 1 AND 10)
       OR (SELECT sum(coalesce((i->>'quantidade')::int,1)) FROM jsonb_array_elements(p_generation_params->'turmas') i)>26
    THEN RAISE EXCEPTION 'TURMA_GENERATION_PARAMS_INVALID' USING ERRCODE='23514'; END IF;
    v_polo:=nullif(p_generation_params->>'poloId','')::uuid;
    IF cc_security.is_enforced(p_escola_id) OR v_polo IS NOT NULL THEN
      PERFORM 1 FROM public.escola_polos po JOIN public.escola_user_polos up ON up.escola_id=po.escola_id AND up.polo_id=po.id
       WHERE po.escola_id=p_escola_id AND po.id=v_polo AND po.ativo AND up.user_id=v_actor_id FOR SHARE OF po,up;
      IF NOT FOUND THEN RAISE EXCEPTION 'PEDAGOGICAL_CLASS_POLO_FORBIDDEN' USING ERRCODE='42501'; END IF;
    END IF;
    -- Do not disclose or reuse another actor's idempotency response.
    p_idempotency_key:='dp:'||v_actor_id::text||':'||p_idempotency_key;
  ELSIF NOT coalesce(public.user_has_role_in_school(p_escola_id, ARRAY['admin_escola', 'secretaria', 'admin']),false) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE='42501';
  END IF;

  SELECT id
    INTO v_ano_letivo_id
    FROM public.anos_letivos
   WHERE escola_id = p_escola_id
     AND ano = p_ano_letivo
   LIMIT 1;

  IF v_ano_letivo_id IS NULL THEN
    RAISE EXCEPTION 'Ano letivo % não encontrado para a escola %.', p_ano_letivo, p_escola_id;
  END IF;

  IF NOT EXISTS(SELECT 1 FROM public.anos_letivos y WHERE y.id=v_ano_letivo_id AND y.escola_id=p_escola_id AND y.ativo)
  THEN RAISE EXCEPTION 'CURRICULUM_YEAR_NOT_ACTIVE'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_escola_id::text||':'||p_curso_id::text||':'||v_ano_letivo_id::text,0));
  IF NOT pg_try_advisory_xact_lock(hashtextextended('klasse:teacher-assign:'||p_escola_id::text,0))
  THEN RAISE EXCEPTION 'ACADEMIC_CONTEXT_RETRY' USING ERRCODE='40001'; END IF;
  IF v_dp THEN
    PERFORM 1 FROM public.anos_letivos y WHERE y.escola_id=p_escola_id AND y.id=v_ano_letivo_id AND y.ativo AND y.arquivado_em IS NULL FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'CURRICULUM_YEAR_NOT_ACTIVE' USING ERRCODE='PT409'; END IF;
    IF NOT coalesce((public.klasse_institutional_membership_authority(p_escola_id)->'capabilities') ? 'classes.create',false)
    THEN RAISE EXCEPTION 'PEDAGOGICAL_CLASS_CREATE_FORBIDDEN' USING ERRCODE='42501'; END IF;
  END IF;
  SELECT id, details
    INTO v_existing_audit, v_existing_details
    FROM public.audit_logs
   WHERE escola_id = p_escola_id
     AND action = 'TURMAS_GERADAS_FROM_CURRICULO'
     AND details->>'idempotency_key' = p_idempotency_key
     AND (NOT v_dp OR actor_id=v_actor_id)
   ORDER BY created_at DESC
   LIMIT 1;

  IF v_existing_audit IS NOT NULL THEN
    IF v_dp AND EXISTS(SELECT 1 FROM jsonb_array_elements(coalesce(v_existing_details->'turmas','[]'::jsonb)) item
      WHERE NOT cc_security.allowed_turma(p_escola_id,(item->>'id')::uuid,p_ano_letivo))
    THEN RAISE EXCEPTION 'PEDAGOGICAL_CLASS_POLO_FORBIDDEN' USING ERRCODE='42501'; END IF;
    IF v_existing_details->>'curso_id' IS DISTINCT FROM p_curso_id::text OR v_existing_details->>'ano_letivo' IS DISTINCT FROM p_ano_letivo::text OR v_existing_details->'generation_params' IS DISTINCT FROM p_generation_params THEN RAISE EXCEPTION 'TURMA_GENERATION_IDEMPOTENCY_CONFLICT' USING ERRCODE='23514'; END IF;
    RETURN jsonb_build_object(
      'ok', true,
      'turmas_criadas', COALESCE((v_existing_details->>'turmas_count')::int, 0),
      'turma_disciplinas_criadas', COALESCE((v_existing_details->>'turma_disciplinas_count')::int, 0),
      'audit_log_id', v_existing_audit,
      'turmas', coalesce(v_existing_details->'turmas','[]'::jsonb)
    );
  END IF;

  SELECT
      regexp_replace(upper(coalesce(course_code, codigo, left(nome, 3))), '[^A-Z0-9]', '', 'g')
    INTO v_course_code
    FROM public.cursos
   WHERE escola_id = p_escola_id
     AND id = p_curso_id
   LIMIT 1;

  IF v_course_code IS NULL OR length(trim(v_course_code)) = 0 THEN
    v_course_code := 'CUR';
  END IF;

  WITH requested_classes AS (
    SELECT DISTINCT (value->>'classeId')::uuid AS classe_id
    FROM jsonb_array_elements(COALESCE(p_generation_params->'turmas', '[]'::jsonb))
    UNION
    SELECT DISTINCT (value->>'classeId')::uuid AS classe_id
    FROM jsonb_array_elements(COALESCE(p_generation_params->'classes', '[]'::jsonb))
  ),
  missing AS (
    SELECT rc.classe_id
    FROM requested_classes rc
    LEFT JOIN public.curso_curriculos cc
      ON cc.escola_id = p_escola_id
     AND cc.curso_id = p_curso_id
     AND cc.ano_letivo_id = v_ano_letivo_id
     AND cc.classe_id = rc.classe_id
     AND cc.status = 'published'
    WHERE rc.classe_id IS NOT NULL AND cc.id IS NULL
  )
  SELECT array_agg(coalesce(cl.nome,m.classe_id::text))
    INTO v_missing_classes
    FROM missing m
    LEFT JOIN public.classes cl ON cl.id = m.classe_id AND cl.escola_id=p_escola_id AND cl.curso_id=p_curso_id;

  IF v_missing_classes IS NOT NULL THEN
    RAISE EXCEPTION 'Currículo publicado não encontrado para: %', array_to_string(v_missing_classes, ', ');
  END IF;

  -- Normalize the legacy class/turno input into the same explicit turma plan.
  -- Both callers use the same published-curriculum check and hydration.
  FOR v_turma_data IN
    SELECT value FROM jsonb_array_elements(coalesce(p_generation_params->'turmas','[]'::jsonb))
    UNION ALL
    SELECT c.value||jsonb_build_object('turno',t.value)
    FROM jsonb_array_elements(coalesce(p_generation_params->'classes','[]'::jsonb)) c
    CROSS JOIN jsonb_array_elements_text(coalesce(p_generation_params->'turnos','[]'::jsonb)) t
    WHERE jsonb_array_length(coalesce(p_generation_params->'turmas','[]'::jsonb))=0
  LOOP
      v_quantidade := COALESCE((v_turma_data->>'quantidade')::int, 1);
      SELECT id
        INTO v_published_curriculo_id
        FROM public.curso_curriculos
       WHERE escola_id = p_escola_id
         AND curso_id = p_curso_id
         AND ano_letivo_id = v_ano_letivo_id
         AND status = 'published'
         AND classe_id = (v_turma_data->>'classeId')::uuid
       LIMIT 1;

    IF v_published_curriculo_id IS NULL THEN
      RAISE EXCEPTION 'Nenhum currículo publicado encontrado para a classe.';
    END IF;

      v_turno := v_turma_data->>'turno';
      v_choices := coalesce(v_turma_data->'opcoes_curriculares_turma','{}'::jsonb);
      v_group_key := (v_turma_data->>'classeId')||':'||v_turno;
      v_offset := coalesce((v_offsets->>v_group_key)::integer,0);
      IF v_turno IS NULL OR v_turno NOT IN ('M','T','N') OR v_quantidade NOT BETWEEN 1 AND 26 OR v_offset+v_quantidade>26 OR jsonb_typeof(v_choices)<>'object'
      THEN RAISE EXCEPTION 'TURMA_GENERATION_PARAMS_INVALID'; END IF;
      v_offsets:=jsonb_set(v_offsets,ARRAY[v_group_key],to_jsonb(v_offset+v_quantidade),true);
      FOR i IN 1..v_quantidade LOOP
        v_turma_letter := letters[v_offset+i];

        SELECT nome, numero
          INTO v_class_name, v_identity_class_num
          FROM public.classes
         WHERE escola_id = p_escola_id
           AND id = (v_turma_data->>'classeId')::uuid
           AND curso_id = p_curso_id
         LIMIT 1;
        IF NOT FOUND THEN RAISE EXCEPTION 'Classe não pertence ao curso.' USING ERRCODE='23514'; END IF;

        v_class_number := regexp_replace(coalesce(v_class_name, ''), '\\D', '', 'g');
        IF v_class_number IS NULL OR length(trim(v_class_number)) = 0 THEN
          v_class_number := regexp_replace(upper(coalesce(v_class_name, '')), '\\s+', '', 'g');
        END IF;

        v_turma_nome_final := v_course_code || '-' || v_class_number || '-' || upper(v_turno) || '-' || v_turma_letter;

        -- Identity is independent of the display name. Use the canonical class
        -- number where available and retain the named class token for preschool.
        v_identity_class_token := CASE WHEN v_identity_class_num IS NOT NULL THEN v_identity_class_num::text
          ELSE regexp_replace(regexp_replace(upper(coalesce(v_class_name,'')), '[[:space:]]+', '', 'g'), '[^[:alnum:]-]', '', 'g') END;
        IF nullif(v_identity_class_token,'') IS NULL THEN
          RAISE EXCEPTION 'TURMA_CLASS_IDENTITY_REQUIRED' USING ERRCODE='23514';
        END IF;
        v_identity_code := v_course_code || '-' || v_identity_class_token || '-' || upper(v_turno) || '-' || v_turma_letter;

        IF v_dp THEN
          SELECT t.id INTO v_turma_id FROM public.turmas t WHERE t.escola_id=p_escola_id AND t.ano_letivo=p_ano_letivo
            AND (t.turma_codigo=v_identity_code OR t.turma_code=v_identity_code) ORDER BY t.id LIMIT 1;
          IF FOUND THEN
            IF NOT EXISTS(SELECT 1 FROM public.turmas t WHERE t.id=v_turma_id AND t.escola_id=p_escola_id
              AND t.curso_id=p_curso_id AND t.classe_id=(v_turma_data->>'classeId')::uuid AND t.session_id=v_ano_letivo_id
              AND t.ano_letivo_id=v_ano_letivo_id AND t.turno=v_turno AND t.turma_code=v_identity_code AND t.turma_codigo=v_identity_code
              AND t.opcoes_curriculares_turma=v_choices AND cc_security.allowed_turma(t.escola_id,t.id,t.ano_letivo)
              AND (v_polo IS NULL OR EXISTS(SELECT 1 FROM public.escola_turma_polos tp WHERE tp.escola_id=t.escola_id AND tp.turma_id=t.id AND tp.ano_letivo=t.ano_letivo AND tp.polo_id=v_polo)))
            THEN RAISE EXCEPTION 'TURMA_GENERATION_CONFLICT' USING ERRCODE='PT409'; END IF;
            -- Display-name edits must never generate a second canonical identity.
            CONTINUE;
          END IF;
        END IF;
        v_turma_id:=pg_catalog.gen_random_uuid();
        IF v_dp THEN
          INSERT INTO internal.pedagogical_curricular_execution_context(transaction_id,actor_id,escola_id,turma_id,year_id,capability,polo_id)
          VALUES(pg_catalog.txid_current(),v_actor_id,p_escola_id,v_turma_id,v_ano_letivo_id,'classes.create',v_polo);
        END IF;
        INSERT INTO public.turmas (
          id,
          escola_id,
          curso_id,
          classe_id,
          ano_letivo,
          ano_letivo_id,
          session_id,
          nome,
          turno,
          turma_codigo,
          turma_code,
          classe_num,
          letra,
          capacidade_maxima,
          status_validacao, opcoes_curriculares_turma
        )
        VALUES (
          v_turma_id,
          p_escola_id,
          p_curso_id,
          (v_turma_data->>'classeId')::uuid,
          p_ano_letivo,
          v_ano_letivo_id,
          v_ano_letivo_id,
          v_turma_nome_final,
          v_turno,
          v_identity_code,
          v_identity_code,
          v_identity_class_num,
          v_turma_letter,
          COALESCE(v_capacidade_maxima, 70),
          'ativo', v_choices
        )
        ON CONFLICT (escola_id, curso_id, classe_id, ano_letivo, nome, turno) DO NOTHING
        RETURNING id INTO v_turma_id;
        IF v_dp THEN
          DELETE FROM internal.pedagogical_curricular_execution_context
          WHERE transaction_id=pg_catalog.txid_current() AND actor_id=v_actor_id AND capability='classes.create';
        END IF;

        IF v_turma_id IS NOT NULL THEN
          IF v_dp AND v_polo IS NOT NULL THEN
            INSERT INTO public.escola_turma_polos(escola_id,turma_id,ano_letivo,polo_id)
            VALUES(p_escola_id,v_turma_id,p_ano_letivo,v_polo);
          END IF;
          IF NOT EXISTS (SELECT 1 FROM public.turmas t WHERE t.id=v_turma_id AND t.escola_id=p_escola_id
            AND t.turma_codigo=v_identity_code AND t.turma_code=v_identity_code AND t.letra=v_turma_letter
            AND t.classe_num IS NOT DISTINCT FROM v_identity_class_num AND t.session_id=v_ano_letivo_id AND t.ano_letivo_id=v_ano_letivo_id
            AND t.nome=v_turma_nome_final) THEN
            RAISE EXCEPTION 'TURMA_GENERATED_IDENTITY_MISMATCH' USING ERRCODE='23514';
          END IF;
          v_new_turmas_count := v_new_turmas_count + 1;
          -- The canonical AFTER INSERT hydration owns the offering rows.
          -- No independent writer, including for ungrouped courses.
          SELECT count(*)::integer INTO v_after_offers FROM public.turma_disciplinas td WHERE td.escola_id=p_escola_id AND td.turma_id=v_turma_id;
          IF v_after_offers=0 OR
            (SELECT coalesce(array_agg(td.curso_matriz_id ORDER BY td.curso_matriz_id),'{}'::uuid[]) FROM public.turma_disciplinas td WHERE td.escola_id=p_escola_id AND td.turma_id=v_turma_id)
            IS DISTINCT FROM internal.curricular_cohort_matrix_ids_v1(p_escola_id,v_turma_id,NULL) THEN RAISE EXCEPTION 'CURRICULUM_PUBLICATION_NOT_MATERIALIZED' USING ERRCODE='23514'; END IF;
          v_new_turma_disciplinas_count:=v_new_turma_disciplinas_count+v_after_offers;
          v_generated:=v_generated||jsonb_build_array(jsonb_build_object('id',v_turma_id,'nome',v_turma_nome_final,'disciplinas_count',v_after_offers));
        ELSE
          IF v_dp AND EXISTS(SELECT 1 FROM public.turmas t WHERE t.escola_id=p_escola_id AND t.curso_id=p_curso_id
            AND t.classe_id=(v_turma_data->>'classeId')::uuid AND t.ano_letivo_id=v_ano_letivo_id
            AND t.nome=v_turma_nome_final AND t.turno=v_turno
            AND (NOT cc_security.allowed_turma(t.escola_id,t.id,t.ano_letivo)
              OR (v_polo IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.escola_turma_polos tp WHERE tp.escola_id=t.escola_id AND tp.turma_id=t.id AND tp.ano_letivo=t.ano_letivo AND tp.polo_id=v_polo))))
          THEN RAISE EXCEPTION 'TURMA_GENERATION_CONFLICT' USING ERRCODE='PT409'; END IF;
          IF NOT EXISTS(SELECT 1 FROM public.turmas t WHERE t.escola_id=p_escola_id AND t.curso_id=p_curso_id AND t.classe_id=(v_turma_data->>'classeId')::uuid AND t.ano_letivo_id=v_ano_letivo_id AND t.nome=v_turma_nome_final AND t.turno=v_turno AND t.opcoes_curriculares_turma=v_choices)
          THEN RAISE EXCEPTION 'CURRICULAR_COHORT_EXISTING_TURMA_MISMATCH' USING ERRCODE='23514'; END IF;
        END IF;
      END LOOP;
  END LOOP;

  IF v_new_turmas_count = 0 THEN
    IF v_dp THEN RAISE EXCEPTION 'TURMA_GENERATION_CONFLICT' USING ERRCODE='PT409'; END IF;
    RAISE EXCEPTION 'Nenhuma turma foi gerada. Verifique os parâmetros de entrada.';
  END IF;

  PERFORM internal.curriculum_create_assessments_scoped_v1(
    p_escola_id,p_curso_id,v_ano_letivo_id,NULL,
    ARRAY(SELECT (j->>'id')::uuid FROM jsonb_array_elements(v_generated) j)
  );

  INSERT INTO public.audit_logs (
    escola_id,
    actor_id,
    action,
    entity,
    portal,
    details
  ) VALUES (
    p_escola_id,
    v_actor_id,
    'TURMAS_GERADAS_FROM_CURRICULO',
    'turmas',
    'admin',
    jsonb_build_object(
      'curso_id', p_curso_id,
      'ano_letivo', p_ano_letivo,
      'turmas_count', v_new_turmas_count,
      'turma_disciplinas_count', v_new_turma_disciplinas_count,
      'generation_params', p_generation_params,
      'turmas', v_generated,
      'idempotency_key', p_idempotency_key
    )
  ) RETURNING id INTO v_existing_audit;

  RETURN jsonb_build_object(
    'ok', true,
    'turmas_criadas', v_new_turmas_count,
    'turma_disciplinas_criadas', v_new_turma_disciplinas_count,
    'audit_log_id', v_existing_audit,
    'turmas', v_generated
  );
END;
$function$;
REVOKE EXECUTE ON FUNCTION public.curriculo_rebuild_turma_disciplinas(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;
REVOKE EXECUTE ON FUNCTION public.curriculo_rebuild_turma_disciplinas(uuid,uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;

-- Scope resolver and insert anti-joins: preserve locks, guards, ACL and conflict handling.
DO $sync_guard$ BEGIN
 IF md5(pg_get_functiondef('public.curriculo_sync_published_offerings(uuid,uuid,uuid,uuid)'::regprocedure)) IS DISTINCT FROM '5e4dee212b3c1afd7c9d98acb2e4b17b' THEN RAISE EXCEPTION 'CURRICULUM_SYNC_BASELINE_DRIFT'; END IF;
END $sync_guard$;
GRANT CREATE ON SCHEMA public TO klasse_curriculum_writer;
SET LOCAL ROLE klasse_curriculum_writer;
CREATE OR REPLACE FUNCTION public.curriculo_sync_published_offerings(p_escola_id uuid, p_curso_id uuid, p_ano_letivo_id uuid, p_classe_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE v_school uuid:=public.current_tenant_escola_id(); v_default_modelo uuid;
  v_updated integer:=0; v_inserted integer:=0; v_obsolete integer:=0; v_class record; v_expected jsonb;
BEGIN
  IF v_school IS NULL OR p_escola_id IS DISTINCT FROM v_school OR NOT coalesce(
    public.curriculo_self_service_allowed_v1(v_school),false)
  THEN RAISE EXCEPTION 'ACADEMIC_CONTEXT_FORBIDDEN' USING ERRCODE='42501'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.anos_letivos y WHERE y.escola_id=v_school AND y.id=p_ano_letivo_id AND y.ativo)
  THEN RAISE EXCEPTION 'CURRICULUM_YEAR_NOT_ACTIVE' USING ERRCODE='23514'; END IF;
  IF current_setting('transaction_isolation')<>'read committed' THEN
    RAISE EXCEPTION 'ACADEMIC_CONTEXT_RETRY' USING ERRCODE='40001'; END IF;
  -- Match the legacy and class-level publication locks. The teacher lock is
  -- acquired with try-lock to avoid inversion against assignment RPCs.
  PERFORM pg_advisory_xact_lock(hashtextextended(v_school::text||':'||p_curso_id::text||':'||p_ano_letivo_id::text,0));
  FOR v_class IN SELECT DISTINCT t.classe_id FROM public.turmas t WHERE t.escola_id=v_school
    AND t.curso_id=p_curso_id AND t.ano_letivo_id=p_ano_letivo_id
    AND (p_classe_id IS NULL OR t.classe_id=p_classe_id) AND t.classe_id IS NOT NULL ORDER BY t.classe_id
  LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended(v_school::text||':'||p_curso_id::text||':'||p_ano_letivo_id::text||':'||v_class.classe_id::text,0));
  END LOOP;
  IF NOT pg_try_advisory_xact_lock(hashtextextended('klasse:teacher-assign:'||v_school::text,0))
  THEN RAISE EXCEPTION 'ACADEMIC_CONTEXT_RETRY' USING ERRCODE='40001'; END IF;

  -- Lock the operational class identities before selecting their offerings.
  PERFORM 1 FROM public.turmas t WHERE t.escola_id=v_school AND t.curso_id=p_curso_id
    AND t.ano_letivo_id=p_ano_letivo_id AND (p_classe_id IS NULL OR t.classe_id=p_classe_id)
    ORDER BY t.id FOR UPDATE;
  IF EXISTS(SELECT 1 FROM public.turmas t WHERE t.escola_id=v_school AND t.curso_id=p_curso_id
      AND t.ano_letivo_id=p_ano_letivo_id AND (p_classe_id IS NULL OR t.classe_id=p_classe_id)
      AND t.status_validacao='ativo' AND t.status_fecho='ABERTO' AND (t.session_id IS DISTINCT FROM p_ano_letivo_id OR t.classe_id IS NULL))
  THEN RAISE EXCEPTION 'CURRICULUM_CLASS_CONTEXT_INVALID' USING ERRCODE='23514'; END IF;

  PERFORM 1 FROM public.curso_curriculos cc WHERE cc.escola_id=v_school AND cc.curso_id=p_curso_id
    AND cc.ano_letivo_id=p_ano_letivo_id AND (p_classe_id IS NULL OR cc.classe_id IS NULL OR cc.classe_id=p_classe_id)
    ORDER BY cc.id FOR SHARE;
  PERFORM 1 FROM public.curso_matriz cm JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id
    WHERE cc.escola_id=v_school AND cc.curso_id=p_curso_id AND cc.ano_letivo_id=p_ano_letivo_id
      AND (p_classe_id IS NULL OR cm.classe_id=p_classe_id) ORDER BY cm.id FOR SHARE OF cm;
  PERFORM 1 FROM public.turma_disciplinas td JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id
    WHERE td.escola_id=v_school AND t.curso_id=p_curso_id AND t.ano_letivo_id=p_ano_letivo_id
      AND (p_classe_id IS NULL OR t.classe_id=p_classe_id) ORDER BY td.id FOR UPDATE OF td;

  -- Validate even when no row would be inserted. An old offer that now
  -- conflicts with a group needs an explicit, evidence-aware review; never
  -- silently delete it or let a second alternative be introduced.
  -- Resolve each locked cohort once. The following writes change only offers,
  -- not the matrix, curriculum, class identity or cohort choices.
  SELECT coalesce(jsonb_object_agg(t.id::text,to_jsonb(internal.curricular_cohort_matrix_ids_v1(t.escola_id,t.id,NULL))),'{}'::jsonb)
    INTO v_expected FROM public.turmas t WHERE t.status_validacao='ativo' AND t.status_fecho='ABERTO' AND t.escola_id=v_school AND t.curso_id=p_curso_id
      AND t.ano_letivo_id=p_ano_letivo_id AND (p_classe_id IS NULL OR t.classe_id=p_classe_id);
  IF EXISTS(
    SELECT 1 FROM public.turmas t
    JOIN public.turma_disciplinas td ON td.escola_id=t.escola_id AND td.turma_id=t.id
    JOIN public.curso_matriz oldm ON oldm.id=td.curso_matriz_id AND oldm.escola_id=t.escola_id
    JOIN public.curso_matriz cm ON cm.escola_id=t.escola_id AND cm.curso_id=t.curso_id
      AND cm.classe_id=t.classe_id AND cm.disciplina_id=oldm.disciplina_id AND cm.ativo
      AND cm.grupo_opcao_turma IS NOT NULL
    JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=t.escola_id
      AND cc.curso_id=t.curso_id AND cc.ano_letivo_id=t.ano_letivo_id AND cc.status='published'
      AND (cc.classe_id IS NULL OR cc.classe_id=t.classe_id)
    WHERE t.status_validacao='ativo' AND t.status_fecho='ABERTO' AND t.escola_id=v_school AND t.curso_id=p_curso_id AND t.ano_letivo_id=p_ano_letivo_id
      AND (p_classe_id IS NULL OR t.classe_id=p_classe_id)
      AND cm.disciplina_id::text IS DISTINCT FROM t.opcoes_curriculares_turma->>cm.grupo_opcao_turma
  ) THEN RAISE EXCEPTION 'CURRICULAR_COHORT_OFFERING_REVIEW_REQUIRED' USING ERRCODE='23514'; END IF;

  -- A single official matrix per class/subject is required. Never use latest
  -- arbitrary or prefer a draft. Historic rows remain in place.
  IF EXISTS(
    SELECT cm.classe_id,cm.disciplina_id FROM public.curso_matriz cm
    JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id AND cc.status='published'
      AND cc.ano_letivo_id=p_ano_letivo_id AND cc.curso_id=p_curso_id
      AND (cc.classe_id IS NULL OR cc.classe_id=cm.classe_id)
    WHERE cm.escola_id=v_school AND cm.curso_id=p_curso_id AND cm.ativo
      AND (p_classe_id IS NULL OR cm.classe_id=p_classe_id)
    GROUP BY cm.classe_id,cm.disciplina_id HAVING count(*)>1
  ) THEN RAISE EXCEPTION 'CURRICULUM_MATRIX_AMBIGUOUS' USING ERRCODE='23514'; END IF;

  -- Avoid planning rebind/insert statements when all desired identities exist.
  -- The locks and all cohort/ambiguity validation above still run.
  IF EXISTS (
    WITH actual AS MATERIALIZED (
      SELECT td.turma_id,td.curso_matriz_id FROM public.turma_disciplinas td
      WHERE td.escola_id=v_school AND v_expected ? td.turma_id::text
    )
    SELECT 1 FROM jsonb_each(v_expected) e CROSS JOIN LATERAL jsonb_array_elements_text(e.value) mid(id)
    WHERE NOT EXISTS(SELECT 1 FROM actual a WHERE a.turma_id=e.key::uuid AND a.curso_matriz_id=mid.id::uuid)
  ) THEN
  -- Refuse a second identity for the same operational subject when there are
  -- multiple old rows or changed semantics. A review must resolve those
  -- explicitly; never silently reattach grades or alter a teacher's load.
  IF EXISTS(
    WITH desired AS (
      SELECT t.id turma_id,cm.id matriz_id,cm.disciplina_id
      FROM public.turmas t JOIN public.curso_matriz cm ON cm.escola_id=t.escola_id AND cm.curso_id=t.curso_id
        AND cm.classe_id=t.classe_id AND cm.ativo
        AND (v_expected->t.id::text) ? cm.id::text
      JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id AND cc.status='published'
        AND cc.ano_letivo_id=t.ano_letivo_id AND cc.curso_id=t.curso_id AND (cc.classe_id IS NULL OR cc.classe_id=t.classe_id)
      WHERE t.status_validacao='ativo' AND t.status_fecho='ABERTO' AND t.escola_id=v_school AND t.curso_id=p_curso_id AND t.ano_letivo_id=p_ano_letivo_id
        AND (p_classe_id IS NULL OR t.classe_id=p_classe_id)
    )
    SELECT 1 FROM desired d JOIN public.turma_disciplinas td ON td.escola_id=v_school AND td.turma_id=d.turma_id
    JOIN public.curso_matriz oldm ON oldm.id=td.curso_matriz_id AND oldm.escola_id=td.escola_id AND oldm.disciplina_id=d.disciplina_id
    JOIN public.curso_matriz newm ON newm.id=d.matriz_id AND newm.escola_id=v_school
    WHERE NOT EXISTS(SELECT 1 FROM public.turma_disciplinas current_td
      WHERE current_td.escola_id=v_school AND current_td.turma_id=d.turma_id AND current_td.curso_matriz_id=d.matriz_id)
    GROUP BY d.turma_id,d.matriz_id
    HAVING count(*)<>1 OR bool_or(
     (to_jsonb(oldm)-ARRAY['id','curso_curriculo_id','created_at','ordem'])
      IS DISTINCT FROM (to_jsonb(newm)-ARRAY['id','curso_curriculo_id','created_at','ordem'])
     AND NOT internal.curriculum_load_rebind_allowed_v1(v_school,td.id,newm.id))
  ) THEN RAISE EXCEPTION 'CURRICULUM_OFFERING_REVIEW_REQUIRED' USING ERRCODE='23514'; END IF;

  -- Existing official offering wins only if unique; we don't delete or merge
  -- archived rows. For exact equivalents preserve every field except matrix ID.
  WITH desired AS (
    SELECT t.id turma_id,cm.id matriz_id,cm.disciplina_id
    FROM public.turmas t JOIN public.curso_matriz cm ON cm.escola_id=t.escola_id AND cm.curso_id=t.curso_id
        AND cm.classe_id=t.classe_id AND cm.ativo
        AND (v_expected->t.id::text) ? cm.id::text
    JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id AND cc.status='published'
      AND cc.ano_letivo_id=t.ano_letivo_id AND cc.curso_id=t.curso_id AND (cc.classe_id IS NULL OR cc.classe_id=t.classe_id)
    WHERE t.status_validacao='ativo' AND t.status_fecho='ABERTO' AND t.escola_id=v_school AND t.curso_id=p_curso_id AND t.ano_letivo_id=p_ano_letivo_id
      AND (p_classe_id IS NULL OR t.classe_id=p_classe_id)
  ), candidates AS (
    SELECT td.id,d.matriz_id,
      CASE WHEN internal.curriculum_load_rebind_allowed_v1(v_school,td.id,d.matriz_id)
       AND (om.carga_horaria,om.carga_horaria_semanal) IS DISTINCT FROM (nm.carga_horaria,nm.carga_horaria_semanal)
       THEN nm.carga_horaria_semanal ELSE td.carga_horaria_semanal END AS carga
    FROM desired d JOIN public.turma_disciplinas td ON td.escola_id=v_school AND td.turma_id=d.turma_id
    JOIN public.curso_matriz nm ON nm.id=d.matriz_id AND nm.escola_id=v_school
    JOIN public.curso_matriz om ON om.id=td.curso_matriz_id AND om.escola_id=td.escola_id AND om.disciplina_id=d.disciplina_id
    WHERE td.curso_matriz_id<>d.matriz_id AND NOT EXISTS(SELECT 1 FROM public.turma_disciplinas x
      WHERE x.escola_id=v_school AND x.turma_id=d.turma_id AND x.curso_matriz_id=d.matriz_id)
  )
  UPDATE public.turma_disciplinas td SET curso_matriz_id=c.matriz_id,carga_horaria_semanal=c.carga FROM candidates c
    WHERE td.id=c.id AND td.escola_id=v_school;
  GET DIAGNOSTICS v_updated=ROW_COUNT;

  SELECT id INTO v_default_modelo FROM public.modelos_avaliacao
    WHERE escola_id=v_school AND tipo='trimestral' AND is_default=true AND (curso_id=p_curso_id OR curso_id IS NULL) ORDER BY (curso_id IS NOT NULL) DESC,updated_at DESC,id LIMIT 1;
  INSERT INTO public.turma_disciplinas(escola_id,turma_id,curso_matriz_id,professor_id,carga_horaria_semanal,
    classificacao,entra_no_horario,periodos_ativos,avaliacao_mode,avaliacao_disciplina_id,modelo_avaliacao_id,conta_para_media_med)
  SELECT v_school,t.id,cm.id,NULL,cm.carga_horaria_semanal,cm.classificacao,cm.entra_no_horario,cm.periodos_ativos,
    coalesce(cm.avaliacao_mode,'inherit_school'),coalesce(cm.avaliacao_disciplina_id,cm.disciplina_id),
    coalesce(cm.avaliacao_modelo_id,v_default_modelo),cm.conta_para_media_med
  FROM public.turmas t JOIN public.curso_matriz cm ON cm.escola_id=t.escola_id AND cm.curso_id=t.curso_id
        AND cm.classe_id=t.classe_id AND cm.ativo
        AND (v_expected->t.id::text) ? cm.id::text
  JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id AND cc.status='published'
    AND cc.ano_letivo_id=t.ano_letivo_id AND cc.curso_id=t.curso_id AND (cc.classe_id IS NULL OR cc.classe_id=t.classe_id)
  WHERE t.status_validacao='ativo' AND t.status_fecho='ABERTO' AND t.escola_id=v_school AND t.curso_id=p_curso_id AND t.ano_letivo_id=p_ano_letivo_id
    AND (p_classe_id IS NULL OR t.classe_id=p_classe_id)
    AND NOT EXISTS(SELECT 1 FROM public.turma_disciplinas existing WHERE existing.escola_id=v_school AND existing.turma_id=t.id AND existing.curso_matriz_id=cm.id)
  ON CONFLICT(escola_id,turma_id,curso_matriz_id) DO NOTHING;
  GET DIAGNOSTICS v_inserted=ROW_COUNT;
  END IF;
  SELECT count(*)::integer INTO v_obsolete FROM public.turma_disciplinas td
    JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id
    JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
    JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id
    WHERE t.status_validacao='ativo' AND t.status_fecho='ABERTO' AND td.escola_id=v_school AND t.curso_id=p_curso_id AND t.ano_letivo_id=p_ano_letivo_id
      AND (p_classe_id IS NULL OR t.classe_id=p_classe_id) AND (cc.status<>'published' OR NOT cm.ativo);
  RETURN jsonb_build_object('updated',v_updated,'inserted',v_inserted,'archived_retained',v_obsolete);
END $function$;
RESET ROLE;
REVOKE CREATE ON SCHEMA public FROM klasse_curriculum_writer;

-- Bound the activity projection as valid JSON; the canonical audit remains complete.
DO $activity_baseline$ BEGIN
 IF md5(pg_get_functiondef('public.ingest_admin_activity_event_from_audit()'::regprocedure)) IS DISTINCT FROM '616bb7ee8a94eacba1b909b688b08986' THEN RAISE EXCEPTION 'ACTIVITY_BASELINE_DRIFT'; END IF;
END $activity_baseline$;
CREATE OR REPLACE FUNCTION public.ingest_admin_activity_event_from_audit()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_action text := upper(coalesce(new.action, new.acao, ''));
  v_details jsonb := coalesce(new.details, new.meta, '{}'::jsonb);
  v_payload jsonb;
  v_dedupe_key text;
  v_critical boolean := false;
begin
  if new.escola_id is null then
    return new;
  end if;

  if v_action = '' then
    return new;
  end if;

  if not (
    v_action in (
      'PAGAMENTO_REGISTRADO','PAGAMENTO_CONCILIADO','RECIBO_EMITIDO','VENDA_AVULSA_REGISTRADA',
      'NOTA_LANCADA_BATCH','PAUTA_FECHADA','FREQUENCIA_FECHADA','FREQUENCIA_LANCADA_BATCH',
      'DOCUMENTO_EMITIDO','CANDIDATURA_CRIADA','TURMAS_GERADAS_FROM_CURRICULO',
      'MATRICULA_MASSA','MATRICULA_MASSA_TURMA','MATRICULA_STATUS_ATUALIZADO','MATRICULA_TRANSFERIDA',
      'ADMISSAO_CONVERTIDA_MATRICULA','ADMISSION_RESERVED_48H'
    )
    or v_action like 'MATRICULA_%'
    or v_action like 'ADMISSAO_%'
    or v_action like 'FECHO_CAIXA_%'
  ) then
    return new;
  end if;

  v_critical := v_action in ('ESTORNO_REGISTRADO','ESTORNO_APROVADO','ESTORNO_REJEITADO')
    or v_action like 'SNAPSHOT_%';

  v_payload := jsonb_strip_nulls(
    coalesce(v_details, '{}'::jsonb)
    || jsonb_build_object(
      'aluno_id', coalesce(v_details->>'aluno_id', v_details#>>'{aluno,id}'),
      'turma_id', coalesce(v_details->>'turma_id', v_details#>>'{turma,id}'),
      'periodo_id', coalesce(v_details->>'periodo_id', v_details#>>'{periodo,id}'),
      'tipo_documento', coalesce(v_details->>'tipo_documento', v_details->>'documento', v_details->>'documento_nome'),
      'mes_referencia', coalesce(v_details->>'mes_referencia', v_details->>'referencia'),
      'critical', v_critical
    )
  );

  v_dedupe_key := concat_ws(
    ':',
    v_action,
    coalesce(new.actor_id::text, 'anon'),
    coalesce(v_payload->>'aluno_id', ''),
    coalesce(v_payload->>'turma_id', ''),
    coalesce(v_payload->>'mes_referencia', ''),
    to_char(date_trunc('minute', coalesce(new.created_at, now())), 'YYYYMMDDHH24MI')
  );

  insert into public.admin_activity_events (
    escola_id,
    occurred_at,
    event_type,
    event_family,
    actor_id,
    actor_role,
    entity_type,
    entity_id,
    payload,
    source_audit_log_id,
    dedupe_key
  ) values (
    new.escola_id,
    coalesce(new.created_at, now()),
    v_action,
    public.map_admin_activity_family(v_action),
    new.actor_id,
    new.actor_role,
    coalesce(new.entity, new.tabela),
    coalesce(new.entity_id, new.registro_id),
    CASE WHEN length(v_payload::text)<=2000 THEN v_payload
    ELSE jsonb_strip_nulls(jsonb_build_object(
      'payload_truncated',true,'critical',v_critical,
      'aluno_id',left(v_payload->>'aluno_id',80),'turma_id',left(v_payload->>'turma_id',80),
      'periodo_id',left(v_payload->>'periodo_id',80),'tipo_documento',left(v_payload->>'tipo_documento',100),
      'mes_referencia',left(v_payload->>'mes_referencia',80),
      'curso_id',left(v_payload->>'curso_id',80),'ano_letivo',left(v_payload->>'ano_letivo',16),
      'turmas_count',left(v_payload->>'turmas_count',20),
      'turma_disciplinas_count',left(v_payload->>'turma_disciplinas_count',20)
    )) END,
    new.id,
    v_dedupe_key
  )
  on conflict (escola_id, dedupe_key)
  where dedupe_key is not null
  do nothing;

  return new;
end;
$function$;
