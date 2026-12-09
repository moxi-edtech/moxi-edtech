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
 conta_para_media_med,classificacao,obrigatoria,status_completude) ON public.curso_matriz TO klasse_curriculum_writer;
CREATE POLICY curriculum_writer_atomic_edit_draft ON public.curso_matriz FOR UPDATE TO klasse_curriculum_writer
 USING(public.curriculo_self_service_allowed_v1(escola_id)
   AND EXISTS(SELECT 1 FROM public.curso_curriculos cc WHERE cc.id=curso_curriculo_id
     AND cc.escola_id=curso_matriz.escola_id AND cc.curso_id=curso_matriz.curso_id
     AND cc.classe_id=curso_matriz.classe_id AND cc.status='draft'))
 WITH CHECK(public.curriculo_self_service_allowed_v1(escola_id)
   AND EXISTS(SELECT 1 FROM public.curso_curriculos cc WHERE cc.id=curso_curriculo_id
     AND cc.escola_id=curso_matriz.escola_id AND cc.curso_id=curso_matriz.curso_id
     AND cc.classe_id=curso_matriz.classe_id AND cc.status='draft'));
CREATE FUNCTION public.curriculo_atomic_edit_v1(
 p_escola_id uuid,p_ano_letivo_id uuid,p_curso_id uuid,p_classe_id uuid,
 p_matrix_id uuid,p_expected_curriculo_id uuid,p_carga integer,p_periodos integer[],
 p_horario boolean,p_media boolean,p_classificacao text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $body$
DECLARE v_old public.curso_matriz%ROWTYPE; v_draft jsonb; v_draft_id uuid;
 v_version integer; v_pub record; v_count integer;
BEGIN
 IF public.safe_auth_uid() IS NULL OR NOT public.klasse_auth_session_live()
 OR public.current_tenant_escola_id() IS DISTINCT FROM p_escola_id
 OR public.curriculo_self_service_allowed_v1(p_escola_id) IS DISTINCT FROM true
 THEN RAISE EXCEPTION 'CURRICULO_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_ano_letivo_id IS NULL OR p_curso_id IS NULL OR p_classe_id IS NULL OR p_matrix_id IS NULL
 OR p_expected_curriculo_id IS NULL OR p_carga IS NULL OR p_carga NOT BETWEEN 1 AND 40
 OR p_horario IS NULL OR p_media IS NULL OR p_classificacao IS NULL
 OR p_classificacao NOT IN ('core','complementar','optativa')
 OR p_periodos IS NULL OR cardinality(p_periodos) NOT BETWEEN 1 AND 3
 OR array_ndims(p_periodos) IS DISTINCT FROM 1
 OR EXISTS(SELECT 1 FROM unnest(p_periodos) n WHERE n IS NULL OR n NOT BETWEEN 1 AND 3)
 OR cardinality(p_periodos)<>(SELECT count(DISTINCT n) FROM unnest(p_periodos) n)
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
 SELECT m.* INTO v_old FROM public.curso_matriz m
 JOIN public.curso_curriculos cc ON cc.id=m.curso_curriculo_id AND cc.escola_id=m.escola_id
 JOIN public.disciplinas_catalogo d ON d.id=m.disciplina_id AND d.escola_id=m.escola_id
 LEFT JOIN public.curriculum_preset_subjects ps ON ps.id=m.preset_subject_id
 WHERE m.id=p_matrix_id AND m.escola_id=p_escola_id AND m.curso_id=p_curso_id AND m.classe_id=p_classe_id
 AND cc.id=p_expected_curriculo_id AND cc.status='published' AND cc.curso_id=p_curso_id
 AND cc.classe_id=p_classe_id AND cc.ano_letivo_id=p_ano_letivo_id AND m.ativo
 AND m.grupo_opcao_turma IS NULL AND m.avaliacao_mode='inherit_school'
 AND m.modelo_excecao_id IS NULL AND m.avaliacao_modelo_id IS NULL AND m.avaliacao_disciplina_id IS NULL
 AND d.is_avaliavel IS TRUE AND coalesce(ps.subject_type,'core') IN ('core','eletivo','eletiva','optativa','complementar');
 IF NOT FOUND THEN RAISE EXCEPTION 'CURRICULO_SOURCE_REVIEW_REQUIRED' USING ERRCODE='23514'; END IF;
 IF (SELECT count(*) FROM public.curso_curriculos cc WHERE cc.escola_id=p_escola_id AND cc.curso_id=p_curso_id
 AND cc.classe_id=p_classe_id AND cc.ano_letivo_id=p_ano_letivo_id AND cc.status='published')<>1
 THEN RAISE EXCEPTION 'CURRICULO_SCOPE_INVALID' USING ERRCODE='23514'; END IF;
 IF v_old.carga_horaria_semanal IS NOT DISTINCT FROM p_carga AND v_old.carga_horaria IS NOT DISTINCT FROM p_carga
 AND v_old.periodos_ativos IS NOT DISTINCT FROM p_periodos AND v_old.entra_no_horario IS NOT DISTINCT FROM p_horario
 AND v_old.conta_para_media_med IS NOT DISTINCT FROM p_media AND v_old.classificacao IS NOT DISTINCT FROM p_classificacao
 THEN RETURN jsonb_build_object('ok',true,'unchanged',true); END IF;
 v_draft:=public.curriculo_ensure_editable_class(p_escola_id,p_curso_id,p_classe_id,p_ano_letivo_id);
 IF (v_draft->>'createdDraft')::boolean IS DISTINCT FROM true
 THEN RAISE EXCEPTION 'CURRICULO_CHANGED' USING ERRCODE='PT409'; END IF;
 v_draft_id:=(v_draft->>'draftCurriculoId')::uuid;
 SELECT version INTO STRICT v_version FROM public.curso_curriculos cc WHERE cc.id=v_draft_id
 AND cc.escola_id=p_escola_id AND cc.curso_id=p_curso_id AND cc.classe_id=p_classe_id
 AND cc.ano_letivo_id=p_ano_letivo_id AND cc.status='draft';
 UPDATE public.curso_matriz SET carga_horaria=p_carga,carga_horaria_semanal=p_carga,
  periodos_ativos=p_periodos,entra_no_horario=p_horario,conta_para_media_med=p_media,
  classificacao=p_classificacao,obrigatoria=(p_classificacao='core'),status_completude='completo'
 WHERE escola_id=p_escola_id AND curso_id=p_curso_id AND classe_id=p_classe_id
 AND curso_curriculo_id=v_draft_id AND disciplina_id=v_old.disciplina_id AND ativo;
 GET DIAGNOSTICS v_count=ROW_COUNT;
 IF v_count<>1 THEN RAISE EXCEPTION 'CURRICULO_CHANGED' USING ERRCODE='PT409'; END IF;
 SELECT * INTO STRICT v_pub FROM public.curriculo_publish_atomic_v2(p_escola_id,p_curso_id,p_ano_letivo_id,v_version,false,p_classe_id);
 IF v_pub.ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'CURRICULO_PUBLICATION_REJECTED' USING ERRCODE='23514'; END IF;
 IF v_pub.published_curriculo_id IS DISTINCT FROM v_draft_id THEN RAISE EXCEPTION 'CURRICULO_CHANGED' USING ERRCODE='PT409'; END IF;
 RETURN jsonb_build_object('ok',true,'unchanged',false,'version',v_version,'publishedId',v_pub.published_curriculo_id,'sync',v_pub.sync_summary);
END $body$;
REVOKE ALL ON FUNCTION public.curriculo_atomic_edit_v1(uuid,uuid,uuid,uuid,uuid,uuid,integer,integer[],boolean,boolean,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT CREATE ON SCHEMA public TO klasse_curriculum_writer;
ALTER FUNCTION public.curriculo_atomic_edit_v1(uuid,uuid,uuid,uuid,uuid,uuid,integer,integer[],boolean,boolean,text) OWNER TO klasse_curriculum_writer;
REVOKE CREATE ON SCHEMA public FROM klasse_curriculum_writer;
GRANT EXECUTE ON FUNCTION public.curriculo_atomic_edit_v1(uuid,uuid,uuid,uuid,uuid,uuid,integer,integer[],boolean,boolean,text) TO authenticated;
COMMIT;
