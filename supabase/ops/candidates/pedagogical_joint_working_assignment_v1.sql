-- P0: confirm the joint lesson without publishing unrelated working changes.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $guard$ BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='public.pedagogical_joint_first_assignment_v1(uuid,uuid,uuid,uuid,jsonb)'::regprocedure) IS DISTINCT FROM 'a3aa94c41a9e630323d90953cc885a5e'
     OR md5(pg_get_functiondef('internal.flush_teacher_timetable_sync()'::regprocedure)) IS DISTINCT FROM 'e5c674b3b1b8a69fdd7608b1dcd6f64d'
  THEN RAISE EXCEPTION 'Joint working version predecessor drift'; END IF;
END $guard$;

CREATE OR REPLACE FUNCTION public.pedagogical_joint_first_assignment_v1(p_escola_id uuid, p_turma_id uuid, p_matrix uuid, p_professor uuid, p_confirm jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_year uuid; v_subject uuid; v_plan jsonb; v_result jsonb; v_caps jsonb; v_snapshot jsonb; v_working uuid; v_publish_revision text;
BEGIN
 IF auth.uid() IS NULL OR NOT coalesce(public.klasse_auth_session_live(),false)
 OR p_escola_id IS DISTINCT FROM public.current_tenant_escola_id()
 OR NOT coalesce(klasse_private.pedagogical_domain_restricted(p_escola_id),false) THEN
   RAISE EXCEPTION 'JOINT_ASSIGNMENT_FORBIDDEN' USING ERRCODE='42501';
 END IF;
 v_caps:=public.klasse_institutional_membership_authority(p_escola_id)->'capabilities';
 IF NOT coalesce(v_caps ?& array['teachers.assign','schedules.sync_assignments'],false) THEN
   RAISE EXCEPTION 'JOINT_ASSIGNMENT_FORBIDDEN' USING ERRCODE='42501';
 END IF;
 IF p_confirm IS NOT NULL THEN
   IF NOT pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended('klasse:teacher-assign:'||p_escola_id::text,0)) THEN
     RAISE EXCEPTION 'TEACHER_PROPOSAL_CHANGED' USING ERRCODE='PT409';
   END IF;
   PERFORM public.horario_guard_row_lock(p_escola_id);
 END IF;
 SELECT t.ano_letivo_id,cm.disciplina_id INTO v_year,v_subject
 FROM public.turmas t JOIN public.anos_letivos y ON y.escola_id=t.escola_id AND y.id=t.ano_letivo_id AND y.ativo AND y.arquivado_em IS NULL
 JOIN public.turma_disciplinas td ON td.escola_id=t.escola_id AND td.turma_id=t.id AND td.curso_matriz_id=p_matrix AND td.professor_id IS NULL
 JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=t.escola_id AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id AND cm.ativo
 JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=t.escola_id AND cc.ano_letivo_id=y.id AND cc.status='published'
 WHERE t.escola_id=p_escola_id AND t.id=p_turma_id AND t.session_id=y.id AND t.status_validacao='ativo' AND t.status_fecho='ABERTO'
 AND cc_security.allowed_turma(t.escola_id,t.id,t.ano_letivo)
 AND klasse_private.pedagogical_assignment_allowed(t.escola_id,t.id,y.id)
 AND NOT EXISTS(SELECT 1 FROM public.turma_disciplinas_professores d WHERE d.escola_id=t.escola_id AND d.turma_id=t.id AND d.disciplina_id=cm.disciplina_id);
 IF NOT FOUND THEN
   IF p_confirm IS NULL THEN RETURN NULL; END IF;
   RAISE EXCEPTION 'JOINT_ASSIGNMENT_CHANGED' USING ERRCODE='PT409';
 END IF;

 -- An actor with assignment/sync authority but without timetable editing
 -- must never fall through to the legacy publication path for a working board.
 IF NOT (v_caps ? 'schedules.manage') AND EXISTS (
    SELECT 1 FROM public.horario_versoes v
    WHERE v.escola_id=p_escola_id AND v.turma_id=p_turma_id AND v.status='draft'
      AND EXISTS (SELECT 1 FROM public.quadro_horarios q WHERE q.escola_id=v.escola_id
        AND q.turma_id=v.turma_id AND q.versao_id=v.id)
      AND EXISTS (SELECT 1 FROM public.horario_versoes o WHERE o.escola_id=v.escola_id
        AND o.turma_id=v.turma_id AND o.status='publicada')
 ) THEN RAISE EXCEPTION 'JOINT_ASSIGNMENT_PUBLISHER_REQUIRED' USING ERRCODE='42501'; END IF;
 -- Use the real working schedule, not an empty placeholder or the version it replaces.
 IF v_caps ? 'schedules.manage' AND EXISTS (
    SELECT 1 FROM public.horario_versoes v WHERE v.escola_id=p_escola_id AND v.turma_id=p_turma_id AND v.status='draft'
 ) THEN
   v_snapshot:=public.pedagogical_timetable_editor_v1(p_escola_id,p_turma_id,v_year);
   IF v_snapshot->>'official_id' IS NOT NULL AND v_snapshot->>'draft_id' IS NOT NULL
      AND v_snapshot->>'source_id'=v_snapshot->>'draft_id'
      AND jsonb_array_length(v_snapshot->'items')>0 THEN
     v_working:=(v_snapshot->>'draft_id')::uuid;
     v_publish_revision:=v_snapshot->>'revision';
   END IF;
 END IF;
 -- One plan for the selected teacher. Partial overlaps, other subjects, unavailable
 -- peers, stale links, and multiple matching peers never offer a joint lesson.
 WITH collisions AS (
   SELECT q.id AS item_id,o.id AS peer_item_id,ot.id AS peer_turma_id,ot.nome AS turma,
    qs.dia_semana AS dia,qs.inicio,qs.fim,hv.status AS versao,q.sala_id,q.slot_id,
    (q.professor_id IS NULL AND q.aula_conjunta_turma_id IS NULL AND o.turma_id<>q.turma_id AND ov.status='publicada'
      AND o.disciplina_id=v_subject AND qs.inicio=os.inicio AND qs.fim=os.fim
      AND q.sala_id IS NOT DISTINCT FROM o.sala_id
      AND NOT coalesce(qs.is_intervalo,false) AND NOT coalesce(os.is_intervalo,false)
      AND ot.status_fecho='ABERTO' AND cc_security.allowed_turma(ot.escola_id,ot.id,ot.ano_letivo)
      AND klasse_private.pedagogical_assignment_allowed(ot.escola_id,ot.id,v_year)
      AND (o.aula_conjunta_turma_id IS NULL OR o.aula_conjunta_turma_id=q.turma_id)) IS TRUE AS eligible,
    count(*) OVER(PARTITION BY q.id) AS peers
   FROM public.quadro_horarios q
   JOIN public.horario_versoes hv ON hv.escola_id=q.escola_id AND hv.turma_id=q.turma_id AND hv.id=q.versao_id AND hv.status IN ('draft','publicada')
   JOIN public.horario_slots qs ON qs.escola_id=q.escola_id AND qs.id=q.slot_id
   JOIN public.quadro_horarios o ON o.escola_id=q.escola_id AND o.id<>q.id AND o.professor_id=p_professor
   JOIN public.horario_versoes ov ON ov.escola_id=o.escola_id AND ov.turma_id=o.turma_id AND ov.id=o.versao_id
   JOIN public.horario_slots os ON os.escola_id=o.escola_id AND os.id=o.slot_id AND os.dia_semana=qs.dia_semana AND qs.inicio<os.fim AND os.inicio<qs.fim
   JOIN public.turmas ot ON ot.escola_id=o.escola_id AND ot.id=o.turma_id AND ot.session_id=v_year AND ot.ano_letivo_id=v_year AND ot.status_validacao='ativo'
   WHERE q.escola_id=p_escola_id AND q.turma_id=p_turma_id AND q.disciplina_id=v_subject
      AND (o.versao_id=q.versao_id OR (o.turma_id<>q.turma_id AND ov.status='publicada'))
     AND (v_working IS NULL OR q.versao_id=v_working)
   LIMIT 31
 )
 SELECT CASE WHEN count(*) BETWEEN 1 AND 30 AND bool_and(eligible AND peers=1)
          AND (v_working IS NULL OR count(DISTINCT peer_turma_id)=1)
     THEN jsonb_agg((to_jsonb(c)-'eligible'-'peers') ||
          CASE WHEN v_working IS NOT NULL THEN jsonb_build_object('publish_revision',v_publish_revision,'draft_only',true)
               ELSE '{}'::jsonb END ORDER BY item_id,peer_item_id) END
 INTO v_plan FROM collisions c;
 IF p_confirm IS NULL THEN RETURN v_plan; END IF;
 IF v_plan IS NULL OR p_confirm IS DISTINCT FROM v_plan THEN
   RAISE EXCEPTION 'JOINT_ASSIGNMENT_CHANGED' USING ERRCODE='PT409';
 END IF;
 SET CONSTRAINTS internal.trg_teacher_timetable_sync_flush DEFERRED;
 SELECT to_jsonb(r) INTO STRICT v_result FROM public.assign_professor_turma_disciplina_atomic(p_escola_id,p_turma_id,p_matrix,p_professor) r;
 UPDATE internal.teacher_timetable_sync_queue j SET joint_intent=v_plan,joint_actor_id=auth.uid()
 WHERE j.transaction_id=txid_current() AND j.escola_id=p_escola_id AND j.turma_id=p_turma_id AND j.disciplina_id=v_subject
   AND j.old_canonical IS NULL AND j.old_legacy IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'JOINT_ASSIGNMENT_NOT_QUEUED' USING ERRCODE='PT409'; END IF;
 SET CONSTRAINTS internal.trg_teacher_timetable_sync_flush IMMEDIATE;
 IF EXISTS (SELECT 1 FROM internal.teacher_timetable_sync_queue j
            WHERE j.transaction_id=txid_current() AND j.escola_id=p_escola_id AND j.turma_id=p_turma_id AND j.disciplina_id=v_subject) THEN
   RAISE EXCEPTION 'JOINT_ASSIGNMENT_NOT_APPLIED' USING ERRCODE='PT409';
 END IF;
 IF EXISTS (
   SELECT 1 FROM jsonb_array_elements(v_plan) i
   WHERE NOT EXISTS (
     SELECT 1 FROM public.quadro_horarios q
     JOIN public.horario_versoes v ON v.id=q.versao_id AND v.escola_id=q.escola_id AND v.turma_id=q.turma_id
     WHERE q.escola_id=p_escola_id AND q.turma_id=p_turma_id AND q.disciplina_id=v_subject AND q.professor_id=p_professor
       AND q.slot_id=(i->>'slot_id')::uuid AND q.aula_conjunta_turma_id=(i->>'peer_turma_id')::uuid AND v.status=i->>'versao'
      AND (v_working IS NULL OR v.id=v_working)
      AND (v.status='publicada' OR q.id=(i->>'item_id')::uuid)
   )
 ) THEN RAISE EXCEPTION 'JOINT_ASSIGNMENT_NOT_PERSISTED' USING ERRCODE='PT409'; END IF;
 SET CONSTRAINTS internal.trg_teacher_timetable_sync_flush DEFERRED;
 RETURN v_result || CASE WHEN v_working IS NOT NULL
   THEN jsonb_build_object('horario_estado','guardado_no_rascunho') ELSE '{}'::jsonb END;
END $function$;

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
      UPDATE public.quadro_horarios q SET aula_conjunta_turma_id=(a.item->>'peer_turma_id')::uuid
      FROM jsonb_array_elements(v_queued.joint_intent) a(item)
      WHERE v_queued.joint_actor_id=auth.uid()
        AND a.item->>'versao'='draft' AND q.escola_id=NEW.escola_id AND q.turma_id=NEW.turma_id AND q.disciplina_id=v_queued.disciplina_id
        AND q.id=(a.item->>'item_id')::uuid AND q.professor_id IS NULL AND q.aula_conjunta_turma_id IS NULL;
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
  -- The exact scope was confirmed and the working rows above were validated and
  -- synchronised. Do not re-publish the official or publish unrelated working
  -- changes here. The public RPC verifies the draft readback.
  IF v_dp AND v_version IS NOT NULL AND EXISTS (
    SELECT 1 FROM internal.teacher_timetable_sync_queue x
    WHERE x.transaction_id=NEW.transaction_id AND x.escola_id=NEW.escola_id AND x.turma_id=NEW.turma_id
      AND x.joint_actor_id=auth.uid() AND x.joint_intent->0->>'publish_revision' IS NOT NULL
  ) THEN
    IF (SELECT count(*) FROM internal.teacher_timetable_sync_queue x WHERE x.transaction_id=NEW.transaction_id
        AND x.escola_id=NEW.escola_id AND x.turma_id=NEW.turma_id)<>1
    THEN RAISE EXCEPTION 'JOINT_ASSIGNMENT_CHANGED' USING ERRCODE='PT409'; END IF;
    DELETE FROM internal.teacher_timetable_sync_queue x
    WHERE x.transaction_id=NEW.transaction_id AND x.escola_id=NEW.escola_id AND x.turma_id=NEW.turma_id;
    RETURN NULL;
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
        jsonb_agg(jsonb_build_object('slot_id',q.slot_id,'disciplina_id',q.disciplina_id,'sala_id',q.sala_id,'aula_conjunta_turma_id',coalesce((SELECT (a.item->>'peer_turma_id')::uuid
           FROM internal.teacher_timetable_sync_queue j CROSS JOIN LATERAL jsonb_array_elements(j.joint_intent) a(item)
           WHERE j.transaction_id=NEW.transaction_id AND j.joint_actor_id=auth.uid() AND j.escola_id=q.escola_id
             AND j.turma_id=q.turma_id AND j.disciplina_id=q.disciplina_id
             AND v_map ? q.disciplina_id::text
             AND a.item->>'versao'='publicada' AND q.id=(a.item->>'item_id')::uuid), q.aula_conjunta_turma_id),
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
END $function$;

COMMIT;
