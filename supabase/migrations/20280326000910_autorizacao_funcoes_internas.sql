-- Alinha a autorização de cinco funções com a dos fluxos que as usam.
BEGIN;

-- 1. Sem chamadas da aplicação: ficam para a própria base (triggers de eventos) e para o servidor.
REVOKE ALL ON FUNCTION public.inserir_notificacao(uuid, uuid, uuid, text, text, public.notificacao_prioridade, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.update_escola_slug(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.matricular_lista_alunos(uuid, uuid, integer, uuid[]) FROM PUBLIC, anon, authenticated;

-- 2. Professor responsável do curso: escola e papel verificados na base; o autor é sempre o da sessão.
-- p_actor_id mantém-se na assinatura por compatibilidade e deixa de ser usado.
CREATE OR REPLACE FUNCTION public.set_curso_professor_responsavel(p_escola_id uuid, p_curso_id uuid, p_professor_id uuid, p_actor_id uuid DEFAULT auth.uid())
 RETURNS TABLE(curso_id uuid, professor_id uuid, professor_profile_id uuid, updated_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_prof_profile_id uuid;
  v_actor uuid := auth.uid();
BEGIN
  IF v_actor IS NULL OR public.klasse_auth_session_live() IS NOT TRUE
     OR public.user_has_role_in_school(p_escola_id, ARRAY['admin_escola', 'admin', 'staff_admin', 'admin_financeiro',
          'admin_secretaria', 'diretor', 'diretor_pedagogico']) IS NOT TRUE
  THEN
    RAISE EXCEPTION 'AUTH: forbidden' USING ERRCODE = '42501';
  END IF;

  IF p_escola_id IS NULL OR p_curso_id IS NULL THEN
    RAISE EXCEPTION 'CURSO_PROF_INVALID_INPUT';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.cursos c
    WHERE c.id = p_curso_id
      AND c.escola_id = p_escola_id
  ) THEN
    RAISE EXCEPTION 'CURSO_PROF_CURSO_NOT_FOUND';
  END IF;

  IF p_professor_id IS NULL THEN
    DELETE FROM public.curso_professor_responsavel cpr
    WHERE cpr.escola_id = p_escola_id
      AND cpr.curso_id = p_curso_id;

    RETURN QUERY
    SELECT p_curso_id, NULL::uuid, NULL::uuid, now();
    RETURN;
  END IF;

  SELECT p.profile_id
  INTO v_prof_profile_id
  FROM public.professores p
  WHERE p.id = p_professor_id
    AND p.escola_id = p_escola_id
  LIMIT 1;

  IF v_prof_profile_id IS NULL THEN
    RAISE EXCEPTION 'CURSO_PROF_PROFESSOR_NOT_FOUND';
  END IF;

  INSERT INTO public.curso_professor_responsavel (
    escola_id,
    curso_id,
    professor_id,
    created_by,
    updated_by
  ) VALUES (
    p_escola_id,
    p_curso_id,
    p_professor_id,
    v_actor,
    v_actor
  )
  ON CONFLICT ON CONSTRAINT curso_professor_responsavel_pkey
  DO UPDATE SET
    professor_id = EXCLUDED.professor_id,
    updated_by = EXCLUDED.updated_by,
    updated_at = now();

  RETURN QUERY
  SELECT cpr.curso_id, cpr.professor_id, v_prof_profile_id, cpr.updated_at
  FROM public.curso_professor_responsavel cpr
  WHERE cpr.escola_id = p_escola_id
    AND cpr.curso_id = p_curso_id;
END;
$function$;
REVOKE ALL ON FUNCTION public.set_curso_professor_responsavel(uuid, uuid, uuid, uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.set_curso_professor_responsavel(uuid, uuid, uuid, uuid) TO authenticated;

-- 3. Numeração de documentos: passa a respeitar a RLS de quem chama, e a escrita exige papel.
CREATE OR REPLACE FUNCTION public.next_documento_numero(p_escola_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY INVOKER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_numero integer;
BEGIN
  -- Chamada directa de um utilizador. Os recibos e documentos do portal do aluno chegam aqui a partir de
  -- funções SECURITY DEFINER, que já decidiram quem pode emitir.
  IF current_user = 'authenticated' AND public.user_has_role_in_school(p_escola_id, ARRAY[
       'admin', 'staff_admin', 'admin_escola', 'admin_financeiro', 'admin_secretaria', 'admin_secretario',
       'diretor', 'diretor_pedagogico', 'secretaria', 'secretaria_financeiro', 'financeiro']) IS NOT TRUE
  THEN
    RAISE EXCEPTION 'AUTH: forbidden' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.documentos_sequencia (escola_id, ultimo_numero)
  VALUES (p_escola_id, 1)
  ON CONFLICT (escola_id) DO UPDATE
    SET ultimo_numero = public.documentos_sequencia.ultimo_numero + 1,
        updated_at = now()
  RETURNING ultimo_numero INTO v_numero;

  RETURN v_numero;
END;
$function$;
REVOKE ALL ON FUNCTION public.next_documento_numero(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.next_documento_numero(uuid) TO authenticated, service_role;

ALTER POLICY tenant_write ON public.documentos_sequencia WITH CHECK (
  escola_id = (SELECT public.current_tenant_escola_id())
  AND public.user_has_role_in_school(escola_id, ARRAY['admin', 'staff_admin', 'admin_escola', 'admin_financeiro', 'admin_secretaria', 'admin_secretario', 'diretor', 'diretor_pedagogico', 'secretaria', 'secretaria_financeiro', 'financeiro'])
);
ALTER POLICY tenant_update ON public.documentos_sequencia USING (
  escola_id = (SELECT public.current_tenant_escola_id())
  AND public.user_has_role_in_school(escola_id, ARRAY['admin', 'staff_admin', 'admin_escola', 'admin_financeiro', 'admin_secretaria', 'admin_secretario', 'diretor', 'diretor_pedagogico', 'secretaria', 'secretaria_financeiro', 'financeiro'])
);

COMMIT;
