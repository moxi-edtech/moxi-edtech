-- PR #645: forward-only, same outbox and canonical identity writer.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';
DO $baseline$
BEGIN
 IF md5(pg_get_functiondef('public.request_liberar_acesso(uuid,uuid[],text)'::regprocedure)) <> '10a56e37aa7e7391a1c08cc474c5b54f'
 OR md5(pg_get_functiondef('public.student_access_identity_v1(uuid,uuid,uuid)'::regprocedure)) <> '446a5b0cc9aae393e7c34f5b57821d34'
 THEN RAISE EXCEPTION 'STUDENT_INVITATION_BASELINE_DRIFT'; END IF;
END $baseline$;
CREATE OR REPLACE FUNCTION public.request_liberar_acesso(p_escola_id uuid, p_aluno_ids uuid[], p_canal text DEFAULT 'whatsapp'::text)
 RETURNS TABLE(aluno_id uuid, codigo_ativacao text, request_id uuid, enfileirado boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_student record;
  v_request_id uuid := gen_random_uuid();
  v_additional integer;
  v_notification uuid;
  v_notification_status text;
  v_code text;
  v_attempts integer;
  v_key text;
BEGIN
  PERFORM internal.identity_school_authorize(p_escola_id);
  IF NOT public.klasse_auth_session_live() THEN RAISE EXCEPTION 'STUDENT_ACCESS_SESSION_INVALID' USING ERRCODE='42501'; END IF;
  IF p_canal IS NULL OR p_canal NOT IN ('whatsapp','email','print') THEN
    RAISE EXCEPTION 'canal inválido' USING ERRCODE='22023';
  END IF;
  IF NOT EXISTS (
      SELECT 1 FROM public.escolas e WHERE e.id=p_escola_id
        AND e.tenant_type='k12' AND e.status='ativa' AND e.aluno_portal_enabled IS TRUE
  ) THEN RAISE EXCEPTION 'STUDENT_ACCESS_UNAVAILABLE' USING ERRCODE='42501'; END IF;
  PERFORM internal.student_identity_fence(p_escola_id);
  SELECT count(*)::integer INTO v_additional FROM public.alunos a
    WHERE a.escola_id=p_escola_id AND a.id=ANY(p_aluno_ids)
      AND a.deleted_at IS NULL AND NOT coalesce(a.acesso_bloqueado,false)
      AND coalesce(a.status,'') NOT IN ('inativo','suspenso','transferido','desistente')
      AND NOT a.acesso_liberado;
  PERFORM internal.assert_student_access_capacity(p_escola_id,v_additional);
  IF p_canal = 'print' THEN
    -- No external message or premature activation.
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
  -- Remote channels deliver an invitation, never a temporary password.
  -- Serialize per school and reuse a still-pending invitation for the same channel.
  FOR v_student IN SELECT x.id, x.codigo_ativacao, x.bi_numero, x.usuario_auth_id, x.profile_id, x.email, x.encarregado_email, x.responsavel_contato, x.telefone_responsavel, x.encarregado_telefone
    FROM public.alunos x
    WHERE x.escola_id=p_escola_id AND x.id=ANY(p_aluno_ids)
      AND x.deleted_at IS NULL AND NOT coalesce(x.acesso_bloqueado,false)
      AND coalesce(x.status,'') NOT IN ('inativo','suspenso','transferido','desistente')
      AND (NOT x.acesso_liberado OR x.usuario_auth_id IS NULL OR x.profile_id IS NULL)
    ORDER BY x.id
  LOOP
    -- The signed invitation proves possession of the recorded delivery contact; no civil document is required.
    IF p_canal='email' AND coalesce(nullif(btrim(v_student.email),''),nullif(btrim(v_student.encarregado_email),'')) IS NULL THEN CONTINUE; END IF;
    IF p_canal='whatsapp' AND coalesce(nullif(btrim(v_student.responsavel_contato),''),nullif(btrim(v_student.telefone_responsavel),''),nullif(btrim(v_student.encarregado_telefone),'')) IS NULL THEN CONTINUE; END IF;
    v_notification := NULL;
    v_notification_status := NULL;
    SELECT n.id,n.request_id,n.status INTO v_notification,v_request_id,v_notification_status
    FROM public.outbox_notificacoes n
    WHERE n.escola_id=p_escola_id AND n.aluno_id=v_student.id AND n.canal=p_canal
      AND n.payload->>'delivery_contract'='2'
      AND NOT EXISTS (
        SELECT 1 FROM public.outbox_notificacoes used
        WHERE used.escola_id=p_escola_id AND used.aluno_id=v_student.id
          AND used.payload ? 'activation_consumed_at'
          AND (used.payload->>'activation_consumed_at')::timestamptz >= n.created_at
      )
      AND ((n.status='sent' AND n.payload->>'activation_version'='2'
        AND n.destino=CASE WHEN p_canal='email'
          THEN coalesce(nullif(btrim(v_student.email),''),nullif(btrim(v_student.encarregado_email),''))
          ELSE coalesce(nullif(btrim(v_student.responsavel_contato),''),nullif(btrim(v_student.telefone_responsavel),''),nullif(btrim(v_student.encarregado_telefone),'')) END
      ) OR (n.status='pending' AND EXISTS(
        SELECT 1 FROM public.outbox_events ev
        WHERE ev.escola_id=p_escola_id AND ev.dedupe_key='student-access-delivery:'||n.id::text
          AND ev.event_type='auth_provision_student' AND ev.status IN ('pending','processing','failed')
      )))
      AND n.created_at>now()-interval '7 days'
    ORDER BY n.created_at DESC LIMIT 1;
    IF v_notification IS NULL THEN
      v_request_id := gen_random_uuid();
      v_code := v_student.codigo_ativacao;
      -- Reuse an existing code only while this access is pending; never reset a password.
      IF v_student.usuario_auth_id IS NULL AND v_student.profile_id IS NULL AND v_code IS NULL THEN
        v_attempts := 0;
        LOOP
          v_attempts := v_attempts+1;
          v_code := public.generate_activation_code();
          BEGIN
            UPDATE public.alunos SET codigo_ativacao=v_code WHERE id=v_student.id AND escola_id=p_escola_id;
            EXIT;
          EXCEPTION WHEN unique_violation THEN
            IF v_attempts>=6 THEN RAISE; END IF;
          END;
        END LOOP;
      END IF;
      INSERT INTO public.outbox_notificacoes(escola_id,aluno_id,canal,status,request_id,payload,created_at)
        VALUES(p_escola_id,v_student.id,p_canal,'pending',v_request_id,
          jsonb_build_object('delivery_contract',2),clock_timestamp())
        RETURNING id INTO v_notification;
      v_key := 'student-access-delivery:'||v_notification::text;
      INSERT INTO public.outbox_events(escola_id,event_type,dedupe_key,idempotency_key,payload,tenant_scope)
        VALUES(p_escola_id,'auth_provision_student',v_key,v_key,
          jsonb_build_object('aluno_id',v_student.id,'canal',p_canal,'actor_user_id',auth.uid(),
            'notification_id',v_notification,'delivery_contract',2),'k12');
    END IF;
    aluno_id:=v_student.id; codigo_ativacao:=NULL; request_id:=v_request_id; enfileirado:=coalesce(v_notification_status<>'sent',true);
    RETURN NEXT;
  END LOOP;
END;
$function$;

-- HMAC verification happens in the trusted server. Only service_role can
-- consume a delivered invitation. The existing school-wide fence serializes
-- requests across channels. A failed external Auth write requires reissue,
-- never automatic password reset or reuse of the consumed link.
CREATE FUNCTION public.consume_student_access_invitation_v1(
 p_escola_id uuid,p_aluno_id uuid,p_delivery_id uuid,p_token_hash text
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $consume$
DECLARE a public.alunos%ROWTYPE; n public.outbox_notificacoes%ROWTYPE; target text; context jsonb;
BEGIN
 IF p_escola_id IS NULL OR p_aluno_id IS NULL OR p_delivery_id IS NULL OR p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$' THEN
  RAISE EXCEPTION 'STUDENT_INVITATION_INVALID' USING ERRCODE='42501';
 END IF;
 PERFORM internal.student_identity_fence(p_escola_id);
 SELECT * INTO a FROM public.alunos WHERE id=p_aluno_id AND escola_id=p_escola_id AND deleted_at IS NULL FOR UPDATE;
 IF NOT FOUND OR a.acesso_liberado IS TRUE OR a.profile_id IS NOT NULL OR a.usuario_auth_id IS NOT NULL THEN
  RAISE EXCEPTION 'STUDENT_INVITATION_INVALID' USING ERRCODE='42501';
 END IF;
 SELECT * INTO n FROM public.outbox_notificacoes WHERE id=p_delivery_id AND escola_id=p_escola_id AND aluno_id=p_aluno_id FOR UPDATE;
 IF NOT FOUND OR n.status IS DISTINCT FROM 'sent' OR n.sent_at IS NULL
   OR n.canal NOT IN ('email','whatsapp') OR n.payload->>'delivery_contract' IS DISTINCT FROM '2'
   OR n.payload->>'activation_version' IS DISTINCT FROM '2' OR n.payload->>'token_hash' IS DISTINCT FROM p_token_hash OR n.created_at<=now()-interval '7 days'
   OR EXISTS(SELECT 1 FROM public.outbox_notificacoes used WHERE used.escola_id=p_escola_id AND used.aluno_id=p_aluno_id
      AND used.payload ? 'activation_consumed_at' AND (used.payload->>'activation_consumed_at')::timestamptz>=n.created_at)
 THEN RAISE EXCEPTION 'STUDENT_INVITATION_INVALID' USING ERRCODE='42501'; END IF;
 target:=CASE WHEN n.canal='email'
  THEN coalesce(nullif(btrim(a.email),''),nullif(btrim(a.encarregado_email),''))
  ELSE coalesce(nullif(btrim(a.responsavel_contato),''),nullif(btrim(a.telefone_responsavel),''),nullif(btrim(a.encarregado_telefone),'')) END;
 IF target IS NULL OR n.destino IS DISTINCT FROM target THEN
  RAISE EXCEPTION 'STUDENT_INVITATION_INVALID' USING ERRCODE='42501';
 END IF;
 -- The canonical writer rechecks school status, licence capacity, student
 -- eligibility, process number and preexisting identities/markers.
 context:=public.student_access_identity_v1(p_escola_id,p_aluno_id,NULL);
 IF context->>'user_id' IS NOT NULL THEN RAISE EXCEPTION 'STUDENT_INVITATION_INVALID' USING ERRCODE='42501'; END IF;
 UPDATE public.outbox_notificacoes SET payload=coalesce(payload,'{}'::jsonb)||jsonb_build_object('activation_consumed_at',clock_timestamp())
 WHERE id=p_delivery_id AND escola_id=p_escola_id AND aluno_id=p_aluno_id;
END $consume$;
REVOKE ALL ON FUNCTION public.consume_student_access_invitation_v1(uuid,uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.consume_student_access_invitation_v1(uuid,uuid,uuid,text) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
