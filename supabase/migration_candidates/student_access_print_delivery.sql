-- Candidate: promote to a uniquely allocated incremental migration after PG17
-- and authenticated-session validation. Preserve the canonical identity writer;
-- close direct authenticated execution of the legacy lower-level writer.
BEGIN;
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
  row record;
  v_request_id uuid := gen_random_uuid();
  v_additional integer;
BEGIN
  PERFORM internal.identity_school_authorize(p_escola_id);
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
  FOR row IN
    SELECT * FROM public.liberar_acesso_alunos_v2(p_escola_id, ARRAY(
      SELECT a.id FROM public.alunos a WHERE a.escola_id=p_escola_id AND a.id=ANY(p_aluno_ids)
        AND a.deleted_at IS NULL AND NOT coalesce(a.acesso_bloqueado,false)
        AND coalesce(a.status,'') NOT IN ('inativo','suspenso','transferido','desistente')
      ORDER BY a.id
    ), p_canal)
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
END $function$

COMMIT;
