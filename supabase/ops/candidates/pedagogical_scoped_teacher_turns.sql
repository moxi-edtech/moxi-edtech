-- Proposed, forward-only reader. Return only academic scheduling fields.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $preflight$
BEGIN
 IF to_regprocedure('public.klasse_pedagogical_teacher_turns_v1(uuid,uuid,uuid[])') IS NOT NULL
 OR to_regprocedure('klasse_private.institutional_membership_authority(uuid)') IS NULL
 THEN RAISE EXCEPTION 'PEDAGOGICAL_TEACHER_TURNS_BASELINE_CHANGED'; END IF;
END $preflight$;
CREATE FUNCTION public.klasse_pedagogical_teacher_turns_v1(p_school uuid,p_turma uuid,p_professors uuid[])
RETURNS TABLE(professor_id uuid,profile_id uuid,turnos_disponiveis text[])
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $reader$
DECLARE a jsonb;
BEGIN
 IF auth.uid() IS NULL OR p_school IS NULL OR p_school IS DISTINCT FROM public.current_tenant_escola_id()
 OR p_turma IS NULL OR p_professors IS NULL OR cardinality(p_professors)>200
 OR array_position(p_professors,NULL) IS NOT NULL THEN
   RAISE EXCEPTION 'PEDAGOGICAL_SCHEDULE_SCOPE' USING ERRCODE='42501'; END IF;
 a:=klasse_private.institutional_membership_authority(p_school);
 IF a->>'user_id' IS DISTINCT FROM auth.uid()::text OR a->>'school_id' IS DISTINCT FROM p_school::text
 OR a->>'membership_role' IS DISTINCT FROM 'diretor_pedagogico'
 OR NOT coalesce(a->'capabilities' ? 'schedules.manage',false)
 OR NOT EXISTS(SELECT 1 FROM public.turmas t JOIN public.anos_letivos y ON y.id=t.session_id AND y.escola_id=t.escola_id
 WHERE t.id=p_turma AND t.escola_id=p_school AND t.ano_letivo_id=y.id AND t.ano_letivo=y.ano
 AND y.ativo AND y.arquivado_em IS NULL AND cc_security.allowed_turma(p_school,t.id,y.ano))
 THEN RAISE EXCEPTION 'PEDAGOGICAL_SCHEDULE_SCOPE' USING ERRCODE='42501'; END IF;
 RETURN QUERY SELECT pr.id,pr.profile_id,coalesce(te.turnos_disponiveis,ARRAY[]::text[])
 FROM public.professores pr JOIN public.profiles pf ON pf.user_id=pr.profile_id AND pf.deleted_at IS NULL
 JOIN public.teachers te ON te.escola_id=pr.escola_id AND te.profile_id=pr.profile_id
 WHERE pr.escola_id=p_school AND pr.id=ANY(p_professors)
 AND EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=p_school AND eu.user_id=pr.profile_id AND eu.tenant_type='k12' AND eu.papel='professor')
 AND (EXISTS(SELECT 1 FROM public.turma_disciplinas_professores tdp WHERE tdp.escola_id=p_school AND tdp.turma_id=p_turma AND tdp.professor_id=pr.id)
 OR EXISTS(SELECT 1 FROM public.turma_disciplinas td WHERE td.escola_id=p_school AND td.turma_id=p_turma AND td.professor_id=pr.id)
 OR EXISTS(SELECT 1 FROM public.turmas t WHERE t.escola_id=p_school AND t.id=p_turma AND t.professor_titular_id=pr.id))
 ORDER BY pr.id;
END $reader$;
REVOKE ALL ON FUNCTION public.klasse_pedagogical_teacher_turns_v1(uuid,uuid,uuid[]) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_pedagogical_teacher_turns_v1(uuid,uuid,uuid[]) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
