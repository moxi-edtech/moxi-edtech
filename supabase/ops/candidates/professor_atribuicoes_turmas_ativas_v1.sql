-- Turmas arquivadas (ex.: grelha gerada e depois arquivada vazia, Curtume 2026)
-- nao sao turmas operacionais do professor. Filtro na RPC, nao na UI.
-- Predecessor-guarded: aborta se o corpo instalado divergir.
BEGIN;
DO $guard$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='public.get_professor_atribuicoes()'::regprocedure)
     IS DISTINCT FROM '8fb6ad5cb366c5ded5174bd3f8ca78f9' THEN
    RAISE EXCEPTION 'professor_atribuicoes_turmas_ativas: predecessor drift';
  END IF;
END $guard$;
CREATE OR REPLACE FUNCTION public.get_professor_atribuicoes()
 RETURNS TABLE(turma_id uuid, turma_nome text, turma_status_fecho text, disciplina_id uuid, disciplina_nome text, curso_matriz_id uuid, turma_disciplina_id uuid)
 LANGUAGE sql SECURITY DEFINER SET search_path TO ''
AS $function$
 SELECT td.turma_id,t.nome,t.status_fecho,cm.disciplina_id,dc.nome,cm.id,td.id
 FROM public.professores pr
 JOIN public.turma_disciplinas td ON td.escola_id=pr.escola_id AND td.professor_id=pr.id
 JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id AND t.session_id=t.ano_letivo_id
   AND t.status_validacao='ativo'
 JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
   AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id AND cm.ativo
 JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=td.escola_id
   AND cc.ano_letivo_id=t.ano_letivo_id AND cc.status='published'
 LEFT JOIN public.disciplinas_catalogo dc ON dc.id=cm.disciplina_id AND dc.escola_id=td.escola_id
 WHERE pr.profile_id=auth.uid() AND pr.escola_id=public.current_tenant_escola_id()
   AND public.klasse_identity_legacy_role_allowed(pr.escola_id,'teacher')
   AND public.klasse_auth_session_live()
   AND EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=pr.escola_id AND eu.user_id=pr.profile_id
      AND (eu.papel::text='professor' OR public.klasse_identity_teacher_role_granted(pr.escola_id)))
 ORDER BY td.turma_id,cm.disciplina_id,td.id;
$function$;
COMMIT;
