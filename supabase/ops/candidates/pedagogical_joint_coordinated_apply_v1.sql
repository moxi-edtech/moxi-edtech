-- Internal writer for a confirmed server-derived repair plan.
-- It is not a public RPC: the trusted planner must still compute and compare
-- the selected plan under these locks before integrating it with the portal.
BEGIN;
CREATE FUNCTION internal.pedagogical_joint_coordinated_apply_v1(
 p_school uuid,p_year uuid,p_turma uuid,p_matrix uuid,p_professor uuid,p_peer uuid,
 p_expected jsonb,p_moves jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $f$
DECLARE
 v_subject uuid; v_turmas uuid[]; v_t uuid; v_original uuid; v_target uuid; v_draft uuid;
 v_map jsonb:='{}'; v_official jsonb:='{}'; v_revs jsonb:='{}'; v_snapshot jsonb;
 v_history jsonb; v_item record; v_expected_count int; v_mapped int;
 v_assignment jsonb; v_progress boolean; v_published jsonb:='{}';
BEGIN
 IF current_setting('role',true) IS DISTINCT FROM 'authenticated'
 OR auth.uid() IS NULL OR NOT coalesce(public.klasse_auth_session_live(),false)
 OR p_school IS DISTINCT FROM public.current_tenant_escola_id()
 OR NOT coalesce(klasse_private.pedagogical_domain_restricted(p_school),false)
 OR NOT coalesce((public.klasse_institutional_membership_authority(p_school)->'capabilities')
     ?& ARRAY['teachers.assign','schedules.manage','schedules.sync_assignments'],false)
 THEN RAISE EXCEPTION 'JOINT_REPAIR_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_turma IS NULL OR p_peer IS NULL OR p_peer=p_turma OR p_year IS NULL OR p_professor IS NULL
 OR jsonb_typeof(p_expected) IS DISTINCT FROM 'object' OR jsonb_typeof(p_moves) IS DISTINCT FROM 'array'
 OR jsonb_array_length(p_moves)>12
 OR EXISTS(SELECT 1 FROM jsonb_to_recordset(p_moves) AS m(item_id uuid,destination uuid,turma_id uuid)
    WHERE m.item_id IS NULL OR m.destination IS NULL OR m.turma_id IS NULL OR m.turma_id=p_peer)
 OR EXISTS(SELECT 1 FROM jsonb_to_recordset(p_moves) AS m(item_id uuid) GROUP BY m.item_id HAVING count(*)>1)
 THEN RAISE EXCEPTION 'JOINT_REPAIR_INVALID' USING ERRCODE='22023'; END IF;
 IF current_setting('transaction_isolation') <> 'read committed'
 OR NOT pg_try_advisory_xact_lock(hashtextextended('klasse:teacher-assign:'||p_school::text,0))
 OR NOT pg_try_advisory_xact_lock(hashtextextended('horarios:'||p_school::text,0))
 THEN RAISE EXCEPTION 'JOINT_REPAIR_STALE' USING ERRCODE='PT409'; END IF;
 PERFORM public.horario_guard_row_lock(p_school);
 PERFORM 1 FROM public.anos_letivos WHERE escola_id=p_school AND id=p_year AND ativo AND arquivado_em IS NULL FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'JOINT_REPAIR_STALE' USING ERRCODE='PT409'; END IF;
 SELECT array_agg(DISTINCT c ORDER BY c) INTO v_turmas FROM (
   SELECT p_turma c UNION SELECT p_peer UNION SELECT m.turma_id FROM jsonb_to_recordset(p_moves) m(turma_id uuid)
 ) s;
 FOREACH v_t IN ARRAY v_turmas LOOP
  PERFORM 1 FROM public.turmas t WHERE t.escola_id=p_school AND t.id=v_t AND t.ano_letivo_id=p_year
   AND t.session_id=p_year AND t.status_validacao='ativo' AND t.status_fecho='ABERTO'
   AND cc_security.allowed_turma(p_school,t.id,t.ano_letivo)
   AND coalesce(klasse_private.pedagogical_assignment_allowed(p_school,t.id,p_year),false) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'JOINT_REPAIR_FORBIDDEN' USING ERRCODE='42501'; END IF;
  v_snapshot:=public.pedagogical_timetable_editor_v1(p_school,v_t,p_year);
  IF v_snapshot->>'official_id' IS NULL OR v_snapshot->>'revision' IS NULL
  THEN RAISE EXCEPTION 'JOINT_REPAIR_STALE' USING ERRCODE='PT409'; END IF;
  v_official:=v_official||jsonb_build_object(v_t::text,v_snapshot->>'official_id');
  v_revs:=v_revs||jsonb_build_object(v_t::text,v_snapshot->>'revision');
  IF v_t=p_turma THEN v_draft:=(v_snapshot->>'draft_id')::uuid; END IF;
 END LOOP;
 IF p_expected IS DISTINCT FROM v_revs THEN RAISE EXCEPTION 'JOINT_REPAIR_STALE' USING ERRCODE='PT409'; END IF;
 SELECT cm.disciplina_id INTO STRICT v_subject FROM public.turma_disciplinas td
 JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
 WHERE td.escola_id=p_school AND td.turma_id=p_turma AND td.curso_matriz_id=p_matrix AND td.professor_id IS NULL AND cm.ativo;
 SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.slot_id),'[]') INTO v_history FROM public.quadro_horarios q
 WHERE q.escola_id=p_school AND q.turma_id=p_peer AND q.versao_id=(v_official->>p_peer::text)::uuid
  AND q.disciplina_id=v_subject AND q.professor_id=p_professor AND q.aula_conjunta_turma_id IS NULL;
 v_expected_count:=jsonb_array_length(v_history);
 IF v_expected_count NOT BETWEEN 1 AND 10 OR
    (SELECT count(*) FROM public.quadro_horarios q WHERE q.escola_id=p_school AND q.turma_id=p_peer
     AND q.versao_id=(v_official->>p_peer::text)::uuid AND q.disciplina_id=v_subject) <> v_expected_count
 OR EXISTS(SELECT 1 FROM public.quadro_horarios q JOIN public.horario_versoes v ON v.id=q.versao_id AND v.escola_id=q.escola_id AND v.turma_id=q.turma_id
   WHERE q.escola_id=p_school AND q.turma_id=p_turma AND q.disciplina_id=v_subject AND v.status IN ('draft','publicada')
    AND (q.professor_id IS NOT NULL OR q.aula_conjunta_turma_id IS NOT NULL))
 OR EXISTS(SELECT 1 FROM public.quadro_horarios q JOIN public.horario_versoes v ON v.id=q.versao_id AND v.escola_id=q.escola_id AND v.turma_id=q.turma_id
   WHERE q.escola_id=p_school AND q.aula_conjunta_turma_id=p_turma AND q.disciplina_id=v_subject AND v.status IN ('draft','publicada'))
 THEN RAISE EXCEPTION 'JOINT_REPAIR_PLAN_INVALID' USING ERRCODE='PT409'; END IF;
 -- This P0 repairs the confirmed case where the working History slots already
 -- match the peer, without publishing unrelated rows from that version.
 IF v_draft IS NOT NULL AND (
  (SELECT count(*) FROM public.quadro_horarios q WHERE q.escola_id=p_school AND q.turma_id=p_turma AND q.versao_id=v_draft AND q.disciplina_id=v_subject)<>v_expected_count
  OR EXISTS(SELECT 1 FROM jsonb_populate_recordset(NULL::public.quadro_horarios,v_history) h
    WHERE NOT EXISTS(SELECT 1 FROM public.quadro_horarios q WHERE q.escola_id=p_school AND q.turma_id=p_turma
     AND q.versao_id=v_draft AND q.disciplina_id=v_subject AND q.slot_id=h.slot_id AND q.sala_id IS NOT DISTINCT FROM h.sala_id))
 ) THEN RAISE EXCEPTION 'JOINT_REPAIR_DRAFT_CHANGED' USING ERRCODE='PT409'; END IF;
 SELECT count(*) INTO v_mapped FROM jsonb_to_recordset(p_moves) m(item_id uuid,destination uuid,turma_id uuid)
 JOIN public.quadro_horarios q ON q.id=m.item_id AND q.escola_id=p_school AND q.turma_id=m.turma_id
  AND q.versao_id=(v_official->>m.turma_id::text)::uuid
 JOIN public.horario_slots curr ON curr.id=q.slot_id AND curr.escola_id=q.escola_id
 JOIN public.horario_slots dest ON dest.id=m.destination AND dest.escola_id=q.escola_id AND dest.retired_at IS NULL
   AND NOT coalesce(dest.is_intervalo,false) AND dest.turno_id=curr.turno_id AND dest.fim-dest.inicio=curr.fim-curr.inicio
 WHERE NOT(q.turma_id=p_turma AND q.disciplina_id=v_subject);
 IF v_mapped<>jsonb_array_length(p_moves) THEN RAISE EXCEPTION 'JOINT_REPAIR_PLAN_INVALID' USING ERRCODE='PT409'; END IF;
 -- For a shared lesson being moved, all published participants must move to
 -- the same time. Catch the inbound edge even when the old overlap vanishes.
 IF EXISTS(
  WITH moves AS (SELECT * FROM jsonb_to_recordset(p_moves) m(item_id uuid,destination uuid,turma_id uuid))
  SELECT 1 FROM moves m JOIN public.quadro_horarios q ON q.id=m.item_id AND q.escola_id=p_school
  JOIN public.horario_slots src ON src.id=q.slot_id AND src.escola_id=p_school
  JOIN public.quadro_horarios peer ON peer.escola_id=p_school AND peer.turma_id<>q.turma_id
    AND (peer.aula_conjunta_turma_id=q.turma_id OR q.aula_conjunta_turma_id=peer.turma_id)
    AND peer.professor_id=q.professor_id AND peer.disciplina_id=q.disciplina_id AND peer.sala_id IS NOT DISTINCT FROM q.sala_id
  JOIN public.horario_versoes pv ON (pv.id,pv.escola_id,pv.turma_id)=(peer.versao_id,peer.escola_id,peer.turma_id) AND pv.status='publicada'
  JOIN public.horario_slots ps ON ps.id=peer.slot_id AND ps.escola_id=p_school AND (ps.dia_semana,ps.inicio,ps.fim)=(src.dia_semana,src.inicio,src.fim)
  JOIN public.horario_slots dst ON dst.id=m.destination AND dst.escola_id=p_school
  LEFT JOIN moves pm ON pm.item_id=peer.id
  LEFT JOIN public.horario_slots pds ON pds.id=pm.destination AND pds.escola_id=p_school
  WHERE (dst.dia_semana,dst.inicio,dst.fim) IS DISTINCT FROM (pds.dia_semana,pds.inicio,pds.fim)
 ) THEN RAISE EXCEPTION 'JOINT_REPAIR_SHARED_PEER_CHANGED' USING ERRCODE='PT409'; END IF;
 FOREACH v_t IN ARRAY v_turmas LOOP
  CONTINUE WHEN v_t=p_peer;
  v_original:=(v_official->>v_t::text)::uuid;
  INSERT INTO public.horario_versoes(escola_id,turma_id,status) VALUES(p_school,v_t,'draft') RETURNING id INTO v_target;
  INSERT INTO public.quadro_horarios(escola_id,turma_id,versao_id,slot_id,disciplina_id,professor_id,sala_id,aula_conjunta_turma_id)
   SELECT p_school,v_t,v_target,coalesce(m.destination,q.slot_id),q.disciplina_id,q.professor_id,q.sala_id,q.aula_conjunta_turma_id
   FROM public.quadro_horarios q LEFT JOIN jsonb_to_recordset(p_moves) m(item_id uuid,destination uuid,turma_id uuid)
    ON m.item_id=q.id AND m.turma_id=q.turma_id
   WHERE q.escola_id=p_school AND q.turma_id=v_t AND q.versao_id=v_original
    AND NOT(v_t=p_turma AND q.disciplina_id=v_subject);
  IF v_t=p_turma THEN
    INSERT INTO public.quadro_horarios(escola_id,turma_id,versao_id,slot_id,disciplina_id,professor_id,sala_id,aula_conjunta_turma_id)
    SELECT p_school,p_turma,v_target,q.slot_id,v_subject,p_professor,q.sala_id,p_peer
    FROM jsonb_populate_recordset(NULL::public.quadro_horarios,v_history) q;
  END IF;
  v_map:=v_map||jsonb_build_object(v_t::text,v_target);
 END LOOP;
 -- Change only the matching draft subject. All unrelated edits remain drafts.
 IF v_draft IS NOT NULL THEN
  UPDATE public.quadro_horarios q SET aula_conjunta_turma_id=p_peer
  WHERE q.escola_id=p_school AND q.turma_id=p_turma AND q.versao_id=v_draft AND q.disciplina_id=v_subject;
 END IF;
 SET CONSTRAINTS internal.trg_teacher_timetable_sync_flush DEFERRED;
 SELECT to_jsonb(r) INTO STRICT v_assignment FROM public.assign_professor_turma_disciplina_atomic(p_school,p_turma,p_matrix,p_professor) r;
 -- Keep original rows exactly where they are; replace only official pointers.
 UPDATE public.horario_versoes v SET status='arquivada',updated_at=now()
 WHERE v.escola_id=p_school AND v.status='publicada' AND v_map ? v.turma_id::text AND v.id=(v_official->>v.turma_id::text)::uuid;
 WHILE v_map<>'{}'::jsonb LOOP
   v_progress:=false;
   FOR v_item IN SELECT key::uuid AS turma_id,value::uuid AS versao_id FROM jsonb_each_text(v_map) ORDER BY key LOOP
    CONTINUE WHEN EXISTS(SELECT 1 FROM public.quadro_horarios q WHERE q.escola_id=p_school AND q.versao_id=v_item.versao_id
      AND v_map ? q.aula_conjunta_turma_id::text);
    PERFORM public.publish_horario_versao(p_school,v_item.turma_id,v_item.versao_id);
    v_published:=v_published||jsonb_build_object(v_item.turma_id::text,v_item.versao_id);
    v_map:=v_map-v_item.turma_id::text;
    v_progress:=true;
   END LOOP;
   IF NOT v_progress THEN RAISE EXCEPTION 'JOINT_REPAIR_SHARED_PEER_CHANGED' USING ERRCODE='PT409'; END IF;
 END LOOP;
 -- The canonical queue still runs and checks the resulting official/draft;
 -- do not delete, suppress or bypass it.
 SET CONSTRAINTS internal.trg_teacher_timetable_sync_flush IMMEDIATE;
 SET CONSTRAINTS internal.trg_teacher_timetable_sync_flush DEFERRED;
 RETURN jsonb_build_object('assignment',v_assignment,'published',v_published,'joint_slots',v_expected_count);
END $f$;
REVOKE ALL ON FUNCTION internal.pedagogical_joint_coordinated_apply_v1(uuid,uuid,uuid,uuid,uuid,uuid,jsonb,jsonb)
 FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
