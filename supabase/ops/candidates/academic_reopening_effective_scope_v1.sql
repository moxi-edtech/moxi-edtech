-- Candidate only. Replace the existing lock exception predicate, not the grade writer.
-- Preflight pins the installed predecessor; ACL and ownership remain unchanged.
BEGIN;
SET LOCAL lock_timeout='3s';
DO $preflight$
BEGIN
 IF (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.can_bypass_pauta_lock(uuid,uuid,uuid,uuid)')) IS DISTINCT FROM 'cb787c9268e81af28a5559de3b701869'
 THEN RAISE EXCEPTION 'REOPENING_SCOPE_PREDECESSOR_CHANGED'; END IF;
END $preflight$;
CREATE OR REPLACE FUNCTION public.can_bypass_pauta_lock(p_escola_id uuid,p_turma_id uuid,p_avaliacao_id uuid,p_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
 SELECT coalesce(p_user_id=auth.uid()
   AND p_escola_id=public.current_tenant_escola_id()
   AND public.klasse_auth_session_live()
   AND public.klasse_identity_legacy_role_allowed(p_escola_id,'teacher')
   AND EXISTS(
     SELECT 1 FROM public.avaliacoes a
     JOIN public.turma_disciplinas td ON td.id=a.turma_disciplina_id AND td.escola_id=a.escola_id
     JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id
     JOIN public.anos_letivos y ON y.id=t.session_id AND y.escola_id=t.escola_id AND y.ano=t.ano_letivo
     JOIN public.periodos_letivos pl ON pl.id=a.periodo_letivo_id AND pl.escola_id=a.escola_id AND pl.ano_letivo_id=y.id AND pl.numero=a.trimestre AND pl.tipo='TRIMESTRE' AND pl.offering_id IS NULL
     JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id AND cm.ativo IS TRUE
     JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id AND cc.ano_letivo_id=y.id AND cc.status='published'
     JOIN public.professores pr ON pr.id=td.professor_id AND pr.escola_id=td.escola_id AND pr.profile_id=p_user_id
     JOIN public.excecoes_pauta e ON e.escola_id=t.escola_id AND e.turma_id=t.id AND e.ano_letivo_id=y.id
       AND e.user_id=p_user_id AND e.trimestre=a.trimestre AND e.disciplina_id=td.avaliacao_disciplina_id AND e.disciplina_catalogo_id=cm.disciplina_id
     WHERE a.id=p_avaliacao_id AND a.escola_id=p_escola_id AND a.ano_letivo=y.ano
       AND t.id=p_turma_id AND t.ano_letivo_id=y.id AND y.ativo IS TRUE AND y.arquivado_em IS NULL
       AND t.status_validacao='ativo' AND e.status='APROVADO' AND e.expira_em>now()
       AND (coalesce(cardinality(td.periodos_ativos),0)=0 OR a.trimestre=ANY(td.periodos_ativos))
       AND NOT EXISTS (SELECT 1 FROM public.turma_disciplinas other JOIN public.curso_matriz om ON om.id=other.curso_matriz_id AND om.escola_id=other.escola_id AND om.ativo IS TRUE JOIN public.curso_curriculos oc ON oc.id=om.curso_curriculo_id AND oc.escola_id=om.escola_id AND oc.ano_letivo_id=y.id AND oc.status='published' WHERE other.escola_id=t.escola_id AND other.turma_id=t.id AND other.id<>td.id AND (other.avaliacao_disciplina_id=td.avaliacao_disciplina_id OR om.disciplina_id=cm.disciplina_id))
   ),false);
$function$;
COMMIT;
