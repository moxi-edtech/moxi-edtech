-- PR #635: incremental student access delivery contract; PG17 sandbox tested.
-- Preserve the canonical identity writer;
-- close direct authenticated execution of the legacy lower-level writer.
BEGIN;
-- Fail closed against the exact declarations verified in both production and homologation.
DO $baseline$
BEGIN
 IF md5(pg_get_functiondef('public.student_access_identity_v1(uuid,uuid,uuid)'::regprocedure)) <> 'b92c3ce3a3b419d84859c663831bc323'
 OR md5(pg_get_functiondef('public.request_liberar_acesso(uuid,uuid[],text)'::regprocedure)) <> '04637e7442330ee055d7541edab15d18'
 THEN RAISE EXCEPTION 'STUDENT_ACCESS_BASELINE_DRIFT'; END IF;
END $baseline$;
-- The existing school-wide identity fence serializes release and final binding.
CREATE OR REPLACE FUNCTION internal.assert_student_access_capacity(p_escola_id uuid, p_additional integer)
RETURNS void LANGUAGE plpgsql SET search_path TO '' AS $capacity$
DECLARE v_max integer; v_used bigint;
BEGIN
  IF p_additional < 0 OR p_additional IS NULL THEN
    RAISE EXCEPTION 'INVALID_CAPACITY_REQUEST' USING ERRCODE='22023';
  END IF;
  PERFORM internal.student_identity_fence(p_escola_id);
  SELECT l.max_alunos INTO v_max
  FROM public.escolas e JOIN public.app_plan_limits l ON l.plan=e.plano_atual
  WHERE e.id=p_escola_id AND e.tenant_type='k12';
  IF NOT FOUND THEN RAISE EXCEPTION 'PLAN_CONFIG_UNAVAILABLE' USING ERRCODE='P0001'; END IF;
  IF v_max IS NOT NULL THEN
    SELECT count(*) INTO v_used FROM public.alunos a
      WHERE a.escola_id=p_escola_id AND a.deleted_at IS NULL AND a.acesso_liberado IS TRUE;
    IF v_used+p_additional>v_max AND p_additional>0 THEN
      RAISE EXCEPTION 'PLAN_LIMIT' USING ERRCODE='P0001';
    END IF;
  END IF;
END $capacity$;
REVOKE ALL ON FUNCTION internal.assert_student_access_capacity(uuid,integer) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.request_liberar_acesso(
  p_escola_id uuid, p_aluno_ids uuid[], p_canal text DEFAULT 'whatsapp'::text
)
RETURNS TABLE(aluno_id uuid, codigo_ativacao text, request_id uuid, enfileirado boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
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
    -- A student without an existing identity needs BI to use self-service.
    IF v_student.usuario_auth_id IS NULL AND v_student.profile_id IS NULL AND nullif(btrim(v_student.bi_numero),'') IS NULL THEN
      CONTINUE;
    END IF;
    IF p_canal='email' AND coalesce(nullif(btrim(v_student.email),''),nullif(btrim(v_student.encarregado_email),'')) IS NULL THEN CONTINUE; END IF;
    IF p_canal='whatsapp' AND coalesce(nullif(btrim(v_student.responsavel_contato),''),nullif(btrim(v_student.telefone_responsavel),''),nullif(btrim(v_student.encarregado_telefone),'')) IS NULL THEN CONTINUE; END IF;
    v_notification := NULL;
    v_notification_status := NULL;
    SELECT n.id,n.request_id,n.status INTO v_notification,v_request_id,v_notification_status
    FROM public.outbox_notificacoes n
    WHERE n.escola_id=p_escola_id AND n.aluno_id=v_student.id AND n.canal=p_canal
      AND n.payload->>'delivery_contract'='2'
      AND ((n.status='sent' AND n.payload->>'codigo'=v_student.codigo_ativacao) OR (n.status='pending' AND EXISTS(
        SELECT 1 FROM public.outbox_events ev
        WHERE ev.escola_id=p_escola_id AND ev.dedupe_key='student-access-delivery:'||n.id::text
          AND ev.event_type='auth_provision_student' AND ev.status IN ('pending','processing','failed')
      )))
      AND n.created_at>now()-interval '30 days'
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
      INSERT INTO public.outbox_notificacoes(escola_id,aluno_id,canal,status,request_id,payload)
        VALUES(p_escola_id,v_student.id,p_canal,'pending',v_request_id,
          jsonb_build_object('delivery_contract',2))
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
-- Lower-level legacy writer remains callable by the authorized wrapper owner.
REVOKE EXECUTE ON FUNCTION public.liberar_acesso_alunos_v2(uuid,uuid[],text) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.student_access_identity_v1(p_escola_id uuid, p_aluno_id uuid, p_user_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE a public.alunos%ROWTYPE; p public.profiles%ROWTYPE; u auth.users%ROWTYPE; candidate uuid; ids uuid[]; label text; login_email text; bound boolean;
BEGIN
 PERFORM internal.student_identity_fence(p_escola_id);
 SELECT * INTO a FROM public.alunos WHERE id=p_aluno_id AND escola_id=p_escola_id AND deleted_at IS NULL FOR UPDATE;
 IF NOT FOUND OR coalesce(a.acesso_bloqueado,false) OR coalesce(a.status,'') IN ('inativo','suspenso','transferido','desistente')
 OR NOT EXISTS(SELECT 1 FROM public.escolas e WHERE e.id=p_escola_id AND e.tenant_type='k12' AND e.status='ativa' AND e.aluno_portal_enabled IS TRUE)
 THEN RAISE EXCEPTION 'STUDENT_ACCESS_UNAVAILABLE' USING ERRCODE='42501'; END IF;
 IF a.profile_id IS NOT NULL AND a.usuario_auth_id IS NOT NULL AND a.profile_id<>a.usuario_auth_id THEN
   RAISE EXCEPTION 'STUDENT_IDENTITY_CONFLICT' USING ERRCODE='23505'; END IF;
 candidate:=coalesce(a.usuario_auth_id,a.profile_id);
 bound:=candidate IS NOT NULL;
 IF candidate IS NULL THEN
   IF EXISTS(SELECT 1 FROM internal.student_integrity_auth_requests r WHERE r.aluno_id=a.id AND r.bound_at IS NULL) THEN
     RAISE EXCEPTION 'STUDENT_REGISTRATION_PENDING' USING ERRCODE='PT409'; END IF;
   SELECT array_agg(x.id) INTO ids FROM auth.users x
    WHERE x.raw_app_meta_data->>'student_access_aluno_id'=a.id::text
    AND x.raw_app_meta_data->>'student_access_school_id'=p_escola_id::text AND x.deleted_at IS NULL;
   IF coalesce(cardinality(ids),0)>1 THEN RAISE EXCEPTION 'STUDENT_IDENTITY_CONFLICT' USING ERRCODE='23505'; END IF;
   candidate:=ids[1];
 END IF;
 IF candidate IS NOT NULL THEN
   SELECT * INTO u FROM auth.users WHERE id=candidate AND deleted_at IS NULL FOR UPDATE;
   IF NOT FOUND OR u.email IS NULL OR (u.banned_until IS NOT NULL AND u.banned_until>now()) THEN
     RAISE EXCEPTION 'STUDENT_AUTH_UNAVAILABLE' USING ERRCODE='42501'; END IF;
   SELECT * INTO p FROM public.profiles WHERE user_id=candidate FOR UPDATE;
   IF NOT FOUND OR p.deleted_at IS NOT NULL OR p.global_role IS NOT NULL
     OR EXISTS(SELECT 1 FROM public.escola_users e WHERE e.user_id=candidate AND (e.escola_id<>p_escola_id OR e.papel IS DISTINCT FROM 'aluno' OR e.tenant_type IS DISTINCT FROM 'k12'))
     OR EXISTS(SELECT 1 FROM public.escola_administradores e WHERE e.user_id=candidate)
     OR EXISTS(SELECT 1 FROM public.teachers t WHERE t.profile_id=candidate)
     OR EXISTS(SELECT 1 FROM public.professores t WHERE t.profile_id=candidate)
     OR EXISTS(SELECT 1 FROM public.alunos x WHERE x.id<>a.id AND (x.profile_id=candidate OR x.usuario_auth_id=candidate))
     THEN RAISE EXCEPTION 'STUDENT_IDENTITY_CONFLICT' USING ERRCODE='23505'; END IF;
   IF bound THEN
     IF p.role::text<>'aluno' OR p.escola_id IS DISTINCT FROM p_escola_id OR (p.current_escola_id IS NOT NULL AND p.current_escola_id<>p_escola_id)
       OR NOT EXISTS(SELECT 1 FROM public.escola_users e WHERE e.user_id=candidate AND e.escola_id=p_escola_id AND e.papel='aluno')
       THEN RAISE EXCEPTION 'STUDENT_IDENTITY_CONFLICT' USING ERRCODE='23505'; END IF;
   ELSE
     IF p.role::text<>'encarregado' OR p.escola_id IS NOT NULL OR p.current_escola_id IS NOT NULL
       OR EXISTS(SELECT 1 FROM public.escola_users e WHERE e.user_id=candidate)
       OR u.raw_app_meta_data->>'student_access_aluno_id' IS DISTINCT FROM a.id::text
       OR u.raw_app_meta_data->>'student_access_school_id' IS DISTINCT FROM p_escola_id::text
       THEN RAISE EXCEPTION 'STUDENT_IDENTITY_CONFLICT' USING ERRCODE='23505'; END IF;
   END IF;
 END IF;
 label:=coalesce(nullif(btrim(p.numero_processo_login),''),CASE WHEN nullif(btrim(a.numero_processo),'') IS NOT NULL THEN public.build_numero_login(p_escola_id,a.numero_processo) END);
 IF label IS NULL THEN RAISE EXCEPTION 'STUDENT_PROCESS_NUMBER_REQUIRED' USING ERRCODE='23514'; END IF;
 login_email:=coalesce(u.email,lower(label||'@klasse.ao'));
 IF NOT bound AND candidate IS NOT NULL AND lower(u.email)<>lower(label||'@klasse.ao') THEN
   RAISE EXCEPTION 'STUDENT_IDENTITY_CONFLICT' USING ERRCODE='23505'; END IF;
 IF NOT coalesce(a.acesso_liberado,false) THEN
   PERFORM internal.assert_student_access_capacity(p_escola_id,1);
 END IF;
 IF p_user_id IS NOT NULL THEN
   IF candidate IS DISTINCT FROM p_user_id THEN RAISE EXCEPTION 'STUDENT_IDENTITY_CONFLICT' USING ERRCODE='23505'; END IF;
   IF NOT bound THEN
     UPDATE public.profiles SET role='aluno',escola_id=p_escola_id,current_escola_id=p_escola_id,numero_processo_login=label,email_auth=login_email WHERE user_id=candidate;
     INSERT INTO public.escola_users(escola_id,user_id,papel,tenant_type) VALUES(p_escola_id,candidate,'aluno','k12');
   ELSE
     UPDATE public.profiles SET numero_processo_login=coalesce(numero_processo_login,label),email_auth=coalesce(email_auth,login_email) WHERE user_id=candidate;
   END IF;
   UPDATE auth.users SET raw_app_meta_data=coalesce(raw_app_meta_data,'{}'::jsonb)||jsonb_build_object('role','aluno','escola_id',p_escola_id) WHERE id=candidate;
   UPDATE public.alunos SET profile_id=candidate,usuario_auth_id=candidate,acesso_liberado=true,data_ativacao=coalesce(data_ativacao,now()) WHERE id=a.id AND escola_id=p_escola_id;
 END IF;
 RETURN jsonb_build_object('user_id',candidate,'email',login_email,'login',label,'nome',a.nome,'bound',bound);
END $function$;
-- Existing RLS allows staff to edit dossiers; do not let direct writes
-- manufacture release flags or public activation codes. The trigger is INVOKER,
-- so authenticated callers cannot spoof an executor through a session variable.
CREATE OR REPLACE FUNCTION internal.guard_student_access_fields()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path TO '' AS $guard$
BEGIN
 IF current_user IN ('anon','authenticated') THEN
   IF TG_OP='INSERT' THEN
     IF NEW.acesso_liberado OR NEW.codigo_ativacao IS NOT NULL OR NEW.data_ativacao IS NOT NULL THEN
       RAISE EXCEPTION 'STUDENT_ACCESS_WRITER_REQUIRED' USING ERRCODE='42501';
     END IF;
   ELSIF (NEW.acesso_liberado,NEW.codigo_ativacao,NEW.data_ativacao)
     IS DISTINCT FROM (OLD.acesso_liberado,OLD.codigo_ativacao,OLD.data_ativacao) THEN
     RAISE EXCEPTION 'STUDENT_ACCESS_WRITER_REQUIRED' USING ERRCODE='42501';
   END IF;
 END IF;
 RETURN NEW;
END $guard$;
REVOKE ALL ON FUNCTION internal.guard_student_access_fields() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER aa_guard_student_access_fields
BEFORE INSERT OR UPDATE ON public.alunos
FOR EACH ROW EXECUTE FUNCTION internal.guard_student_access_fields();
COMMIT;
