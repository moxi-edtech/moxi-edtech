-- CANDIDATE: install only after 20271204031100 and 20271204034000,
-- after the versioned timetable consumer is live and PG17/full-schema gates pass.
-- No production data correction in this DDL. Queue is transaction-local in
-- lifetime, not a second source of assignments; rows are drained before commit.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $prerequisites$
BEGIN
  IF to_regprocedure('public.horario_assert_writer(uuid)') IS NULL
     OR to_regprocedure('public.horario_guard_row_lock(uuid)') IS NULL
     OR to_regprocedure('public.teacher_weekly_load_internal(uuid,uuid,uuid,uuid,uuid)') IS NULL
     OR NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.horario_versoes'::regclass
         AND tgname='trg_horario_publication_guard' AND tgenabled='O')
     OR NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.horario_versoes'::regclass
         AND tgname='trg_00_horario_version_write_guard' AND tgenabled='O')
     OR NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.quadro_horarios'::regclass
         AND tgname='trg_validate_quadro_published_conflicts' AND tgenabled='O')
  THEN RAISE EXCEPTION 'HORARIO_SYNC_CUTOVER_REQUIRED'; END IF;
END $prerequisites$;

CREATE SCHEMA IF NOT EXISTS internal;
CREATE TABLE internal.teacher_timetable_sync_queue (
  transaction_id bigint NOT NULL,
  escola_id uuid NOT NULL,
  turma_id uuid NOT NULL,
  disciplina_id uuid NOT NULL,
  old_canonical uuid,
  old_legacy uuid,
  old_canonical_count integer NOT NULL,
  old_legacy_count integer NOT NULL,
  PRIMARY KEY(transaction_id,escola_id,turma_id,disciplina_id)
);
ALTER TABLE internal.teacher_timetable_sync_queue ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE internal.teacher_timetable_sync_queue FROM PUBLIC,anon,authenticated,service_role;

-- Exact active class + published subject. NULL ownership is valid; ambiguity
-- is a separate state and is never coerced to an owner.
CREATE FUNCTION internal.teacher_timetable_owners(p_escola uuid,p_turma uuid,p_disciplina uuid)
RETURNS TABLE(canonical_count integer,canonical_owner uuid,legacy_count integer,legacy_owner uuid)
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT a.n,a.ids[1],b.n,b.ids[1]
 FROM (
   SELECT count(*)::integer n,array_agg(td.professor_id) ids
   FROM public.turma_disciplinas td
   JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id AND t.session_id=t.ano_letivo_id
   JOIN public.anos_letivos y ON y.id=t.ano_letivo_id AND y.escola_id=t.escola_id AND y.ativo
   JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
     AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id AND cm.ativo
   JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=td.escola_id
     AND cc.ano_letivo_id=y.id AND cc.status='published'
   WHERE td.escola_id=p_escola AND td.turma_id=p_turma AND cm.disciplina_id=p_disciplina
     AND coalesce(td.entra_no_horario,cm.entra_no_horario,true)
 ) a CROSS JOIN (
   SELECT count(*)::integer n,array_agg(l.professor_id) ids
   FROM public.turma_disciplinas_professores l
   WHERE l.escola_id=p_escola AND l.turma_id=p_turma AND l.disciplina_id=p_disciplina
 ) b
$$;
REVOKE ALL ON FUNCTION internal.teacher_timetable_owners(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Capture BEFORE the first ownership write, while both representations still
-- describe the old assignment. One journal entry per pair and transaction.
-- Try-locks must precede the existing row-level workload guard's blocking lock.
-- A competing publication/assignment retries, rather than deadlocking after a
-- tuple lock was taken. Existing RPCs already hold the assignment lock.
CREATE FUNCTION internal.capture_teacher_timetable_sync()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  v_escola uuid; v_turma uuid; v_matriz uuid; v_subject uuid;
  v_old uuid; v_new uuid; v_year uuid; v_initial record;
BEGIN
  IF TG_OP='DELETE' THEN
    v_escola:=OLD.escola_id; v_turma:=OLD.turma_id; v_old:=OLD.professor_id;
    IF TG_TABLE_NAME='turma_disciplinas' THEN v_matriz:=OLD.curso_matriz_id; ELSE v_subject:=OLD.disciplina_id; END IF;
  ELSE
    v_escola:=NEW.escola_id; v_turma:=NEW.turma_id; v_new:=NEW.professor_id;
    IF TG_OP='UPDATE' THEN
      v_old:=OLD.professor_id;
      IF (NEW.escola_id,NEW.turma_id) IS DISTINCT FROM (OLD.escola_id,OLD.turma_id)
         AND (v_old IS NOT NULL OR v_new IS NOT NULL)
      THEN RAISE EXCEPTION 'HORARIO_DOCENTE_IDENTIDADE' USING ERRCODE='23514'; END IF;
      IF TG_TABLE_NAME='turma_disciplinas' THEN
        IF NEW.curso_matriz_id IS DISTINCT FROM OLD.curso_matriz_id AND (v_old IS NOT NULL OR v_new IS NOT NULL) THEN
          -- Curriculum publication can rebind an identical subject in place.
          -- This is not a teacher change: preserve the timetable and all IDs.
          -- Lock the same resources as assignment/publication before accepting.
          PERFORM public.horario_assert_writer(NEW.escola_id);
          IF current_setting('transaction_isolation')<>'read committed'
             OR NOT pg_try_advisory_xact_lock(hashtextextended('klasse:teacher-assign:'||NEW.escola_id::text,0))
          THEN RAISE EXCEPTION 'HORARIO_RETRY: recarregue e tente novamente' USING ERRCODE='40001'; END IF;
          PERFORM public.horario_guard_row_lock(NEW.escola_id);
          IF (to_jsonb(NEW)-'curso_matriz_id') IS DISTINCT FROM (to_jsonb(OLD)-'curso_matriz_id')
             OR NOT EXISTS(
               SELECT 1 FROM public.curso_matriz om
               JOIN public.curso_curriculos oc ON oc.id=om.curso_curriculo_id AND oc.escola_id=om.escola_id AND oc.status='archived'
               JOIN public.curso_matriz nm ON nm.id=NEW.curso_matriz_id AND nm.escola_id=om.escola_id AND nm.ativo
               JOIN public.curso_curriculos nc ON nc.id=nm.curso_curriculo_id AND nc.escola_id=nm.escola_id AND nc.status='published'
                 AND nc.ano_letivo_id=oc.ano_letivo_id AND nc.curso_id=oc.curso_id AND nc.classe_id IS NOT DISTINCT FROM oc.classe_id
               JOIN public.turmas t ON t.id=NEW.turma_id AND t.escola_id=NEW.escola_id AND t.curso_id=nm.curso_id
                 AND t.classe_id=nm.classe_id AND t.ano_letivo_id=nc.ano_letivo_id AND t.session_id=nc.ano_letivo_id
               JOIN public.anos_letivos y ON y.id=t.ano_letivo_id AND y.escola_id=t.escola_id AND y.ativo
               WHERE om.id=OLD.curso_matriz_id AND om.escola_id=NEW.escola_id
                 AND om.disciplina_id=nm.disciplina_id AND om.curso_id=nm.curso_id AND om.classe_id=nm.classe_id
                 AND (to_jsonb(om)-ARRAY['id','curso_curriculo_id','created_at','ordem'])=(to_jsonb(nm)-ARRAY['id','curso_curriculo_id','created_at','ordem'])
                 AND NOT EXISTS(SELECT 1 FROM public.turma_disciplinas td WHERE td.escola_id=NEW.escola_id AND td.turma_id=NEW.turma_id AND td.curso_matriz_id=nm.id AND td.id<>OLD.id)
                 AND NOT EXISTS(
                   SELECT 1 FROM public.curso_matriz alt
                   JOIN public.curso_curriculos ac ON ac.id=alt.curso_curriculo_id AND ac.escola_id=alt.escola_id
                     AND ac.ano_letivo_id=nc.ano_letivo_id AND ac.status='published'
                   WHERE alt.escola_id=nm.escola_id AND alt.curso_id=nm.curso_id AND alt.classe_id=nm.classe_id
                     AND alt.disciplina_id=nm.disciplina_id AND alt.ativo AND alt.id<>nm.id
                 )
               FOR SHARE OF om,oc,nm,nc,t,y
             )
          THEN RAISE EXCEPTION 'HORARIO_DOCENTE_IDENTIDADE' USING ERRCODE='23514'; END IF;
          RETURN NEW;
        END IF;
      ELSE
        IF NEW.disciplina_id IS DISTINCT FROM OLD.disciplina_id AND (v_old IS NOT NULL OR v_new IS NOT NULL)
        THEN RAISE EXCEPTION 'HORARIO_DOCENTE_IDENTIDADE' USING ERRCODE='23514'; END IF;
      END IF;
    END IF;
    IF TG_TABLE_NAME='turma_disciplinas' THEN v_matriz:=NEW.curso_matriz_id; ELSE v_subject:=NEW.disciplina_id; END IF;
  END IF;
  IF v_old IS NULL AND v_new IS NULL THEN
    IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
  END IF;
  -- Historical and unpublished curriculum data are never rewritten by sync.
  SELECT t.ano_letivo_id INTO v_year FROM public.turmas t
    JOIN public.anos_letivos y ON y.id=t.ano_letivo_id AND y.escola_id=t.escola_id AND y.ativo
    WHERE t.id=v_turma AND t.escola_id=v_escola AND t.session_id=y.id AND t.status_validacao='ativo';
  IF NOT FOUND THEN IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW; END IF;
  IF v_matriz IS NOT NULL THEN
    SELECT cm.disciplina_id INTO v_subject FROM public.curso_matriz cm
    JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id AND cc.ano_letivo_id=v_year AND cc.status='published'
    JOIN public.turmas t ON t.id=v_turma AND t.escola_id=cm.escola_id AND t.curso_id=cm.curso_id AND t.classe_id=cm.classe_id
    WHERE cm.id=v_matriz AND cm.escola_id=v_escola AND cm.ativo;
  END IF;
  IF v_subject IS NULL THEN IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW; END IF;
  -- DB operators doing offline maintenance must use the explicit service
  -- execution context if they intend this application workflow.
  PERFORM public.horario_assert_writer(v_escola);
  IF current_setting('transaction_isolation')<>'read committed'
     OR NOT pg_try_advisory_xact_lock(hashtextextended('klasse:teacher-assign:'||v_escola::text,0))
  THEN RAISE EXCEPTION 'HORARIO_RETRY: recarregue e tente novamente' USING ERRCODE='40001'; END IF;
  PERFORM public.horario_guard_row_lock(v_escola);
  -- If there is no published period yet, the publication guard will derive
  -- the confirmed owner when the first timetable is published.
  IF EXISTS(SELECT 1 FROM public.quadro_horarios q
      JOIN public.horario_versoes hv ON hv.id=q.versao_id AND hv.escola_id=q.escola_id AND hv.turma_id=q.turma_id AND hv.status='publicada'
      WHERE q.escola_id=v_escola AND q.turma_id=v_turma AND q.disciplina_id=v_subject
        AND (q.professor_id IS DISTINCT FROM v_new OR v_old IS DISTINCT FROM v_new)) THEN
    SELECT * INTO v_initial FROM internal.teacher_timetable_owners(v_escola,v_turma,v_subject);
    INSERT INTO internal.teacher_timetable_sync_queue(transaction_id,escola_id,turma_id,disciplina_id,old_canonical,old_legacy,old_canonical_count,old_legacy_count)
    VALUES(txid_current(),v_escola,v_turma,v_subject,v_initial.canonical_owner,v_initial.legacy_owner,v_initial.canonical_count,v_initial.legacy_count)
    ON CONFLICT (transaction_id,escola_id,turma_id,disciplina_id) DO NOTHING;
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION internal.capture_teacher_timetable_sync() FROM PUBLIC,anon,authenticated,service_role;

-- Every publication (including a draft opened before a teacher swap) reads the
-- live owner under the same per-school locks. Unassigned subjects may still
-- publish. An explicit third/stale teacher is not silently replaced.
CREATE FUNCTION internal.guard_teacher_timetable_publication()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_year uuid; v_owner record; v_load record; v_teacher record;
  v_periods integer; v_minutes bigint; v_invalid integer; v_subject uuid;
BEGIN
  IF NEW.status<>'publicada' THEN RETURN NEW; END IF;
  IF TG_OP='UPDATE' AND OLD.status='publicada' THEN RETURN NEW; END IF;
  PERFORM public.horario_assert_writer(NEW.escola_id);
  PERFORM public.horario_guard_row_lock(NEW.escola_id);
  IF NOT pg_try_advisory_xact_lock(hashtextextended('klasse:teacher-assign:'||NEW.escola_id::text,0))
  THEN RAISE EXCEPTION 'HORARIO_RETRY: recarregue e tente novamente' USING ERRCODE='40001'; END IF;
  SELECT t.ano_letivo_id INTO v_year FROM public.turmas t JOIN public.anos_letivos y
   ON y.id=t.ano_letivo_id AND y.escola_id=t.escola_id AND y.ativo
   WHERE t.id=NEW.turma_id AND t.escola_id=NEW.escola_id AND t.session_id=y.id AND t.status_validacao='ativo';
  IF NOT FOUND THEN RAISE EXCEPTION 'HORARIO_INVALID_YEAR_OR_SHIFT' USING ERRCODE='23514'; END IF;
  FOR v_subject IN SELECT DISTINCT q.disciplina_id FROM public.quadro_horarios q
    WHERE q.escola_id=NEW.escola_id AND q.turma_id=NEW.turma_id AND q.versao_id=NEW.id ORDER BY q.disciplina_id
  LOOP
    SELECT * INTO v_owner FROM internal.teacher_timetable_owners(NEW.escola_id,NEW.turma_id,v_subject);
    IF v_owner.canonical_count<>1 OR v_owner.legacy_count>1 OR v_owner.canonical_owner IS DISTINCT FROM v_owner.legacy_owner
    THEN RAISE EXCEPTION 'HORARIO_DOCENTE_VINCULO_DIVERGENTE' USING ERRCODE='23514'; END IF;
    IF v_owner.canonical_owner IS NULL THEN CONTINUE; END IF;
    IF EXISTS(SELECT 1 FROM public.quadro_horarios q WHERE q.escola_id=NEW.escola_id AND q.turma_id=NEW.turma_id
      AND q.versao_id=NEW.id AND q.disciplina_id=v_subject AND q.professor_id IS NOT NULL AND q.professor_id<>v_owner.canonical_owner)
    THEN RAISE EXCEPTION 'HORARIO_DOCENTE_DIVERGENTE' USING ERRCODE='23514'; END IF;
    UPDATE public.quadro_horarios q SET professor_id=v_owner.canonical_owner
    WHERE q.escola_id=NEW.escola_id AND q.turma_id=NEW.turma_id AND q.versao_id=NEW.id AND q.disciplina_id=v_subject AND q.professor_id IS NULL;
  END LOOP;
  -- Existing academic load engine remains authoritative. Also bound the
  -- actual projected published periods/minutes, since a grid may contain more
  -- periods than its curricular reference. Never sum academic+scheduled load.
  FOR v_teacher IN SELECT DISTINCT q.professor_id FROM public.quadro_horarios q
    WHERE q.escola_id=NEW.escola_id AND q.turma_id=NEW.turma_id AND q.versao_id=NEW.id AND q.professor_id IS NOT NULL
    ORDER BY q.professor_id
  LOOP
    SELECT te.carga_horaria_maxima,te.carga_lectiva_limite_minutos INTO v_load
    FROM public.professores p JOIN public.teachers te ON te.escola_id=p.escola_id AND te.profile_id=p.profile_id
    WHERE p.escola_id=NEW.escola_id AND p.id=v_teacher.professor_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'HORARIO_DOCENTE_SEM_CARGA' USING ERRCODE='23514'; END IF;
    SELECT w.tempos,w.minutos INTO v_periods,v_minutes FROM public.teacher_weekly_load_internal(NEW.escola_id,v_year,v_teacher.professor_id) w;
    IF v_load.carga_lectiva_limite_minutos IS NOT NULL AND v_minutes IS NULL
    THEN RAISE EXCEPTION 'HORARIO_DOCENTE_CARGA_INDEFINIDA' USING ERRCODE='23514'; END IF;
    IF public.teacher_workload_exceeds(NEW.escola_id,NEW.turma_id,v_periods,v_minutes,0,v_load.carga_horaria_maxima,v_load.carga_lectiva_limite_minutos)
    THEN RAISE EXCEPTION 'HORARIO_DOCENTE_CARGA_EXCEDIDA' USING ERRCODE='23514'; END IF;
    SELECT count(*)::integer,ceil(coalesce(sum(extract(epoch FROM (s.fim-s.inicio))/60),0))::bigint,
      count(*) FILTER(WHERE s.id IS NULL OR s.inicio IS NULL OR s.fim IS NULL OR s.inicio>=s.fim OR coalesce(s.is_intervalo,false))::integer
    INTO v_periods,v_minutes,v_invalid
    FROM public.quadro_horarios q JOIN public.horario_versoes hv ON hv.id=q.versao_id AND hv.escola_id=q.escola_id AND hv.turma_id=q.turma_id
    JOIN public.turmas t ON t.id=q.turma_id AND t.escola_id=q.escola_id AND t.ano_letivo_id=v_year AND t.session_id=v_year
    LEFT JOIN public.horario_slots s ON s.id=q.slot_id AND s.escola_id=q.escola_id
    WHERE q.escola_id=NEW.escola_id AND q.professor_id=v_teacher.professor_id
      AND (q.versao_id=NEW.id OR (hv.status='publicada' AND q.turma_id<>NEW.turma_id));
    IF v_invalid<>0 THEN RAISE EXCEPTION 'HORARIO_DOCENTE_CARGA_INDEFINIDA' USING ERRCODE='23514'; END IF;
    IF public.teacher_workload_exceeds(NEW.escola_id,NEW.turma_id,v_periods,v_minutes,0,v_load.carga_horaria_maxima,v_load.carga_lectiva_limite_minutos)
    THEN RAISE EXCEPTION 'HORARIO_DOCENTE_CARGA_EXCEDIDA' USING ERRCODE='23514'; END IF;
  END LOOP;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION internal.guard_teacher_timetable_publication() FROM PUBLIC,anon,authenticated,service_role;

-- Flush after the assignment RPC/transaction has written both links. Gather
-- every changed subject of the class before publishing one new snapshot.
-- A known scheduling conflict rolls back only the snapshot savepoint and
-- records a durable pending reason; an unexpected DB failure aborts the whole
-- assignment. No asynchronous job, no user impersonation, no second commit.
CREATE FUNCTION internal.flush_teacher_timetable_sync()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_version uuid; v_new uuid; v_items jsonb; v_result jsonb; v_changed integer;
  v_queued record; v_final record; v_reason text; v_subjects jsonb:='[]'::jsonb;
  v_map jsonb:='{}'::jsonb; v_previous uuid; v_rows integer;
BEGIN
  IF NOT EXISTS(SELECT 1 FROM internal.teacher_timetable_sync_queue x
      WHERE x.transaction_id=NEW.transaction_id AND x.escola_id=NEW.escola_id AND x.turma_id=NEW.turma_id) THEN RETURN NULL; END IF;
  IF NEW.transaction_id<>txid_current() THEN RAISE EXCEPTION 'HORARIO_SYNC_TX_MISMATCH'; END IF;
  PERFORM public.horario_assert_writer(NEW.escola_id);
  PERFORM public.horario_guard_row_lock(NEW.escola_id);
  SELECT hv.id INTO v_version FROM public.horario_versoes hv
    JOIN public.turmas t ON t.id=hv.turma_id AND t.escola_id=hv.escola_id AND t.session_id=t.ano_letivo_id
    JOIN public.anos_letivos y ON y.id=t.ano_letivo_id AND y.escola_id=t.escola_id AND y.ativo
    WHERE hv.escola_id=NEW.escola_id AND hv.turma_id=NEW.turma_id AND hv.status='publicada' AND t.status_validacao='ativo' FOR UPDATE OF hv;
  IF v_version IS NOT NULL THEN
    FOR v_queued IN SELECT * FROM internal.teacher_timetable_sync_queue x
      WHERE x.transaction_id=NEW.transaction_id AND x.escola_id=NEW.escola_id AND x.turma_id=NEW.turma_id ORDER BY x.disciplina_id
    LOOP
      SELECT * INTO v_final FROM internal.teacher_timetable_owners(NEW.escola_id,NEW.turma_id,v_queued.disciplina_id);
      v_subjects:=v_subjects||jsonb_build_array(v_queued.disciplina_id);
      IF v_final.canonical_count<>1 OR v_final.legacy_count>1 OR v_final.canonical_owner IS DISTINCT FROM v_final.legacy_owner
      THEN v_reason:='HORARIO_DOCENTE_VINCULO_DIVERGENTE'; EXIT; END IF;
      -- Do not replace a third scheduled teacher. Only a previously
      -- concordant owner (or legacy-only/canonical-only same owner) is trusted.
      v_previous:=NULL;
      IF v_queued.old_canonical_count<=1 AND v_queued.old_legacy_count<=1
        AND (v_queued.old_canonical IS NULL OR v_queued.old_legacy IS NULL OR v_queued.old_canonical=v_queued.old_legacy)
      THEN v_previous:=coalesce(v_queued.old_canonical,v_queued.old_legacy); END IF;
      IF EXISTS(SELECT 1 FROM public.quadro_horarios q WHERE q.escola_id=NEW.escola_id AND q.turma_id=NEW.turma_id
        AND q.versao_id=v_version AND q.disciplina_id=v_queued.disciplina_id AND q.professor_id IS NOT NULL
        AND q.professor_id IS DISTINCT FROM v_final.canonical_owner AND q.professor_id IS DISTINCT FROM v_previous)
      THEN v_reason:='HORARIO_DOCENTE_DIVERGENTE'; EXIT; END IF;
      v_map:=v_map||jsonb_build_object(v_queued.disciplina_id::text,v_final.canonical_owner);
    END LOOP;
    IF v_reason IS NULL THEN
      SELECT count(*)::integer,count(*) FILTER(WHERE v_map ? q.disciplina_id::text AND q.professor_id IS DISTINCT FROM (v_map->>q.disciplina_id::text)::uuid)::integer,
        jsonb_agg(jsonb_build_object('slot_id',q.slot_id,'disciplina_id',q.disciplina_id,'sala_id',q.sala_id,
          'professor_id',CASE WHEN v_map ? q.disciplina_id::text THEN (v_map->>q.disciplina_id::text)::uuid ELSE q.professor_id END) ORDER BY q.slot_id)
      INTO v_rows,v_changed,v_items
      FROM public.quadro_horarios q WHERE q.escola_id=NEW.escola_id AND q.turma_id=NEW.turma_id AND q.versao_id=v_version;
      IF v_changed>0 THEN
        BEGIN
          v_new:=public.ensure_horario_versao(NEW.escola_id,NEW.turma_id,NULL,'draft');
          v_result:=public.upsert_quadro_horarios_versao_atomic(NEW.escola_id,NEW.turma_id,v_new,v_items,true);
          IF (v_result->>'published_id')::uuid IS DISTINCT FROM v_new OR (v_result->>'inserted')::integer IS DISTINCT FROM v_rows
          THEN RAISE EXCEPTION 'HORARIO_SYNC_PUBLICATION_INCOMPLETE'; END IF;
        EXCEPTION WHEN check_violation THEN
          -- Only known policy failures are pending. Unexpected constraint
          -- failures must surface; never hide a broken DB behind a warning.
          IF SQLERRM ~ '^HORARIO_(CONFLICT|INVALID_YEAR_OR_SHIFT|INVALID_CURRICULUM_OR_SLOT|DOCENTE_DIVERGENTE|DOCENTE_VINCULO_DIVERGENTE|DOCENTE_CARGA_EXCEDIDA|DOCENTE_CARGA_INDEFINIDA|DOCENTE_SEM_CARGA)(:|$)'
          THEN v_reason:=split_part(SQLERRM,':',1); v_new:=NULL; ELSE RAISE; END IF;
        END;
      END IF;
    END IF;
    IF v_reason IS NOT NULL OR v_new IS NOT NULL THEN
      INSERT INTO public.audit_logs(escola_id,user_id,actor_id,portal,acao,tabela,registro_id,details,before,after)
      VALUES(NEW.escola_id,auth.uid(),auth.uid(),'secretaria',
        CASE WHEN v_reason IS NULL THEN 'HORARIO_DOCENTE_SYNC' ELSE 'HORARIO_DOCENTE_SYNC_PENDING' END,
        'quadro_horarios',NEW.turma_id::text,
        jsonb_build_object('ano_lectivo_activo',true,'disciplinas',v_subjects,'reason',v_reason,'source_version',v_version,'new_version',v_new,'changed_slots',CASE WHEN v_reason IS NULL THEN v_changed ELSE 0 END),
        jsonb_build_object('version',v_version),jsonb_build_object('version',coalesce(v_new,v_version),'status',CASE WHEN v_reason IS NULL THEN 'synchronised' ELSE 'pending' END));
    END IF;
  END IF;
  DELETE FROM internal.teacher_timetable_sync_queue x
  WHERE x.transaction_id=NEW.transaction_id AND x.escola_id=NEW.escola_id AND x.turma_id=NEW.turma_id;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION internal.flush_teacher_timetable_sync() FROM PUBLIC,anon,authenticated,service_role;

CREATE CONSTRAINT TRIGGER trg_teacher_timetable_sync_flush
AFTER INSERT ON internal.teacher_timetable_sync_queue DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION internal.flush_teacher_timetable_sync();
CREATE TRIGGER trg_00_teacher_timetable_td BEFORE INSERT OR UPDATE OF professor_id,escola_id,turma_id,curso_matriz_id OR DELETE
ON public.turma_disciplinas FOR EACH ROW EXECUTE FUNCTION internal.capture_teacher_timetable_sync();
CREATE TRIGGER trg_00_teacher_timetable_tdp BEFORE INSERT OR UPDATE OF professor_id,escola_id,turma_id,disciplina_id OR DELETE
ON public.turma_disciplinas_professores FOR EACH ROW EXECUTE FUNCTION internal.capture_teacher_timetable_sync();
-- Trigger name sorts after version write guard and before publication conflict guard.
CREATE TRIGGER trg_01_teacher_timetable_publication BEFORE INSERT OR UPDATE OF status ON public.horario_versoes
FOR EACH ROW EXECUTE FUNCTION internal.guard_teacher_timetable_publication();
COMMIT;
