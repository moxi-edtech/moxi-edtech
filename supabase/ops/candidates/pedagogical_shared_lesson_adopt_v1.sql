-- Forward-only canonical registration of explicitly linked *official* lessons.
-- No timetable publication, pupil/attendance reconstruction, or draft changes.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE FUNCTION public.pedagogical_shared_lesson_adopt_v1(
 p_school uuid,p_year uuid,p_primary uuid,p_secondary uuid,p_subject uuid,p_confirmation text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $adopt$
DECLARE
 v_anchor uuid; v_anchors uuid[]; v_members uuid[]; v_member uuid;
 v_teacher uuid; v_room uuid; v_first boolean:=true;
 v_grade integer; v_snap jsonb; v_member_rows jsonb:='[]'; v_slots jsonb:='[]';
 v_anchor_slots uuid[]; v_slots_for_member uuid[];
 v_anchor_slot uuid; v_anchor_count int; v_pos int;
 v_plan jsonb; v_digest text; v_group uuid; v_now timestamptz; c record;
 v_existing uuid[]; v_existing_group uuid; v_existing_row internal.shared_lesson_groups%ROWTYPE;
 v_blocked constant jsonb:='{"status":"blocked"}';
BEGIN
 PERFORM internal.assert_shared_lesson_actor(p_school);
 IF p_year IS NULL OR p_primary IS NULL OR p_secondary IS NULL OR p_primary=p_secondary OR p_subject IS NULL
 OR (p_confirmation IS NOT NULL AND p_confirmation !~ '^[a-f0-9]{32}$')
 THEN RAISE EXCEPTION 'SHARED_LESSON_INVALID' USING ERRCODE='22023'; END IF;
 PERFORM internal.assert_shared_lesson_scope(p_school,p_year,p_primary,p_secondary);

 -- Both paths use the same discovery. Only an explicit, current confirmation
 -- takes the writers' school/row locks; stale plans are never retried.
 IF p_confirmation IS NOT NULL THEN
   IF current_setting('transaction_isolation')<>'read committed'
    OR NOT pg_try_advisory_xact_lock(hashtextextended('klasse:teacher-assign:'||p_school::text,0))
    OR NOT pg_try_advisory_xact_lock(hashtextextended('horarios:'||p_school::text,0))
   THEN RAISE EXCEPTION 'SHARED_LESSON_RETRY' USING ERRCODE='40001'; END IF;
   PERFORM public.horario_guard_row_lock(p_school);
   PERFORM 1 FROM public.anos_letivos WHERE id=p_year AND escola_id=p_school AND ativo AND arquivado_em IS NULL FOR SHARE;
   IF NOT FOUND THEN RAISE EXCEPTION 'SHARED_LESSON_STALE' USING ERRCODE='PT409'; END IF;
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.anos_letivos WHERE id=p_year AND escola_id=p_school AND ativo AND arquivado_em IS NULL)
 THEN RETURN v_blocked; END IF;

 -- Never infer from a matching clock alone. One of the explicitly selected
 -- turmas must carry a published pointer to the other.
 SELECT array_agg(DISTINCT q.aula_conjunta_turma_id) INTO v_anchors
 FROM public.quadro_horarios q
 JOIN public.horario_versoes v ON (v.id,v.escola_id,v.turma_id)=(q.versao_id,q.escola_id,q.turma_id) AND v.status='publicada'
 JOIN public.turmas t ON (t.id,t.escola_id)=(q.turma_id,q.escola_id) AND t.ano_letivo_id=p_year AND t.session_id=p_year
 WHERE q.escola_id=p_school AND q.disciplina_id=p_subject
 AND ((q.turma_id=p_primary AND q.aula_conjunta_turma_id=p_secondary)
   OR (q.turma_id=p_secondary AND q.aula_conjunta_turma_id=p_primary));
 IF coalesce(cardinality(v_anchors),0)=0 THEN RETURN '{"status":"none"}'::jsonb; END IF;
 IF cardinality(v_anchors)<>1 THEN RETURN v_blocked; END IF;
 v_anchor:=v_anchors[1];

 SELECT array_agg(DISTINCT q.turma_id ORDER BY q.turma_id) INTO v_members
 FROM public.quadro_horarios q
 JOIN public.horario_versoes v ON (v.id,v.escola_id,v.turma_id)=(q.versao_id,q.escola_id,q.turma_id) AND v.status='publicada'
 JOIN public.turmas t ON (t.id,t.escola_id)=(q.turma_id,q.escola_id) AND t.ano_letivo_id=p_year AND t.session_id=p_year
 WHERE q.escola_id=p_school AND q.disciplina_id=p_subject AND q.aula_conjunta_turma_id=v_anchor;
 v_members:=array_append(v_members,v_anchor);
 IF cardinality(v_members) NOT BETWEEN 2 AND 40 OR NOT p_primary=ANY(v_members) OR NOT p_secondary=ANY(v_members)
 THEN RETURN v_blocked; END IF;

 -- Scope every candidate before disclosing anything about the plan. Retain
 -- unregistered legacy links on ambiguity rather than create a partial group.
 FOR v_member IN SELECT DISTINCT unnest(v_members) ORDER BY 1 LOOP
   PERFORM internal.assert_shared_lesson_turma_scope(p_school,p_year,v_member);
   IF NOT EXISTS(SELECT 1 FROM public.turmas t WHERE t.escola_id=p_school AND t.id=v_member
      AND cc_security.allowed_turma(p_school,t.id,t.ano_letivo) IS TRUE)
   THEN RAISE EXCEPTION 'SHARED_LESSON_FORBIDDEN' USING ERRCODE='42501'; END IF;
 END LOOP;
 IF p_confirmation IS NOT NULL THEN
   PERFORM 1 FROM public.turmas WHERE escola_id=p_school AND id=ANY(v_members)
     ORDER BY id FOR UPDATE;
 END IF;
 SELECT array_agg(DISTINCT m.group_id) INTO v_existing
 FROM internal.shared_lesson_members m WHERE m.school_id=p_school AND m.year_id=p_year AND m.subject_id=p_subject
   AND m.turma_id=ANY(v_members) AND m.left_applied_at IS NULL;
 IF coalesce(cardinality(v_existing),0)>1 THEN RETURN v_blocked; END IF;
 v_existing_group:=v_existing[1];
 IF v_existing_group IS NOT NULL THEN
   IF p_confirmation IS NOT NULL THEN
     SELECT * INTO v_existing_row FROM internal.shared_lesson_groups WHERE id=v_existing_group FOR UPDATE;
   ELSE
     SELECT * INTO v_existing_row FROM internal.shared_lesson_groups WHERE id=v_existing_group;
   END IF;
   IF NOT FOUND OR v_existing_row.valid_until IS NOT NULL OR v_existing_row.anchor_turma_id IS DISTINCT FROM v_anchor
   OR EXISTS(SELECT 1 FROM internal.shared_lesson_members m WHERE m.group_id=v_existing_group
       AND m.left_applied_at IS NULL AND (m.left_at IS NOT NULL OR NOT(m.turma_id=ANY(v_members))))
   OR (SELECT count(*) FROM internal.shared_lesson_members WHERE group_id=v_existing_group AND left_applied_at IS NULL)>=cardinality(v_members)
   OR EXISTS(SELECT 1 FROM internal.shared_lesson_members WHERE group_id=v_existing_group AND left_applied_at IS NOT NULL AND turma_id=ANY(v_members))
   THEN RETURN v_blocked; END IF;
 END IF;
 v_grade:=internal.shared_lesson_grade_number_v1(p_school,p_year,v_anchor);
 IF v_grade IS NULL OR (SELECT count(*) FROM public.turmas WHERE escola_id=p_school AND id=ANY(v_members)
       AND ano_letivo_id=p_year AND session_id=p_year
       AND status_validacao='ativo' AND status_fecho='ABERTO'
       AND internal.shared_lesson_grade_number_v1(p_school,p_year,id)=v_grade)<>cardinality(v_members)
 THEN RETURN v_blocked; END IF;

 -- Any other official pointer on the subject would violate the model's one
 -- group per turma/subject rule, so leave that irregular history alone.
 IF EXISTS(SELECT 1 FROM public.quadro_horarios q
   JOIN public.horario_versoes v ON (v.id,v.escola_id,v.turma_id)=(q.versao_id,q.escola_id,q.turma_id)
   WHERE q.escola_id=p_school AND v.status='publicada' AND q.turma_id=ANY(v_members)
     AND q.disciplina_id=p_subject AND q.aula_conjunta_turma_id IS NOT NULL
     AND (q.turma_id=v_anchor OR q.aula_conjunta_turma_id<>v_anchor))
 THEN RETURN v_blocked; END IF;

 FOR v_member IN SELECT DISTINCT unnest(v_members) ORDER BY 1 LOOP
   v_snap:=internal.shared_lesson_snapshot(p_school,p_year,v_member,p_subject,false);
   IF v_snap->>'official_id' IS NULL OR v_snap->>'matrix_id' IS NULL
     OR coalesce(v_snap->>'revision','') !~ '^[a-f0-9]{32}$' OR v_snap->>'professor_id' IS NULL
   THEN RETURN v_blocked; END IF;
   IF NOT EXISTS(SELECT 1 FROM public.turmas t
      JOIN public.turma_disciplinas td ON (td.turma_id,td.escola_id)=(t.id,t.escola_id)
      JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=t.escola_id
       AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id AND cm.disciplina_id=p_subject AND cm.ativo
      JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=t.escola_id AND cc.ano_letivo_id=p_year AND cc.status='published'
      WHERE t.id=v_member AND t.escola_id=p_school
       AND td.curso_matriz_id=(v_snap->>'matrix_id')::uuid AND td.professor_id=(v_snap->>'professor_id')::uuid)
   THEN RETURN v_blocked; END IF;
   v_member_rows:=v_member_rows||jsonb_build_array(jsonb_build_object('turma_id',v_member,
     'revision',v_snap->>'revision','official_id',v_snap->>'official_id','matrix_id',v_snap->>'matrix_id',
     'professor_id',v_snap->>'professor_id'));
   CONTINUE WHEN v_member=v_anchor;
   v_slots_for_member:='{}';
   FOR c IN SELECT q.slot_id,q.professor_id,q.sala_id,h.dia_semana,h.inicio,h.fim,h.retired_at,h.is_intervalo
     FROM public.quadro_horarios q LEFT JOIN public.horario_slots h ON (h.id,h.escola_id)=(q.slot_id,q.escola_id)
     WHERE q.escola_id=p_school AND q.turma_id=v_member AND q.versao_id=(v_snap->>'official_id')::uuid
       AND q.disciplina_id=p_subject AND q.aula_conjunta_turma_id=v_anchor
     ORDER BY h.dia_semana,h.inicio,h.fim,q.slot_id
   LOOP
     IF c.dia_semana IS NULL OR c.retired_at IS NOT NULL OR coalesce(c.is_intervalo,false)
       OR c.professor_id IS NULL OR c.professor_id IS DISTINCT FROM (v_snap->>'professor_id')::uuid OR c.fim<=c.inicio
     THEN RETURN v_blocked; END IF;
     IF v_first THEN v_teacher:=c.professor_id; v_room:=c.sala_id; v_first:=false; END IF;
     IF c.professor_id IS DISTINCT FROM v_teacher OR c.sala_id IS DISTINCT FROM v_room THEN RETURN v_blocked; END IF;
     SELECT count(*), (array_agg(q.slot_id))[1] INTO v_anchor_count,v_anchor_slot
     FROM public.quadro_horarios q
     JOIN public.horario_versoes v ON (v.id,v.escola_id,v.turma_id)=(q.versao_id,q.escola_id,q.turma_id)
     JOIN public.horario_slots h ON (h.id,h.escola_id)=(q.slot_id,q.escola_id)
     WHERE q.escola_id=p_school AND q.turma_id=v_anchor AND v.status='publicada'
       AND q.disciplina_id=p_subject AND q.professor_id=v_teacher
       AND q.sala_id IS NOT DISTINCT FROM v_room AND q.aula_conjunta_turma_id IS NULL
       AND h.retired_at IS NULL AND NOT coalesce(h.is_intervalo,false)
       AND (h.dia_semana,h.inicio,h.fim)=(c.dia_semana,c.inicio,c.fim);
     IF v_anchor_count<>1 OR v_anchor_slot=ANY(v_slots_for_member) THEN RETURN v_blocked; END IF;
     v_slots_for_member:=array_append(v_slots_for_member,v_anchor_slot);
     v_pos:=cardinality(v_slots_for_member);
     IF v_pos>30 THEN RETURN v_blocked; END IF;
     v_slots:=v_slots||jsonb_build_array(jsonb_build_object('turma_id',v_member,'slot_id',c.slot_id,
       'occurrence_no',v_pos,'day',c.dia_semana,'start',c.inicio,'end',c.fim));
   END LOOP;
   IF cardinality(v_slots_for_member)=0 THEN RETURN v_blocked; END IF;
   IF v_anchor_slots IS NULL THEN v_anchor_slots:=v_slots_for_member;
   ELSIF v_anchor_slots IS DISTINCT FROM v_slots_for_member THEN RETURN v_blocked; END IF;
 END LOOP;
 IF v_teacher IS NULL OR EXISTS(SELECT 1 FROM jsonb_array_elements(v_member_rows) m
       WHERE m->>'professor_id' IS DISTINCT FROM v_teacher::text)
 THEN RETURN v_blocked; END IF;
 FOR v_pos IN 1..cardinality(v_anchor_slots) LOOP
   SELECT dia_semana,inicio,fim INTO c FROM public.horario_slots WHERE escola_id=p_school AND id=v_anchor_slots[v_pos];
   v_slots:=v_slots||jsonb_build_array(jsonb_build_object('turma_id',v_anchor,'slot_id',v_anchor_slots[v_pos],
     'occurrence_no',v_pos,'day',c.dia_semana,'start',c.inicio,'end',c.fim));
 END LOOP;
 -- Adding a newly confirmed official peer to an existing group must retain
 -- every previous occurrence number and member. Never infer an edited group
 -- or collapse its history into a freshly numbered group.
 IF v_existing_group IS NOT NULL THEN
   IF v_existing_row.professor_id IS DISTINCT FROM v_teacher OR v_existing_row.room_id IS DISTINCT FROM v_room
     OR (SELECT count(*) FROM internal.shared_lesson_group_slots WHERE group_id=v_existing_group AND turma_id=v_anchor)<>cardinality(v_anchor_slots)
     OR EXISTS(SELECT 1 FROM unnest(v_anchor_slots) slot WHERE NOT EXISTS(
       SELECT 1 FROM internal.shared_lesson_group_slots g WHERE g.group_id=v_existing_group AND g.turma_id=v_anchor AND g.slot_id=slot))
   THEN RETURN v_blocked; END IF;
   SELECT jsonb_agg(x.value||jsonb_build_object('occurrence_no',g.occurrence_no) ORDER BY x.ordinality)
     INTO v_slots
   FROM jsonb_array_elements(v_slots) WITH ORDINALITY x(value,ordinality)
   JOIN internal.shared_lesson_group_slots g ON g.group_id=v_existing_group AND g.turma_id=v_anchor
     AND g.slot_id=v_anchor_slots[(x.value->>'occurrence_no')::int];
   IF EXISTS(
     SELECT 1 FROM internal.shared_lesson_members m
     JOIN internal.shared_lesson_group_slots g ON g.group_id=m.group_id AND g.turma_id=m.turma_id
     WHERE m.group_id=v_existing_group AND m.left_applied_at IS NULL AND NOT EXISTS(
       SELECT 1 FROM jsonb_to_recordset(v_slots) n(turma_id uuid,slot_id uuid,occurrence_no int)
       WHERE (n.turma_id,n.slot_id,n.occurrence_no)=(g.turma_id,g.slot_id,g.occurrence_no)))
   OR EXISTS(SELECT 1 FROM internal.shared_lesson_members m
      JOIN jsonb_to_recordset(v_slots) n(turma_id uuid,slot_id uuid,occurrence_no int) USING(turma_id)
      WHERE m.group_id=v_existing_group AND m.left_applied_at IS NULL AND NOT EXISTS(
      SELECT 1 FROM internal.shared_lesson_group_slots g WHERE g.group_id=m.group_id
      AND (g.turma_id,g.slot_id,g.occurrence_no)=(n.turma_id,n.slot_id,n.occurrence_no)))
   OR EXISTS(SELECT 1 FROM internal.shared_lesson_members m
      JOIN jsonb_to_recordset(v_member_rows) n(turma_id uuid,matrix_id uuid) USING(turma_id)
      WHERE m.group_id=v_existing_group AND m.left_applied_at IS NULL AND m.matrix_id<>n.matrix_id)
   THEN RETURN v_blocked; END IF;
 END IF;
 v_plan:=jsonb_build_object('existing_group_id',v_existing_group,'school_id',p_school,'year_id',p_year,'subject_id',p_subject,'anchor_id',v_anchor,
   'professor_id',v_teacher,'room_id',v_room,'members',v_member_rows,'slots',v_slots,
   'occurrence_count',cardinality(v_anchor_slots));
 v_digest:=md5(v_plan::text||auth.uid()::text);
 IF p_confirmation IS NULL THEN RETURN v_plan||jsonb_build_object('status','ready','confirmation',v_digest); END IF;
 IF p_confirmation IS DISTINCT FROM v_digest THEN RAISE EXCEPTION 'SHARED_LESSON_STALE' USING ERRCODE='PT409'; END IF;

 v_now:=clock_timestamp();
 IF v_existing_group IS NULL THEN
   INSERT INTO internal.shared_lesson_groups(school_id,year_id,subject_id,anchor_turma_id,professor_id,room_id,valid_from,created_by)
   VALUES(p_school,p_year,p_subject,v_anchor,v_teacher,v_room,v_now,auth.uid()) RETURNING id INTO v_group;
 ELSE v_group:=v_existing_group; END IF;
 INSERT INTO internal.shared_lesson_members(group_id,turma_id,school_id,year_id,subject_id,matrix_id,is_anchor,joined_at,joined_version_id)
 SELECT v_group,m.turma_id,p_school,p_year,p_subject,m.matrix_id,m.turma_id=v_anchor,v_now,m.official_id
 FROM jsonb_to_recordset(v_member_rows) m(turma_id uuid,matrix_id uuid,official_id uuid)
 WHERE NOT EXISTS(SELECT 1 FROM internal.shared_lesson_members old WHERE old.group_id=v_group AND old.turma_id=m.turma_id);
 INSERT INTO internal.shared_lesson_group_slots(group_id,occurrence_no,turma_id,slot_id)
 SELECT v_group,s.occurrence_no,s.turma_id,s.slot_id FROM jsonb_to_recordset(v_slots) s(occurrence_no integer,turma_id uuid,slot_id uuid)
 WHERE NOT EXISTS(SELECT 1 FROM internal.shared_lesson_group_slots old WHERE old.group_id=v_group AND old.turma_id=s.turma_id AND old.occurrence_no=s.occurrence_no);
 FOR c IN SELECT * FROM jsonb_to_recordset(v_member_rows) m(turma_id uuid,official_id uuid) LOOP
   PERFORM internal.assert_shared_lesson_member_board(v_group,p_school,p_subject,v_teacher,v_room,v_anchor,c.turma_id,c.turma_id=v_anchor,c.official_id);
 END LOOP;
 RETURN jsonb_build_object('status','adopted','group_id',v_group);
END
$adopt$;
REVOKE ALL ON FUNCTION public.pedagogical_shared_lesson_adopt_v1(uuid,uuid,uuid,uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.pedagogical_shared_lesson_adopt_v1(uuid,uuid,uuid,uuid,uuid,text) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
