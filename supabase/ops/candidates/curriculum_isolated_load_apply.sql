-- Isolated load correction: one explicit operation, one transaction.
-- Apply only against the installed canonical writer. No historical replay.
BEGIN;
-- Existing authorized migration principal may SET ROLE; never change ownership.
DO $owner_preflight$
BEGIN
 IF (SELECT pg_get_userbyid(proowner) FROM pg_proc WHERE oid='public.curriculo_atomic_edit_v1(uuid,uuid,uuid,uuid,uuid,uuid,integer,integer[],boolean,boolean,text,text,jsonb)'::regprocedure) IS DISTINCT FROM 'klasse_curriculum_writer'
 OR NOT pg_has_role(current_user,'klasse_curriculum_writer','SET')
 OR EXISTS(SELECT 1 FROM pg_roles WHERE rolname='klasse_curriculum_writer' AND (rolcanlogin OR rolbypassrls OR rolsuper))
 OR has_schema_privilege('klasse_curriculum_writer','public','CREATE')
 THEN RAISE EXCEPTION 'CURRICULUM_WRITER_INSTALL_AUTHORITY_MISMATCH'; END IF;
END $owner_preflight$;
GRANT CREATE ON SCHEMA public TO klasse_curriculum_writer;
SET LOCAL ROLE klasse_curriculum_writer;
DO $patch$
DECLARE
 v_def text;
 v_decl text := 'v_exit_count integer;';
 v_branch text := $new$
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
  SELECT * INTO STRICT v_pub FROM public.curriculo_publish_atomic_v2(p_escola_id,p_curso_id,p_ano_letivo_id,v_version,false,p_classe_id);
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
$new$;
 v_anchor text := $a$ IF EXISTS(SELECT 1 FROM public.curso_curriculos cc WHERE cc.escola_id=p_escola_id AND cc.curso_id=p_curso_id
 AND cc.classe_id=p_classe_id AND cc.ano_letivo_id=p_ano_letivo_id AND cc.status='draft')$a$;
BEGIN
 SELECT pg_get_functiondef('public.curriculo_atomic_edit_v1(uuid,uuid,uuid,uuid,uuid,uuid,integer,integer[],boolean,boolean,text,text,jsonb)'::regprocedure) INTO v_def;
 IF md5(v_def)<>'5f8233e6304c9518802535c07bb09e3d' THEN RAISE EXCEPTION 'ISOLATED_LOAD_BASELINE_MISMATCH'; END IF;
 IF strpos(v_def,v_decl)=0 OR strpos(v_def,v_anchor)=0 THEN RAISE EXCEPTION 'ISOLATED_LOAD_ANCHOR_MISSING'; END IF;
 v_def:=replace(v_def,v_decl,v_decl||' v_pending uuid;');
 v_def:=replace(v_def,$a$p_action NOT IN ('edit','create','remove','group')$a$,$a$p_action NOT IN ('edit','create','remove','group','load')$a$);
 v_def:=replace(v_def,v_anchor,v_branch||v_anchor);
 EXECUTE v_def;
END $patch$;
RESET ROLE;
REVOKE CREATE ON SCHEMA public FROM klasse_curriculum_writer;

-- No caller receives new grants. Only the existing NOLOGIN curriculum writer
-- can advance a draft version, without changing its identity or state.
GRANT UPDATE(version) ON public.curso_curriculos TO klasse_curriculum_writer;
CREATE POLICY curriculum_writer_draft_rebase_v1 ON public.curso_curriculos FOR UPDATE TO klasse_curriculum_writer
 USING(status='draft' AND escola_id=public.current_tenant_escola_id() AND public.klasse_auth_session_live()
  AND public.curriculo_self_service_allowed_v1(escola_id))
 WITH CHECK(status='draft' AND escola_id=public.current_tenant_escola_id() AND public.klasse_auth_session_live()
  AND public.curriculo_self_service_allowed_v1(escola_id)
  AND EXISTS(SELECT 1 FROM public.anos_letivos y WHERE y.id=ano_letivo_id AND y.escola_id=curso_curriculos.escola_id AND y.ativo));
CREATE FUNCTION internal.guard_curriculum_draft_rebase_v1() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $guard$
BEGIN
 IF current_user='klasse_curriculum_writer' AND NEW.version IS DISTINCT FROM OLD.version THEN
  IF OLD.status<>'draft' OR NEW.status<>'draft' OR NEW.version<=OLD.version
   OR (to_jsonb(NEW)-'version') IS DISTINCT FROM (to_jsonb(OLD)-'version')
   OR NEW.escola_id IS DISTINCT FROM public.current_tenant_escola_id()
   OR public.klasse_auth_session_live() IS DISTINCT FROM true
   OR public.curriculo_self_service_allowed_v1(NEW.escola_id) IS DISTINCT FROM true
   OR NOT EXISTS(SELECT 1 FROM public.curso_curriculos cc WHERE cc.escola_id=NEW.escola_id AND cc.curso_id=NEW.curso_id
    AND cc.classe_id=NEW.classe_id AND cc.ano_letivo_id=NEW.ano_letivo_id AND cc.status='published' AND cc.version=NEW.version-1)
  THEN RAISE EXCEPTION 'CURRICULUM_DRAFT_REBASE_FORBIDDEN' USING ERRCODE='42501'; END IF;
 END IF;
 RETURN NEW;
END $guard$;
REVOKE ALL ON FUNCTION internal.guard_curriculum_draft_rebase_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER trg_curriculum_draft_rebase_v1 BEFORE UPDATE OF version ON public.curso_curriculos
 FOR EACH ROW EXECUTE FUNCTION internal.guard_curriculum_draft_rebase_v1();
COMMIT;
