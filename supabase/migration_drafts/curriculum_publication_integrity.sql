-- CANDIDATE: same transaction as publication. No deletes, no changes to grades,
-- no automatic reinterpretation of teaching/assessment rules. Install only
-- together with the consumer cutover and the temporal guard candidate.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE FUNCTION public.curriculo_sync_published_offerings(
  p_escola_id uuid,p_curso_id uuid,p_ano_letivo_id uuid,p_classe_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE v_school uuid:=public.current_tenant_escola_id(); v_default_modelo uuid;
  v_updated integer:=0; v_inserted integer:=0; v_obsolete integer:=0; v_class record;
BEGIN
  IF v_school IS NULL OR p_escola_id IS DISTINCT FROM v_school OR NOT coalesce(
    public.user_has_role_in_school(v_school,ARRAY['admin_escola','admin','admin_financeiro','admin_secretaria','diretor','super_admin','global_admin']),false)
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
      AND (t.session_id IS DISTINCT FROM p_ano_letivo_id OR t.classe_id IS NULL))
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

  -- Refuse a second identity for the same operational subject when there are
  -- multiple old rows or changed semantics. A review must resolve those
  -- explicitly; never silently reattach grades or alter a teacher's load.
  IF EXISTS(
    WITH desired AS (
      SELECT t.id turma_id,cm.id matriz_id,cm.disciplina_id
      FROM public.turmas t JOIN public.curso_matriz cm ON cm.escola_id=t.escola_id AND cm.curso_id=t.curso_id
        AND cm.classe_id=t.classe_id AND cm.ativo
      JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id AND cc.status='published'
        AND cc.ano_letivo_id=t.ano_letivo_id AND cc.curso_id=t.curso_id AND (cc.classe_id IS NULL OR cc.classe_id=t.classe_id)
      WHERE t.escola_id=v_school AND t.curso_id=p_curso_id AND t.ano_letivo_id=p_ano_letivo_id
        AND (p_classe_id IS NULL OR t.classe_id=p_classe_id)
    )
    SELECT 1 FROM desired d JOIN public.turma_disciplinas td ON td.escola_id=v_school AND td.turma_id=d.turma_id
    JOIN public.curso_matriz oldm ON oldm.id=td.curso_matriz_id AND oldm.escola_id=td.escola_id AND oldm.disciplina_id=d.disciplina_id
    JOIN public.curso_matriz newm ON newm.id=d.matriz_id AND newm.escola_id=v_school
    WHERE NOT EXISTS(SELECT 1 FROM public.turma_disciplinas current_td
      WHERE current_td.escola_id=v_school AND current_td.turma_id=d.turma_id AND current_td.curso_matriz_id=d.matriz_id)
    GROUP BY d.turma_id,d.matriz_id
    HAVING count(*)<>1 OR bool_or((to_jsonb(oldm)-ARRAY['id','curso_curriculo_id','created_at','ordem'])
      IS DISTINCT FROM (to_jsonb(newm)-ARRAY['id','curso_curriculo_id','created_at','ordem']))
  ) THEN RAISE EXCEPTION 'CURRICULUM_OFFERING_REVIEW_REQUIRED' USING ERRCODE='23514'; END IF;

  -- Existing official offering wins only if unique; we don't delete or merge
  -- archived rows. For exact equivalents preserve every field except matrix ID.
  WITH desired AS (
    SELECT t.id turma_id,cm.id matriz_id,cm.disciplina_id
    FROM public.turmas t JOIN public.curso_matriz cm ON cm.escola_id=t.escola_id AND cm.curso_id=t.curso_id
      AND cm.classe_id=t.classe_id AND cm.ativo
    JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id AND cc.status='published'
      AND cc.ano_letivo_id=t.ano_letivo_id AND cc.curso_id=t.curso_id AND (cc.classe_id IS NULL OR cc.classe_id=t.classe_id)
    WHERE t.escola_id=v_school AND t.curso_id=p_curso_id AND t.ano_letivo_id=p_ano_letivo_id
      AND (p_classe_id IS NULL OR t.classe_id=p_classe_id)
  ), candidates AS (
    SELECT td.id,d.matriz_id FROM desired d JOIN public.turma_disciplinas td ON td.escola_id=v_school AND td.turma_id=d.turma_id
    JOIN public.curso_matriz om ON om.id=td.curso_matriz_id AND om.escola_id=td.escola_id AND om.disciplina_id=d.disciplina_id
    WHERE td.curso_matriz_id<>d.matriz_id AND NOT EXISTS(SELECT 1 FROM public.turma_disciplinas x
      WHERE x.escola_id=v_school AND x.turma_id=d.turma_id AND x.curso_matriz_id=d.matriz_id)
  )
  UPDATE public.turma_disciplinas td SET curso_matriz_id=c.matriz_id FROM candidates c
    WHERE td.id=c.id AND td.escola_id=v_school;
  GET DIAGNOSTICS v_updated=ROW_COUNT;

  SELECT id INTO v_default_modelo FROM public.modelos_avaliacao
    WHERE escola_id=v_school AND is_default=true ORDER BY updated_at DESC,id LIMIT 1;
  INSERT INTO public.turma_disciplinas(escola_id,turma_id,curso_matriz_id,professor_id,carga_horaria_semanal,
    classificacao,entra_no_horario,periodos_ativos,avaliacao_mode,avaliacao_disciplina_id,modelo_avaliacao_id,conta_para_media_med)
  SELECT v_school,t.id,cm.id,NULL,cm.carga_horaria_semanal,cm.classificacao,cm.entra_no_horario,cm.periodos_ativos,
    coalesce(cm.avaliacao_mode,'inherit_school'),coalesce(cm.avaliacao_disciplina_id,cm.disciplina_id),
    coalesce(cm.avaliacao_modelo_id,v_default_modelo),cm.conta_para_media_med
  FROM public.turmas t JOIN public.curso_matriz cm ON cm.escola_id=t.escola_id AND cm.curso_id=t.curso_id
    AND cm.classe_id=t.classe_id AND cm.ativo
  JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id AND cc.status='published'
    AND cc.ano_letivo_id=t.ano_letivo_id AND cc.curso_id=t.curso_id AND (cc.classe_id IS NULL OR cc.classe_id=t.classe_id)
  WHERE t.escola_id=v_school AND t.curso_id=p_curso_id AND t.ano_letivo_id=p_ano_letivo_id
    AND (p_classe_id IS NULL OR t.classe_id=p_classe_id)
  ON CONFLICT(escola_id,turma_id,curso_matriz_id) DO NOTHING;
  GET DIAGNOSTICS v_inserted=ROW_COUNT;
  SELECT count(*)::integer INTO v_obsolete FROM public.turma_disciplinas td
    JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id
    JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
    JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id
    WHERE td.escola_id=v_school AND t.curso_id=p_curso_id AND t.ano_letivo_id=p_ano_letivo_id
      AND (p_classe_id IS NULL OR t.classe_id=p_classe_id) AND (cc.status<>'published' OR NOT cm.ativo);
  RETURN jsonb_build_object('updated',v_updated,'inserted',v_inserted,'archived_retained',v_obsolete);
END $$;
REVOKE ALL ON FUNCTION public.curriculo_sync_published_offerings(uuid,uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.curriculo_sync_published_offerings(uuid,uuid,uuid,uuid) TO authenticated;

-- Constraint-level contract also covers direct DML on curriculum status.
-- The checks are deferred so the existing publisher can archive, publish and
-- materialize in one transaction. No caller-controlled bypass flag.
CREATE FUNCTION internal.assert_published_curriculum_materialized()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE v_school uuid; v_course uuid; v_year uuid; v_class uuid;
BEGIN
 IF TG_OP='DELETE' THEN
   v_school:=OLD.escola_id; v_course:=OLD.curso_id; v_year:=OLD.ano_letivo_id; v_class:=OLD.classe_id;
 ELSE
   v_school:=NEW.escola_id; v_course:=NEW.curso_id; v_year:=NEW.ano_letivo_id; v_class:=NEW.classe_id;
 END IF;
 IF TG_OP='UPDATE' THEN
   IF (NEW.escola_id,NEW.curso_id,NEW.ano_letivo_id,NEW.classe_id) IS DISTINCT FROM
      (OLD.escola_id,OLD.curso_id,OLD.ano_letivo_id,OLD.classe_id)
      AND (OLD.status='published' OR NEW.status='published')
   THEN RAISE EXCEPTION 'CURRICULUM_PUBLISHED_IDENTITY_IMMUTABLE' USING ERRCODE='23514'; END IF;
   IF OLD.status<>'published' AND NEW.status<>'published' THEN RETURN NULL; END IF;
 ELSIF TG_OP='INSERT' AND NEW.status<>'published' THEN RETURN NULL;
 ELSIF TG_OP='DELETE' AND OLD.status<>'published' THEN RETURN NULL;
 END IF;
 -- Serialized with publication; a direct status mutation may already hold a
 -- curriculum row lock, so fail rather than wait on an inverted lock order.
 IF NOT pg_try_advisory_xact_lock(hashtextextended(v_school::text||':'||v_course::text||':'||v_year::text,0))
 THEN RAISE EXCEPTION 'ACADEMIC_CONTEXT_RETRY' USING ERRCODE='40001'; END IF;
 IF EXISTS (
   SELECT 1 FROM public.turmas t
   WHERE t.escola_id=v_school AND t.curso_id=v_course AND t.ano_letivo_id=v_year
     AND (v_class IS NULL OR t.classe_id=v_class)
     AND EXISTS(SELECT 1 FROM public.turma_disciplinas td WHERE td.escola_id=t.escola_id AND td.turma_id=t.id)
     AND NOT EXISTS(
       SELECT 1 FROM public.curso_curriculos cc WHERE cc.escola_id=t.escola_id AND cc.curso_id=t.curso_id
         AND cc.ano_letivo_id=t.ano_letivo_id AND cc.status='published' AND (cc.classe_id=t.classe_id OR cc.classe_id IS NULL)
     )
 ) OR EXISTS (
   SELECT 1 FROM public.turmas t
   JOIN public.curso_matriz cm ON cm.escola_id=t.escola_id AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id AND cm.ativo
   JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id
     AND cc.curso_id=t.curso_id AND cc.ano_letivo_id=t.ano_letivo_id AND cc.status='published'
     AND (cc.classe_id=t.classe_id OR cc.classe_id IS NULL)
   WHERE t.escola_id=v_school AND t.curso_id=v_course AND t.ano_letivo_id=v_year
     AND (v_class IS NULL OR t.classe_id=v_class)
     AND NOT EXISTS(SELECT 1 FROM public.turma_disciplinas td
       WHERE td.escola_id=t.escola_id AND td.turma_id=t.id AND td.curso_matriz_id=cm.id)
 ) THEN RAISE EXCEPTION 'CURRICULUM_PUBLICATION_NOT_MATERIALIZED' USING ERRCODE='23514'; END IF;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION internal.assert_published_curriculum_materialized() FROM PUBLIC,anon,authenticated,service_role;
CREATE CONSTRAINT TRIGGER trg_curriculum_publication_materialized
AFTER INSERT OR UPDATE OR DELETE ON public.curso_curriculos
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION internal.assert_published_curriculum_materialized();

-- RLS does not apply to TRUNCATE. Strip unnecessary table-wide privileges
-- from API roles, without changing normal row-level CRUD policies.
REVOKE TRUNCATE, TRIGGER, REFERENCES ON public.curso_curriculos,public.curso_matriz,public.turma_disciplinas,public.avaliacoes FROM PUBLIC,anon,authenticated;

-- Serialize direct matrix edits with publication. Published/archived matrix
-- semantics are immutable: create a new draft to change them. Computed status
-- fields and ordering are deliberately excluded from the semantic comparison.
CREATE FUNCTION internal.guard_curriculum_matrix_write()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $matrix$
DECLARE v_row record; v_parent record; v_id uuid; v_school uuid; v_ids uuid[];
BEGIN
 IF current_setting('transaction_isolation')<>'read committed' THEN
   RAISE EXCEPTION 'ACADEMIC_CONTEXT_RETRY' USING ERRCODE='40001'; END IF;
 IF TG_OP='INSERT' THEN v_ids:=ARRAY[NEW.curso_curriculo_id]; v_school:=NEW.escola_id;
 ELSIF TG_OP='DELETE' THEN v_ids:=ARRAY[OLD.curso_curriculo_id]; v_school:=OLD.escola_id;
 ELSE
   IF NEW.escola_id IS DISTINCT FROM OLD.escola_id THEN RAISE EXCEPTION 'CURRICULUM_MATRIX_IDENTITY_IMMUTABLE' USING ERRCODE='23514'; END IF;
   v_ids:=ARRAY[OLD.curso_curriculo_id,NEW.curso_curriculo_id]; v_school:=NEW.escola_id;
 END IF;
 FOR v_row IN SELECT cc.id,cc.curso_id,cc.ano_letivo_id FROM public.curso_curriculos cc
     WHERE cc.escola_id=v_school AND cc.id=ANY(v_ids) ORDER BY cc.curso_id,cc.ano_letivo_id,cc.id
 LOOP
   IF NOT pg_try_advisory_xact_lock(hashtextextended(v_school::text||':'||v_row.curso_id::text||':'||v_row.ano_letivo_id::text,0))
   THEN RAISE EXCEPTION 'ACADEMIC_CONTEXT_RETRY' USING ERRCODE='40001'; END IF;
   SELECT cc.status,cc.curso_id,cc.classe_id INTO v_parent FROM public.curso_curriculos cc
     WHERE cc.id=v_row.id AND cc.escola_id=v_school FOR SHARE;
   IF NOT FOUND THEN RAISE EXCEPTION 'CURRICULUM_MATRIX_PARENT_INVALID' USING ERRCODE='23514'; END IF;
   IF TG_OP='DELETE' AND v_parent.status<>'draft' THEN
     RAISE EXCEPTION 'CURRICULUM_MATRIX_IMMUTABLE' USING ERRCODE='23514';
   ELSIF TG_OP='UPDATE' AND v_parent.status<>'draft' AND
     (to_jsonb(OLD)-ARRAY['ordem','status_completude','status_horario','status_avaliacao']) IS DISTINCT FROM
     (to_jsonb(NEW)-ARRAY['ordem','status_completude','status_horario','status_avaliacao'])
   THEN RAISE EXCEPTION 'CURRICULUM_MATRIX_IMMUTABLE' USING ERRCODE='23514';
   ELSIF TG_OP='INSERT' AND v_parent.status='archived' THEN
     RAISE EXCEPTION 'CURRICULUM_MATRIX_IMMUTABLE' USING ERRCODE='23514';
   END IF;
 END LOOP;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.curso_curriculos cc WHERE cc.id=NEW.curso_curriculo_id AND cc.escola_id=NEW.escola_id
    AND cc.curso_id=NEW.curso_id AND (cc.classe_id IS NULL OR cc.classe_id=NEW.classe_id))
 THEN RAISE EXCEPTION 'CURRICULUM_MATRIX_PARENT_INVALID' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $matrix$;
REVOKE ALL ON FUNCTION internal.guard_curriculum_matrix_write() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER trg_zz_curriculum_matrix_write BEFORE INSERT OR UPDATE OR DELETE ON public.curso_matriz
FOR EACH ROW EXECUTE FUNCTION internal.guard_curriculum_matrix_write();

-- Inserts into a published curriculum are permitted for year preparation
-- without existing classes; otherwise every active matrix must be materialized
-- in that same transaction. A duplicate ON CONFLICT DO NOTHING never fires this.
CREATE FUNCTION internal.guard_curriculum_matrix_materialized()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $matrix$
BEGIN
 IF EXISTS(SELECT 1 FROM public.curso_matriz cm JOIN public.curso_curriculos cc
   ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id AND cc.status='published'
   JOIN public.turmas t ON t.escola_id=cm.escola_id AND t.curso_id=cm.curso_id AND t.classe_id=cm.classe_id
     AND t.ano_letivo_id=cc.ano_letivo_id
   WHERE cm.id=NEW.id AND cm.escola_id=NEW.escola_id AND cm.ativo
     AND NOT EXISTS(SELECT 1 FROM public.turma_disciplinas td WHERE td.escola_id=t.escola_id AND td.turma_id=t.id AND td.curso_matriz_id=cm.id))
 THEN RAISE EXCEPTION 'CURRICULUM_PUBLICATION_NOT_MATERIALIZED' USING ERRCODE='23514'; END IF;
 RETURN NULL;
END $matrix$;
REVOKE ALL ON FUNCTION internal.guard_curriculum_matrix_materialized() FROM PUBLIC,anon,authenticated,service_role;
CREATE CONSTRAINT TRIGGER trg_curriculum_matrix_materialized AFTER INSERT OR UPDATE ON public.curso_matriz
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION internal.guard_curriculum_matrix_materialized();

-- Move existing validation engines out of the exposed public RPC schema.
-- Invoker permissions and RLS still apply.
ALTER FUNCTION public.curriculo_publish_single(uuid,uuid,uuid,integer,boolean,uuid) SET SCHEMA internal;
ALTER FUNCTION public.curriculo_publish_legacy(uuid,uuid,uuid,integer,boolean) SET SCHEMA internal;
REVOKE ALL ON FUNCTION internal.curriculo_publish_single(uuid,uuid,uuid,integer,boolean,uuid) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION internal.curriculo_publish_legacy(uuid,uuid,uuid,integer,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT USAGE ON SCHEMA internal TO authenticated,service_role;
GRANT EXECUTE ON FUNCTION internal.curriculo_publish_single(uuid,uuid,uuid,integer,boolean,uuid),internal.curriculo_publish_legacy(uuid,uuid,uuid,integer,boolean) TO authenticated,service_role;

CREATE FUNCTION public.curriculo_publish_atomic_v2(
  p_escola_id uuid,p_curso_id uuid,p_ano_letivo_id uuid,p_version integer,p_rebuild_turmas boolean,p_classe_id uuid)
RETURNS TABLE(ok boolean,message text,published_curriculo_id uuid,previous_published_curriculo_id uuid,pendencias jsonb,pendencias_count integer,sync_summary jsonb)
LANGUAGE plpgsql SECURITY INVOKER SET search_path='pg_catalog','public','extensions' AS $$
DECLARE v_result record; v_class record; v_last uuid; v_failure record; v_count integer;
  v_school uuid:=public.current_tenant_escola_id();
  v_sync jsonb; v_updated integer:=0; v_inserted integer:=0; v_archived integer:=0; v_generated integer:=0;
BEGIN
  IF v_school IS NULL OR p_escola_id IS DISTINCT FROM v_school OR NOT coalesce(
    public.user_has_role_in_school(v_school,ARRAY['admin_escola','admin','admin_financeiro','admin_secretaria','diretor','super_admin','global_admin']),false)
  THEN RAISE EXCEPTION 'ACADEMIC_CONTEXT_FORBIDDEN' USING ERRCODE='42501'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.anos_letivos y WHERE y.id=p_ano_letivo_id AND y.escola_id=v_school AND y.ativo)
  THEN RAISE EXCEPTION 'CURRICULUM_YEAR_NOT_ACTIVE' USING ERRCODE='23514'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(v_school::text||':'||p_curso_id::text||':'||p_ano_letivo_id::text,0));
  -- Acquire the shared teacher lock before the validator can change status.
  -- Try-lock avoids waiting while holding the curriculum lock.
  IF NOT pg_try_advisory_xact_lock(hashtextextended('klasse:teacher-assign:'||v_school::text,0))
  THEN RAISE EXCEPTION 'ACADEMIC_CONTEXT_RETRY' USING ERRCODE='40001'; END IF;
  IF p_rebuild_turmas AND EXISTS(SELECT 1 FROM public.turmas t JOIN public.turma_disciplinas td ON td.turma_id=t.id AND td.escola_id=t.escola_id
    WHERE t.escola_id=v_school AND t.curso_id=p_curso_id AND t.ano_letivo_id=p_ano_letivo_id AND (p_classe_id IS NULL OR t.classe_id=p_classe_id))
  THEN RETURN QUERY SELECT false,'CURRICULUM_DESTRUCTIVE_REBUILD_FORBIDDEN',NULL::uuid,NULL::uuid,'[]'::jsonb,0,NULL::jsonb; RETURN; END IF;
  BEGIN
    IF p_classe_id IS NOT NULL THEN
      SELECT * INTO STRICT v_result FROM internal.curriculo_publish_single(v_school,p_curso_id,p_ano_letivo_id,p_version,false,p_classe_id);
      IF NOT coalesce(v_result.ok,false) THEN v_failure:=v_result; RAISE EXCEPTION USING ERRCODE='P0C01',MESSAGE='CURRICULUM_PUBLISH_REJECTED'; END IF;
      v_sync:=public.curriculo_sync_published_offerings(v_school,p_curso_id,p_ano_letivo_id,p_classe_id);
      v_updated:=v_updated+(v_sync->>'updated')::integer;
      v_inserted:=v_inserted+(v_sync->>'inserted')::integer;
      v_archived:=v_archived+(v_sync->>'archived_retained')::integer;
      v_generated:=v_generated+public.curriculo_create_avaliacoes_for_turmas(v_school,p_curso_id,p_ano_letivo_id,p_classe_id);
      RETURN QUERY SELECT v_result.ok,v_result.message,v_result.published_curriculo_id,v_result.previous_published_curriculo_id,v_result.pendencias,v_result.pendencias_count,jsonb_build_object('updated',v_updated,'inserted',v_inserted,'archived_retained',v_archived,'assessments_created',v_generated);
      RETURN;
    END IF;
    SELECT count(*)::integer INTO v_count FROM public.curso_curriculos cc WHERE cc.escola_id=v_school
      AND cc.curso_id=p_curso_id AND cc.ano_letivo_id=p_ano_letivo_id AND cc.version=p_version AND cc.classe_id IS NOT NULL;
    IF v_count=0 THEN
      SELECT * INTO STRICT v_result FROM internal.curriculo_publish_legacy(v_school,p_curso_id,p_ano_letivo_id,p_version,false);
      IF NOT coalesce(v_result.ok,false) THEN v_failure:=v_result; RAISE EXCEPTION USING ERRCODE='P0C01',MESSAGE='CURRICULUM_PUBLISH_REJECTED'; END IF;
      v_sync:=public.curriculo_sync_published_offerings(v_school,p_curso_id,p_ano_letivo_id,NULL);
      v_updated:=v_updated+(v_sync->>'updated')::integer;
      v_inserted:=v_inserted+(v_sync->>'inserted')::integer;
      v_archived:=v_archived+(v_sync->>'archived_retained')::integer;
      v_generated:=v_generated+public.curriculo_create_avaliacoes_for_turmas(v_school,p_curso_id,p_ano_letivo_id,NULL);
      RETURN QUERY SELECT v_result.ok,v_result.message,v_result.published_curriculo_id,v_result.previous_published_curriculo_id,v_result.pendencias,v_result.pendencias_count,jsonb_build_object('updated',v_updated,'inserted',v_inserted,'archived_retained',v_archived,'assessments_created',v_generated);
      RETURN;
    END IF;
    FOR v_class IN SELECT DISTINCT cc.classe_id FROM public.curso_curriculos cc WHERE cc.escola_id=v_school
      AND cc.curso_id=p_curso_id AND cc.ano_letivo_id=p_ano_letivo_id AND cc.version=p_version AND cc.classe_id IS NOT NULL ORDER BY cc.classe_id
    LOOP
      SELECT * INTO STRICT v_result FROM internal.curriculo_publish_single(v_school,p_curso_id,p_ano_letivo_id,p_version,false,v_class.classe_id);
      IF NOT coalesce(v_result.ok,false) THEN v_failure:=v_result; RAISE EXCEPTION USING ERRCODE='P0C01',MESSAGE='CURRICULUM_PUBLISH_REJECTED'; END IF;
      v_sync:=public.curriculo_sync_published_offerings(v_school,p_curso_id,p_ano_letivo_id,v_class.classe_id);
      v_updated:=v_updated+(v_sync->>'updated')::integer;
      v_inserted:=v_inserted+(v_sync->>'inserted')::integer;
      v_archived:=v_archived+(v_sync->>'archived_retained')::integer;
      v_generated:=v_generated+public.curriculo_create_avaliacoes_for_turmas(v_school,p_curso_id,p_ano_letivo_id,v_class.classe_id);
      v_last:=v_result.published_curriculo_id;
    END LOOP;
    RETURN QUERY SELECT true,'published successfully',v_last,NULL::uuid,'[]'::jsonb,0,jsonb_build_object('updated',v_updated,'inserted',v_inserted,'archived_retained',v_archived,'assessments_created',v_generated);
  EXCEPTION WHEN SQLSTATE 'P0C01' THEN
    -- Subtransaction rolls back all earlier class publications/materializations.
    RETURN QUERY SELECT false,v_failure.message,NULL::uuid,NULL::uuid,v_failure.pendencias,v_failure.pendencias_count,NULL::jsonb;
  END;
END $$;

REVOKE ALL ON FUNCTION public.curriculo_publish_atomic_v2(uuid,uuid,uuid,integer,boolean,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.curriculo_publish_atomic_v2(uuid,uuid,uuid,integer,boolean,uuid) TO authenticated,service_role;
CREATE OR REPLACE FUNCTION public.curriculo_publish(p_escola_id uuid,p_curso_id uuid,p_ano_letivo_id uuid,p_version integer,p_rebuild_turmas boolean,p_classe_id uuid)
RETURNS TABLE(ok boolean,message text,published_curriculo_id uuid,previous_published_curriculo_id uuid,pendencias jsonb,pendencias_count integer)
LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT r.ok,r.message,r.published_curriculo_id,r.previous_published_curriculo_id,r.pendencias,r.pendencias_count
 FROM public.curriculo_publish_atomic_v2(p_escola_id,p_curso_id,p_ano_letivo_id,p_version,p_rebuild_turmas,p_classe_id) r
$$;
REVOKE ALL ON FUNCTION public.curriculo_publish(uuid,uuid,uuid,integer,boolean,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.curriculo_publish(uuid,uuid,uuid,integer,boolean,uuid) TO authenticated,service_role;

CREATE OR REPLACE FUNCTION public.curriculo_publish(p_escola_id uuid,p_curso_id uuid,p_ano_letivo_id uuid,p_version integer,p_rebuild_turmas boolean DEFAULT true)
RETURNS TABLE(ok boolean,message text,published_curriculo_id uuid,previous_published_curriculo_id uuid,pendencias jsonb,pendencias_count integer)
LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT r.ok,r.message,r.published_curriculo_id,r.previous_published_curriculo_id,r.pendencias,r.pendencias_count
 FROM public.curriculo_publish_atomic_v2(p_escola_id,p_curso_id,p_ano_letivo_id,p_version,p_rebuild_turmas,NULL) r
$$;
REVOKE ALL ON FUNCTION public.curriculo_publish(uuid,uuid,uuid,integer,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.curriculo_publish(uuid,uuid,uuid,integer,boolean) TO authenticated,service_role;

CREATE OR REPLACE FUNCTION public.curriculo_publish_single(p_escola_id uuid,p_curso_id uuid,p_ano_letivo_id uuid,p_version integer,p_rebuild_turmas boolean,p_classe_id uuid)
RETURNS TABLE(ok boolean,message text,published_curriculo_id uuid,previous_published_curriculo_id uuid,pendencias jsonb,pendencias_count integer)
LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT r.ok,r.message,r.published_curriculo_id,r.previous_published_curriculo_id,r.pendencias,r.pendencias_count
 FROM public.curriculo_publish_atomic_v2(p_escola_id,p_curso_id,p_ano_letivo_id,p_version,p_rebuild_turmas,p_classe_id) r
$$;
REVOKE ALL ON FUNCTION public.curriculo_publish_single(uuid,uuid,uuid,integer,boolean,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.curriculo_publish_single(uuid,uuid,uuid,integer,boolean,uuid) TO authenticated,service_role;

CREATE OR REPLACE FUNCTION public.curriculo_publish_legacy(p_escola_id uuid,p_curso_id uuid,p_ano_letivo_id uuid,p_version integer,p_rebuild_turmas boolean DEFAULT true)
RETURNS TABLE(ok boolean,message text,published_curriculo_id uuid,previous_published_curriculo_id uuid,pendencias jsonb,pendencias_count integer)
LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT r.ok,r.message,r.published_curriculo_id,r.previous_published_curriculo_id,r.pendencias,r.pendencias_count
 FROM public.curriculo_publish_atomic_v2(p_escola_id,p_curso_id,p_ano_letivo_id,p_version,p_rebuild_turmas,NULL) r
$$;
REVOKE ALL ON FUNCTION public.curriculo_publish_legacy(uuid,uuid,uuid,integer,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.curriculo_publish_legacy(uuid,uuid,uuid,integer,boolean) TO authenticated,service_role;
-- Old rebuild callers retain the signature, but no longer delete academic
-- offerings. They run the same safe materializer and assessment generator.
-- The existing default on the four-argument overload makes the three-argument
-- legacy call ambiguous. Drop without CASCADE; recreate both exact contracts.
DROP FUNCTION IF EXISTS public.curriculo_rebuild_turma_disciplinas(uuid,uuid,uuid,uuid);
CREATE FUNCTION public.curriculo_rebuild_turma_disciplinas(
 p_escola_id uuid,p_curso_id uuid,p_ano_letivo_id uuid,p_classe_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 PERFORM public.curriculo_sync_published_offerings(p_escola_id,p_curso_id,p_ano_letivo_id,p_classe_id);
 PERFORM public.curriculo_create_avaliacoes_for_turmas(p_escola_id,p_curso_id,p_ano_letivo_id,p_classe_id);
END $$;
CREATE OR REPLACE FUNCTION public.curriculo_rebuild_turma_disciplinas(p_escola_id uuid,p_curso_id uuid,p_ano_letivo_id uuid)
RETURNS void LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT public.curriculo_rebuild_turma_disciplinas(p_escola_id,p_curso_id,p_ano_letivo_id,NULL)
$$;
REVOKE ALL ON FUNCTION public.curriculo_rebuild_turma_disciplinas(uuid,uuid,uuid,uuid),public.curriculo_rebuild_turma_disciplinas(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.curriculo_rebuild_turma_disciplinas(uuid,uuid,uuid,uuid),public.curriculo_rebuild_turma_disciplinas(uuid,uuid,uuid) TO authenticated,service_role;
COMMIT;
