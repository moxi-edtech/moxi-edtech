-- Candidate, coordinated release only. Extends the existing Balcao reservation
-- and confirmation RPCs; no competing state machine or worker.
BEGIN;
SET LOCAL lock_timeout = '3s';
DO $baseline$
BEGIN
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('public.balcao_resolver_academico(uuid,uuid,text,jsonb,uuid)')) IS DISTINCT FROM '26736313d5fb9f10ca1301439d7d3819'
 OR (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('public.balcao_concluir_publicacao(uuid,uuid,uuid,uuid,boolean)')) IS DISTINCT FROM 'a179ea3dd5230cdf5255c961a34c3e5b'
 THEN RAISE EXCEPTION 'PAUTA_PUBLICATION_BASELINE_CHANGED' USING ERRCODE='40001'; END IF;
END $baseline$;

-- Keep existing dirty/refreshed versions for the MV. Reuse the same singleton
-- and lock, with one additional monotonic source version for document metadata
-- which does not itself require rebuilding the MV.
ALTER TABLE internal.boletim_refresh_state ADD COLUMN publication_version bigint NOT NULL DEFAULT 0 CHECK(publication_version>=0);
CREATE FUNCTION internal.mark_pauta_source_dirty_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF internal.matricula_curricular_enabled_v1() THEN
  UPDATE internal.boletim_refresh_state SET publication_version=publication_version+1 WHERE singleton;
  IF NOT FOUND THEN RAISE EXCEPTION 'PAUTA_SOURCE_TRACKING_MISSING'; END IF;
 END IF;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION internal.mark_pauta_source_dirty_v1() FROM PUBLIC,anon,authenticated,service_role;
-- All known general/annual builder and regime sources, including metadata.
-- Global conservative version: unrelated edits can cause a safe retry.
-- Gate stays off until performance, remaining source coverage and batch are validated.
DO $sources$
DECLARE relation regclass; source text;
BEGIN
 FOREACH source IN ARRAY ARRAY[
 'public.alunos','public.matriculas','public.turmas','public.escolas','public.escola_users','public.profiles',
 'public.cursos','public.classes','public.anos_letivos','public.periodos_letivos',
 'public.curso_curriculos','public.curso_matriz','public.turma_disciplinas','public.disciplinas_catalogo',
 'public.configuracoes_escola','public.modelos_avaliacao','public.avaliacoes','public.notas',
 'public.frequencias','public.frequencia_status_periodo','public.raa_eja_avaliacoes_oficiais',
 'public.raa_eja_frequencias_oficiais','public.raa_indisciplina_eventos',
 'public.exame_sessoes','public.exame_componentes','public.exame_resultados',
 'internal.matricula_curricular_opcoes'
 ] LOOP
  relation:=to_regclass(source);
  IF relation IS NULL THEN RAISE EXCEPTION 'PAUTA_SOURCE_MISSING: %',source; END IF;
  EXECUTE format('CREATE TRIGGER trg_klasse_pauta_source_dirty AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON %s FOR EACH STATEMENT EXECUTE FUNCTION internal.mark_pauta_source_dirty_v1()',relation);
 END LOOP;
END $sources$;

-- Version read and final compare serialize against committed source mutations.
-- A writer may finish after publication; it cannot commit an untracked change
-- between the captured version and the successful confirmation.
CREATE FUNCTION internal.pauta_publication_source_v1(p_tipo text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v bigint; dirty bigint; refreshed bigint;
BEGIN
 IF NOT internal.matricula_curricular_enabled_v1() OR EXISTS (
  SELECT 1 FROM unnest(ARRAY['anon','authenticated','service_role']) AS r(role_name)
  WHERE has_table_privilege(r.role_name,'public.pautas_oficiais','INSERT,UPDATE,DELETE,TRUNCATE')
 ) THEN RAISE EXCEPTION 'PAUTA_PUBLICATION_CUTOVER_REQUIRED' USING ERRCODE='55000'; END IF;
 SELECT publication_version,dirty_version,refreshed_version INTO v,dirty,refreshed
 FROM internal.boletim_refresh_state WHERE singleton FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'PAUTA_SOURCE_TRACKING_MISSING'; END IF;
 IF p_tipo NOT IN('anual','trimestral') OR p_tipo IS NULL THEN RAISE EXCEPTION 'PAUTA_TYPE_INVALID' USING ERRCODE='22023'; END IF;
 IF p_tipo='anual' AND dirty<>refreshed THEN RAISE EXCEPTION 'PAUTA_BOLETIM_NOT_FRESH' USING ERRCODE='40001'; END IF;
 RETURN v::text||':'||dirty::text;
END $$;
REVOKE ALL ON FUNCTION internal.pauta_publication_source_v1(text) FROM PUBLIC,anon,authenticated,service_role;

-- Same existing RPC signatures, exact effective bodies and ACL. Avoid changing
-- all other academic actions. Patch only the anchored publication branches.
DO $patch$
DECLARE ddl text; a text; b text;
BEGIN
 SELECT pg_get_functiondef('public.balcao_resolver_academico(uuid,uuid,text,jsonb,uuid)'::regprocedure) INTO ddl;
 a:=' -- Serialize a key even when requests refer to different enrolments.';
 b:=' IF p_acao=''preparar_publicacao'' AND internal.matricula_curricular_enabled_v1() AND NOT internal.student_private_access_v1(p_escola_id) THEN RAISE EXCEPTION ''ACADEMIC_FORBIDDEN'' USING ERRCODE=''42501''; END IF;'||E'\n'||a;
 IF strpos(ddl,a)=0 THEN RAISE EXCEPTION 'PAUTA_PATCH_AUTH'; END IF; ddl:=replace(ddl,a,b);
 a:='     result:=previous.resultado||jsonb_build_object(''token'',gen_random_uuid(),''status'',''PROCESSING'');';
 b:='     IF publication.turma_id IS DISTINCT FROM m.turma_id OR publication.periodo_letivo_id::text IS DISTINCT FROM p_payload->>''periodo_id'' OR publication.tipo IS DISTINCT FROM p_payload->>''tipo'' THEN RAISE EXCEPTION ''PAUTA_CONTEXT_CHANGED'' USING ERRCODE=''40001''; END IF;'||E'\n'||a;
 IF strpos(ddl,a)=0 THEN RAISE EXCEPTION 'PAUTA_PATCH_RETRY'; END IF; ddl:=replace(ddl,a,b);
 a:='     result:=result||jsonb_build_object(''pdf_path'',p_escola_id::text||''/balcao/''||p_chave::text||''/''||(result->>''token'')||''.pdf'');';
 b:='     result:=result||jsonb_build_object(''pdf_path'',p_escola_id::text||''/''||m.turma_id::text||''/''||publication.periodo_letivo_id::text||''/balcao/''||p_chave::text||''/''||(result->>''token'')||''.pdf'');'||E'\n'||
 '     IF internal.matricula_curricular_enabled_v1() THEN result:=result||jsonb_build_object(''source_version'',internal.pauta_publication_source_v1(publication.tipo)); END IF;';
 IF strpos(ddl,a)=0 THEN RAISE EXCEPTION 'PAUTA_PATCH_RETRY_VERSION'; END IF; ddl:=replace(ddl,a,b);
 a:='   INSERT INTO public.pautas_oficiais(escola_id,turma_id,periodo_letivo_id,tipo,status,pdf_path,hash)';
 b:='   IF (p_payload ? ''expected_turma_id'' AND m.turma_id::text IS DISTINCT FROM p_payload->>''expected_turma_id'') OR (p_payload ? ''expected_session_id'' AND m.session_id::text IS DISTINCT FROM p_payload->>''expected_session_id'') THEN RAISE EXCEPTION ''PAUTA_CONTEXT_CHANGED'' USING ERRCODE=''40001''; END IF;'||E'\n'||a;
 IF strpos(ddl,a)=0 THEN RAISE EXCEPTION 'PAUTA_PATCH_EXPECTED_CONTEXT'; END IF; ddl:=replace(ddl,a,b);
 a:='   entity:=publication.id;';
 b:='   IF publication.status=''SUCCESS'' AND length(coalesce(publication.pdf_path,''''))>0 THEN'||E'\n'||
 '     IF p_payload->>''reuse_existing''=''true'' THEN RETURN jsonb_build_object(''ok'',true,''id'',publication.id,''status'',''SUCCESS'',''pdf_path'',publication.pdf_path,''idempotent'',true); END IF;'||E'\n'||
 '     IF internal.matricula_curricular_enabled_v1() THEN RAISE EXCEPTION ''PAUTA_OFFICIAL_REISSUE_REQUIRES_VERSIONED_WORKFLOW'' USING ERRCODE=''23514''; END IF;'||E'\n'||
 '   END IF;'||E'\n'||a;
 IF strpos(ddl,a)=0 THEN RAISE EXCEPTION 'PAUTA_PATCH_REUSE'; END IF; ddl:=replace(ddl,a,b);
 a:='   INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details)'||E'\n'||'     VALUES(p_escola_id,actor,''BALCAO_PAUTA_VERSION_RESERVED''';
 b:='   IF internal.matricula_curricular_enabled_v1() THEN result:=result||jsonb_build_object(''source_version'',internal.pauta_publication_source_v1(publication.tipo)); END IF;'||E'\n'||a;
 IF strpos(ddl,a)=0 THEN RAISE EXCEPTION 'PAUTA_PATCH_RESERVATION_VERSION'; END IF; ddl:=replace(ddl,a,b);
 EXECUTE ddl;

 SELECT pg_get_functiondef('public.balcao_concluir_publicacao(uuid,uuid,uuid,uuid,boolean)'::regprocedure) INTO ddl;
 a:=' PERFORM pg_advisory_xact_lock(hashtextextended(auth.uid()::text||p_chave::text,0));';
 b:=' IF internal.matricula_curricular_enabled_v1() AND NOT internal.student_private_access_v1(p_escola_id) THEN RAISE EXCEPTION ''ACADEMIC_FORBIDDEN'' USING ERRCODE=''42501''; END IF;'||E'\n'||a;
 IF strpos(ddl,a)=0 THEN RAISE EXCEPTION 'PAUTA_PATCH_COMPLETE_AUTH'; END IF; ddl:=replace(ddl,a,b);
 a:=' IF p_sucesso IS TRUE AND NOT EXISTS(SELECT 1 FROM storage.objects o';
 b:=' IF p_sucesso IS TRUE AND internal.matricula_curricular_enabled_v1() THEN'||E'\n'||
 '   IF op.resultado->>''source_version'' IS DISTINCT FROM internal.pauta_publication_source_v1(pauta.tipo) THEN RAISE EXCEPTION ''PAUTA_SOURCE_CHANGED'' USING ERRCODE=''40001''; END IF;'||E'\n'||
 '   IF NOT EXISTS(SELECT 1 FROM public.matriculas m JOIN public.periodos_letivos p ON p.id=pauta.periodo_letivo_id AND p.escola_id=m.escola_id AND p.ano_letivo_id=m.session_id WHERE m.id=p_matricula_id AND m.escola_id=p_escola_id AND m.turma_id=pauta.turma_id) THEN RAISE EXCEPTION ''PAUTA_CONTEXT_CHANGED'' USING ERRCODE=''40001''; END IF;'||E'\n'||
 ' END IF;'||E'\n'||a;
 IF strpos(ddl,a)=0 THEN RAISE EXCEPTION 'PAUTA_PATCH_COMPLETE_VERSION'; END IF; ddl:=replace(ddl,a,b);
 EXECUTE ddl;
END $patch$;

-- Closing direct document writers is part of the coordinated release.
-- Do NOT promote before the job-authorized batch path is ready.
DO $publication_acl$
BEGIN
 IF internal.matricula_curricular_enabled_v1() THEN
  REVOKE INSERT,UPDATE,DELETE,TRUNCATE ON public.pautas_oficiais FROM PUBLIC,anon,authenticated,service_role;
 END IF;
END $publication_acl$;

-- Prevent replacement/deletion of canonical or reserved artifacts by client
-- roles, including paths previously official and preserved in the ledger.
CREATE INDEX IF NOT EXISTS pauta_publication_artifact_path_idx ON public.pautas_oficiais(pdf_path) WHERE pdf_path<>'';
CREATE INDEX IF NOT EXISTS balcao_publication_artifact_path_idx ON public.balcao_academic_operacoes((resultado->>'pdf_path')) WHERE acao='preparar_publicacao';
CREATE INDEX IF NOT EXISTS balcao_publication_previous_path_idx ON public.balcao_academic_operacoes((resultado->'previous'->>'pdf_path')) WHERE acao='preparar_publicacao';
CREATE FUNCTION internal.pauta_artifact_mutable_v1(p_name text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT CASE WHEN NOT internal.matricula_curricular_enabled_v1() THEN true ELSE coalesce(split_part(p_name,'/',1)=public.current_tenant_escola_id()::text AND internal.student_private_access_v1(public.current_tenant_escola_id()),false)
 AND NOT EXISTS(SELECT 1 FROM public.pautas_oficiais p WHERE p.pdf_path=p_name AND p.pdf_path<>'')
 AND NOT EXISTS(SELECT 1 FROM public.balcao_academic_operacoes o WHERE o.acao='preparar_publicacao' AND
 (o.resultado->>'pdf_path'=p_name OR o.resultado->'previous'->>'pdf_path'=p_name))
 AND p_name !~ '/balcao/' END
$$;
REVOKE ALL ON FUNCTION internal.pauta_artifact_mutable_v1(text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION internal.pauta_artifact_mutable_v1(text) TO authenticated;
-- Only the trusted server renderer can upload a reserved token path.
-- Other existing batch artifacts retain their existing tenant policies.
CREATE POLICY klasse_pauta_server_render_insert_v1 ON storage.objects AS RESTRICTIVE FOR INSERT TO authenticated
 WITH CHECK(bucket_id<>'pautas_oficiais_fechadas' OR internal.pauta_artifact_mutable_v1(name));
CREATE POLICY klasse_pauta_immutable_update_v1 ON storage.objects AS RESTRICTIVE FOR UPDATE TO authenticated
 USING(bucket_id<>'pautas_oficiais_fechadas' OR internal.pauta_artifact_mutable_v1(name))
 WITH CHECK(bucket_id<>'pautas_oficiais_fechadas' OR internal.pauta_artifact_mutable_v1(name));
CREATE POLICY klasse_pauta_immutable_delete_v1 ON storage.objects AS RESTRICTIVE FOR DELETE TO authenticated
 USING(bucket_id<>'pautas_oficiais_fechadas' OR internal.pauta_artifact_mutable_v1(name));
COMMIT;
