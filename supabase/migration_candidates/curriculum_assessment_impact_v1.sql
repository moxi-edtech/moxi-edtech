-- Candidate: read-only projection of assessments for the exact course/class/version.
-- Reuse frozen offering contracts and canonical instrument resolvers. No simulated DML.
-- Keep candidate out of the migration ledger until all legacy and concurrency cases pass.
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
 CASE WHEN o.snapshot->'formula' ? 'raa_106_26_periods'
 THEN CASE WHEN class_number IN(5,6) THEN 10 WHEN class_number BETWEEN 7 AND 12 THEN 20 END ELSE 20 END AS nota_max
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
 SELECT coalesce(array_agg(q.id),ARRAY[]::uuid[]) INTO before_ids FROM (
 SELECT a.id FROM public.avaliacoes a JOIN public.turma_disciplinas td ON td.id=a.turma_disciplina_id AND td.escola_id=a.escola_id
 JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id
 WHERE a.escola_id=school AND a.ano_letivo=year_number AND t.curso_id=p_course AND t.ano_letivo_id=p_year
 AND (p_class IS NULL OR t.classe_id=p_class) LIMIT 100001) q;
 IF cardinality(before_ids)>100000 THEN RAISE EXCEPTION 'CURRICULUM_IMPACT_SCOPE_REVIEW_REQUIRED' USING ERRCODE='23514'; END IF;
 SELECT * INTO STRICT result FROM public.curriculo_publish_atomic_v2(school,p_course,p_year,p_version,false,p_class);
 IF result.ok IS TRUE THEN
  SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.turma_id,q.disciplina_id,q.trimestre,q.tipo,q.periodo_letivo_id),'[]'::jsonb) INTO actual FROM (
   SELECT t.id turma_id,t.nome turma_nome,cm.disciplina_id,dc.nome disciplina_nome,a.periodo_letivo_id,a.trimestre,a.tipo,a.nota_max,a.peso
   FROM public.avaliacoes a JOIN public.turma_disciplinas td ON td.id=a.turma_disciplina_id AND td.escola_id=a.escola_id
   JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id
   JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
   JOIN public.disciplinas_catalogo dc ON dc.id=cm.disciplina_id AND dc.escola_id=cm.escola_id
   WHERE a.escola_id=school AND a.ano_letivo=year_number AND t.curso_id=p_course AND t.ano_letivo_id=p_year
   AND (p_class IS NULL OR t.classe_id=p_class) AND NOT a.id=ANY(before_ids)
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
 OR md5(pg_get_functiondef('public.curriculo_self_service_batch_v1(uuid,uuid,jsonb,uuid,jsonb,text)'::regprocedure)) IS DISTINCT FROM 'e41205cb4d4611adf3c0fa8e0a3ef4ca'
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

