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

-- Removal is compare-and-swap, never deletes the curricular offering itself.
-- Keep the existing timetable engine; it handles versioned publication at commit.
CREATE FUNCTION public.remove_teacher_assignment_atomic(p_escola_id uuid,p_turma_id uuid,p_disciplina_id uuid,p_professor_anterior_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_td public.turma_disciplinas%ROWTYPE; v_tdp public.turma_disciplinas_professores%ROWTYPE;
  v_t public.turmas%ROWTYPE; v_count int;
BEGIN
  IF p_escola_id IS NULL OR p_turma_id IS NULL OR p_disciplina_id IS NULL OR p_professor_anterior_id IS NULL
  THEN RAISE EXCEPTION 'TEACHER_REMOVE_INVALID' USING ERRCODE='22023'; END IF;
  PERFORM public.horario_assert_writer(p_escola_id);
  PERFORM pg_advisory_xact_lock(hashtextextended('klasse:teacher-assign:'||p_escola_id::text,0));
  SELECT t.* INTO STRICT v_t FROM public.turmas t
  JOIN public.anos_letivos y ON y.id=t.ano_letivo_id AND y.escola_id=t.escola_id AND y.ativo
  WHERE t.id=p_turma_id AND t.escola_id=p_escola_id AND t.session_id=y.id AND t.status_validacao='ativo'
  FOR UPDATE OF t;
  SELECT td.* INTO STRICT v_td FROM public.turma_disciplinas td
  JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
    AND cm.curso_id=v_t.curso_id AND cm.classe_id=v_t.classe_id AND cm.ativo
  JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=td.escola_id
    AND cc.ano_letivo_id=v_t.ano_letivo_id AND cc.status='published'
  WHERE td.escola_id=p_escola_id AND td.turma_id=p_turma_id AND cm.disciplina_id=p_disciplina_id
  FOR UPDATE OF td;
  SELECT tdp.* INTO v_tdp FROM public.turma_disciplinas_professores tdp
  WHERE tdp.escola_id=p_escola_id AND tdp.turma_id=p_turma_id AND tdp.disciplina_id=p_disciplina_id
  FOR UPDATE;
  IF v_td.professor_id IS NULL AND v_tdp.id IS NULL THEN RETURN jsonb_build_object('ok',true,'removed',false); END IF;
  IF v_td.professor_id IS DISTINCT FROM p_professor_anterior_id OR v_tdp.professor_id IS DISTINCT FROM p_professor_anterior_id
  THEN RAISE EXCEPTION 'TEACHER_REMOVE_PREVIOUS_MISMATCH' USING ERRCODE='23514'; END IF;
  -- Do not implicitly change the titular or erase legacy planning metadata.
  IF v_t.professor_titular_id=p_professor_anterior_id
  THEN RAISE EXCEPTION 'TEACHER_REMOVE_TITULAR' USING ERRCODE='23514'; END IF;
  IF v_tdp.horarios IS NOT NULL OR v_tdp.planejamento IS NOT NULL OR v_tdp.syllabus_id IS NOT NULL
  THEN RAISE EXCEPTION 'TEACHER_REMOVE_METADATA_PROTECTED' USING ERRCODE='23514'; END IF;
  UPDATE public.turma_disciplinas SET professor_id=NULL WHERE id=v_td.id AND escola_id=p_escola_id AND professor_id=p_professor_anterior_id;
  GET DIAGNOSTICS v_count=ROW_COUNT;
  IF v_count<>1 THEN RAISE EXCEPTION 'TEACHER_REMOVE_PREVIOUS_MISMATCH' USING ERRCODE='23514'; END IF;
  DELETE FROM public.turma_disciplinas_professores WHERE id=v_tdp.id AND escola_id=p_escola_id AND professor_id=p_professor_anterior_id;
  GET DIAGNOSTICS v_count=ROW_COUNT;
  IF v_count<>1 THEN RAISE EXCEPTION 'TEACHER_REMOVE_PREVIOUS_MISMATCH' USING ERRCODE='23514'; END IF;
  PERFORM internal.assert_teacher_assignment_pair(p_escola_id,p_turma_id,p_disciplina_id);
  INSERT INTO public.audit_logs(escola_id,user_id,actor_id,portal,acao,tabela,registro_id,details,before,after)
  VALUES(p_escola_id,auth.uid(),auth.uid(),'secretaria','TEACHER_ASSIGNMENT_REMOVED','turma_disciplinas',v_td.id::text,
    jsonb_build_object('turma_id',p_turma_id,'disciplina_id',p_disciplina_id),
    jsonb_build_object('professor_id',p_professor_anterior_id,'legacy_id',v_tdp.id),
    jsonb_build_object('professor_id',NULL));
  RETURN jsonb_build_object('ok',true,'removed',true);
EXCEPTION WHEN NO_DATA_FOUND OR TOO_MANY_ROWS THEN
  RAISE EXCEPTION 'TEACHER_REMOVE_OFFERING_INVALID' USING ERRCODE='23514';
END;
$$;
REVOKE ALL ON FUNCTION public.remove_teacher_assignment_atomic(uuid,uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.remove_teacher_assignment_atomic(uuid,uuid,uuid,uuid) TO authenticated,service_role;
COMMIT;
