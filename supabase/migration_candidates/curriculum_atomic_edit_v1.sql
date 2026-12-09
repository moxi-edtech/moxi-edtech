-- CANDIDATE ONLY. Install after the reviewed curriculum_director_write_boundary_v1.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $preflight$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='klasse_curriculum_writer'
   AND NOT rolcanlogin AND NOT rolbypassrls AND NOT rolsuper AND NOT rolcreaterole)
 OR pg_has_role('authenticated','klasse_curriculum_writer','MEMBER')
 OR pg_has_role('anon','klasse_curriculum_writer','MEMBER')
 THEN RAISE EXCEPTION 'CURRICULUM_WRITER_BOUNDARY_REQUIRED'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=to_regprocedure('public.curriculo_publish_atomic_v2(uuid,uuid,uuid,integer,boolean,uuid)')
   AND proowner='klasse_curriculum_writer'::regrole AND prosecdef)
 OR NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=to_regprocedure('public.curriculo_ensure_editable_class(uuid,uuid,uuid,uuid)')
   AND proowner='klasse_curriculum_writer'::regrole AND prosecdef)
 OR NOT EXISTS(SELECT 1 FROM pg_class WHERE oid='public.curso_matriz'::regclass AND relrowsecurity AND relowner<>'klasse_curriculum_writer'::regrole)
 THEN RAISE EXCEPTION 'CURRICULUM_WRITER_BOUNDARY_DRIFT'; END IF;
END $preflight$;
-- No new grant to authenticated or service_role. Only the existing fixed
-- execution role can update these fields, and only while the row is draft.
GRANT UPDATE(carga_horaria,carga_horaria_semanal,periodos_ativos,entra_no_horario,
 conta_para_media_med,classificacao,obrigatoria,status_completude,avaliacao_mode,avaliacao_modelo_id,avaliacao_disciplina_id,modelo_excecao_id,grupo_opcao_turma) ON public.curso_matriz TO klasse_curriculum_writer;
CREATE POLICY curriculum_writer_atomic_edit_draft ON public.curso_matriz FOR UPDATE TO klasse_curriculum_writer
 USING(public.curriculo_self_service_allowed_v1(escola_id)
   AND EXISTS(SELECT 1 FROM public.curso_curriculos cc WHERE cc.id=curso_curriculo_id
     AND cc.escola_id=curso_matriz.escola_id AND cc.curso_id=curso_matriz.curso_id
     AND cc.classe_id=curso_matriz.classe_id AND cc.status='draft'))
 WITH CHECK(public.curriculo_self_service_allowed_v1(escola_id)
   AND EXISTS(SELECT 1 FROM public.curso_curriculos cc WHERE cc.id=curso_curriculo_id
     AND cc.escola_id=curso_matriz.escola_id AND cc.curso_id=curso_matriz.curso_id
     AND cc.classe_id=curso_matriz.classe_id AND cc.status='draft'));
-- Preserve and reuse the canonical group writer; fail closed on body drift.
DO $group_preflight$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=to_regprocedure('public.curriculo_assign_cohort_group(uuid,uuid,uuid,uuid,uuid,text,uuid[])')
 AND NOT prosecdef AND btrim(prosrc)=btrim($expected_group$
DECLARE v_draft uuid; v_current uuid; v_count integer;
BEGIN
 IF auth.uid() IS NULL OR p_escola_id IS NULL OR public.current_tenant_escola_id() IS DISTINCT FROM p_escola_id
 OR NOT coalesce(public.user_has_role_in_school(p_escola_id,ARRAY['admin_escola','admin','admin_financeiro','admin_secretaria','diretor','super_admin','global_admin']),false)
 THEN RAISE EXCEPTION 'CURRICULO_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_ano_letivo_id IS NULL OR p_expected_curriculo_id IS NULL OR p_group IS NULL
 OR p_group !~ '^[a-z][a-z0-9_-]{0,63}
 p_escola_id uuid,p_ano_letivo_id uuid,p_curso_id uuid,p_classe_id uuid,
 p_matrix_id uuid,p_expected_curriculo_id uuid,p_carga integer,p_periodos integer[],
 p_horario boolean,p_media boolean,p_classificacao text,
 p_action text DEFAULT 'edit',p_options jsonb DEFAULT '{}'::jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $body$
DECLARE v_old public.curso_matriz%ROWTYPE; v_draft jsonb; v_draft_id uuid;
 v_version integer; v_pub record; v_count integer; v_catalog record;
 v_subject uuid; v_name text; v_norm text; v_sigla text; v_area text; v_evaluable boolean;
 v_mode text; v_model uuid; v_base uuid; v_group text; v_ids uuid[]; v_group_result jsonb;
BEGIN
 IF public.safe_auth_uid() IS NULL OR public.klasse_auth_session_live() IS DISTINCT FROM true
 OR public.current_tenant_escola_id() IS DISTINCT FROM p_escola_id
 OR public.curriculo_self_service_allowed_v1(p_escola_id) IS DISTINCT FROM true
 THEN RAISE EXCEPTION 'CURRICULO_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_action IS NULL OR p_action NOT IN ('edit','create','remove','group') OR jsonb_typeof(p_options) IS DISTINCT FROM 'object'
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
  SELECT array_agg(x::uuid) INTO v_ids FROM jsonb_array_elements_text(p_options->'disciplineIds') x;
  IF coalesce(cardinality(v_ids),0) NOT BETWEEN 2 AND 64 OR array_position(v_ids,NULL::uuid) IS NOT NULL
   OR cardinality(v_ids)<>(SELECT count(DISTINCT x) FROM unnest(v_ids) x)
  THEN RAISE EXCEPTION 'CURRICULAR_CHOICE_INVALID' USING ERRCODE='23514'; END IF;
  IF (SELECT count(*) FROM public.curso_matriz m LEFT JOIN public.curriculum_preset_subjects ps ON ps.id=m.preset_subject_id
    WHERE m.escola_id=p_escola_id AND m.curso_curriculo_id=p_expected_curriculo_id AND m.classe_id=p_classe_id AND m.ativo
    AND m.disciplina_id=ANY(v_ids) AND (m.grupo_opcao_turma IS NULL OR m.grupo_opcao_turma=v_group)
    AND coalesce(ps.subject_type,'core') IN ('core','eletivo','eletiva','optativa','complementar'))<>cardinality(v_ids)
  THEN RAISE EXCEPTION 'CURRICULAR_CHOICE_SUBJECT_INVALID' USING ERRCODE='23514'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.curso_matriz m WHERE m.escola_id=p_escola_id AND m.curso_curriculo_id=p_expected_curriculo_id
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
  v_group_result:=public.curriculo_assign_cohort_group(p_escola_id,p_curso_id,p_classe_id,p_ano_letivo_id,v_draft_id,v_group,v_ids);
  IF v_group_result->>'ok' IS DISTINCT FROM 'true' OR (v_group_result->>'draftCurriculoId')::uuid IS DISTINCT FROM v_draft_id
  THEN RAISE EXCEPTION 'CURRICULAR_CHOICE_SUBJECT_INVALID' USING ERRCODE='23514'; END IF;
 END IF;
 SELECT * INTO STRICT v_pub FROM public.curriculo_publish_atomic_v2(p_escola_id,p_curso_id,p_ano_letivo_id,v_version,false,p_classe_id);
 IF v_pub.ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'CURRICULO_PUBLICATION_REJECTED' USING ERRCODE='23514'; END IF;
 IF v_pub.published_curriculo_id IS DISTINCT FROM v_draft_id THEN RAISE EXCEPTION 'CURRICULO_CHANGED' USING ERRCODE='PT409'; END IF;
 RETURN jsonb_build_object('ok',true,'unchanged',false,'version',v_version,'publishedId',v_pub.published_curriculo_id,'sync',v_pub.sync_summary);
END $body$;
REVOKE ALL ON FUNCTION public.curriculo_atomic_edit_v1(uuid,uuid,uuid,uuid,uuid,uuid,integer,integer[],boolean,boolean,text,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT CREATE ON SCHEMA public TO klasse_curriculum_writer;
ALTER FUNCTION public.curriculo_atomic_edit_v1(uuid,uuid,uuid,uuid,uuid,uuid,integer,integer[],boolean,boolean,text,text,jsonb) OWNER TO klasse_curriculum_writer;
REVOKE CREATE ON SCHEMA public FROM klasse_curriculum_writer;
GRANT EXECUTE ON FUNCTION public.curriculo_atomic_edit_v1(uuid,uuid,uuid,uuid,uuid,uuid,integer,integer[],boolean,boolean,text,text,jsonb) TO authenticated;
COMMIT;
 OR coalesce(cardinality(p_disciplina_ids),0) NOT BETWEEN 2 AND 64
 OR array_position(p_disciplina_ids,NULL::uuid) IS NOT NULL
 OR cardinality(p_disciplina_ids)<>(SELECT count(DISTINCT x) FROM unnest(p_disciplina_ids) x)
 THEN RAISE EXCEPTION 'CURRICULAR_CHOICE_INVALID' USING ERRCODE='23514'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.anos_letivos WHERE escola_id=p_escola_id AND id=p_ano_letivo_id AND ativo)
 THEN RAISE EXCEPTION 'CURRICULO_YEAR_NOT_ACTIVE' USING ERRCODE='23514'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_escola_id::text||':'||p_curso_id::text||':'||p_ano_letivo_id::text,0));
 IF (SELECT count(*) FROM public.curso_curriculos WHERE escola_id=p_escola_id AND curso_id=p_curso_id AND classe_id=p_classe_id AND ano_letivo_id=p_ano_letivo_id AND status='draft')>1
 THEN RAISE EXCEPTION 'CURRICULO_RASCUNHOS_AMBIGUOS' USING ERRCODE='23514'; END IF;
 SELECT id INTO v_current FROM public.curso_curriculos WHERE escola_id=p_escola_id AND curso_id=p_curso_id AND classe_id=p_classe_id AND ano_letivo_id=p_ano_letivo_id AND status IN ('draft','published')
 ORDER BY (status='draft') DESC,version DESC,id LIMIT 1;
 IF v_current IS DISTINCT FROM p_expected_curriculo_id THEN RAISE EXCEPTION 'CURRICULO_CHANGED' USING ERRCODE='40001'; END IF;
 v_draft:=(public.curriculo_ensure_editable_class(p_escola_id,p_curso_id,p_classe_id,p_ano_letivo_id)->>'draftCurriculoId')::uuid;
 -- Lock all selected rows before validation; the update is all-or-nothing.
 PERFORM 1 FROM public.curso_matriz WHERE escola_id=p_escola_id AND curso_id=p_curso_id AND classe_id=p_classe_id AND curso_curriculo_id=v_draft AND disciplina_id=ANY(p_disciplina_ids) ORDER BY id FOR UPDATE;
 IF (SELECT count(*) FROM public.curso_matriz WHERE escola_id=p_escola_id AND curso_id=p_curso_id AND classe_id=p_classe_id AND curso_curriculo_id=v_draft AND ativo IS TRUE AND disciplina_id=ANY(p_disciplina_ids) AND (grupo_opcao_turma IS NULL OR grupo_opcao_turma=p_group))<>cardinality(p_disciplina_ids)
 THEN RAISE EXCEPTION 'CURRICULAR_CHOICE_SUBJECT_INVALID' USING ERRCODE='23514'; END IF;
 UPDATE public.curso_matriz SET grupo_opcao_turma=p_group,classificacao='optativa',obrigatoria=false
 WHERE escola_id=p_escola_id AND curso_id=p_curso_id AND classe_id=p_classe_id AND curso_curriculo_id=v_draft AND disciplina_id=ANY(p_disciplina_ids) AND (grupo_opcao_turma IS DISTINCT FROM p_group OR classificacao IS DISTINCT FROM 'optativa' OR obrigatoria IS DISTINCT FROM false);
 GET DIAGNOSTICS v_count=ROW_COUNT;
 RETURN jsonb_build_object('ok',true,'draftCurriculoId',v_draft,'updated',v_count);
END;
$expected_group$))
 THEN RAISE EXCEPTION 'CURRICULUM_GROUP_WRITER_DRIFT'; END IF;
END $group_preflight$;
CREATE OR REPLACE FUNCTION public.curriculo_assign_cohort_group(
 p_escola_id uuid,p_curso_id uuid,p_classe_id uuid,p_ano_letivo_id uuid,
 p_expected_curriculo_id uuid,p_group text,p_disciplina_ids uuid[]
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=''
AS $batch$
DECLARE v_draft uuid; v_current uuid; v_count integer;
BEGIN
 -- Preserve the legacy invoker authorization; the dedicated executor uses
 -- its existing live session/tenant/capability boundary, without auth schema grants.
 IF current_user='klasse_curriculum_writer' THEN
  IF public.safe_auth_uid() IS NULL OR public.klasse_auth_session_live() IS DISTINCT FROM true
   OR public.curriculo_self_service_allowed_v1(p_escola_id) IS DISTINCT FROM true
  THEN RAISE EXCEPTION 'CURRICULO_FORBIDDEN' USING ERRCODE='42501'; END IF;
 ELSE
 IF auth.uid() IS NULL OR p_escola_id IS NULL OR public.current_tenant_escola_id() IS DISTINCT FROM p_escola_id
 OR NOT coalesce(public.user_has_role_in_school(p_escola_id,ARRAY['admin_escola','admin','admin_financeiro','admin_secretaria','diretor','super_admin','global_admin']),false)
 THEN RAISE EXCEPTION 'CURRICULO_FORBIDDEN' USING ERRCODE='42501'; END IF;
 END IF;
 IF p_ano_letivo_id IS NULL OR p_expected_curriculo_id IS NULL OR p_group IS NULL
 OR p_group !~ '^[a-z][a-z0-9_-]{0,63}
 p_escola_id uuid,p_ano_letivo_id uuid,p_curso_id uuid,p_classe_id uuid,
 p_matrix_id uuid,p_expected_curriculo_id uuid,p_carga integer,p_periodos integer[],
 p_horario boolean,p_media boolean,p_classificacao text,
 p_action text DEFAULT 'edit',p_options jsonb DEFAULT '{}'::jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $body$
DECLARE v_old public.curso_matriz%ROWTYPE; v_draft jsonb; v_draft_id uuid;
 v_version integer; v_pub record; v_count integer; v_catalog record;
 v_subject uuid; v_name text; v_norm text; v_sigla text; v_area text; v_evaluable boolean;
 v_mode text; v_model uuid; v_base uuid; v_group text; v_ids uuid[];
BEGIN
 IF public.safe_auth_uid() IS NULL OR NOT public.klasse_auth_session_live()
 OR public.current_tenant_escola_id() IS DISTINCT FROM p_escola_id
 OR public.curriculo_self_service_allowed_v1(p_escola_id) IS DISTINCT FROM true
 THEN RAISE EXCEPTION 'CURRICULO_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_action IS NULL OR p_action NOT IN ('edit','create','remove','group') OR jsonb_typeof(p_options) IS DISTINCT FROM 'object'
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
  v_model:=CASE WHEN p_options ? 'mode' THEN (p_options->>'modelId')::uuid ELSE v_old.modelo_excecao_id END;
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
  SELECT array_agg(x::uuid) INTO v_ids FROM jsonb_array_elements_text(p_options->'disciplineIds') x;
  IF coalesce(cardinality(v_ids),0) NOT BETWEEN 2 AND 64 OR array_position(v_ids,NULL::uuid) IS NOT NULL
   OR cardinality(v_ids)<>(SELECT count(DISTINCT x) FROM unnest(v_ids) x)
  THEN RAISE EXCEPTION 'CURRICULAR_CHOICE_INVALID' USING ERRCODE='23514'; END IF;
  IF (SELECT count(*) FROM public.curso_matriz m LEFT JOIN public.curriculum_preset_subjects ps ON ps.id=m.preset_subject_id
    WHERE m.escola_id=p_escola_id AND m.curso_curriculo_id=p_expected_curriculo_id AND m.classe_id=p_classe_id AND m.ativo
    AND m.disciplina_id=ANY(v_ids) AND (m.grupo_opcao_turma IS NULL OR m.grupo_opcao_turma=v_group)
    AND coalesce(ps.subject_type,'core') IN ('core','eletivo','eletiva','optativa','complementar'))<>cardinality(v_ids)
  THEN RAISE EXCEPTION 'CURRICULAR_CHOICE_SUBJECT_INVALID' USING ERRCODE='23514'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.curso_matriz m WHERE m.escola_id=p_escola_id AND m.curso_curriculo_id=p_expected_curriculo_id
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
  -- Same canonical group assignment contract: only selected active members, never remove existing members or move between groups.
  UPDATE public.curso_matriz SET grupo_opcao_turma=v_group,classificacao='optativa',obrigatoria=false
  WHERE escola_id=p_escola_id AND curso_id=p_curso_id AND classe_id=p_classe_id AND curso_curriculo_id=v_draft_id
   AND disciplina_id=ANY(v_ids) AND ativo AND (grupo_opcao_turma IS NULL OR grupo_opcao_turma=v_group);
  GET DIAGNOSTICS v_count=ROW_COUNT;
  IF v_count<>cardinality(v_ids) THEN RAISE EXCEPTION 'CURRICULAR_CHOICE_SUBJECT_INVALID' USING ERRCODE='23514'; END IF;
 END IF;
 SELECT * INTO STRICT v_pub FROM public.curriculo_publish_atomic_v2(p_escola_id,p_curso_id,p_ano_letivo_id,v_version,false,p_classe_id);
 IF v_pub.ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'CURRICULO_PUBLICATION_REJECTED' USING ERRCODE='23514'; END IF;
 IF v_pub.published_curriculo_id IS DISTINCT FROM v_draft_id THEN RAISE EXCEPTION 'CURRICULO_CHANGED' USING ERRCODE='PT409'; END IF;
 RETURN jsonb_build_object('ok',true,'unchanged',false,'version',v_version,'publishedId',v_pub.published_curriculo_id,'sync',v_pub.sync_summary);
END $body$;
REVOKE ALL ON FUNCTION public.curriculo_atomic_edit_v1(uuid,uuid,uuid,uuid,uuid,uuid,integer,integer[],boolean,boolean,text,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT CREATE ON SCHEMA public TO klasse_curriculum_writer;
ALTER FUNCTION public.curriculo_atomic_edit_v1(uuid,uuid,uuid,uuid,uuid,uuid,integer,integer[],boolean,boolean,text,text,jsonb) OWNER TO klasse_curriculum_writer;
REVOKE CREATE ON SCHEMA public FROM klasse_curriculum_writer;
GRANT EXECUTE ON FUNCTION public.curriculo_atomic_edit_v1(uuid,uuid,uuid,uuid,uuid,uuid,integer,integer[],boolean,boolean,text,text,jsonb) TO authenticated;
COMMIT;
 OR coalesce(cardinality(p_disciplina_ids),0) NOT BETWEEN 2 AND 64
 OR array_position(p_disciplina_ids,NULL::uuid) IS NOT NULL
 OR cardinality(p_disciplina_ids)<>(SELECT count(DISTINCT x) FROM unnest(p_disciplina_ids) x)
 THEN RAISE EXCEPTION 'CURRICULAR_CHOICE_INVALID' USING ERRCODE='23514'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.anos_letivos WHERE escola_id=p_escola_id AND id=p_ano_letivo_id AND ativo)
 THEN RAISE EXCEPTION 'CURRICULO_YEAR_NOT_ACTIVE' USING ERRCODE='23514'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_escola_id::text||':'||p_curso_id::text||':'||p_ano_letivo_id::text,0));
 IF (SELECT count(*) FROM public.curso_curriculos WHERE escola_id=p_escola_id AND curso_id=p_curso_id AND classe_id=p_classe_id AND ano_letivo_id=p_ano_letivo_id AND status='draft')>1
 THEN RAISE EXCEPTION 'CURRICULO_RASCUNHOS_AMBIGUOS' USING ERRCODE='23514'; END IF;
 SELECT id INTO v_current FROM public.curso_curriculos WHERE escola_id=p_escola_id AND curso_id=p_curso_id AND classe_id=p_classe_id AND ano_letivo_id=p_ano_letivo_id AND status IN ('draft','published')
 ORDER BY (status='draft') DESC,version DESC,id LIMIT 1;
 IF v_current IS DISTINCT FROM p_expected_curriculo_id THEN RAISE EXCEPTION 'CURRICULO_CHANGED' USING ERRCODE='40001'; END IF;
 v_draft:=(public.curriculo_ensure_editable_class(p_escola_id,p_curso_id,p_classe_id,p_ano_letivo_id)->>'draftCurriculoId')::uuid;
 -- Lock all selected rows before validation; the update is all-or-nothing.
 PERFORM 1 FROM public.curso_matriz WHERE escola_id=p_escola_id AND curso_id=p_curso_id AND classe_id=p_classe_id AND curso_curriculo_id=v_draft AND disciplina_id=ANY(p_disciplina_ids) ORDER BY id FOR UPDATE;
 IF (SELECT count(*) FROM public.curso_matriz WHERE escola_id=p_escola_id AND curso_id=p_curso_id AND classe_id=p_classe_id AND curso_curriculo_id=v_draft AND ativo IS TRUE AND disciplina_id=ANY(p_disciplina_ids) AND (grupo_opcao_turma IS NULL OR grupo_opcao_turma=p_group))<>cardinality(p_disciplina_ids)
 THEN RAISE EXCEPTION 'CURRICULAR_CHOICE_SUBJECT_INVALID' USING ERRCODE='23514'; END IF;
 UPDATE public.curso_matriz SET grupo_opcao_turma=p_group,classificacao='optativa',obrigatoria=false
 WHERE escola_id=p_escola_id AND curso_id=p_curso_id AND classe_id=p_classe_id AND curso_curriculo_id=v_draft AND disciplina_id=ANY(p_disciplina_ids) AND (grupo_opcao_turma IS DISTINCT FROM p_group OR classificacao IS DISTINCT FROM 'optativa' OR obrigatoria IS DISTINCT FROM false);
 GET DIAGNOSTICS v_count=ROW_COUNT;
 RETURN jsonb_build_object('ok',true,'draftCurriculoId',v_draft,'updated',v_count);
END;
$batch$;
GRANT EXECUTE ON FUNCTION public.curriculo_assign_cohort_group(uuid,uuid,uuid,uuid,uuid,text,uuid[]) TO klasse_curriculum_writer;

CREATE FUNCTION public.curriculo_atomic_edit_v1(
 p_escola_id uuid,p_ano_letivo_id uuid,p_curso_id uuid,p_classe_id uuid,
 p_matrix_id uuid,p_expected_curriculo_id uuid,p_carga integer,p_periodos integer[],
 p_horario boolean,p_media boolean,p_classificacao text,
 p_action text DEFAULT 'edit',p_options jsonb DEFAULT '{}'::jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $body$
DECLARE v_old public.curso_matriz%ROWTYPE; v_draft jsonb; v_draft_id uuid;
 v_version integer; v_pub record; v_count integer; v_catalog record;
 v_subject uuid; v_name text; v_norm text; v_sigla text; v_area text; v_evaluable boolean;
 v_mode text; v_model uuid; v_base uuid; v_group text; v_ids uuid[];
BEGIN
 IF public.safe_auth_uid() IS NULL OR NOT public.klasse_auth_session_live()
 OR public.current_tenant_escola_id() IS DISTINCT FROM p_escola_id
 OR public.curriculo_self_service_allowed_v1(p_escola_id) IS DISTINCT FROM true
 THEN RAISE EXCEPTION 'CURRICULO_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_action IS NULL OR p_action NOT IN ('edit','create','remove','group') OR jsonb_typeof(p_options) IS DISTINCT FROM 'object'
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
  v_model:=CASE WHEN p_options ? 'mode' THEN (p_options->>'modelId')::uuid ELSE v_old.modelo_excecao_id END;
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
  SELECT array_agg(x::uuid) INTO v_ids FROM jsonb_array_elements_text(p_options->'disciplineIds') x;
  IF coalesce(cardinality(v_ids),0) NOT BETWEEN 2 AND 64 OR array_position(v_ids,NULL::uuid) IS NOT NULL
   OR cardinality(v_ids)<>(SELECT count(DISTINCT x) FROM unnest(v_ids) x)
  THEN RAISE EXCEPTION 'CURRICULAR_CHOICE_INVALID' USING ERRCODE='23514'; END IF;
  IF (SELECT count(*) FROM public.curso_matriz m LEFT JOIN public.curriculum_preset_subjects ps ON ps.id=m.preset_subject_id
    WHERE m.escola_id=p_escola_id AND m.curso_curriculo_id=p_expected_curriculo_id AND m.classe_id=p_classe_id AND m.ativo
    AND m.disciplina_id=ANY(v_ids) AND (m.grupo_opcao_turma IS NULL OR m.grupo_opcao_turma=v_group)
    AND coalesce(ps.subject_type,'core') IN ('core','eletivo','eletiva','optativa','complementar'))<>cardinality(v_ids)
  THEN RAISE EXCEPTION 'CURRICULAR_CHOICE_SUBJECT_INVALID' USING ERRCODE='23514'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.curso_matriz m WHERE m.escola_id=p_escola_id AND m.curso_curriculo_id=p_expected_curriculo_id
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
  -- Same canonical group assignment contract: only selected active members, never remove existing members or move between groups.
  UPDATE public.curso_matriz SET grupo_opcao_turma=v_group,classificacao='optativa',obrigatoria=false
  WHERE escola_id=p_escola_id AND curso_id=p_curso_id AND classe_id=p_classe_id AND curso_curriculo_id=v_draft_id
   AND disciplina_id=ANY(v_ids) AND ativo AND (grupo_opcao_turma IS NULL OR grupo_opcao_turma=v_group);
  GET DIAGNOSTICS v_count=ROW_COUNT;
  IF v_count<>cardinality(v_ids) THEN RAISE EXCEPTION 'CURRICULAR_CHOICE_SUBJECT_INVALID' USING ERRCODE='23514'; END IF;
 END IF;
 SELECT * INTO STRICT v_pub FROM public.curriculo_publish_atomic_v2(p_escola_id,p_curso_id,p_ano_letivo_id,v_version,false,p_classe_id);
 IF v_pub.ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'CURRICULO_PUBLICATION_REJECTED' USING ERRCODE='23514'; END IF;
 IF v_pub.published_curriculo_id IS DISTINCT FROM v_draft_id THEN RAISE EXCEPTION 'CURRICULO_CHANGED' USING ERRCODE='PT409'; END IF;
 RETURN jsonb_build_object('ok',true,'unchanged',false,'version',v_version,'publishedId',v_pub.published_curriculo_id,'sync',v_pub.sync_summary);
END $body$;
REVOKE ALL ON FUNCTION public.curriculo_atomic_edit_v1(uuid,uuid,uuid,uuid,uuid,uuid,integer,integer[],boolean,boolean,text,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT CREATE ON SCHEMA public TO klasse_curriculum_writer;
ALTER FUNCTION public.curriculo_atomic_edit_v1(uuid,uuid,uuid,uuid,uuid,uuid,integer,integer[],boolean,boolean,text,text,jsonb) OWNER TO klasse_curriculum_writer;
REVOKE CREATE ON SCHEMA public FROM klasse_curriculum_writer;
GRANT EXECUTE ON FUNCTION public.curriculo_atomic_edit_v1(uuid,uuid,uuid,uuid,uuid,uuid,integer,integer[],boolean,boolean,text,text,jsonb) TO authenticated;
COMMIT;
