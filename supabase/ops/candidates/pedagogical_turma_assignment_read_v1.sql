-- Dedicated, minimal view for the shared teacher-assignment modal.
BEGIN;
SET LOCAL lock_timeout = '3s';
CREATE FUNCTION public.klasse_pedagogical_turma_assignment_read_v1(p_school uuid,p_turma uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $reader$
DECLARE v_year uuid; v_items jsonb; v_conflicts boolean;
BEGIN
 PERFORM klasse_private.assert_pedagogical_private_reader(p_school,'teachers.read');
 IF public.klasse_auth_session_live() IS DISTINCT FROM true THEN
   RAISE EXCEPTION 'PEDAGOGICAL_ASSIGNMENT_READ_FORBIDDEN' USING ERRCODE='42501';
 END IF;
 SELECT t.ano_letivo_id INTO v_year FROM public.turmas t WHERE t.escola_id=p_school AND t.id=p_turma;
 IF v_year IS NULL OR klasse_private.pedagogical_assignment_allowed(p_school,p_turma,v_year) IS DISTINCT FROM true THEN
   RAISE EXCEPTION 'PEDAGOGICAL_ASSIGNMENT_READ_FORBIDDEN' USING ERRCODE='42501';
 END IF;
 WITH offered AS MATERIALIZED (
   SELECT td.id, td.curso_matriz_id, cm.disciplina_id, dc.nome, cc.version,
     coalesce(td.carga_horaria_semanal,cm.carga_horaria_semanal) carga
   FROM public.turma_disciplinas td
   JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id
   JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=t.escola_id
     AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id AND cm.ativo
   JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=t.escola_id
     AND cc.ano_letivo_id=v_year AND cc.status='published'
   JOIN public.disciplinas_catalogo dc ON dc.id=cm.disciplina_id AND dc.escola_id=t.escola_id
   WHERE td.escola_id=p_school AND td.turma_id=p_turma
 ), owner_rows AS (
   SELECT cm.disciplina_id,td.professor_id FROM public.turma_disciplinas td
   JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
   WHERE td.escola_id=p_school AND td.turma_id=p_turma AND td.professor_id IS NOT NULL
   UNION
   SELECT link.disciplina_id,link.professor_id FROM public.turma_disciplinas_professores link
   WHERE link.escola_id=p_school AND link.turma_id=p_turma AND link.professor_id IS NOT NULL
 ), owners AS (
   SELECT disciplina_id, array_agg(professor_id ORDER BY professor_id) ids FROM owner_rows GROUP BY disciplina_id
 ), subjects AS (
   SELECT DISTINCT ON (disciplina_id) * FROM offered ORDER BY disciplina_id,version DESC,id
 )
 SELECT coalesce(jsonb_agg(jsonb_build_object(
   'id',s.id,'curso_matriz_id',s.curso_matriz_id,
   'disciplina',jsonb_build_object('id',s.disciplina_id,'nome',s.nome),
   'curriculo_status','published','meta',jsonb_build_object('carga_horaria_semanal',s.carga),
   'professor',jsonb_build_object('id',o.ids[1],'nome',profile.nome,'email',NULL::text)
 ) ORDER BY s.nome,s.disciplina_id),'[]'::jsonb),
 coalesce(bool_or(cardinality(o.ids)>1),false)
 INTO v_items,v_conflicts FROM subjects s LEFT JOIN owners o ON o.disciplina_id=s.disciplina_id
 LEFT JOIN public.professores pr ON pr.id=o.ids[1] AND pr.escola_id=p_school
 LEFT JOIN public.profiles profile ON profile.user_id=pr.profile_id AND profile.deleted_at IS NULL;
 IF v_conflicts THEN RAISE EXCEPTION 'ASSIGNMENT_CONFLICTING_LINKS' USING ERRCODE='PT409'; END IF;
 RETURN v_items;
END $reader$;
REVOKE ALL ON FUNCTION public.klasse_pedagogical_turma_assignment_read_v1(uuid,uuid)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_pedagogical_turma_assignment_read_v1(uuid,uuid) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
