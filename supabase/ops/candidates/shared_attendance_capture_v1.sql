-- Must be installed only with the immutable occurrence tables and group writer.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE FUNCTION public.shared_attendance_capture_v1(p_group uuid,p_day date,p_number integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $capture$
DECLARE
 g internal.shared_lesson_groups%ROWTYPE;
 saved internal.shared_attendance_occurrences%ROWTYPE;
 v_school uuid:=public.current_tenant_escola_id();
 v_now timestamptz:=statement_timestamp();
 v_members jsonb;
 v_expected integer;
 v_starts timestamptz;
 v_ends timestamptz;
 v_positions integer;
BEGIN
 IF auth.uid() IS NULL OR public.klasse_auth_session_live() IS DISTINCT FROM true
 OR public.user_has_role_in_school(v_school,ARRAY['professor']) IS DISTINCT FROM true
 OR p_day IS NULL OR p_number IS NULL OR p_number<1
 THEN RAISE EXCEPTION 'SHARED_ATTENDANCE_SCOPE_DENIED' USING ERRCODE='42501'; END IF;

 -- Shared-lesson edits also lock the exact group row before changing its members.
 SELECT * INTO g FROM internal.shared_lesson_groups WHERE id=p_group AND school_id=v_school FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'SHARED_ATTENDANCE_SCOPE_DENIED' USING ERRCODE='42501'; END IF;

 SELECT * INTO saved FROM internal.shared_attendance_occurrences
 WHERE group_id=p_group AND attendance_day=p_day AND occurrence_no=p_number;
 IF FOUND THEN
  IF NOT EXISTS(SELECT 1 FROM public.professores p WHERE p.id=saved.professor_id AND p.escola_id=v_school AND p.profile_id=auth.uid())
  THEN RAISE EXCEPTION 'SHARED_ATTENDANCE_SCOPE_DENIED' USING ERRCODE='42501'; END IF;
 ELSE
  IF NOT EXISTS(SELECT 1 FROM public.professores p WHERE p.id=g.professor_id AND p.escola_id=v_school AND p.profile_id=auth.uid())
  THEN RAISE EXCEPTION 'SHARED_ATTENDANCE_SCOPE_DENIED' USING ERRCODE='42501'; END IF;

  -- #779 retains current recurrence mappings, not their complete time history.
  -- Only capture the current Angola school day; no historical backfill/reconstruction.
  IF p_day IS DISTINCT FROM (v_now AT TIME ZONE 'Africa/Luanda')::date
  OR g.valid_until IS NOT NULL
  OR NOT EXISTS(SELECT 1 FROM public.anos_letivos a WHERE a.id=g.year_id AND a.escola_id=v_school
    AND a.ativo AND a.arquivado_em IS NULL AND p_day BETWEEN a.data_inicio AND a.data_fim)
  THEN RAISE EXCEPTION 'SHARED_ATTENDANCE_UNPROVABLE_SCHEDULE' USING ERRCODE='PT409'; END IF;

  SELECT count(*) INTO v_expected FROM internal.shared_lesson_members m
   WHERE m.group_id=g.id AND m.left_applied_at IS NULL;

  WITH candidates AS (
    SELECT m.turma_id, td.id AS turma_disciplina_id,s.slot_id,v.id AS version_id,
           ((p_day+h.inicio) AT TIME ZONE 'Africa/Luanda') AS starts,
           ((p_day+h.fim) AT TIME ZONE 'Africa/Luanda') AS ends,
           m.joined_at, v.publicado_em
    FROM internal.shared_lesson_members m
    JOIN internal.shared_lesson_group_slots s ON (s.group_id,s.turma_id,s.occurrence_no)=(m.group_id,m.turma_id,p_number)
    JOIN public.turmas t ON t.id=m.turma_id AND t.escola_id=g.school_id AND t.session_id=g.year_id AND t.ano_letivo_id=g.year_id
    JOIN public.horario_versoes v ON v.turma_id=t.id AND v.escola_id=t.escola_id AND v.status='publicada'
    JOIN public.quadro_horarios q ON q.versao_id=v.id AND q.escola_id=t.escola_id AND q.turma_id=t.id
     AND q.slot_id=s.slot_id AND q.disciplina_id=g.subject_id AND q.professor_id=g.professor_id AND q.sala_id IS NOT DISTINCT FROM g.room_id
     AND q.aula_conjunta_turma_id IS NOT DISTINCT FROM CASE WHEN m.is_anchor THEN NULL ELSE g.anchor_turma_id END
    JOIN public.horario_slots h ON h.id=q.slot_id AND h.escola_id=q.escola_id
     AND h.dia_semana=extract(isodow FROM p_day)::integer AND h.retired_at IS NULL AND NOT coalesce(h.is_intervalo,false)
    JOIN public.turma_disciplinas td ON td.turma_id=t.id AND td.escola_id=t.escola_id
     AND td.curso_matriz_id=m.matrix_id AND td.professor_id=g.professor_id
    JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=t.escola_id
     AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id AND cm.disciplina_id=g.subject_id AND cm.ativo
    JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id
     AND cc.ano_letivo_id=g.year_id AND cc.status='published'
    WHERE m.group_id=g.id AND m.school_id=g.school_id AND m.year_id=g.year_id AND m.subject_id=g.subject_id
      AND m.left_applied_at IS NULL AND t.status_fecho='ABERTO' AND t.status_validacao='ativo'
      AND cc_security.allowed_turma(v_school,t.id,t.ano_letivo)
  )
  SELECT jsonb_agg(to_jsonb(c) ORDER BY c.turma_id),count(DISTINCT (starts,ends)),min(starts),min(ends)
    INTO v_members,v_positions,v_starts,v_ends
    FROM candidates c
    WHERE starts<=v_now AND ends>starts AND c.publicado_em<=starts
      -- A planned exit is not effective until the official boards change.
      -- Unapplied members remain eligible even after the proposed cutoff.
      AND g.valid_from<=starts AND c.joined_at<=starts;

  IF v_expected<2 OR coalesce(jsonb_array_length(v_members),0)<>v_expected OR v_positions<>1
     OR (SELECT count(DISTINCT m->>'turma_id') FROM jsonb_array_elements(v_members) AS m)<>v_expected
  THEN RAISE EXCEPTION 'SHARED_ATTENDANCE_UNPROVABLE_SCHEDULE' USING ERRCODE='PT409'; END IF;

  INSERT INTO internal.shared_attendance_occurrences(group_id,school_id,year_id,subject_id,professor_id,attendance_day,occurrence_no,begins_at,ends_at)
  VALUES(g.id,v_school,g.year_id,g.subject_id,g.professor_id,p_day,p_number,v_starts,v_ends) RETURNING * INTO saved;
  INSERT INTO internal.shared_attendance_occurrence_members(occurrence_id,school_id,attendance_day,turma_id,turma_disciplina_id,slot_id,official_version_id)
  SELECT saved.id,v_school,p_day,m.turma_id,m.turma_disciplina_id,m.slot_id,m.version_id
  FROM jsonb_to_recordset(v_members) m(turma_id uuid,turma_disciplina_id uuid,slot_id uuid,version_id uuid);
 END IF;

 -- Recheck current access before returning historical member identifiers.
 IF EXISTS (
   SELECT 1 FROM internal.shared_attendance_occurrence_members m
   LEFT JOIN public.turmas t ON t.id=m.turma_id AND t.escola_id=v_school AND t.session_id=saved.year_id
   LEFT JOIN public.turma_disciplinas td ON td.id=m.turma_disciplina_id AND td.turma_id=t.id AND td.escola_id=v_school
   WHERE m.occurrence_id=saved.id AND (td.professor_id IS DISTINCT FROM saved.professor_id OR
     cc_security.allowed_turma(v_school,t.id,t.ano_letivo) IS DISTINCT FROM true)
 ) THEN RAISE EXCEPTION 'SHARED_ATTENDANCE_SCOPE_DENIED' USING ERRCODE='42501'; END IF;

 RETURN jsonb_build_object('ok',true,'occurrenceId',saved.id,'day',saved.attendance_day,
   'subjectId',saved.subject_id,'yearId',saved.year_id,'professorId',saved.professor_id,
   'startsAt',saved.begins_at,'endsAt',saved.ends_at,'members',(
     SELECT jsonb_agg(jsonb_build_object('turmaId',m.turma_id,'turmaDisciplinaId',m.turma_disciplina_id) ORDER BY m.turma_id)
     FROM internal.shared_attendance_occurrence_members m WHERE m.occurrence_id=saved.id
 ));
END
$capture$;
REVOKE ALL ON FUNCTION public.shared_attendance_capture_v1(uuid,date,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.shared_attendance_capture_v1(uuid,date,integer) TO authenticated;

-- Read-only agenda reference mapping; capture independently revalidates on open.
CREATE FUNCTION public.shared_attendance_agenda_refs_v1(p_year uuid)
RETURNS TABLE(group_id uuid,occurrence_no integer,turma_id uuid,slot_id uuid,subject_id uuid,available_from timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $refs$
 WITH actor_groups AS (
  SELECT g.* FROM internal.shared_lesson_groups g JOIN public.professores pr
   ON pr.id=g.professor_id AND pr.escola_id=g.school_id
  JOIN public.anos_letivos y ON y.id=g.year_id AND y.escola_id=g.school_id AND y.ativo AND y.arquivado_em IS NULL
  WHERE g.school_id=public.current_tenant_escola_id() AND g.year_id=p_year AND g.valid_until IS NULL
   AND pr.profile_id=auth.uid() AND public.klasse_auth_session_live() IS TRUE
   AND public.user_has_role_in_school(g.school_id,ARRAY['professor']) IS TRUE
 ), active_members AS (
  SELECT g.id,g.school_id,g.year_id,g.subject_id,g.professor_id,g.room_id,g.anchor_turma_id,
    m.turma_id,m.is_anchor,m.matrix_id,g.valid_from,m.joined_at
  FROM actor_groups g JOIN internal.shared_lesson_members m ON m.group_id=g.id
  WHERE m.school_id=g.school_id AND m.year_id=g.year_id AND m.subject_id=g.subject_id AND m.left_applied_at IS NULL
 ), matches AS (
  SELECT m.id,s.occurrence_no,m.turma_id,s.slot_id,m.subject_id,h.dia_semana,h.inicio,h.fim,
    greatest(m.valid_from,m.joined_at,v.publicado_em) AS available_from
  FROM active_members m JOIN internal.shared_lesson_group_slots s ON s.group_id=m.id AND s.turma_id=m.turma_id
  JOIN public.turmas t ON t.id=m.turma_id AND t.escola_id=m.school_id AND t.ano_letivo_id=m.year_id AND t.session_id=m.year_id
  JOIN public.horario_versoes v ON v.escola_id=t.escola_id AND v.turma_id=t.id AND v.status='publicada'
  JOIN public.quadro_horarios q ON q.versao_id=v.id AND q.escola_id=m.school_id AND q.turma_id=m.turma_id AND q.slot_id=s.slot_id
    AND q.disciplina_id=m.subject_id AND q.professor_id=m.professor_id AND q.sala_id IS NOT DISTINCT FROM m.room_id
    AND q.aula_conjunta_turma_id IS NOT DISTINCT FROM (CASE WHEN m.is_anchor THEN NULL ELSE m.anchor_turma_id END)
  JOIN public.horario_slots h ON h.id=q.slot_id AND h.escola_id=q.escola_id AND h.retired_at IS NULL AND NOT coalesce(h.is_intervalo,false)
  JOIN public.turma_disciplinas td ON td.turma_id=t.id AND td.escola_id=t.escola_id AND td.curso_matriz_id=m.matrix_id AND td.professor_id=m.professor_id
  WHERE cc_security.allowed_turma(m.school_id,t.id,t.ano_letivo) IS TRUE
    AND t.status_fecho='ABERTO' AND t.status_validacao='ativo' AND v.publicado_em IS NOT NULL
 ), proven AS (
  SELECT x.id,x.occurrence_no,max(x.available_from) AS available_from
  FROM matches x GROUP BY x.id,x.occurrence_no
  HAVING count(*)>=2 AND count(*)=count(DISTINCT x.turma_id)
    AND count(DISTINCT (x.dia_semana,x.inicio,x.fim))=1
    AND count(*)=(SELECT count(*) FROM active_members m WHERE m.id=x.id)
 )
 SELECT x.id,x.occurrence_no,x.turma_id,x.slot_id,x.subject_id,p.available_from
 FROM matches x JOIN proven p ON p.id=x.id AND p.occurrence_no=x.occurrence_no
 ORDER BY x.id,x.occurrence_no,x.turma_id;
$refs$;
REVOKE ALL ON FUNCTION public.shared_attendance_agenda_refs_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.shared_attendance_agenda_refs_v1(uuid) TO authenticated;
-- A historical recovery only resolves an existing immutable snapshot.
CREATE FUNCTION public.shared_attendance_recover_v1(p_occurrence uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $recover$
DECLARE v_saved internal.shared_attendance_occurrences%ROWTYPE;
BEGIN
 IF auth.uid() IS NULL OR public.klasse_auth_session_live() IS DISTINCT FROM true
 THEN RAISE EXCEPTION 'SHARED_ATTENDANCE_SCOPE_DENIED' USING ERRCODE='42501'; END IF;
 SELECT * INTO v_saved FROM internal.shared_attendance_occurrences
  WHERE id=p_occurrence AND school_id=public.current_tenant_escola_id();
 IF NOT FOUND THEN RAISE EXCEPTION 'SHARED_ATTENDANCE_NOT_CAPTURED' USING ERRCODE='PT404'; END IF;
 -- No delete or update is possible on this row. The existing capture function
 -- can therefore take only its authorised saved-row branch for this key.
 RETURN public.shared_attendance_capture_v1(v_saved.group_id,v_saved.attendance_day,v_saved.occurrence_no);
END
$recover$;
REVOKE ALL ON FUNCTION public.shared_attendance_recover_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.shared_attendance_recover_v1(uuid) TO authenticated;
CREATE INDEX shared_attendance_recovery_by_day_v1
 ON internal.shared_attendance_occurrences(school_id,professor_id,attendance_day);

-- List only saved occurrences, one Angola date at a time. Never read the
-- mutable recurrence/board when finding historical attendance.
CREATE FUNCTION public.shared_attendance_recover_list_v1(p_day date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $recovery_list$
DECLARE v_school uuid:=public.current_tenant_escola_id();
BEGIN
 IF p_day IS NULL OR auth.uid() IS NULL OR public.klasse_auth_session_live() IS DISTINCT FROM true
 OR public.user_has_role_in_school(v_school,ARRAY['professor']) IS DISTINCT FROM true
 THEN RAISE EXCEPTION 'SHARED_ATTENDANCE_SCOPE_DENIED' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object('ok',true,'occurrences',coalesce((
  SELECT jsonb_agg(jsonb_build_object('occurrenceId',x.id,'day',x.attendance_day,'subjectId',x.subject_id,
    'startsAt',x.begins_at,'endsAt',x.ends_at,'members',x.members) ORDER BY x.begins_at,x.id)
  FROM (
   SELECT o.id,o.attendance_day,o.subject_id,o.begins_at,o.ends_at,
      jsonb_agg(jsonb_build_object('turmaId',m.turma_id,'turmaNome',t.nome) ORDER BY m.turma_id) AS members
   FROM internal.shared_attendance_occurrences o
   JOIN public.professores p ON p.id=o.professor_id AND p.escola_id=o.school_id AND p.profile_id=auth.uid()
   JOIN public.anos_letivos y ON y.id=o.year_id AND y.escola_id=o.school_id AND y.ativo AND y.arquivado_em IS NULL
   JOIN internal.shared_attendance_occurrence_members m ON m.occurrence_id=o.id
   LEFT JOIN public.turmas t ON t.id=m.turma_id AND t.escola_id=o.school_id AND t.session_id=o.year_id AND t.ano_letivo_id=o.year_id
   LEFT JOIN public.turma_disciplinas td ON td.id=m.turma_disciplina_id AND td.turma_id=t.id AND td.escola_id=o.school_id
   WHERE o.school_id=v_school AND o.attendance_day=p_day
   GROUP BY o.id,o.attendance_day,o.subject_id,o.begins_at,o.ends_at
   HAVING count(*)>=2 AND bool_and(t.nome IS NOT NULL AND td.professor_id IS NOT DISTINCT FROM o.professor_id
    AND t.status_fecho IS NOT DISTINCT FROM 'ABERTO' AND t.status_validacao IS NOT DISTINCT FROM 'ativo'
    AND cc_security.allowed_turma(o.school_id,t.id,t.ano_letivo) IS TRUE)
  ) x
 ),'[]'::jsonb));
END
$recovery_list$;
REVOKE ALL ON FUNCTION public.shared_attendance_recover_list_v1(date) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.shared_attendance_recover_list_v1(date) TO authenticated;
COMMIT;
