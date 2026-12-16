-- One scale rule for both preview and canonical writer; no assessment rows rewritten.
CREATE FUNCTION internal.curriculum_assessment_scale_v1(p_snapshot jsonb,p_class integer)
RETURNS integer LANGUAGE sql IMMUTABLE SET search_path=''
AS $scale$ SELECT CASE WHEN p_snapshot->'formula' ? 'raa_106_26_periods'
 THEN CASE WHEN p_class IN (5,6) THEN 10 WHEN p_class BETWEEN 7 AND 12 THEN 20 END
 ELSE 20 END $scale$;
REVOKE ALL ON FUNCTION internal.curriculum_assessment_scale_v1(jsonb,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION internal.curriculum_assessment_scale_v1(jsonb,integer) TO klasse_curriculum_writer;
-- Reconcile both known canonical generator baselines, never replay old candidates.
DO $owner_fence$ BEGIN
 IF has_schema_privilege('klasse_curriculum_writer','public','CREATE') THEN RAISE EXCEPTION 'RAA_GENERATOR_OWNER_BASELINE_CHANGED'; END IF;
END $owner_fence$;
GRANT CREATE ON SCHEMA public TO klasse_curriculum_writer;
SET LOCAL ROLE klasse_curriculum_writer;
DO $scale_reconcile$
DECLARE d text; before_owner oid; before_acl aclitem[]; before_config text[]; before_security boolean;
 old_scale text:=$s$CASE WHEN td.avaliacao_modelo_snapshot->'formula' ? 'raa_106_26_periods'
        THEN CASE WHEN cl.numero IN (5,6) THEN 10 WHEN cl.numero BETWEEN 7 AND 12 THEN 20 END
        ELSE 20 END AS nota_max$s$;
 shared_scale text:='internal.curriculum_assessment_scale_v1(td.avaliacao_modelo_snapshot,cl.numero) AS nota_max';
 old_select text:='SELECT v_school,base.turma_disciplina_id,p.id,base.ano,base.trimestre,k.tipo,k.tipo,1,20';
 new_select text:='SELECT v_school,base.turma_disciplina_id,p.id,base.ano,base.trimestre,k.tipo,k.tipo,1,base.nota_max';
 old_base text:='unnest(coalesce(td.periodos_ativos,ARRAY[1,2,3])) AS trimestre';
 year_join text:='JOIN public.anos_letivos y ON y.id=t.ano_letivo_id AND y.escola_id=t.escola_id AND y.ano=t.ano_letivo';
 class_join text:='LEFT JOIN public.classes cl ON cl.id=t.classe_id AND cl.escola_id=t.escola_id';
 oid_fn regprocedure:='public.curriculo_create_avaliacoes_for_turmas(uuid,uuid,uuid,uuid)'::regprocedure;
BEGIN
 SELECT pg_get_functiondef(p.oid),p.proowner,p.proacl,p.proconfig,p.prosecdef INTO STRICT d,before_owner,before_acl,before_config,before_security
 FROM pg_proc p WHERE p.oid=oid_fn;
 IF before_owner<>(SELECT oid FROM pg_roles WHERE rolname='klasse_curriculum_writer') OR NOT before_security
 OR before_config IS DISTINCT FROM ARRAY['search_path=pg_catalog'] OR strpos(d,'internal.raa_general_period_components_v1')=0
 THEN RAISE EXCEPTION 'RAA_GENERATOR_BASELINE_CHANGED'; END IF;
 IF strpos(d,old_scale)>0 AND strpos(d,new_select)>0 AND strpos(d,class_join)>0 AND strpos(d,old_select)=0 THEN
   d:=replace(d,old_scale,shared_scale);
 ELSIF strpos(d,old_select)>0 AND strpos(d,old_base)>0 AND strpos(d,year_join)>0 AND strpos(d,class_join)=0 AND strpos(d,old_scale)=0 THEN
   d:=replace(d,old_base,old_base||','||chr(10)||'      '||shared_scale);
   d:=replace(d,year_join,year_join||chr(10)||'    '||class_join);
   d:=replace(d,old_select,new_select);
 ELSE RAISE EXCEPTION 'RAA_GENERATOR_SCALE_BASELINE_CHANGED';
 END IF;
 IF (length(d)-length(replace(d,shared_scale,'')))/length(shared_scale)<>1 OR strpos(d,new_select)=0
 THEN RAISE EXCEPTION 'RAA_GENERATOR_SCALE_PATCH_INVALID'; END IF;
 EXECUTE d;
 IF NOT EXISTS(SELECT 1 FROM pg_proc p WHERE p.oid=oid_fn AND p.proowner=before_owner
 AND p.proacl IS NOT DISTINCT FROM before_acl AND p.proconfig IS NOT DISTINCT FROM before_config AND p.prosecdef=before_security)
 THEN RAISE EXCEPTION 'RAA_GENERATOR_AUTHORITY_CHANGED'; END IF;
END $scale_reconcile$;
RESET ROLE;
REVOKE CREATE ON SCHEMA public FROM klasse_curriculum_writer;
DO $owner_restore$ BEGIN
 IF has_schema_privilege('klasse_curriculum_writer','public','CREATE') THEN RAISE EXCEPTION 'RAA_GENERATOR_SCHEMA_ACL_CHANGED'; END IF;
END $owner_restore$;

-- Candidate: read-only projection of assessments for the exact course/class/version.
-- Reuse frozen offering contracts and canonical instrument resolvers. No simulated DML.
-- Keep candidate out of the migration ledger until all legacy and concurrency cases pass.
CREATE FUNCTION internal.curriculum_assessment_impact_v1(p_school uuid,p_course uuid,p_year uuid,p_version integer,p_class uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=''
AS $fn$
DECLARE targets uuid[]; classes uuid[]; legacy boolean:=false; year_number integer; impact jsonb; scope_count integer;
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
 SELECT coalesce(jsonb_agg(to_jsonb(m) ORDER BY m.turma_id,m.disciplina_id,m.trimestre,m.tipo,m.periodo_letivo_id),'[]'::jsonb) INTO impact FROM missing m;
 IF jsonb_array_length(impact)>20000 OR EXISTS(SELECT 1 FROM jsonb_array_elements(impact) e WHERE e->'nota_max'='null'::jsonb)
 THEN RAISE EXCEPTION 'CURRICULUM_IMPACT_SCOPE_REVIEW_REQUIRED' USING ERRCODE='23514'; END IF;
 RETURN jsonb_build_object('ok',true,'course_id',p_course,'year_id',p_year,'version',p_version,'class_id',p_class,
 'turmas',scope_count,'assessments_created',jsonb_array_length(impact),'items',impact,
 'digest',md5(jsonb_build_array(p_school,p_course,p_year,p_version,p_class,targets,impact)::text));
END $fn$;
GRANT CREATE ON SCHEMA internal TO klasse_curriculum_writer;
ALTER FUNCTION internal.curriculum_assessment_impact_v1(uuid,uuid,uuid,integer,uuid) OWNER TO klasse_curriculum_writer;
REVOKE CREATE ON SCHEMA internal FROM klasse_curriculum_writer;
REVOKE ALL ON FUNCTION internal.curriculum_assessment_impact_v1(uuid,uuid,uuid,integer,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION internal.curriculum_assessment_impact_v1(uuid,uuid,uuid,integer,uuid) TO authenticated;

-- Public entry points keep the original writer as the sole mutator.
CREATE FUNCTION public.curriculum_assessment_preview_v1(p_school uuid,p_course uuid,p_year uuid,p_version integer,p_class uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=''
AS $fn$ SELECT internal.curriculum_assessment_impact_v1(p_school,p_course,p_year,p_version,p_class) $fn$;
REVOKE ALL ON FUNCTION public.curriculum_assessment_preview_v1(uuid,uuid,uuid,integer,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.curriculum_assessment_preview_v1(uuid,uuid,uuid,integer,uuid) TO authenticated;

CREATE FUNCTION public.curriculo_publish_reviewed_v1(p_school uuid,p_course uuid,p_year uuid,p_version integer,p_class uuid,p_expected_digest text)
RETURNS TABLE(ok boolean,message text,published_curriculo_id uuid,previous_published_curriculo_id uuid,pendencias jsonb,pendencias_count integer,sync_summary jsonb)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $fn$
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
END $fn$;
GRANT CREATE ON SCHEMA public TO klasse_curriculum_writer;
ALTER FUNCTION public.curriculo_publish_reviewed_v1(uuid,uuid,uuid,integer,uuid,text) OWNER TO klasse_curriculum_writer;
REVOKE CREATE ON SCHEMA public FROM klasse_curriculum_writer;
REVOKE ALL ON FUNCTION public.curriculo_publish_reviewed_v1(uuid,uuid,uuid,integer,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.curriculo_publish_reviewed_v1(uuid,uuid,uuid,integer,uuid,text) TO authenticated;

-- Reconcile effective grants as the actual function owner (hosted PostgreSQL).
SET LOCAL ROLE klasse_curriculum_writer;
REVOKE ALL ON FUNCTION internal.curriculum_assessment_impact_v1(uuid,uuid,uuid,integer,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION internal.curriculum_assessment_impact_v1(uuid,uuid,uuid,integer,uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.curriculo_publish_reviewed_v1(uuid,uuid,uuid,integer,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.curriculo_publish_reviewed_v1(uuid,uuid,uuid,integer,uuid,text) TO authenticated;
RESET ROLE;
DO $acl$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_proc p WHERE p.oid IN ('internal.curriculum_assessment_impact_v1(uuid,uuid,uuid,integer,uuid)'::regprocedure,'public.curriculo_publish_reviewed_v1(uuid,uuid,uuid,integer,uuid,text)'::regprocedure,'public.curriculum_assessment_preview_v1(uuid,uuid,uuid,integer,uuid)'::regprocedure) AND (has_function_privilege('anon',p.oid,'EXECUTE') OR has_function_privilege('service_role',p.oid,'EXECUTE') OR NOT has_function_privilege('authenticated',p.oid,'EXECUTE'))) THEN RAISE EXCEPTION 'CURRICULUM_REVIEW_ACL_MISMATCH'; END IF;
END $acl$;
NOTIFY pgrst, 'reload schema';
