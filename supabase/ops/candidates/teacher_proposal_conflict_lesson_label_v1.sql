-- Add display context to the existing authorised conflict detail only.
-- No change to conflict detection, permissions, or assignment writers.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $patch$
DECLARE
 f regprocedure:='public.school_teacher_proposals_v1(uuid,uuid,uuid)'::regprocedure;
 source text:=pg_get_functiondef(f);
 old_fragment text;
 new_fragment text;
BEGIN
 old_fragment:=$sql$AND klasse_private.pedagogical_assignment_allowed(ot.escola_id,ot.id,p_year) THEN os.dia_semana END AS dia
  FROM targets d$sql$;
 new_fragment:=$sql$AND klasse_private.pedagogical_assignment_allowed(ot.escola_id,ot.id,p_year) THEN os.dia_semana END AS dia,
    CASE WHEN cc_security.allowed_turma(ot.escola_id,ot.id,ot.ano_letivo)
      AND klasse_private.pedagogical_assignment_allowed(ot.escola_id,ot.id,p_year) THEN other.disciplina_id END AS visible_subject_id
  FROM targets d$sql$;
 IF length(source)-length(replace(source,old_fragment,''))<>length(old_fragment) THEN
   RAISE EXCEPTION 'Teacher proposal conflict scope changed';
 END IF;
 source:=replace(source,old_fragment,new_fragment);
 old_fragment:=$sql$(SELECT jsonb_build_object('turma',tc.turma_nome,'inicio',tc.inicio,'dia',tc.dia)
       FROM timetable_conflicts tc
       WHERE tc.curso_matriz_id=d.curso_matriz_id AND tc.professor_id=e.id AND tc.turma_nome IS NOT NULL
       ORDER BY tc.dia,tc.inicio,tc.turma_nome LIMIT 1) AS timetable_conflict_detail$sql$;
 new_fragment:=$sql$(SELECT jsonb_build_object('turma',tc.turma_nome,'inicio',tc.inicio,'dia',tc.dia,
         'disciplina',(SELECT dc.nome FROM public.disciplinas_catalogo dc
           WHERE dc.id=tc.visible_subject_id AND (dc.escola_id IS NULL OR dc.escola_id=p_escola_id)))
       FROM timetable_conflicts tc
       WHERE tc.curso_matriz_id=d.curso_matriz_id AND tc.professor_id=e.id AND tc.turma_nome IS NOT NULL
       ORDER BY tc.dia,tc.inicio,tc.turma_nome,tc.visible_subject_id LIMIT 1) AS timetable_conflict_detail$sql$;
 IF length(source)-length(replace(source,old_fragment,''))<>length(old_fragment) THEN
   RAISE EXCEPTION 'Teacher proposal conflict detail changed';
 END IF;
 EXECUTE replace(source,old_fragment,new_fragment);
END $patch$;
COMMIT;
