-- Candidate. Promote only after the full-schema and concurrency tests pass.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- These privileges bypass row-based RLS, or are unnecessary to app clients.
REVOKE TRUNCATE, TRIGGER ON public.turma_disciplinas_professores FROM PUBLIC, anon, authenticated;
REVOKE TRUNCATE, TRIGGER ON public.turma_disciplinas FROM PUBLIC, anon, authenticated;

-- Both representations are still consumed by existing RLS and RPCs. The direct
-- offering owns the assignment; the auxiliary row is a compatibility mirror.
-- Enforce agreement at transaction end, also for classes without timetables.
CREATE FUNCTION internal.assert_teacher_assignment_pair(p_school uuid, p_class uuid, p_subject uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_year uuid; v_count int; v_assigned int; v_owner uuid; v_mirror uuid; v_mirrors int;
BEGIN
  IF p_school IS NULL OR p_class IS NULL OR p_subject IS NULL THEN RETURN; END IF;
  SELECT t.ano_letivo_id INTO v_year FROM public.turmas t
  JOIN public.anos_letivos y ON y.id=t.ano_letivo_id AND y.escola_id=t.escola_id AND y.ativo
  WHERE t.id=p_class AND t.escola_id=p_school AND t.session_id=y.id;
  IF NOT FOUND THEN RETURN; END IF;
  IF current_setting('transaction_isolation') <> 'read committed'
    OR NOT pg_try_advisory_xact_lock(hashtextextended('klasse:teacher-assign:'||p_school::text,0))
  THEN RAISE EXCEPTION 'TEACHER_ASSIGNMENT_RETRY' USING ERRCODE='40001'; END IF;
  SELECT count(*)::int,count(td.professor_id)::int,(array_agg(td.professor_id) FILTER (WHERE td.professor_id IS NOT NULL))[1]
  INTO v_count,v_assigned,v_owner
  FROM public.turma_disciplinas td
  JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id
  JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
    AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id AND cm.ativo
  JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=td.escola_id
    AND cc.ano_letivo_id=v_year AND cc.status='published'
  WHERE td.escola_id=p_school AND td.turma_id=p_class AND cm.disciplina_id=p_subject;
  SELECT count(*)::int,(array_agg(tdp.professor_id))[1] INTO v_mirrors,v_mirror
  FROM public.turma_disciplinas_professores tdp
  WHERE tdp.escola_id=p_school AND tdp.turma_id=p_class AND tdp.disciplina_id=p_subject;
  IF v_count=1 AND EXISTS(SELECT 1 FROM public.turmas t
    WHERE t.id=p_class AND t.escola_id=p_school AND t.regime_docencia='monodocencia'
      AND t.professor_titular_id IS DISTINCT FROM v_owner)
  THEN RAISE EXCEPTION 'TEACHER_ASSIGNMENT_TITULAR_DIVERGENT' USING ERRCODE='23514'; END IF;
  IF v_assigned=0 AND v_mirrors=0 THEN RETURN; END IF;
  IF v_count<>1 OR v_assigned<>1 OR v_mirrors<>1 OR v_owner IS DISTINCT FROM v_mirror
    OR NOT EXISTS(SELECT 1 FROM public.professores p WHERE p.id=v_owner AND p.escola_id=p_school)
  THEN RAISE EXCEPTION 'TEACHER_ASSIGNMENT_PAIR_DIVERGENT' USING ERRCODE='23514'; END IF;
END;
$$;
REVOKE ALL ON FUNCTION internal.assert_teacher_assignment_pair(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION internal.guard_teacher_assignment_pair()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_subject uuid;
BEGIN
  IF TG_OP='UPDATE' THEN
    IF TG_TABLE_NAME='turma_disciplinas' THEN
      IF (NEW.escola_id,NEW.turma_id,NEW.curso_matriz_id,NEW.professor_id)
        IS NOT DISTINCT FROM (OLD.escola_id,OLD.turma_id,OLD.curso_matriz_id,OLD.professor_id) THEN RETURN NULL; END IF;
    ELSE
      IF (NEW.escola_id,NEW.turma_id,NEW.disciplina_id,NEW.professor_id)
        IS NOT DISTINCT FROM (OLD.escola_id,OLD.turma_id,OLD.disciplina_id,OLD.professor_id) THEN RETURN NULL; END IF;
    END IF;
  END IF;
  IF TG_OP IN ('UPDATE','DELETE') THEN
    IF TG_TABLE_NAME='turma_disciplinas' THEN
      SELECT cm.disciplina_id INTO v_subject FROM public.curso_matriz cm WHERE cm.id=OLD.curso_matriz_id AND cm.escola_id=OLD.escola_id;
    ELSE v_subject:=OLD.disciplina_id; END IF;
    PERFORM internal.assert_teacher_assignment_pair(OLD.escola_id,OLD.turma_id,v_subject);
  END IF;
  IF TG_OP IN ('INSERT','UPDATE') THEN
    IF TG_TABLE_NAME='turma_disciplinas' THEN
      SELECT cm.disciplina_id INTO v_subject FROM public.curso_matriz cm WHERE cm.id=NEW.curso_matriz_id AND cm.escola_id=NEW.escola_id;
    ELSE v_subject:=NEW.disciplina_id; END IF;
    PERFORM internal.assert_teacher_assignment_pair(NEW.escola_id,NEW.turma_id,v_subject);
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION internal.guard_teacher_assignment_pair() FROM PUBLIC,anon,authenticated,service_role;
CREATE CONSTRAINT TRIGGER trg_teacher_assignment_pair_td AFTER INSERT OR UPDATE OR DELETE ON public.turma_disciplinas
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION internal.guard_teacher_assignment_pair();
CREATE CONSTRAINT TRIGGER trg_teacher_assignment_pair_tdp AFTER INSERT OR UPDATE OR DELETE ON public.turma_disciplinas_professores
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION internal.guard_teacher_assignment_pair();

-- Duration and shift mutations serialize with the existing assignment engine.
-- A deferred check sees the final set of slots after a multi-row upsert, not
-- a transient mixture of old and new slot lengths.
CREATE FUNCTION internal.lock_teacher_duration_change()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_school uuid;
BEGIN
  IF TG_TABLE_NAME='turmas' THEN
    IF (NEW.turno,NEW.tempo_lectivo_minutos) IS NOT DISTINCT FROM (OLD.turno,OLD.tempo_lectivo_minutos) THEN RETURN NEW; END IF;
  ELSIF TG_OP='UPDATE' THEN
    IF (NEW.turno_id,NEW.is_intervalo,NEW.fim-NEW.inicio)
      IS NOT DISTINCT FROM (OLD.turno_id,OLD.is_intervalo,OLD.fim-OLD.inicio) THEN RETURN NEW; END IF;
  END IF;
  IF TG_OP='DELETE' THEN v_school:=OLD.escola_id; ELSE v_school:=NEW.escola_id; END IF;
  IF TG_OP='UPDATE' AND NEW.escola_id IS DISTINCT FROM OLD.escola_id THEN
    RAISE EXCEPTION 'TEACHER_DURATION_SCHOOL_IDENTITY' USING ERRCODE='23514';
  END IF;
  IF current_setting('transaction_isolation') <> 'read committed'
    OR NOT pg_try_advisory_xact_lock(hashtextextended('klasse:teacher-assign:'||v_school::text,0))
  THEN RAISE EXCEPTION 'TEACHER_DURATION_RETRY' USING ERRCODE='40001'; END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION internal.lock_teacher_duration_change() FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION internal.assert_teacher_duration_load(p_school uuid,p_class uuid,p_shift text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r record;
BEGIN
  -- Only minute-based teachers with a changed duration input are affected.
  -- Existing period-based contracts are not silently converted.
  FOR r IN
    SELECT DISTINCT y.id year_id, pr.id professor_id, te.carga_lectiva_limite_minutos AS limite
    FROM public.turmas t
    JOIN public.anos_letivos y ON y.id=t.ano_letivo_id AND y.escola_id=t.escola_id AND y.ativo
    JOIN public.turma_disciplinas td ON td.turma_id=t.id AND td.escola_id=t.escola_id
    JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=t.escola_id
      AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id AND cm.ativo
    JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=t.escola_id
      AND cc.ano_letivo_id=y.id AND cc.status='published'
    JOIN public.professores pr ON pr.id=td.professor_id AND pr.escola_id=t.escola_id
    JOIN public.teachers te ON te.profile_id=pr.profile_id AND te.escola_id=pr.escola_id
    WHERE t.escola_id=p_school AND t.session_id=y.id AND te.carga_lectiva_limite_minutos IS NOT NULL
      AND ((p_class IS NOT NULL AND t.id=p_class) OR
           (p_class IS NULL AND t.tempo_lectivo_minutos IS NULL AND
             CASE upper(t.turno) WHEN 'M' THEN 'matinal' WHEN 'T' THEN 'tarde' WHEN 'N' THEN 'noite' END=p_shift))
    ORDER BY y.id,pr.id
  LOOP
    IF EXISTS (SELECT 1 FROM public.teacher_weekly_load_internal(p_school,r.year_id,r.professor_id,NULL,NULL) w
      WHERE w.minutos IS NULL OR w.minutos>r.limite)
    THEN RAISE EXCEPTION 'TEACHER_DURATION_LOAD_EXCEEDED_OR_UNDEFINED' USING ERRCODE='23514'; END IF;
  END LOOP;
END;
$$;
REVOKE ALL ON FUNCTION internal.assert_teacher_duration_load(uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION internal.check_teacher_duration_change()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF TG_TABLE_NAME='turmas' THEN
    IF (NEW.turno,NEW.tempo_lectivo_minutos) IS DISTINCT FROM (OLD.turno,OLD.tempo_lectivo_minutos) THEN
      PERFORM internal.assert_teacher_duration_load(NEW.escola_id,NEW.id,NULL);
    END IF;
    RETURN NULL;
  END IF;
  IF TG_OP='UPDATE' THEN
    IF (NEW.turno_id,NEW.is_intervalo,NEW.fim-NEW.inicio)
      IS NOT DISTINCT FROM (OLD.turno_id,OLD.is_intervalo,OLD.fim-OLD.inicio) THEN RETURN NULL; END IF;
  END IF;
  IF TG_OP IN ('UPDATE','DELETE') THEN
    PERFORM internal.assert_teacher_duration_load(OLD.escola_id,NULL,OLD.turno_id);
  END IF;
  IF TG_OP='INSERT' OR (TG_OP='UPDATE' AND NEW.turno_id IS DISTINCT FROM OLD.turno_id) THEN
    PERFORM internal.assert_teacher_duration_load(NEW.escola_id,NULL,NEW.turno_id);
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION internal.check_teacher_duration_change() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER trg_00_teacher_duration_slots BEFORE INSERT OR UPDATE OR DELETE ON public.horario_slots
FOR EACH ROW EXECUTE FUNCTION internal.lock_teacher_duration_change();
CREATE CONSTRAINT TRIGGER trg_teacher_duration_slots_check AFTER INSERT OR UPDATE OR DELETE ON public.horario_slots
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION internal.check_teacher_duration_change();
CREATE TRIGGER trg_00_teacher_duration_turma BEFORE UPDATE OF turno,tempo_lectivo_minutos ON public.turmas
FOR EACH ROW EXECUTE FUNCTION internal.lock_teacher_duration_change();
CREATE CONSTRAINT TRIGGER trg_teacher_duration_turma_check AFTER UPDATE OF turno,tempo_lectivo_minutos ON public.turmas
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION internal.check_teacher_duration_change();

-- Compare-and-swap for a subject or the explicitly selected titular's complete
-- set. Never delete curricular offerings, notes, lessons or official snapshots.
CREATE FUNCTION public.remove_teacher_assignment_atomic(
  p_escola_id uuid,p_turma_id uuid,p_disciplina_id uuid,p_professor_anterior_id uuid,
  p_scope text DEFAULT 'subject',p_expected_matriz_ids uuid[] DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_t public.turmas%ROWTYPE; v_td public.turma_disciplinas%ROWTYPE;
  v_tdp public.turma_disciplinas_professores%ROWTYPE;
  v_ids uuid[]; v_subjects uuid[]:='{}'; v_matrix uuid; v_subject uuid;
  v_count int; v_removed int:=0; v_has_titular boolean;
BEGIN
  IF p_escola_id IS NULL OR p_turma_id IS NULL OR p_disciplina_id IS NULL OR p_professor_anterior_id IS NULL
    OR p_scope IS NULL OR p_scope NOT IN ('subject','titular')
  THEN RAISE EXCEPTION 'TEACHER_REMOVE_INVALID' USING ERRCODE='22023'; END IF;
  PERFORM public.horario_assert_writer(p_escola_id);
  PERFORM pg_advisory_xact_lock(hashtextextended('klasse:teacher-assign:'||p_escola_id::text,0));
  PERFORM public.horario_guard_row_lock(p_escola_id);
  SELECT t.* INTO STRICT v_t FROM public.turmas t
  JOIN public.anos_letivos y ON y.id=t.ano_letivo_id AND y.escola_id=t.escola_id AND y.ativo
  WHERE t.id=p_turma_id AND t.escola_id=p_escola_id AND t.session_id=y.id AND t.status_validacao='ativo'
  FOR UPDATE OF t;
  v_has_titular:=v_t.professor_titular_id IS NOT DISTINCT FROM p_professor_anterior_id;
  IF p_scope='titular' AND NOT v_has_titular THEN RAISE EXCEPTION 'TEACHER_REMOVE_PREVIOUS_MISMATCH' USING ERRCODE='23514'; END IF;
  IF p_scope='subject' AND p_expected_matriz_ids IS NOT NULL THEN RAISE EXCEPTION 'TEACHER_REMOVE_INVALID' USING ERRCODE='22023'; END IF;
  IF p_scope='subject' AND v_has_titular AND v_t.regime_docencia='monodocencia' THEN
    RAISE EXCEPTION 'TEACHER_REMOVE_TITULAR' USING ERRCODE='23514';
  END IF;
  SELECT array_agg(td.curso_matriz_id ORDER BY td.curso_matriz_id) INTO v_ids
  FROM public.turma_disciplinas td
  JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
    AND cm.curso_id=v_t.curso_id AND cm.classe_id=v_t.classe_id AND cm.ativo
  JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=td.escola_id
    AND cc.ano_letivo_id=v_t.ano_letivo_id AND cc.status='published'
  WHERE td.escola_id=p_escola_id AND td.turma_id=p_turma_id
    AND ((p_scope='subject' AND cm.disciplina_id=p_disciplina_id)
      OR (p_scope='titular' AND td.professor_id=p_professor_anterior_id));
  IF coalesce(cardinality(v_ids),0)=0 OR (p_scope='subject' AND cardinality(v_ids)<>1)
  THEN RAISE EXCEPTION 'TEACHER_REMOVE_OFFERING_INVALID' USING ERRCODE='23514'; END IF;
  IF p_scope='titular' THEN
    IF p_expected_matriz_ids IS NULL OR array_position(p_expected_matriz_ids,NULL) IS NOT NULL
      OR cardinality(v_ids)<>cardinality(p_expected_matriz_ids)
      OR NOT (v_ids <@ p_expected_matriz_ids AND v_ids @> p_expected_matriz_ids)
      OR NOT EXISTS(SELECT 1 FROM public.curso_matriz cm WHERE cm.id=ANY(v_ids) AND cm.disciplina_id=p_disciplina_id AND cm.escola_id=p_escola_id)
    THEN RAISE EXCEPTION 'TEACHER_REMOVE_PREVIOUS_MISMATCH' USING ERRCODE='23514'; END IF;
    -- No titular is compatible with pluridocência; only this explicit scope
    -- may clear titular identity. Specialist assignments remain untouched.
    UPDATE public.turmas SET regime_docencia='pluridocencia',professor_titular_id=NULL
      WHERE id=p_turma_id AND escola_id=p_escola_id;
  ELSIF v_has_titular AND NOT EXISTS(
    SELECT 1 FROM public.turma_disciplinas td JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
    JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=td.escola_id
      AND cc.ano_letivo_id=v_t.ano_letivo_id AND cc.status='published'
    WHERE td.escola_id=p_escola_id AND td.turma_id=p_turma_id AND td.professor_id=p_professor_anterior_id
      AND cm.ativo AND cm.curso_id=v_t.curso_id AND cm.classe_id=v_t.classe_id AND NOT td.curso_matriz_id=ANY(v_ids))
  THEN RAISE EXCEPTION 'TEACHER_REMOVE_TITULAR' USING ERRCODE='23514'; END IF;

  FOREACH v_matrix IN ARRAY v_ids LOOP
    SELECT td.* INTO STRICT v_td FROM public.turma_disciplinas td
      WHERE td.escola_id=p_escola_id AND td.turma_id=p_turma_id AND td.curso_matriz_id=v_matrix FOR UPDATE;
    SELECT cm.disciplina_id INTO STRICT v_subject FROM public.curso_matriz cm WHERE cm.id=v_matrix AND cm.escola_id=p_escola_id;
    SELECT tdp.* INTO v_tdp FROM public.turma_disciplinas_professores tdp
      WHERE tdp.escola_id=p_escola_id AND tdp.turma_id=p_turma_id AND tdp.disciplina_id=v_subject FOR UPDATE;
    IF p_scope='subject' AND v_td.professor_id IS NULL AND v_tdp.id IS NULL THEN
      IF EXISTS(SELECT 1 FROM public.quadro_horarios q JOIN public.horario_versoes hv
        ON hv.id=q.versao_id AND hv.escola_id=q.escola_id AND hv.turma_id=q.turma_id AND hv.status='publicada'
        WHERE q.escola_id=p_escola_id AND q.turma_id=p_turma_id AND q.disciplina_id=v_subject AND q.professor_id IS NOT NULL)
      THEN RAISE EXCEPTION 'TEACHER_REMOVE_TIMETABLE_PENDING' USING ERRCODE='23514'; END IF;
      RETURN jsonb_build_object('ok',true,'removed',false,'count',0);
    END IF;
    IF v_td.professor_id IS DISTINCT FROM p_professor_anterior_id OR v_tdp.professor_id IS DISTINCT FROM p_professor_anterior_id
    THEN RAISE EXCEPTION 'TEACHER_REMOVE_PREVIOUS_MISMATCH' USING ERRCODE='23514'; END IF;
    IF v_tdp.horarios IS NOT NULL OR v_tdp.planejamento IS NOT NULL OR v_tdp.syllabus_id IS NOT NULL
    THEN RAISE EXCEPTION 'TEACHER_REMOVE_METADATA_PROTECTED' USING ERRCODE='23514'; END IF;
    UPDATE public.turma_disciplinas SET professor_id=NULL WHERE id=v_td.id AND escola_id=p_escola_id AND professor_id=p_professor_anterior_id;
    GET DIAGNOSTICS v_count=ROW_COUNT;
    IF v_count<>1 THEN RAISE EXCEPTION 'TEACHER_REMOVE_PREVIOUS_MISMATCH' USING ERRCODE='23514'; END IF;
    DELETE FROM public.turma_disciplinas_professores WHERE id=v_tdp.id AND escola_id=p_escola_id AND professor_id=p_professor_anterior_id;
    GET DIAGNOSTICS v_count=ROW_COUNT;
    IF v_count<>1 THEN RAISE EXCEPTION 'TEACHER_REMOVE_PREVIOUS_MISMATCH' USING ERRCODE='23514'; END IF;
    PERFORM internal.assert_teacher_assignment_pair(p_escola_id,p_turma_id,v_subject);
    v_subjects:=array_append(v_subjects,v_subject);
    v_removed:=v_removed+1;
    INSERT INTO public.audit_logs(escola_id,user_id,actor_id,portal,acao,tabela,registro_id,details,before,after)
    VALUES(p_escola_id,auth.uid(),auth.uid(),'secretaria','TEACHER_ASSIGNMENT_REMOVED','turma_disciplinas',v_td.id::text,
      jsonb_build_object('turma_id',p_turma_id,'disciplina_id',v_subject,'scope',p_scope),
      jsonb_build_object('professor_id',p_professor_anterior_id,'legacy_id',v_tdp.id),
      jsonb_build_object('professor_id',NULL));
  END LOOP;
  -- Removal is stricter than assignment: do not report success with a stale
  -- official teacher. Force the existing versioned synchronization to finish
  -- and roll the entire operation back if any target still has an owner.
  SET CONSTRAINTS internal.trg_teacher_timetable_sync_flush IMMEDIATE;
  IF EXISTS (SELECT 1 FROM public.quadro_horarios q
    JOIN public.horario_versoes hv ON hv.id=q.versao_id AND hv.escola_id=q.escola_id AND hv.turma_id=q.turma_id AND hv.status='publicada'
    WHERE q.escola_id=p_escola_id AND q.turma_id=p_turma_id AND q.disciplina_id=ANY(v_subjects) AND q.professor_id IS NOT NULL)
  THEN RAISE EXCEPTION 'TEACHER_REMOVE_TIMETABLE_PENDING' USING ERRCODE='23514'; END IF;
  SET CONSTRAINTS internal.trg_teacher_timetable_sync_flush DEFERRED;
  RETURN jsonb_build_object('ok',true,'removed',true,'count',v_removed);
EXCEPTION WHEN NO_DATA_FOUND OR TOO_MANY_ROWS THEN
  RAISE EXCEPTION 'TEACHER_REMOVE_OFFERING_INVALID' USING ERRCODE='23514';
END;
$$;
REVOKE ALL ON FUNCTION public.remove_teacher_assignment_atomic(uuid,uuid,uuid,uuid,text,uuid[]) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.remove_teacher_assignment_atomic(uuid,uuid,uuid,uuid,text,uuid[]) TO authenticated,service_role;
COMMIT;
