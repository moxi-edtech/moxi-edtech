-- Candidate: promote to a uniquely allocated incremental migration after PG17
-- and authenticated-session validation. No change to grants or lower-level writer.
BEGIN;
CREATE OR REPLACE FUNCTION public.request_liberar_acesso(
  p_escola_id uuid, p_aluno_ids uuid[], p_canal text DEFAULT 'whatsapp'::text
)
RETURNS TABLE(aluno_id uuid, codigo_ativacao text, request_id uuid, enfileirado boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE
  row record;
  v_request_id uuid := gen_random_uuid();
BEGIN
  IF NOT coalesce(public.can_manage_school(p_escola_id), false) THEN
    RAISE EXCEPTION 'sem permissão para escola %', p_escola_id USING ERRCODE='42501';
  END IF;
  IF p_canal IS NULL OR p_canal NOT IN ('whatsapp','email','print') THEN
    RAISE EXCEPTION 'canal inválido' USING ERRCODE='22023';
  END IF;
  IF p_canal = 'print' THEN
    -- Local credential delivery is not a notification. Do not set access
    -- flags, generate public activation codes, or queue an external message.
    -- The existing scoped Auth job owns actual identity activation.
    IF auth.uid() IS NULL OR NOT EXISTS (
      SELECT 1 FROM public.escolas e WHERE e.id=p_escola_id
        AND e.tenant_type='k12' AND e.status='ativa' AND e.aluno_portal_enabled IS TRUE
    ) THEN
      RAISE EXCEPTION 'STUDENT_ACCESS_UNAVAILABLE' USING ERRCODE='42501';
    END IF;
    RETURN QUERY
      SELECT a.id, NULL::text, v_request_id, false
      FROM public.alunos a
      WHERE a.escola_id=p_escola_id AND a.id=ANY(p_aluno_ids)
        AND a.deleted_at IS NULL AND NOT coalesce(a.acesso_bloqueado,false)
        AND coalesce(a.status,'') NOT IN ('inativo','suspenso','transferido','desistente')
        AND (NOT coalesce(a.acesso_liberado,false) OR a.usuario_auth_id IS NULL OR a.profile_id IS NULL)
      ORDER BY a.id;
    RETURN;
  END IF;
  FOR row IN
    SELECT * FROM public.liberar_acesso_alunos_v2(p_escola_id, p_aluno_ids, p_canal)
  LOOP
    PERFORM public.enqueue_outbox_event(
      p_escola_id, 'auth_provision_student',
      jsonb_build_object('aluno_id',row.aluno_id,'canal',p_canal,'actor_user_id',auth.uid()),
      row.request_id,
      'AUTH_PROVISION_USER:' || p_escola_id::text || ':' || row.aluno_id::text
    );
    aluno_id := row.aluno_id;
    codigo_ativacao := row.codigo_ativacao;
    request_id := row.request_id;
    enfileirado := row.enfileirado;
    RETURN NEXT;
  END LOOP;
END;
$function$;
COMMIT;
