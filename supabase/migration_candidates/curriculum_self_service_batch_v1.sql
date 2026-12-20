-- Candidate only: install incrementally in disposable PostgreSQL 17 first.
-- Ordinary subjects; published apply or explicit draft-only save. Never mutate shared catalogue rows.
BEGIN;
-- Single batch authorization consumed by API and SQL writer. The institutional
-- snapshot is an additional condition, never a substitute for domain RLS.
CREATE OR REPLACE FUNCTION public.curriculo_self_service_allowed_v1(p_escola_id uuid)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $$
DECLARE v_role text; v_authority jsonb;
BEGIN
 IF auth.uid() IS NULL OR p_escola_id IS NULL
 OR public.current_tenant_escola_id() IS DISTINCT FROM p_escola_id
 OR NOT coalesce(public.user_has_role_in_school(p_escola_id,
 ARRAY['admin_escola','admin','admin_financeiro','admin_secretaria','diretor','super_admin','global_admin']),false)
 THEN RETURN false; END IF;
 SELECT eu.papel INTO v_role FROM public.escola_users eu
 WHERE eu.escola_id=p_escola_id AND eu.user_id=auth.uid();
 IF v_role IS NULL THEN RETURN coalesce(public.check_super_admin_role(),false); END IF;
 IF v_role IN ('diretor','diretor_pedagogico') THEN
   -- Director pedagógico is intentionally not added to the legacy grant
   -- list. Exact domain RPC/RLS parity must be installed and proven first.
   v_authority:=public.klasse_institutional_membership_authority(p_escola_id);
   RETURN coalesce(v_authority->>'user_id'=auth.uid()::text
     AND v_authority->>'school_id'=p_escola_id::text
     AND v_authority->>'membership_role'=v_role
     AND v_authority->'capabilities' ? 'curriculum.manage',false);
 END IF;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.curriculo_self_service_allowed_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.curriculo_self_service_allowed_v1(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.curriculo_self_service_batch_v1(
 p_escola_id uuid,p_ano_letivo_id uuid,p_scopes jsonb,p_source_id uuid,
 p_subjects jsonb,p_expected text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE
 s record; n record; v_curr uuid; v_draft uuid; v_version integer;
 v_scope_count integer; v_subject_count integer; v_count integer;
 v_published jsonb:='[]'::jsonb; v_preview jsonb:='[]'::jsonb; v_token text; v_target uuid; v_pub record;
 v_inserted integer:=0; v_updated integer:=0; v_retained integer:=0;
 v_subjects jsonb; v_scope_list jsonb; v_catalogue jsonb; v_draft_result jsonb;
 v_draft_only boolean;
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
   AND cc.classe_id=s.classe AND cc.ano_letivo_id=p_ano_letivo_id AND cc.status=CASE WHEN v_draft_only THEN 'draft' ELSE 'published' END;
  IF v_curr IS NULL OR (SELECT count(*) FROM public.curso_curriculos cc WHERE cc.escola_id=p_escola_id AND cc.curso_id=s.curso AND cc.classe_id=s.classe AND cc.ano_letivo_id=p_ano_letivo_id AND cc.status=CASE WHEN v_draft_only THEN 'draft' ELSE 'published' END)<>1 THEN RAISE EXCEPTION 'CURRICULO_SCOPE_INVALID' USING ERRCODE='23514',DETAIL=s.classe::text; END IF;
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
  SELECT * INTO STRICT v_pub FROM public.curriculo_publish_atomic_v2(p_escola_id,s.curso,p_ano_letivo_id,v_version,false,s.classe);
  IF v_pub.ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'CURRICULO_PUBLICATION_REJECTED' USING ERRCODE='23514',DETAIL=coalesce(v_pub.message,''); END IF;
  v_published:=v_published||jsonb_build_array(jsonb_build_object('cursoId',s.curso,'classeId',s.classe,'version',v_version,'publishedId',v_pub.published_curriculo_id));
  v_inserted:=v_inserted+coalesce((v_pub.sync_summary->>'inserted')::integer,0);
  v_updated:=v_updated+coalesce((v_pub.sync_summary->>'updated')::integer,0);
  v_retained:=v_retained+coalesce((v_pub.sync_summary->>'archived_retained')::integer,0);
  END IF;
 END LOOP;
 RETURN jsonb_build_object('ok',true,'classes',v_scope_count,'inserted',v_inserted,'updated',v_updated,'archivedRetained',v_retained,'published',v_published,'draftOnly',v_draft_only);
END $$;
REVOKE ALL ON FUNCTION public.curriculo_self_service_batch_v1(uuid,uuid,jsonb,uuid,jsonb,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.curriculo_self_service_batch_v1(uuid,uuid,jsonb,uuid,jsonb,text) TO authenticated;
CREATE OR REPLACE FUNCTION public.curriculo_self_service_batch_v1(
 p_escola_id uuid,p_ano_letivo_id uuid,p_scopes jsonb,p_source_id uuid,
 p_subjects jsonb,p_expected text,p_draft_only boolean
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 IF p_draft_only IS DISTINCT FROM true OR jsonb_typeof(p_scopes) IS DISTINCT FROM 'array'
 OR EXISTS(SELECT 1 FROM jsonb_array_elements(p_scopes) x WHERE (x->'draftOnly') IS DISTINCT FROM 'true'::jsonb)
 THEN RAISE EXCEPTION 'CURRICULO_INPUT_INVALID' USING ERRCODE='22023'; END IF;
 RETURN public.curriculo_self_service_batch_v1(p_escola_id,p_ano_letivo_id,p_scopes,p_source_id,p_subjects,p_expected);
END $$;
REVOKE ALL ON FUNCTION public.curriculo_self_service_batch_v1(uuid,uuid,jsonb,uuid,jsonb,text,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.curriculo_self_service_batch_v1(uuid,uuid,jsonb,uuid,jsonb,text,boolean) TO authenticated;
COMMIT;
