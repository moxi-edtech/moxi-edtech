-- Forward-only after #755. Explicit confirmation and canonical assignment share one transaction.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $guard$
BEGIN
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='internal.flush_teacher_timetable_sync()'::regprocedure) IS DISTINCT FROM '6796fae61fb474b269828ec721db5903' THEN
  RAISE EXCEPTION 'Joint first assignment: timetable writer drift';
 END IF;
END $guard$;

-- This is transaction-local intent on the existing private queue, not a second assignment record.
ALTER TABLE internal.teacher_timetable_sync_queue
  ADD COLUMN joint_intent jsonb,
  ADD COLUMN joint_actor_id uuid;

CREATE FUNCTION public.pedagogical_joint_first_assignment_v1(
  p_escola_id uuid,p_turma_id uuid,p_matrix uuid,p_professor uuid,p_confirm jsonb DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $fn$
DECLARE v_year uuid; v_subject uuid; v_plan jsonb; v_result jsonb; v_caps jsonb;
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
   LIMIT 31
 )
 SELECT CASE WHEN count(*) BETWEEN 1 AND 30 AND bool_and(eligible AND peers=1)
     THEN jsonb_agg(to_jsonb(c)-'eligible'-'peers' ORDER BY item_id,peer_item_id) END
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
       AND (v.status='publicada' OR q.id=(i->>'item_id')::uuid)
   )
 ) THEN RAISE EXCEPTION 'JOINT_ASSIGNMENT_NOT_PERSISTED' USING ERRCODE='PT409'; END IF;
 SET CONSTRAINTS internal.trg_teacher_timetable_sync_flush DEFERRED;
 RETURN v_result;
END $fn$;
REVOKE ALL ON FUNCTION public.pedagogical_joint_first_assignment_v1(uuid,uuid,uuid,uuid,jsonb) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.pedagogical_joint_first_assignment_v1(uuid,uuid,uuid,uuid,jsonb) TO authenticated;

-- Only authenticated, scope-bound intent supplied by the wrapper can annotate rows.
-- No GUC, no caller-supplied writes; the original overlap and official guards still run.
DO $patch$
DECLARE v_old text; v_new text;
BEGIN
 SELECT pg_get_functiondef('internal.flush_teacher_timetable_sync()'::regprocedure) INTO v_old;
 v_new:=v_old;
 v_new:=replace(v_new,'      IF EXISTS (
        SELECT 1 FROM public.quadro_horarios q
        JOIN public.horario_versoes hv ON hv.id=q.versao_id AND hv.escola_id=q.escola_id AND hv.turma_id=q.turma_id AND hv.status=''draft''
        JOIN public.horario_slots qs', $part$      UPDATE public.quadro_horarios q SET aula_conjunta_turma_id=(a.item->>'peer_turma_id')::uuid
      FROM jsonb_array_elements(v_queued.joint_intent) a(item)
      WHERE v_queued.joint_actor_id=auth.uid()
        AND a.item->>'versao'='draft' AND q.escola_id=NEW.escola_id AND q.turma_id=NEW.turma_id AND q.disciplina_id=v_queued.disciplina_id
        AND q.id=(a.item->>'item_id')::uuid AND q.professor_id IS NULL AND q.aula_conjunta_turma_id IS NULL;
      IF EXISTS (
        SELECT 1 FROM public.quadro_horarios q
        JOIN public.horario_versoes hv ON hv.id=q.versao_id AND hv.escola_id=q.escola_id AND hv.turma_id=q.turma_id AND hv.status='draft'
        JOIN public.horario_slots qs$part$);
 IF v_new=v_old THEN RAISE EXCEPTION 'Draft joint adapter did not reconcile'; END IF;
 v_old:=v_new;
 v_new:=replace(v_new,'''aula_conjunta_turma_id'',q.aula_conjunta_turma_id,
          ''professor_id'',CASE', $part$'aula_conjunta_turma_id',coalesce((SELECT (a.item->>'peer_turma_id')::uuid
           FROM internal.teacher_timetable_sync_queue j CROSS JOIN LATERAL jsonb_array_elements(j.joint_intent) a(item)
           WHERE j.transaction_id=NEW.transaction_id AND j.joint_actor_id=auth.uid() AND j.escola_id=q.escola_id
             AND j.turma_id=q.turma_id AND j.disciplina_id=q.disciplina_id
             AND v_map ? q.disciplina_id::text
             AND a.item->>'versao'='publicada' AND q.id=(a.item->>'item_id')::uuid), q.aula_conjunta_turma_id),
          'professor_id',CASE$part$);
 IF v_new=v_old THEN RAISE EXCEPTION 'Official joint adapter did not reconcile'; END IF;
 EXECUTE v_new;
END $patch$;
COMMIT;
