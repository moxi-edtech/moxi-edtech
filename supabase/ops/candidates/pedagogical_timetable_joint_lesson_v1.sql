-- One optional peer class on an existing timetable lesson. Forward-only candidate.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $guard$ BEGIN
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='public.trg_horario_publication_guard()'::regprocedure) IS DISTINCT FROM '3733807964e49dd845aec0c80c92ef36' THEN RAISE EXCEPTION 'Joint lesson predecessor drift: trg_horario_publication_guard()'; END IF;
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='public.upsert_quadro_horarios_versao_atomic(uuid,uuid,uuid,jsonb,boolean)'::regprocedure) IS DISTINCT FROM 'd55abc98dd07a58e266a6b180025baa7' THEN RAISE EXCEPTION 'Joint lesson predecessor drift: upsert_quadro_horarios_versao_atomic(uuid,uuid,uuid,jsonb,boolean)'; END IF;
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='klasse_private.pedagogical_timetable_snapshot(uuid,uuid)'::regprocedure) IS DISTINCT FROM '5f7bc9e80773f1778a395309821a08e7' THEN RAISE EXCEPTION 'Joint lesson predecessor drift: klasse_private.pedagogical_timetable_snapshot(uuid,uuid)'; END IF;
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='internal.guard_teacher_timetable_publication()'::regprocedure) IS DISTINCT FROM '4df098bc3c4df19a9f655fb68fb30f13' THEN RAISE EXCEPTION 'Joint lesson predecessor drift: internal.guard_teacher_timetable_publication()'; END IF;
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='public.publish_horario_versao(uuid,uuid,uuid)'::regprocedure) IS DISTINCT FROM '47ddbfad05a0b3395b2008cd0073c518' THEN RAISE EXCEPTION 'Joint lesson predecessor drift: publish_horario_versao(uuid,uuid,uuid)'; END IF;
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='internal.flush_teacher_timetable_sync()'::regprocedure) IS DISTINCT FROM '980ffa62128dec4dd3f8bc78b6a9e38e' THEN RAISE EXCEPTION 'Joint lesson predecessor drift: internal.flush_teacher_timetable_sync()'; END IF;
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='public.pedagogical_timetable_editor_v1(uuid,uuid,uuid)'::regprocedure) IS DISTINCT FROM '26845a98f46f99b89945534916a7c3bc' THEN RAISE EXCEPTION 'Joint lesson predecessor drift: pedagogical_timetable_editor_v1(uuid,uuid,uuid)'; END IF;
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='public.teacher_weekly_load_internal(uuid,uuid,uuid,uuid,uuid)'::regprocedure) IS DISTINCT FROM '967c46731067551c0e2812d49eb1a380' THEN RAISE EXCEPTION 'Joint lesson predecessor drift: teacher_weekly_load_internal(uuid,uuid,uuid,uuid,uuid)'; END IF;
END $guard$;
ALTER TABLE public.quadro_horarios ADD COLUMN aula_conjunta_turma_id uuid;
ALTER TABLE public.quadro_horarios ADD CONSTRAINT quadro_horarios_joint_other_class CHECK (aula_conjunta_turma_id IS NULL OR aula_conjunta_turma_id<>turma_id);
COMMENT ON COLUMN public.quadro_horarios.aula_conjunta_turma_id IS 'Explicit peer class for an identical joint lesson; a snapshot, not a second teacher assignment.';
CREATE OR REPLACE FUNCTION public.trg_horario_publication_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_year uuid;
  v_turno text;
  v_classe uuid;
  v_curso uuid;
BEGIN
  IF NEW.status <> 'publicada' THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD.status = 'publicada' THEN RETURN NEW; END IF;
  END IF;
  PERFORM public.horario_guard_row_lock(NEW.escola_id);
  SELECT t.ano_letivo_id, CASE upper(t.turno) WHEN 'M' THEN 'matinal' WHEN 'T' THEN 'tarde' WHEN 'N' THEN 'noite' END,
         t.classe_id, t.curso_id
    INTO v_year, v_turno, v_classe, v_curso
    FROM public.turmas t JOIN public.anos_letivos a ON a.id=t.ano_letivo_id AND a.escola_id=t.escola_id
   WHERE t.id=NEW.turma_id AND t.escola_id=NEW.escola_id AND a.ativo
     AND t.status_validacao='ativo';
  IF v_year IS NULL OR v_turno IS NULL THEN
    RAISE EXCEPTION 'HORARIO_INVALID_YEAR_OR_SHIFT' USING ERRCODE='23514';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.quadro_horarios q WHERE q.versao_id=NEW.id AND q.escola_id=NEW.escola_id AND q.turma_id=NEW.turma_id) THEN
    RAISE EXCEPTION 'HORARIO_EMPTY' USING ERRCODE='23514';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.quadro_horarios q
    LEFT JOIN public.horario_slots s ON s.id=q.slot_id AND s.escola_id=q.escola_id
    WHERE q.versao_id=NEW.id AND q.escola_id=NEW.escola_id AND q.turma_id=NEW.turma_id
      AND (s.id IS NULL OR s.turno_id IS DISTINCT FROM v_turno OR COALESCE(s.is_intervalo,false)
       OR NOT EXISTS (
         SELECT 1 FROM public.turma_disciplinas td
         JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
         JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id
         WHERE td.escola_id=q.escola_id AND td.turma_id=q.turma_id
           AND cm.disciplina_id=q.disciplina_id AND cm.ativo AND cm.classe_id=v_classe AND cm.curso_id=v_curso
           AND cc.ano_letivo_id=v_year AND cc.curso_id=v_curso AND cc.status='published'
           AND (cc.classe_id IS NULL OR cc.classe_id=v_classe)
           AND COALESCE(td.entra_no_horario,cm.entra_no_horario,true)
       ))
  ) THEN RAISE EXCEPTION 'HORARIO_INVALID_CURRICULUM_OR_SLOT' USING ERRCODE='23514'; END IF;
  IF EXISTS (
    SELECT 1 FROM public.quadro_horarios q JOIN public.horario_slots s ON s.id=q.slot_id AND s.escola_id=q.escola_id
    WHERE q.escola_id=NEW.escola_id AND q.turma_id=NEW.turma_id AND q.versao_id=NEW.id AND q.aula_conjunta_turma_id IS NOT NULL
    AND NOT EXISTS (
      SELECT 1 FROM public.quadro_horarios o JOIN public.horario_versoes ov ON ov.id=o.versao_id AND ov.escola_id=o.escola_id AND ov.turma_id=o.turma_id AND ov.status='publicada'
      JOIN public.turmas ot ON ot.id=o.turma_id AND ot.escola_id=o.escola_id AND ot.ano_letivo_id=v_year AND ot.session_id=v_year AND ot.status_validacao='ativo'
      JOIN public.horario_slots os ON os.id=o.slot_id AND os.escola_id=o.escola_id
      WHERE o.escola_id=q.escola_id AND o.turma_id=q.aula_conjunta_turma_id AND o.turma_id<>q.turma_id
        AND o.disciplina_id=q.disciplina_id AND o.professor_id=q.professor_id AND o.sala_id IS NOT DISTINCT FROM q.sala_id
        AND os.dia_semana=s.dia_semana AND os.inicio=s.inicio AND os.fim=s.fim
        AND cc_security.allowed_turma(ot.escola_id,ot.id,ot.ano_letivo)
    )
  ) THEN RAISE EXCEPTION 'HORARIO_CONFLICT: aula conjunta alterada; reveja o vínculo' USING ERRCODE='23514'; END IF;
  IF EXISTS (
    SELECT 1
      FROM public.quadro_horarios q
      JOIN public.horario_slots s ON s.id=q.slot_id AND s.escola_id=q.escola_id
      JOIN public.quadro_horarios other ON other.escola_id=q.escola_id AND other.id<>q.id
      JOIN public.horario_versoes hv ON hv.id=other.versao_id AND hv.escola_id=other.escola_id AND hv.turma_id=other.turma_id
      JOIN public.turmas t ON t.id=other.turma_id AND t.escola_id=other.escola_id AND t.ano_letivo_id=v_year
      JOIN public.horario_slots os ON os.id=other.slot_id AND os.escola_id=other.escola_id
     WHERE q.versao_id=NEW.id AND q.escola_id=NEW.escola_id AND q.turma_id=NEW.turma_id
       AND (other.versao_id=NEW.id OR (other.turma_id<>NEW.turma_id AND hv.status='publicada'))
       AND s.dia_semana=os.dia_semana AND s.inicio<os.fim AND os.inicio<s.fim
       AND (other.versao_id=NEW.id OR other.sala_id=q.sala_id OR other.professor_id=q.professor_id)
       AND NOT coalesce((q.turma_id<>other.turma_id AND (q.aula_conjunta_turma_id=other.turma_id OR other.aula_conjunta_turma_id=q.turma_id) AND q.disciplina_id=other.disciplina_id AND q.professor_id IS NOT NULL AND q.professor_id=other.professor_id AND q.sala_id IS NOT DISTINCT FROM other.sala_id AND s.dia_semana=os.dia_semana AND s.inicio=os.inicio AND s.fim=os.fim),false)
  ) THEN RAISE EXCEPTION 'HORARIO_CONFLICT: sobreposição de turma, sala ou professor' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END;
$function$
;
CREATE OR REPLACE FUNCTION public.upsert_quadro_horarios_versao_atomic(p_escola_id uuid, p_turma_id uuid, p_versao_id uuid, p_items jsonb, p_publish boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_status text; v_rows int; v_published_id uuid; v_manual boolean:=false;
BEGIN
  IF current_setting('role',true) IS DISTINCT FROM 'service_role' AND klasse_private.pedagogical_domain_restricted(p_escola_id) THEN
    v_manual:=klasse_private.pedagogical_manual_timetable_context(p_escola_id,p_turma_id,p_versao_id,'write');
    IF NOT v_manual AND NOT klasse_private.pedagogical_sync_context(p_escola_id,p_turma_id,p_versao_id,'upsert',p_items)
    THEN PERFORM klasse_private.assert_pedagogical_timetable(p_escola_id,p_turma_id); END IF;
  ELSE
    PERFORM public.horario_assert_writer(p_escola_id);
  END IF;
  IF current_setting('transaction_isolation') <> 'read committed' THEN RAISE EXCEPTION 'HORARIO_RETRY' USING ERRCODE='40001'; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('horarios:'||p_escola_id::text,0));
  SELECT hv.status INTO v_status FROM public.horario_versoes hv
    JOIN public.turmas t ON t.id=hv.turma_id AND t.escola_id=hv.escola_id
    JOIN public.anos_letivos a ON a.id=t.ano_letivo_id AND a.escola_id=t.escola_id AND a.ativo
   WHERE hv.id=p_versao_id AND hv.escola_id=p_escola_id AND hv.turma_id=p_turma_id
     AND t.status_validacao='ativo' FOR UPDATE OF hv;
  IF v_status IS DISTINCT FROM 'draft' THEN RAISE EXCEPTION 'HORARIO_STALE: recarregue o rascunho' USING ERRCODE='23514'; END IF;
  IF p_publish IS NULL OR p_items IS NULL OR jsonb_typeof(p_items)<>'array' THEN RAISE EXCEPTION 'HORARIO_INVALID_ITEMS' USING ERRCODE='23514'; END IF;
  IF jsonb_array_length(p_items)>500 OR (p_publish AND jsonb_array_length(p_items)=0)
  THEN RAISE EXCEPTION 'HORARIO_INVALID_ITEMS' USING ERRCODE='23514'; END IF;
  IF current_setting('role',true) IS DISTINCT FROM 'service_role' AND klasse_private.pedagogical_domain_restricted(p_escola_id) THEN
    -- First publication only: no overwrite of a previously edited draft.
    IF NOT v_manual AND (p_publish IS DISTINCT FROM true OR EXISTS(SELECT 1 FROM public.quadro_horarios q WHERE q.escola_id=p_escola_id AND q.turma_id=p_turma_id AND q.versao_id=p_versao_id))
      THEN RAISE EXCEPTION 'HORARIO_STALE: publicação inicial requer rascunho vazio' USING ERRCODE='PT409'; END IF;
    IF p_publish OR jsonb_array_length(p_items)>0 THEN PERFORM klasse_private.assert_pedagogical_timetable_items(p_escola_id,p_turma_id,p_items); END IF;
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_items) i WHERE nullif(i->>'aula_conjunta_turma_id','') IS NOT NULL
    AND NOT EXISTS (
      SELECT 1 FROM public.turmas t JOIN public.turmas ot ON ot.escola_id=t.escola_id AND ot.ano_letivo_id=t.ano_letivo_id
        AND ot.session_id=t.session_id AND ot.id=(i->>'aula_conjunta_turma_id')::uuid AND ot.id<>t.id
      JOIN public.horario_versoes ov ON ov.escola_id=ot.escola_id AND ov.turma_id=ot.id AND ov.status='publicada'
      JOIN public.quadro_horarios o ON o.escola_id=ot.escola_id AND o.turma_id=ot.id AND o.versao_id=ov.id
      JOIN public.horario_slots os ON os.escola_id=o.escola_id AND os.id=o.slot_id
      JOIN public.horario_slots s ON s.escola_id=t.escola_id AND s.id=(i->>'slot_id')::uuid
      WHERE t.escola_id=p_escola_id AND t.id=p_turma_id AND t.ano_letivo_id=t.session_id
        AND ot.status_validacao='ativo' AND ot.status_fecho='ABERTO'
        AND cc_security.allowed_turma(ot.escola_id,ot.id,ot.ano_letivo)
        AND (NOT klasse_private.pedagogical_domain_restricted(p_escola_id) OR klasse_private.pedagogical_assignment_allowed(p_escola_id,ot.id,ot.ano_letivo_id))
        AND o.disciplina_id=(i->>'disciplina_id')::uuid AND o.professor_id=(i->>'professor_id')::uuid
        AND o.sala_id IS NOT DISTINCT FROM nullif(i->>'sala_id','')::uuid
        AND s.dia_semana=os.dia_semana AND s.inicio=os.inicio AND s.fim=os.fim
        AND NOT coalesce(s.is_intervalo,false) AND NOT coalesce(os.is_intervalo,false)
        AND EXISTS (SELECT 1 FROM public.turma_disciplinas td JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
          JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=td.escola_id
          WHERE td.escola_id=t.escola_id AND td.turma_id=t.id AND td.professor_id=o.professor_id AND cm.disciplina_id=o.disciplina_id
            AND cm.ativo AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id AND cc.status='published' AND cc.ano_letivo_id=t.ano_letivo_id)
    )
  ) THEN RAISE EXCEPTION 'HORARIO_CONFLICT: a aula conjunta já não corresponde à outra turma' USING ERRCODE='PT409'; END IF;
  IF EXISTS (
    SELECT 1 FROM public.quadro_horarios old
    JOIN public.horario_versoes ov ON ov.id=old.versao_id AND ov.escola_id=old.escola_id AND ov.turma_id=old.turma_id
    JOIN LATERAL jsonb_array_elements(p_items) i ON i->>'slot_id'=old.slot_id::text AND i->>'disciplina_id'=old.disciplina_id::text
    WHERE old.escola_id=p_escola_id AND old.turma_id=p_turma_id AND old.aula_conjunta_turma_id IS NOT NULL
      AND (ov.id=p_versao_id OR ov.status='publicada') AND NOT (i ? 'aula_conjunta_turma_id')
  ) THEN RAISE EXCEPTION 'HORARIO_STALE: volte a abrir o quadro para conservar a aula conjunta' USING ERRCODE='PT409'; END IF;
  DELETE FROM public.quadro_horarios WHERE escola_id=p_escola_id AND turma_id=p_turma_id AND versao_id=p_versao_id;
  INSERT INTO public.quadro_horarios(escola_id,turma_id,disciplina_id,professor_id,sala_id,slot_id,versao_id,aula_conjunta_turma_id)
    SELECT p_escola_id,p_turma_id,(item->>'disciplina_id')::uuid,NULLIF(item->>'professor_id','')::uuid,
           NULLIF(item->>'sala_id','')::uuid,(item->>'slot_id')::uuid,p_versao_id,NULLIF(item->>'aula_conjunta_turma_id','')::uuid FROM jsonb_array_elements(p_items) item;
  GET DIAGNOSTICS v_rows=ROW_COUNT;
  PERFORM public.log_horario_event(p_escola_id,p_turma_id,p_versao_id,'DRAFT_SAVE',
    jsonb_build_object('items',v_rows,'payload_hash',md5(p_items::text),'publish',p_publish));
  IF p_publish THEN v_published_id:=public.publish_horario_versao(p_escola_id,p_turma_id,p_versao_id); END IF;
  RETURN jsonb_build_object('ok',true,'versao_id',p_versao_id,'inserted',v_rows,'published_id',v_published_id);
END;
$function$
;
CREATE OR REPLACE FUNCTION klasse_private.pedagogical_timetable_snapshot(p_school uuid, p_turma uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
DECLARE v_official uuid; v_draft uuid; v_source uuid; v_items jsonb; v_count integer;
BEGIN
 IF (SELECT count(*) FROM public.horario_versoes WHERE escola_id=p_school AND turma_id=p_turma AND status='draft')>1
 OR (SELECT count(*) FROM public.horario_versoes WHERE escola_id=p_school AND turma_id=p_turma AND status='publicada')>1
 THEN RAISE EXCEPTION 'HORARIO_STALE: rascunhos ambíguos' USING ERRCODE='PT409'; END IF;
 SELECT id INTO v_official FROM public.horario_versoes WHERE escola_id=p_school AND turma_id=p_turma AND status='publicada';
 SELECT id INTO v_draft FROM public.horario_versoes WHERE escola_id=p_school AND turma_id=p_turma AND status='draft';
 v_source:=coalesce(v_draft,v_official);
 -- An empty placeholder from the legacy version GET is not a saved edit.
 -- Retain its identity in the revision so a concurrent write is still detected.
 IF v_draft IS NOT NULL AND v_official IS NOT NULL
 AND NOT EXISTS(SELECT 1 FROM public.quadro_horarios q WHERE q.escola_id=p_school AND q.turma_id=p_turma AND q.versao_id=v_draft)
 AND NOT EXISTS(SELECT 1 FROM public.horario_eventos e WHERE e.escola_id=p_school AND e.turma_id=p_turma AND e.versao_id=v_draft AND e.tipo='DRAFT_SAVE')
 THEN v_source:=v_official; END IF;
 SELECT count(*),coalesce(jsonb_agg(jsonb_build_object('slot_id',q.slot_id,'disciplina_id',q.disciplina_id,'professor_id',q.professor_id,'sala_id',q.sala_id,'aula_conjunta_turma_id',q.aula_conjunta_turma_id) ORDER BY q.slot_id),'[]'::jsonb)
 INTO v_count,v_items FROM public.quadro_horarios q WHERE q.escola_id=p_school AND q.turma_id=p_turma AND q.versao_id=v_source;
 IF v_count>500 THEN RAISE EXCEPTION 'HORARIO_INVALID_ITEMS' USING ERRCODE='23514'; END IF;
 RETURN jsonb_build_object('official_id',v_official,'draft_id',v_draft,'source_id',v_source,'items',v_items,
   'revision',md5(jsonb_build_array(v_official,v_draft,v_source,v_items)::text));
END $function$
;
CREATE OR REPLACE FUNCTION internal.guard_teacher_timetable_publication()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_year uuid; v_owner record; v_load record; v_teacher record;
  v_periods integer; v_minutes bigint; v_invalid integer; v_subject uuid;
BEGIN
  IF NEW.status<>'publicada' THEN RETURN NEW; END IF;
  IF TG_OP='UPDATE' AND OLD.status='publicada' THEN RETURN NEW; END IF;
  IF current_setting('role',true) IS DISTINCT FROM 'service_role' AND klasse_private.pedagogical_domain_restricted(NEW.escola_id) THEN
    IF NOT klasse_private.pedagogical_manual_timetable_context(NEW.escola_id,NEW.turma_id,NEW.id,'write') AND NOT klasse_private.pedagogical_sync_context(NEW.escola_id,NEW.turma_id,NEW.id,'trigger',(SELECT coalesce(jsonb_agg(jsonb_build_object('slot_id',q.slot_id,'disciplina_id',q.disciplina_id,'sala_id',q.sala_id,'professor_id',q.professor_id,'aula_conjunta_turma_id',q.aula_conjunta_turma_id) ORDER BY q.slot_id),'[]'::jsonb) FROM public.quadro_horarios q WHERE q.escola_id=NEW.escola_id AND q.turma_id=NEW.turma_id AND q.versao_id=NEW.id))
    THEN PERFORM klasse_private.assert_pedagogical_timetable(NEW.escola_id,NEW.turma_id); END IF;
  ELSE
    PERFORM public.horario_assert_writer(NEW.escola_id);
  END IF;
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
  IF current_setting('role',true) IS DISTINCT FROM 'service_role' AND klasse_private.pedagogical_domain_restricted(NEW.escola_id) THEN
    PERFORM klasse_private.pedagogical_sync_context(NEW.escola_id,NEW.turma_id,NEW.id,'trigger',(SELECT coalesce(jsonb_agg(jsonb_build_object('slot_id',q.slot_id,'disciplina_id',q.disciplina_id,'sala_id',q.sala_id,'professor_id',q.professor_id,'aula_conjunta_turma_id',q.aula_conjunta_turma_id) ORDER BY q.slot_id),'[]'::jsonb) FROM public.quadro_horarios q WHERE q.escola_id=NEW.escola_id AND q.turma_id=NEW.turma_id AND q.versao_id=NEW.id));
    PERFORM klasse_private.assert_pedagogical_timetable_items(NEW.escola_id,NEW.turma_id,
      (SELECT coalesce(jsonb_agg(jsonb_build_object('disciplina_id',q.disciplina_id,'professor_id',q.professor_id,'slot_id',q.slot_id,'sala_id',q.sala_id)),'[]'::jsonb)
        FROM public.quadro_horarios q WHERE q.escola_id=NEW.escola_id AND q.turma_id=NEW.turma_id AND q.versao_id=NEW.id));
  END IF;
  -- Validate actual scheduled slots, not a contractual workload ceiling.
  FOR v_teacher IN SELECT DISTINCT q.professor_id FROM public.quadro_horarios q
    WHERE q.escola_id=NEW.escola_id AND q.turma_id=NEW.turma_id AND q.versao_id=NEW.id AND q.professor_id IS NOT NULL
    ORDER BY q.professor_id
  LOOP
    SELECT te.carga_horaria_maxima,te.carga_lectiva_limite_minutos INTO v_load
    FROM public.professores p JOIN public.teachers te ON te.escola_id=p.escola_id AND te.profile_id=p.profile_id
    WHERE p.escola_id=NEW.escola_id AND p.id=v_teacher.professor_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'HORARIO_DOCENTE_SEM_CARGA' USING ERRCODE='23514'; END IF;
    SELECT count(*)::integer,ceil(coalesce(sum(extract(epoch FROM (s.fim-s.inicio))/60),0))::bigint,
      count(*) FILTER(WHERE s.id IS NULL OR s.inicio IS NULL OR s.fim IS NULL OR s.inicio>=s.fim OR coalesce(s.is_intervalo,false))::integer
    INTO v_periods,v_minutes,v_invalid
    FROM public.quadro_horarios q JOIN public.horario_versoes hv ON hv.id=q.versao_id AND hv.escola_id=q.escola_id AND hv.turma_id=q.turma_id
    JOIN public.turmas t ON t.id=q.turma_id AND t.escola_id=q.escola_id AND t.ano_letivo_id=v_year AND t.session_id=v_year
    LEFT JOIN public.horario_slots s ON s.id=q.slot_id AND s.escola_id=q.escola_id
    WHERE q.escola_id=NEW.escola_id AND q.professor_id=v_teacher.professor_id
      AND (q.versao_id=NEW.id OR (hv.status='publicada' AND q.turma_id<>NEW.turma_id));
    IF v_invalid<>0 THEN RAISE EXCEPTION 'HORARIO_DOCENTE_CARGA_INDEFINIDA' USING ERRCODE='23514'; END IF;
  END LOOP;
  RETURN NEW;
END $function$
;
CREATE OR REPLACE FUNCTION public.publish_horario_versao(p_escola_id uuid, p_turma_id uuid, p_versao_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_rows int;
BEGIN
  IF current_setting('role',true) IS DISTINCT FROM 'service_role' AND klasse_private.pedagogical_domain_restricted(p_escola_id) THEN
    IF NOT klasse_private.pedagogical_manual_timetable_context(p_escola_id,p_turma_id,p_versao_id,'write') AND NOT klasse_private.pedagogical_sync_context(p_escola_id,p_turma_id,p_versao_id,'publish',(SELECT coalesce(jsonb_agg(jsonb_build_object('slot_id',q.slot_id,'disciplina_id',q.disciplina_id,'sala_id',q.sala_id,'professor_id',q.professor_id,'aula_conjunta_turma_id',q.aula_conjunta_turma_id) ORDER BY q.slot_id),'[]'::jsonb) FROM public.quadro_horarios q WHERE q.escola_id=p_escola_id AND q.turma_id=p_turma_id AND q.versao_id=p_versao_id))
    THEN PERFORM klasse_private.assert_pedagogical_timetable(p_escola_id,p_turma_id); END IF;
  ELSE
    PERFORM public.horario_assert_writer(p_escola_id);
  END IF;
  IF current_setting('transaction_isolation') <> 'read committed' THEN RAISE EXCEPTION 'HORARIO_RETRY' USING ERRCODE='40001'; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('horarios:'||p_escola_id::text,0));
  PERFORM public.horario_guard_row_lock(p_escola_id);
  IF NOT EXISTS (SELECT 1 FROM public.horario_versoes WHERE id=p_versao_id AND escola_id=p_escola_id AND turma_id=p_turma_id AND status='draft')
  THEN RAISE EXCEPTION 'HORARIO_STALE: recarregue o rascunho' USING ERRCODE='23514'; END IF;
  IF current_setting('role',true) IS DISTINCT FROM 'service_role' AND klasse_private.pedagogical_domain_restricted(p_escola_id) THEN
    PERFORM klasse_private.assert_pedagogical_timetable_items(p_escola_id,p_turma_id,
      (SELECT coalesce(jsonb_agg(jsonb_build_object('disciplina_id',q.disciplina_id,'professor_id',q.professor_id,'slot_id',q.slot_id,'sala_id',q.sala_id)),'[]'::jsonb)
        FROM public.quadro_horarios q WHERE q.escola_id=p_escola_id AND q.turma_id=p_turma_id AND q.versao_id=p_versao_id));
  END IF;
  SELECT count(*)::int INTO v_rows FROM public.quadro_horarios WHERE escola_id=p_escola_id AND turma_id=p_turma_id AND versao_id=p_versao_id;
  IF v_rows=0 THEN RAISE EXCEPTION 'HORARIO_EMPTY' USING ERRCODE='23514'; END IF;
  UPDATE public.horario_versoes SET status='arquivada',updated_at=now() WHERE escola_id=p_escola_id AND turma_id=p_turma_id AND status='publicada' AND id<>p_versao_id;
  UPDATE public.horario_versoes SET status='publicada',publicado_em=now(),updated_at=now() WHERE id=p_versao_id AND escola_id=p_escola_id AND turma_id=p_turma_id;
  PERFORM public.log_horario_event(p_escola_id,p_turma_id,p_versao_id,'PUBLISH',jsonb_build_object('items',v_rows,'published_at',now()));
  RETURN p_versao_id;
END;
$function$
;
CREATE OR REPLACE FUNCTION internal.flush_teacher_timetable_sync()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_version uuid; v_new uuid; v_items jsonb; v_result jsonb; v_changed integer;
  v_queued record; v_final record; v_reason text; v_subjects jsonb:='[]'::jsonb;
  v_map jsonb:='{}'::jsonb; v_previous uuid; v_rows integer; v_dp boolean; v_anchor uuid; v_year uuid;
BEGIN
  IF NOT EXISTS(SELECT 1 FROM internal.teacher_timetable_sync_queue x
      WHERE x.transaction_id=NEW.transaction_id AND x.escola_id=NEW.escola_id AND x.turma_id=NEW.turma_id) THEN RETURN NULL; END IF;
  IF NEW.transaction_id<>txid_current() THEN RAISE EXCEPTION 'HORARIO_SYNC_TX_MISMATCH'; END IF;
  v_dp:=current_setting('role',true) IS DISTINCT FROM 'service_role' AND klasse_private.pedagogical_domain_restricted(NEW.escola_id);
  IF v_dp THEN
    SELECT t.ano_letivo_id INTO v_year FROM public.turmas t WHERE t.escola_id=NEW.escola_id AND t.id=NEW.turma_id;
    IF NOT coalesce((public.klasse_institutional_membership_authority(NEW.escola_id)->'capabilities') ? 'schedules.sync_assignments',false)
      OR NOT coalesce(klasse_private.pedagogical_assignment_allowed(NEW.escola_id,NEW.turma_id,v_year),false)
    THEN RAISE EXCEPTION 'HORARIO_UPSERT_FORBIDDEN' USING ERRCODE='42501'; END IF;
    IF NOT pg_try_advisory_xact_lock(hashtextextended('klasse:teacher-assign:'||NEW.escola_id::text,0))
    THEN RAISE EXCEPTION 'HORARIO_RETRY' USING ERRCODE='PT409'; END IF;
  ELSE
    PERFORM public.horario_assert_writer(NEW.escola_id);
  END IF;
  PERFORM public.horario_guard_row_lock(NEW.escola_id);
  SELECT hv.id INTO v_version FROM public.horario_versoes hv
    JOIN public.turmas t ON t.id=hv.turma_id AND t.escola_id=hv.escola_id AND t.session_id=t.ano_letivo_id
    JOIN public.anos_letivos y ON y.id=t.ano_letivo_id AND y.escola_id=t.escola_id AND y.ativo
    WHERE hv.escola_id=NEW.escola_id AND hv.turma_id=NEW.turma_id AND hv.status='publicada' AND t.status_validacao='ativo' FOR UPDATE OF hv;
  -- First assignment and swap: update only the teacher cell in the working version.
  -- The regular deferred writer separately versions and validates the official schedule.
  IF v_dp THEN
    FOR v_queued IN SELECT * FROM internal.teacher_timetable_sync_queue x
      WHERE x.transaction_id=NEW.transaction_id AND x.escola_id=NEW.escola_id AND x.turma_id=NEW.turma_id
        AND ((x.old_canonical IS NULL AND x.old_legacy IS NULL)
          OR (x.old_canonical IS NOT NULL AND x.old_canonical IS NOT DISTINCT FROM x.old_legacy))
      ORDER BY x.disciplina_id
    LOOP
      SELECT * INTO v_final FROM internal.teacher_timetable_owners(NEW.escola_id,NEW.turma_id,v_queued.disciplina_id);
      IF v_final.canonical_count<>1 OR v_final.canonical_owner IS NULL
         OR v_final.legacy_count<>1 OR v_final.canonical_owner IS DISTINCT FROM v_final.legacy_owner
      THEN RAISE EXCEPTION 'HORARIO_SYNC_CONFLICT: vínculo docente divergente' USING ERRCODE='PT409'; END IF;
      IF EXISTS (
        SELECT 1 FROM public.quadro_horarios q
        JOIN public.horario_versoes hv ON hv.id=q.versao_id AND hv.escola_id=q.escola_id AND hv.turma_id=q.turma_id
        WHERE q.escola_id=NEW.escola_id AND q.turma_id=NEW.turma_id AND q.disciplina_id=v_queued.disciplina_id
          AND hv.status='draft' AND q.professor_id IS NOT NULL AND q.professor_id IS DISTINCT FROM v_final.canonical_owner
          AND q.professor_id IS DISTINCT FROM v_queued.old_canonical
      ) THEN RAISE EXCEPTION 'HORARIO_SYNC_CONFLICT: o rascunho já tem outro docente' USING ERRCODE='PT409'; END IF;
      IF EXISTS (
        SELECT 1 FROM public.quadro_horarios q
        JOIN public.horario_versoes hv ON hv.id=q.versao_id AND hv.escola_id=q.escola_id AND hv.turma_id=q.turma_id AND hv.status='draft'
        JOIN public.horario_slots qs ON qs.id=q.slot_id AND qs.escola_id=q.escola_id
        JOIN public.quadro_horarios other ON other.escola_id=q.escola_id AND other.id<>q.id
        JOIN public.horario_versoes ov ON ov.id=other.versao_id AND ov.escola_id=other.escola_id AND ov.turma_id=other.turma_id
        JOIN public.horario_slots os ON os.id=other.slot_id AND os.escola_id=other.escola_id
        JOIN public.turmas ot ON ot.id=other.turma_id AND ot.escola_id=other.escola_id AND ot.session_id=v_year AND ot.ano_letivo_id=v_year AND ot.status_validacao='ativo'
        WHERE q.escola_id=NEW.escola_id AND q.turma_id=NEW.turma_id AND q.disciplina_id=v_queued.disciplina_id
          AND other.professor_id=v_final.canonical_owner
          AND (other.versao_id=q.versao_id OR (other.turma_id<>q.turma_id AND ov.status='publicada'))
          AND qs.dia_semana=os.dia_semana AND qs.inicio<os.fim AND os.inicio<qs.fim
          AND NOT coalesce((q.turma_id<>other.turma_id AND (q.aula_conjunta_turma_id=other.turma_id OR other.aula_conjunta_turma_id=q.turma_id) AND q.disciplina_id=other.disciplina_id AND v_final.canonical_owner IS NOT NULL AND v_final.canonical_owner=other.professor_id AND q.sala_id IS NOT DISTINCT FROM other.sala_id AND qs.dia_semana=os.dia_semana AND qs.inicio=os.inicio AND qs.fim=os.fim),false)
      ) THEN RAISE EXCEPTION 'HORARIO_SYNC_CONFLICT: professor ocupado no horário do rascunho' USING ERRCODE='PT409'; END IF;
      WITH changed AS (
        UPDATE public.quadro_horarios q SET professor_id=v_final.canonical_owner
        FROM public.horario_versoes hv
        WHERE q.versao_id=hv.id AND hv.escola_id=q.escola_id AND hv.turma_id=q.turma_id AND hv.status='draft'
          AND q.escola_id=NEW.escola_id AND q.turma_id=NEW.turma_id AND q.disciplina_id=v_queued.disciplina_id
          AND (q.professor_id IS NULL OR q.professor_id=v_queued.old_canonical)
        RETURNING q.versao_id
      )
      UPDATE public.horario_versoes h SET updated_at=clock_timestamp(),updated_by=auth.uid()
      WHERE h.escola_id=NEW.escola_id AND h.turma_id=NEW.turma_id AND h.status='draft'
        AND h.id IN(SELECT versao_id FROM changed);
    END LOOP;
  END IF;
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
        jsonb_agg(jsonb_build_object('slot_id',q.slot_id,'disciplina_id',q.disciplina_id,'sala_id',q.sala_id,'aula_conjunta_turma_id',q.aula_conjunta_turma_id,
          'professor_id',CASE WHEN v_map ? q.disciplina_id::text THEN (v_map->>q.disciplina_id::text)::uuid ELSE q.professor_id END) ORDER BY q.slot_id)
      INTO v_rows,v_changed,v_items
      FROM public.quadro_horarios q WHERE q.escola_id=NEW.escola_id AND q.turma_id=NEW.turma_id AND q.versao_id=v_version;
      IF v_changed>0 THEN
        BEGIN
          IF v_dp THEN
            -- Mark one existing private queue row as the in-flight canonical
            -- writer context. No authenticated table access or caller GUC.
            SELECT q.disciplina_id INTO STRICT v_anchor FROM internal.teacher_timetable_sync_queue q
              WHERE q.transaction_id=NEW.transaction_id AND q.escola_id=NEW.escola_id AND q.turma_id=NEW.turma_id
              ORDER BY q.disciplina_id LIMIT 1;
            UPDATE internal.teacher_timetable_sync_queue SET sync_source_version=v_version,sync_actor_id=auth.uid(),sync_payload=v_items
              WHERE transaction_id=NEW.transaction_id AND escola_id=NEW.escola_id AND turma_id=NEW.turma_id AND disciplina_id=v_anchor;
          END IF;
          v_new:=public.ensure_horario_versao(NEW.escola_id,NEW.turma_id,NULL,'draft');
          IF v_dp THEN
            UPDATE internal.teacher_timetable_sync_queue SET sync_target_version=v_new
              WHERE transaction_id=NEW.transaction_id AND escola_id=NEW.escola_id AND turma_id=NEW.turma_id AND disciplina_id=v_anchor;
          END IF;
          v_result:=public.upsert_quadro_horarios_versao_atomic(NEW.escola_id,NEW.turma_id,v_new,v_items,true);
          IF (v_result->>'published_id')::uuid IS DISTINCT FROM v_new OR (v_result->>'inserted')::integer IS DISTINCT FROM v_rows
          THEN RAISE EXCEPTION 'HORARIO_SYNC_PUBLICATION_INCOMPLETE'; END IF;
        EXCEPTION WHEN check_violation THEN
          IF v_dp THEN
            IF SQLERRM ~ '^HORARIO_(CONFLICT|INVALID_YEAR_OR_SHIFT|INVALID_CURRICULUM_OR_SLOT|INVALID_CURRICULUM_OR_ASSIGNMENT|DOCENTE_DIVERGENTE|DOCENTE_VINCULO_DIVERGENTE|DOCENTE_CARGA_INDEFINIDA|DOCENTE_SEM_CARGA)(:|$)'
            THEN RAISE EXCEPTION 'HORARIO_SYNC_CONFLICT' USING ERRCODE='PT409'; ELSE RAISE; END IF;
          END IF;
          -- Only known policy failures are pending. Unexpected constraint
          -- failures must surface; never hide a broken DB behind a warning.
          IF SQLERRM ~ '^HORARIO_(CONFLICT|INVALID_YEAR_OR_SHIFT|INVALID_CURRICULUM_OR_SLOT|DOCENTE_DIVERGENTE|DOCENTE_VINCULO_DIVERGENTE|DOCENTE_CARGA_EXCEDIDA|DOCENTE_CARGA_INDEFINIDA|DOCENTE_SEM_CARGA)(:|$)'
          THEN v_reason:=split_part(SQLERRM,':',1); v_new:=NULL; ELSE RAISE; END IF;
        END;
      END IF;
    END IF;
    IF v_dp AND v_reason IS NOT NULL THEN RAISE EXCEPTION 'HORARIO_SYNC_CONFLICT' USING ERRCODE='PT409'; END IF;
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
END $function$
;
CREATE OR REPLACE FUNCTION public.pedagogical_timetable_editor_v1(p_escola_id uuid, p_turma_id uuid, p_ano_letivo_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_authority jsonb; v_snapshot jsonb; v_turn text; v_slots jsonb; v_subjects jsonb; v_rooms jsonb; v_joint jsonb;
BEGIN
 IF current_setting('role',true) IS DISTINCT FROM 'authenticated' OR auth.uid() IS NULL
 OR NOT coalesce(public.klasse_auth_session_live(),false)
 OR public.current_tenant_escola_id() IS DISTINCT FROM p_escola_id
 THEN RAISE EXCEPTION 'HORARIO_UPSERT_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF klasse_private.pedagogical_domain_restricted(p_escola_id) THEN
 IF NOT coalesce(klasse_private.pedagogical_assignment_allowed(p_escola_id,p_turma_id,p_ano_letivo_id),false)
 OR NOT coalesce((public.klasse_institutional_membership_authority(p_escola_id)->'capabilities') ? 'schedules.manage',false)
 THEN RAISE EXCEPTION 'HORARIO_UPSERT_FORBIDDEN' USING ERRCODE='42501'; END IF;
 ELSE
   v_authority:=public.klasse_institutional_membership_authority(p_escola_id);
   IF v_authority->>'user_id' IS DISTINCT FROM auth.uid()::text OR v_authority->>'school_id' IS DISTINCT FROM p_escola_id::text
   OR NOT coalesce(v_authority->>'membership_role' IN ('admin','admin_escola','staff_admin','admin_financeiro','admin_secretaria','diretor','secretaria','admin_secretario','secretaria_financeiro'),false)
   THEN RAISE EXCEPTION 'HORARIO_UPSERT_FORBIDDEN' USING ERRCODE='42501'; END IF;
   PERFORM public.horario_assert_writer(p_escola_id);
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.turmas t JOIN public.anos_letivos y ON y.id=t.ano_letivo_id AND y.id=t.session_id
    AND y.escola_id=t.escola_id AND y.ano=t.ano_letivo
    WHERE t.id=p_turma_id AND t.escola_id=p_escola_id AND y.id=p_ano_letivo_id
    AND y.ativo AND y.arquivado_em IS NULL AND t.status_validacao='ativo' AND t.status_fecho='ABERTO'
    AND cc_security.allowed_turma(p_escola_id,p_turma_id,t.ano_letivo))
 THEN RAISE EXCEPTION 'HORARIO_UPSERT_FORBIDDEN' USING ERRCODE='42501'; END IF;
 SELECT CASE upper(turno) WHEN 'M' THEN 'matinal' WHEN 'T' THEN 'tarde' WHEN 'N' THEN 'noite' END INTO v_turn FROM public.turmas WHERE escola_id=p_escola_id AND id=p_turma_id;
 IF v_turn IS NULL THEN RAISE EXCEPTION 'HORARIO_INVALID_YEAR_OR_SHIFT' USING ERRCODE='23514'; END IF;
 v_snapshot:=klasse_private.pedagogical_timetable_snapshot(p_escola_id,p_turma_id);
 SELECT coalesce(jsonb_agg(to_jsonb(s) ORDER BY s.dia_semana,s.inicio,s.id),'[]'::jsonb) INTO v_slots FROM
 (SELECT id,dia_semana,inicio,fim,ordem,turno_id FROM public.horario_slots WHERE escola_id=p_escola_id AND turno_id=v_turn AND NOT coalesce(is_intervalo,false) ORDER BY dia_semana,inicio,id LIMIT 501) s;
 SELECT coalesce(jsonb_agg(to_jsonb(d) ORDER BY d.nome,d.id),'[]'::jsonb) INTO v_subjects FROM (
 SELECT cm.disciplina_id id,dc.nome,td.curso_matriz_id,td.professor_id,te.nome_completo professor,
 coalesce(td.carga_horaria_semanal,cm.carga_horaria_semanal) carga
 FROM public.turma_disciplinas td JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id
 JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id AND cm.ativo AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id
 JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=td.escola_id AND cc.ano_letivo_id=p_ano_letivo_id AND cc.status='published'
 JOIN public.disciplinas_catalogo dc ON dc.id=cm.disciplina_id AND dc.escola_id=td.escola_id
 LEFT JOIN public.professores pr ON pr.id=td.professor_id AND pr.escola_id=td.escola_id
 LEFT JOIN public.teachers te ON te.profile_id=pr.profile_id AND te.escola_id=pr.escola_id
 WHERE td.escola_id=p_escola_id AND td.turma_id=p_turma_id AND coalesce(td.entra_no_horario,cm.entra_no_horario,true)
 ORDER BY dc.nome,cm.disciplina_id LIMIT 501) d;
 SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY r.nome,r.id),'[]'::jsonb) INTO v_rooms FROM
 (SELECT id,nome FROM public.salas WHERE escola_id=p_escola_id ORDER BY nome,id LIMIT 501) r;
 IF greatest(jsonb_array_length(v_slots),jsonb_array_length(v_subjects),jsonb_array_length(v_rooms))>500
 OR (SELECT count(DISTINCT x->>'id') FROM jsonb_array_elements(v_subjects) x)<>jsonb_array_length(v_subjects)
 THEN RAISE EXCEPTION 'HORARIO_EDITOR_INCOMPLETE' USING ERRCODE='PT409'; END IF;
 SELECT coalesce(jsonb_agg(to_jsonb(j) ORDER BY j.slot_id,j.disciplina_id,j.turma_id),'[]'::jsonb) INTO v_joint FROM (
   SELECT DISTINCT s.id slot_id,o.disciplina_id,o.professor_id,o.sala_id,t.id turma_id,t.nome turma_nome
   FROM public.turmas t JOIN public.horario_versoes hv ON hv.escola_id=t.escola_id AND hv.turma_id=t.id AND hv.status='publicada'
   JOIN public.quadro_horarios o ON o.escola_id=t.escola_id AND o.turma_id=t.id AND o.versao_id=hv.id
   JOIN public.horario_slots os ON os.escola_id=o.escola_id AND os.id=o.slot_id AND NOT coalesce(os.is_intervalo,false)
   JOIN public.horario_slots s ON s.escola_id=o.escola_id AND s.turno_id=v_turn AND NOT coalesce(s.is_intervalo,false)
     AND s.dia_semana=os.dia_semana AND s.inicio=os.inicio AND s.fim=os.fim
   JOIN jsonb_array_elements(v_subjects) d ON (d->>'id')::uuid=o.disciplina_id AND (d->>'professor_id')::uuid=o.professor_id
   WHERE t.escola_id=p_escola_id AND t.id<>p_turma_id AND t.ano_letivo_id=p_ano_letivo_id AND t.session_id=p_ano_letivo_id
     AND t.status_validacao='ativo' AND t.status_fecho='ABERTO' AND cc_security.allowed_turma(t.escola_id,t.id,t.ano_letivo)
     AND (NOT klasse_private.pedagogical_domain_restricted(p_escola_id) OR klasse_private.pedagogical_assignment_allowed(p_escola_id,t.id,p_ano_letivo_id))
   ORDER BY s.id,o.disciplina_id,t.id LIMIT 501
 ) j;
 IF jsonb_array_length(v_joint)>500 THEN v_joint:='[]'::jsonb; END IF;
 RETURN v_snapshot||jsonb_build_object('joint_candidates',v_joint,'slots',v_slots,'subjects',v_subjects,'rooms',v_rooms,'versions',
   (SELECT coalesce(jsonb_agg(to_jsonb(v) ORDER BY v.created_at DESC,v.id),'[]'::jsonb) FROM
    (SELECT id,status,created_at,publicado_em FROM public.horario_versoes WHERE escola_id=p_escola_id AND turma_id=p_turma_id ORDER BY created_at DESC,id LIMIT 101) v));
END $function$
;
CREATE OR REPLACE FUNCTION public.teacher_weekly_load_internal(p_escola_id uuid, p_ano_id uuid, p_professor_id uuid, p_exclude_turma uuid DEFAULT NULL::uuid, p_exclude_disciplina uuid DEFAULT NULL::uuid)
 RETURNS TABLE(tempos integer, minutos bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 WITH per_subject AS (
   SELECT td.turma_id,cm.disciplina_id,
     MAX(COALESCE(td.carga_horaria_semanal,cm.carga_horaria_semanal,0)) AS tempos
   FROM public.turma_disciplinas td
   JOIN public.turmas tu ON tu.id=td.turma_id AND tu.escola_id=td.escola_id AND tu.session_id=p_ano_id
   JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
     AND cm.curso_id=tu.curso_id AND cm.classe_id=tu.classe_id AND cm.ativo
   JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=td.escola_id
     AND cc.ano_letivo_id=p_ano_id AND cc.status='published'
   WHERE td.escola_id=p_escola_id
     AND NOT (td.turma_id IS NOT DISTINCT FROM p_exclude_turma AND cm.disciplina_id IS NOT DISTINCT FROM p_exclude_disciplina)
     AND (td.professor_id=p_professor_id OR EXISTS (
       SELECT 1 FROM public.turma_disciplinas_professores tdp
       WHERE tdp.escola_id=p_escola_id AND tdp.turma_id=td.turma_id
         AND tdp.disciplina_id=cm.disciplina_id AND tdp.professor_id=p_professor_id))
   GROUP BY td.turma_id,cm.disciplina_id
 ), loads AS (
   SELECT ps.turma_id,ps.disciplina_id,ps.tempos,public.teacher_period_minutes(p_escola_id,ps.turma_id) AS duracao
   FROM per_subject ps
 ), shared AS (
 SELECT a.turma_id a_class,b.turma_id b_class,a.disciplina_id,least(count(*)::int,max(la.tempos),max(lb.tempos)) n,
        least(max(la.duracao),max(lb.duracao)) duracao
 FROM public.quadro_horarios a JOIN public.horario_versoes av ON av.id=a.versao_id AND av.escola_id=a.escola_id AND av.turma_id=a.turma_id AND av.status='publicada'
 JOIN public.horario_slots sa ON sa.id=a.slot_id AND sa.escola_id=a.escola_id
 JOIN public.quadro_horarios b ON b.escola_id=a.escola_id AND b.turma_id>a.turma_id AND b.professor_id=a.professor_id AND b.disciplina_id=a.disciplina_id AND b.sala_id IS NOT DISTINCT FROM a.sala_id
 JOIN public.horario_versoes bv ON bv.id=b.versao_id AND bv.escola_id=b.escola_id AND bv.turma_id=b.turma_id AND bv.status='publicada'
 JOIN public.horario_slots sb ON sb.id=b.slot_id AND sb.escola_id=b.escola_id AND sb.dia_semana=sa.dia_semana AND sb.inicio=sa.inicio AND sb.fim=sa.fim
 JOIN loads la ON la.turma_id=a.turma_id AND la.disciplina_id=a.disciplina_id
 JOIN loads lb ON lb.turma_id=b.turma_id AND lb.disciplina_id=b.disciplina_id
 WHERE a.escola_id=p_escola_id AND a.professor_id=p_professor_id AND (a.aula_conjunta_turma_id=b.turma_id OR b.aula_conjunta_turma_id=a.turma_id)
 GROUP BY a.turma_id,b.turma_id,a.disciplina_id
 )
 SELECT greatest(0,COALESCE(sum(loads.tempos),0)-coalesce((SELECT sum(n) FROM shared),0))::integer,
   CASE WHEN count(*) FILTER (WHERE loads.tempos>0 AND loads.duracao IS NULL)>0 THEN NULL
        ELSE greatest(0,COALESCE(sum(loads.tempos::bigint*loads.duracao),0)-coalesce((SELECT sum(n::bigint*duracao) FROM shared),0))::bigint END
 FROM loads
$function$
;
COMMIT;
