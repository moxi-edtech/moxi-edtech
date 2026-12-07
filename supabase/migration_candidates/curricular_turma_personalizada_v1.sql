-- Candidate only. Apply only with the coordinated consumer changes.
BEGIN;
ALTER TABLE public.turma_disciplinas
  ADD COLUMN personalizada_turma boolean NOT NULL DEFAULT false;
CREATE FUNCTION internal.curricular_oferta_personalizada_valida_v1(p_escola_id uuid, p_turma_id uuid, p_oferta_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT coalesce(p_escola_id=public.current_tenant_escola_id(),false) AND EXISTS (
   SELECT 1 FROM public.turma_disciplinas td
   JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id
   JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
   JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id
   WHERE td.id=p_oferta_id AND td.escola_id=p_escola_id AND td.turma_id=p_turma_id
     AND td.personalizada_turma AND cm.ativo AND cm.grupo_opcao_turma IS NULL
     AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id
     AND cc.curso_id=t.curso_id AND cc.ano_letivo_id=t.ano_letivo_id
     AND (cc.classe_id IS NULL OR cc.classe_id=t.classe_id) AND cc.status='archived'
     AND NOT EXISTS (
       SELECT 1 FROM public.turma_disciplinas other
       JOIN public.curso_matriz otherm ON otherm.id=other.curso_matriz_id AND otherm.escola_id=other.escola_id
       WHERE other.escola_id=td.escola_id AND other.turma_id=td.turma_id
         AND other.id<>td.id AND otherm.disciplina_id=cm.disciplina_id
     )
     AND NOT EXISTS (
       SELECT 1 FROM public.curso_matriz published
       JOIN public.curso_curriculos pc ON pc.id=published.curso_curriculo_id AND pc.escola_id=published.escola_id
       WHERE published.escola_id=t.escola_id AND published.curso_id=t.curso_id
         AND published.classe_id=t.classe_id AND published.disciplina_id=cm.disciplina_id
         AND published.ativo AND pc.curso_id=t.curso_id AND pc.ano_letivo_id=t.ano_letivo_id
         AND (pc.classe_id IS NULL OR pc.classe_id=t.classe_id) AND pc.status='published'
     )
 );
$$;
REVOKE ALL ON FUNCTION internal.curricular_oferta_personalizada_valida_v1(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION internal.curricular_oferta_personalizada_valida_v1(uuid,uuid,uuid) TO authenticated,service_role;
COMMIT;
