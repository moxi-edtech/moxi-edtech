-- Incremental read projection after pedagogical_shared_lesson_write_v1 (#779).
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE FUNCTION klasse_private.student_shared_lesson_slots_v1(
 p_school uuid,p_matricula uuid,p_year uuid,p_versao uuid)
RETURNS TABLE(slot_id uuid) LANGUAGE sql STABLE SECURITY DEFINER
SET search_path='' AS $read$
 SELECT DISTINCT q.slot_id
 FROM public.matriculas en
 JOIN public.turmas t ON t.id=en.turma_id AND t.escola_id=en.escola_id
   AND t.ano_letivo_id=en.session_id AND (t.session_id IS NULL OR t.session_id=en.session_id)
 JOIN public.horario_versoes v ON v.id=p_versao AND v.escola_id=en.escola_id
   AND v.turma_id=t.id AND v.status='publicada'
 JOIN internal.shared_lesson_members m ON m.school_id=en.escola_id AND m.year_id=en.session_id
   AND m.turma_id=t.id AND m.left_applied_at IS NULL
 JOIN internal.shared_lesson_groups g ON g.id=m.group_id AND g.school_id=en.escola_id
   AND g.year_id=en.session_id AND g.subject_id=m.subject_id AND g.valid_until IS NULL
 JOIN internal.shared_lesson_group_slots s ON s.group_id=g.id AND s.turma_id=t.id
 JOIN public.quadro_horarios q ON q.escola_id=en.escola_id AND q.turma_id=t.id
   AND q.versao_id=v.id AND q.slot_id=s.slot_id AND q.disciplina_id=g.subject_id
   AND q.professor_id=g.professor_id AND q.sala_id IS NOT DISTINCT FROM g.room_id
   AND q.aula_conjunta_turma_id IS NOT DISTINCT FROM (CASE WHEN m.is_anchor THEN NULL ELSE g.anchor_turma_id END)
 JOIN public.horario_slots h ON h.id=q.slot_id AND h.escola_id=q.escola_id AND h.retired_at IS NULL AND NOT coalesce(h.is_intervalo,false)
 JOIN public.turma_disciplinas td ON td.escola_id=en.escola_id AND td.turma_id=t.id
   AND td.curso_matriz_id=m.matrix_id
 WHERE auth.uid() IS NOT NULL AND public.klasse_auth_session_live() IS TRUE
   AND en.id=p_matricula AND en.escola_id=p_school AND en.session_id=p_year
   AND p_school=public.current_tenant_escola_id()
   AND public.portal_user_can_access_aluno(en.aluno_id)
   AND internal.matricula_curricular_eligible_v1(en.escola_id,en.id,td.id);
$read$;
REVOKE ALL ON FUNCTION klasse_private.student_shared_lesson_slots_v1(uuid,uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_private.student_shared_lesson_slots_v1(uuid,uuid,uuid,uuid) TO authenticated;
CREATE FUNCTION public.student_shared_lesson_slots_v1(p_school uuid,p_matricula uuid,p_year uuid,p_versao uuid)
RETURNS TABLE(slot_id uuid) LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $wrapper$
 SELECT s.slot_id FROM klasse_private.student_shared_lesson_slots_v1(p_school,p_matricula,p_year,p_versao) s;
$wrapper$;
REVOKE ALL ON FUNCTION public.student_shared_lesson_slots_v1(uuid,uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.student_shared_lesson_slots_v1(uuid,uuid,uuid,uuid) TO authenticated;
COMMIT;
