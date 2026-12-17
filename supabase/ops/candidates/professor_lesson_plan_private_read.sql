-- Proposed only. Install after the institutional scope and lifecycle candidates.
-- Raw plans are staff-only; student readers receive a narrow published projection.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $preflight$
BEGIN
 IF to_regprocedure('klasse_private.guard_lesson_plan_lifecycle()') IS NULL
 OR to_regprocedure('klasse_private.pedagogical_lesson_scope(uuid,uuid,uuid)') IS NULL
 OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.portal_user_can_access_aluno(uuid)')) IS DISTINCT FROM '894dd256b44d29297deae5b671995160'
 OR to_regprocedure('internal.matricula_curricular_eligible_v1(uuid,uuid,uuid)') IS NULL
 OR EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='planos_aula' AND policyname='lesson_plan_private_read')
 THEN RAISE EXCEPTION 'LESSON_PLAN_PRIVATE_READ_BASELINE_CHANGED'; END IF;
END $preflight$;
CREATE POLICY lesson_plan_private_read ON public.planos_aula AS RESTRICTIVE FOR SELECT TO authenticated
 USING (
  escola_id=public.current_tenant_escola_id() AND public.klasse_auth_session_live()
  AND (
    (public.user_has_role_in_school(escola_id,ARRAY['professor']::text[]) AND EXISTS(
       SELECT 1 FROM public.professores p WHERE p.id=planos_aula.professor_id AND p.escola_id=planos_aula.escola_id AND p.profile_id=(SELECT auth.uid())))
    OR (public.user_has_role_in_school(escola_id,ARRAY['secretaria','admin_secretaria','admin_secretario','admin_escola','admin_financeiro','admin','staff_admin','diretor']::text[]) AND status<>'rascunho')
    OR (status<>'rascunho' AND klasse_private.pedagogical_lesson_scope(escola_id,turma_disciplina_id,professor_id))
  )
  AND EXISTS(SELECT 1 FROM public.turma_disciplinas td JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id
     WHERE td.id=planos_aula.turma_disciplina_id AND td.escola_id=planos_aula.escola_id AND cc_security.allowed_turma(t.escola_id,t.id,t.ano_letivo))
 );
-- Deliberate field-level projection: not a privileged write or a general
-- table reader. Reuse the existing student identity and curriculum guards.
CREATE FUNCTION klasse_private.student_lesson_plan_projection(p_school uuid,p_matricula uuid,p_activities uuid[])
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $read$
BEGIN
 IF auth.uid() IS NULL OR public.klasse_auth_session_live() IS DISTINCT FROM true
 OR p_school IS DISTINCT FROM public.current_tenant_escola_id()
 OR p_activities IS NULL OR cardinality(p_activities)>50
 THEN RAISE EXCEPTION 'LESSON_PLAN_STUDENT_SCOPE_DENIED' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.matriculas m WHERE m.id=p_matricula AND m.escola_id=p_school
 AND m.ativo AND m.status IN ('ativo','ativa','active') AND public.portal_user_can_access_aluno(m.aluno_id))
 THEN RAISE EXCEPTION 'LESSON_PLAN_STUDENT_SCOPE_DENIED' USING ERRCODE='42501'; END IF;
 RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('activity_id',a.id,'id',p.id,'data',p.data,'tema',p.tema,'subtema',p.subtema,'objetivos',p.objetivos,'conteudos',p.conteudos))
 FROM public.matriculas m
 JOIN public.atividades_pedagogicas a ON a.escola_id=m.escola_id AND a.turma_id=m.turma_id AND a.ano_letivo_id=m.session_id
 JOIN public.planos_aula p ON p.id=a.plano_aula_id AND p.escola_id=a.escola_id AND p.status='aprovado'
 JOIN public.turma_disciplinas td ON td.id=p.turma_disciplina_id AND td.escola_id=p.escola_id AND td.turma_id=a.turma_id
 JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id AND cm.disciplina_id=a.disciplina_id
 WHERE m.id=p_matricula AND m.escola_id=p_school AND a.id=ANY(p_activities) AND a.status='publicada'
 AND internal.matricula_curricular_eligible_v1(m.escola_id,m.id,td.id)),'[]'::jsonb);
END $read$;
REVOKE ALL ON FUNCTION klasse_private.student_lesson_plan_projection(uuid,uuid,uuid[]) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_private.student_lesson_plan_projection(uuid,uuid,uuid[]) TO authenticated;
CREATE FUNCTION public.student_lesson_plan_projection(p_school uuid,p_matricula uuid,p_activities uuid[])
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $wrapper$
 SELECT klasse_private.student_lesson_plan_projection(p_school,p_matricula,p_activities)
$wrapper$;
REVOKE ALL ON FUNCTION public.student_lesson_plan_projection(uuid,uuid,uuid[]) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.student_lesson_plan_projection(uuid,uuid,uuid[]) TO authenticated;
COMMIT;
