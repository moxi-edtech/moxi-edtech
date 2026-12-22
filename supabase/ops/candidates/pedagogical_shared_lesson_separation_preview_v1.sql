-- Incremental read-only companion to pedagogical_shared_lesson_write_v1.
-- Allocation is the same as a write with an empty slot-pair list. To commit
-- Requires the existing matricula_curricular_eligible_v1 attendance predicate.
-- exactly what was previewed, submit the returned slot pairs and revisions
-- through the existing writer; availability is rechecked in its transaction.
BEGIN;

CREATE FUNCTION public.pedagogical_shared_lesson_separation_preview_v1(
 p_school uuid,p_year uuid,p_group uuid,p_leaving_turma uuid,p_effective_from timestamptz
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $fn$
DECLARE
 grp internal.shared_lesson_groups%ROWTYPE;
 member record;
 item record;
 v_now timestamptz:=statement_timestamp();
 v_primary uuid;
 v_members uuid[];
 v_remaining uuid[];
 v_offering uuid;
 v_count bigint;
 v_counts jsonb:='{}'::jsonb;
 v_snapshot jsonb;
 v_revisions jsonb:='{}'::jsonb;
 v_destinations jsonb;
 v_rows jsonb:='[]'::jsonb;
 v_wall timestamp;
 v_first timestamp;
BEGIN
 PERFORM internal.assert_shared_lesson_actor(p_school);
 PERFORM internal.assert_shared_lesson_school_scope(p_school);
 IF p_year IS NULL OR p_group IS NULL OR p_leaving_turma IS NULL
    OR p_effective_from IS NULL OR NOT isfinite(p_effective_from)
 THEN RAISE EXCEPTION 'SHARED_LESSON_INVALID' USING ERRCODE='22023'; END IF;
 IF NOT EXISTS (SELECT 1 FROM public.anos_letivos
   WHERE id=p_year AND escola_id=p_school AND ativo AND arquivado_em IS NULL)
 THEN RAISE EXCEPTION 'SHARED_LESSON_STALE' USING ERRCODE='PT409'; END IF;
 SELECT * INTO grp FROM internal.shared_lesson_groups
  WHERE id=p_group AND school_id=p_school AND year_id=p_year AND valid_until IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'SHARED_LESSON_GROUP_STALE' USING ERRCODE='PT409'; END IF;
 SELECT array_agg(turma_id ORDER BY turma_id) INTO v_members
  FROM internal.shared_lesson_members WHERE group_id=grp.id AND left_applied_at IS NULL;
 IF coalesce(cardinality(v_members),0)<2 OR NOT (p_leaving_turma=ANY(v_members))
    OR NOT (grp.anchor_turma_id=ANY(v_members))
 THEN RAISE EXCEPTION 'SHARED_LESSON_GROUP_STALE' USING ERRCODE='PT409'; END IF;
 -- Authorize every member before exposing the plan or reasons it cannot proceed.
 FOR member IN SELECT unnest(v_members) AS turma_id LOOP
   PERFORM internal.assert_shared_lesson_turma_scope(p_school,p_year,member.turma_id);
 END LOOP;
 IF EXISTS (SELECT 1 FROM internal.shared_lesson_members
   WHERE group_id=grp.id AND left_at IS NOT NULL AND left_applied_at IS NULL)
 THEN RAISE EXCEPTION 'SHARED_LESSON_SEPARATION_PENDING' USING ERRCODE='PT409'; END IF;
 IF p_effective_from<v_now-interval '1 minute'
 THEN RAISE EXCEPTION 'SHARED_LESSON_EFFECTIVE_IN_PAST' USING ERRCODE='PT409'; END IF;
 IF p_effective_from>coalesce(internal.shared_lesson_year_end(p_school,p_year),v_now+interval '1 year')
 THEN RAISE EXCEPTION 'SHARED_LESSON_EFFECTIVE_TOO_FAR' USING ERRCODE='PT409'; END IF;

 IF grp.anchor_turma_id<>p_leaving_turma THEN v_primary:=grp.anchor_turma_id;
 ELSE
   SELECT id INTO v_primary FROM unnest(v_members) t(id) WHERE id<>p_leaving_turma ORDER BY id LIMIT 1;
 END IF;
 v_remaining:=array_remove(v_members,p_leaving_turma);
 FOR member IN SELECT turma_id,matrix_id FROM internal.shared_lesson_members
   WHERE group_id=grp.id AND left_applied_at IS NULL ORDER BY turma_id
 LOOP
   IF NOT EXISTS (SELECT 1 FROM public.turmas WHERE id=member.turma_id AND escola_id=p_school
     AND ano_letivo_id=p_year AND session_id=p_year AND status_validacao='ativo' AND status_fecho='ABERTO')
   THEN RAISE EXCEPTION 'SHARED_LESSON_STALE' USING ERRCODE='PT409'; END IF;
   v_snapshot:=internal.shared_lesson_snapshot(p_school,p_year,member.turma_id,grp.subject_id,true);
   IF v_snapshot->>'professor_id' IS DISTINCT FROM grp.professor_id::text
      OR v_snapshot->>'matrix_id' IS DISTINCT FROM member.matrix_id::text
   THEN RAISE EXCEPTION 'SHARED_LESSON_OFFERING_OR_TEACHER_CHANGED' USING ERRCODE='PT409'; END IF;
   PERFORM internal.assert_shared_lesson_member_board(grp.id,p_school,grp.subject_id,grp.professor_id,
     grp.room_id,grp.anchor_turma_id,member.turma_id,member.turma_id=grp.anchor_turma_id,
     (v_snapshot->>'official_id')::uuid);
   v_revisions:=v_revisions||jsonb_build_object(member.turma_id,v_snapshot->>'revision');
   -- Match the canonical attendance roster, not profile/class display data.
   -- Confirm the exact course offer before counting curriculum-eligible,
   -- active registrations; never return a pupil name, ID, or individual row.
   BEGIN
     SELECT td.id INTO STRICT v_offering
       FROM public.turma_disciplinas td
       JOIN public.turmas t ON t.escola_id=td.escola_id AND t.id=td.turma_id
       JOIN public.curso_matriz cm ON cm.escola_id=td.escola_id AND cm.id=td.curso_matriz_id
         AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id
       JOIN public.curso_curriculos cc ON cc.escola_id=cm.escola_id
         AND cc.id=cm.curso_curriculo_id AND cc.ano_letivo_id=p_year
       WHERE td.escola_id=p_school AND td.turma_id=member.turma_id AND td.curso_matriz_id=member.matrix_id
         AND td.professor_id=grp.professor_id AND cm.disciplina_id=grp.subject_id
         AND cm.ativo AND cc.status='published'
         AND cc_security.allowed_turma(p_school,t.id,t.ano_letivo);
   EXCEPTION WHEN no_data_found OR too_many_rows THEN
     RAISE EXCEPTION 'SHARED_LESSON_OFFERING_OR_TEACHER_CHANGED' USING ERRCODE='PT409';
   END;
   SELECT count(*) INTO v_count FROM public.matriculas m
    WHERE m.escola_id=p_school AND m.turma_id=member.turma_id AND m.session_id=p_year
      AND m.ativo AND m.status IN ('ativo','ativa','active')
      AND internal.matricula_curricular_eligible_v1(p_school,m.id,v_offering);
   v_counts:=v_counts||jsonb_build_object(member.turma_id,v_count);

 END LOOP;

 v_destinations:=internal.allocate_shared_lesson_destinations(
   p_school,grp.id,grp.subject_id,v_primary,p_leaving_turma,grp.professor_id,grp.room_id);
 v_wall:=p_effective_from AT TIME ZONE 'Africa/Luanda';
 FOR item IN
   SELECT d.*,s.dia_semana AS source_day,s.inicio AS source_start,s.fim AS source_end,
      dest.dia_semana AS target_day,dest.inicio AS target_start,dest.fim AS target_end
   FROM jsonb_to_recordset(v_destinations)
     d(occurrence_no integer,primary_slot_id uuid,secondary_slot_id uuid)
   JOIN internal.shared_lesson_group_slots gs ON gs.group_id=grp.id
     AND gs.turma_id=p_leaving_turma AND gs.occurrence_no=d.occurrence_no
   JOIN public.horario_slots s ON s.id=gs.slot_id AND s.escola_id=p_school
   JOIN public.horario_slots dest ON dest.id=d.secondary_slot_id AND dest.escola_id=p_school
   ORDER BY d.occurrence_no
 LOOP
   IF EXISTS (SELECT 1 FROM public.quadro_horarios q
     JOIN public.horario_versoes v ON (v.id,v.escola_id,v.turma_id)=(q.versao_id,q.escola_id,q.turma_id)
     WHERE q.escola_id=p_school AND q.turma_id=p_leaving_turma
       AND v.status='publicada' AND q.slot_id=item.secondary_slot_id)
   THEN RAISE EXCEPTION 'SHARED_LESSON_DESTINATION_BUSY' USING ERRCODE='PT409'; END IF;
   PERFORM internal.assert_shared_lesson_destination_free(
     p_school,grp.id,grp.subject_id,grp.professor_id,grp.room_id,item.secondary_slot_id,p_leaving_turma);
   v_first:=(v_wall::date + ((item.target_day - extract(isodow FROM v_wall)::int + 7) % 7))
              + item.target_start;
   IF v_first<v_wall THEN v_first:=v_first+interval '7 days'; END IF;
   v_rows:=v_rows||jsonb_build_array(jsonb_build_object(
      'occurrence_no',item.occurrence_no,'primary_slot_id',item.primary_slot_id,
      'secondary_slot_id',item.secondary_slot_id,
      'source',jsonb_build_object('day',item.source_day,'start',item.source_start,'end',item.source_end),
      'destination',jsonb_build_object('day',item.target_day,'start',item.target_start,
         'end',item.target_end,'first_at',v_first AT TIME ZONE 'Africa/Luanda')));
 END LOOP;
 IF jsonb_array_length(v_rows)<>jsonb_array_length(v_destinations)
 THEN RAISE EXCEPTION 'SHARED_LESSON_GROUP_STALE' USING ERRCODE='PT409'; END IF;
 RETURN jsonb_build_object('group_id',grp.id,'primary_turma_id',v_primary,
   'leaving_turma_id',p_leaving_turma,'effective_from',p_effective_from,
   'remaining_turma_ids',v_remaining,'dissolves_group',cardinality(v_remaining)=1,
   'new_anchor_turma_id',CASE WHEN grp.anchor_turma_id=p_leaving_turma AND cardinality(v_remaining)>1
                               THEN v_primary END,
   'counts_by_turma',v_counts,'revisions',v_revisions,'tempos',v_rows);
END $fn$;
REVOKE ALL ON FUNCTION public.pedagogical_shared_lesson_separation_preview_v1(uuid,uuid,uuid,uuid,timestamptz)
 FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.pedagogical_shared_lesson_separation_preview_v1(uuid,uuid,uuid,uuid,timestamptz)
 TO authenticated;

NOTIFY pgrst,'reload schema';
COMMIT;
