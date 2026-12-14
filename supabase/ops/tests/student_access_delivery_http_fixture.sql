-- Disposable-only extension of school_staff_authority_fixture.sql.
-- Exact declarations below obtained from homologation PG17; the candidate's
-- baseline fingerprints remain mandatory. No source production migration edited.
ALTER TABLE public.escolas ADD COLUMN plano_atual text NOT NULL DEFAULT 'essencial';
CREATE TABLE public.app_plan_limits(plan text PRIMARY KEY,max_alunos integer);
INSERT INTO public.app_plan_limits VALUES ('essencial',600),('profissional',1500),('premium',NULL);
ALTER TABLE public.alunos ADD COLUMN codigo_ativacao text, ADD COLUMN bi_numero text, ADD COLUMN email text, ADD COLUMN IF NOT EXISTS encarregado_email text, ADD COLUMN responsavel_contato text, ADD COLUMN telefone_responsavel text, ADD COLUMN encarregado_telefone text;
CREATE UNIQUE INDEX uq_fixture_activation_code ON public.alunos(escola_id,codigo_ativacao) WHERE codigo_ativacao IS NOT NULL;
CREATE TABLE public.outbox_notificacoes(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid NOT NULL,aluno_id uuid NOT NULL,canal text NOT NULL CHECK(canal IN ('email','whatsapp')),status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','processing','sent','error')),request_id uuid NOT NULL DEFAULT gen_random_uuid(),payload jsonb,created_at timestamptz NOT NULL DEFAULT now(),destino text,mensagem text,mensagem_id text,sent_at timestamptz,processed_at timestamptz,error_message text);
CREATE TYPE public.outbox_status AS ENUM ('pending','processing','sent','failed','dead');
CREATE TABLE public.outbox_events(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid NOT NULL,event_type text NOT NULL,dedupe_key text,idempotency_key text,payload jsonb,status public.outbox_status NOT NULL DEFAULT 'pending',tenant_scope text, UNIQUE(escola_id,dedupe_key));
ALTER TABLE public.outbox_notificacoes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.outbox_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.alunos ENABLE ROW LEVEL SECURITY;
CREATE POLICY fixture_access_select ON public.alunos FOR SELECT TO authenticated USING (public.user_has_role_in_school(escola_id,ARRAY['admin','admin_escola','secretaria','staff_admin','admin_financeiro','secretaria_financeiro']));
CREATE POLICY fixture_access_update ON public.alunos FOR UPDATE TO authenticated USING (public.user_has_role_in_school(escola_id,ARRAY['admin','admin_escola','secretaria','staff_admin','admin_financeiro','secretaria_financeiro'])) WITH CHECK (public.user_has_role_in_school(escola_id,ARRAY['admin','admin_escola','secretaria','staff_admin','admin_financeiro','secretaria_financeiro']));
GRANT SELECT,UPDATE ON public.alunos TO authenticated;
GRANT ALL ON public.alunos,public.app_plan_limits,public.outbox_notificacoes,public.outbox_events TO service_role;
CREATE OR REPLACE FUNCTION public.can_manage_school(p_escola_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT
    public.is_super_admin()
    OR public.user_has_role_in_school(
      p_escola_id,
      ARRAY[
        'admin',
        'admin_escola',
        'staff_admin',
        'secretaria',
        'secretario',
        'financeiro'
      ]::text[]
    );
$function$;

CREATE OR REPLACE FUNCTION public.enqueue_outbox_event(p_escola_id uuid, p_topic text, p_payload jsonb, p_request_id uuid DEFAULT gen_random_uuid(), p_idempotency_key text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_id uuid;
  v_dedupe text;
  v_idempotency text;
begin if p_topic = 'school_welcome_email' or coalesce(p_idempotency_key,'') like 'school-welcome:%' then raise exception 'WELCOME_RESERVED_TOPIC' using errcode='42501'; end if;
  if p_topic = 'saas_billing_email' or coalesce(p_idempotency_key,'') like 'saas-billing:%' then raise exception 'SAAS_BILLING_RESERVED_TOPIC' using errcode='42501'; end if;
  if not public.can_manage_school(p_escola_id) then
    raise exception 'sem permissão para escola %', p_escola_id;
  end if;

  v_dedupe := coalesce(p_idempotency_key, p_request_id::text);
  v_idempotency := coalesce(p_idempotency_key, p_topic || ':' || p_request_id::text);

  insert into public.outbox_events (escola_id, event_type, dedupe_key, idempotency_key, payload)
  values (
    p_escola_id,
    p_topic,
    v_dedupe,
    v_idempotency,
    p_payload
  )
  on conflict do nothing
  returning id into v_id;

  if v_id is null then
    select id
      into v_id
      from public.outbox_events
     where escola_id = p_escola_id
       and event_type = p_topic
       and dedupe_key = v_dedupe
     limit 1;
  end if;

  return v_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.generate_activation_code()
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  chars constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; -- sem O/I/0/1
  result text := '';
  i int;
BEGIN
  FOR i IN 1..8 LOOP
    result := result || substr(chars, floor(random() * length(chars) + 1)::int, 1);
  END LOOP;
  RETURN 'KLASSE-' || result;
END;
$function$;

CREATE OR REPLACE FUNCTION internal.identity_school_authorize(p_escola_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
BEGIN
  IF auth.uid() IS NULL OR p_escola_id IS NULL OR NOT coalesce(public.user_has_role_in_school(p_escola_id,ARRAY['secretaria','secretaria_financeiro','admin_financeiro','admin','admin_escola','staff_admin']::text[]),false) THEN
    RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501';
  END IF;
END $function$;

CREATE OR REPLACE FUNCTION public.liberar_acesso_alunos_v2(p_escola_id uuid, p_aluno_ids uuid[], p_canal text DEFAULT 'whatsapp'::text)
 RETURNS TABLE(aluno_id uuid, codigo_ativacao text, request_id uuid, enfileirado boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_aluno_id uuid;
  v_code text;
  v_request_id uuid := gen_random_uuid();
  v_attempts int;
BEGIN
  IF p_canal NOT IN ('whatsapp','email') THEN
    RAISE EXCEPTION 'canal inválido: %', p_canal;
  END IF;

  IF NOT public.can_manage_school(p_escola_id) THEN
    RAISE EXCEPTION 'sem permissão para escola %', p_escola_id;
  END IF;

  FOREACH v_aluno_id IN ARRAY p_aluno_ids LOOP
    -- Confirma elegibilidade
    IF NOT EXISTS (
      SELECT 1 FROM public.alunos a
      WHERE a.id = v_aluno_id
        AND a.escola_id = p_escola_id
        AND a.deleted_at IS NULL
        AND COALESCE(a.status,'') <> 'inativo'
        AND COALESCE(a.acesso_liberado, false) = false
    ) THEN
      CONTINUE;
    END IF;

    -- Se já existir usuário vinculado, apenas reenfileira notificação (idempotência)
    PERFORM 1 FROM public.alunos a
     WHERE a.id = v_aluno_id
       AND a.escola_id = p_escola_id
       AND a.usuario_auth_id IS NOT NULL;
    IF FOUND THEN
      INSERT INTO public.outbox_notificacoes (escola_id, aluno_id, canal, status, request_id)
      VALUES (p_escola_id, v_aluno_id, p_canal, 'pending', v_request_id)
      ON CONFLICT DO NOTHING;

      aluno_id := v_aluno_id;
      codigo_ativacao := NULL;
      request_id := v_request_id;
      enfileirado := true;
      RETURN NEXT;
      CONTINUE;
    END IF;

    v_attempts := 0;
    LOOP
      v_attempts := v_attempts + 1;
      v_code := public.generate_activation_code();
      BEGIN
        UPDATE public.alunos
           SET codigo_ativacao = v_code,
               acesso_liberado = true,
               data_ativacao = now()
         WHERE id = v_aluno_id
           AND escola_id = p_escola_id
           AND COALESCE(acesso_liberado, false) = false;
        EXIT;
      EXCEPTION WHEN unique_violation THEN
        IF v_attempts >= 6 THEN
          RAISE EXCEPTION 'falha ao gerar código único para aluno %', v_aluno_id;
        END IF;
        -- tenta novamente
      END;
    END LOOP;

    INSERT INTO public.outbox_notificacoes (escola_id, aluno_id, canal, status, request_id)
    VALUES (p_escola_id, v_aluno_id, p_canal, 'pending', v_request_id);

    aluno_id := v_aluno_id;
    codigo_ativacao := v_code;
    request_id := v_request_id;
    enfileirado := true;
    RETURN NEXT;
  END LOOP;
END;
$function$;

CREATE OR REPLACE FUNCTION public.request_liberar_acesso(p_escola_id uuid, p_aluno_ids uuid[], p_canal text DEFAULT 'whatsapp'::text)
 RETURNS TABLE(aluno_id uuid, codigo_ativacao text, request_id uuid, enfileirado boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  row record;
BEGIN
  IF NOT public.can_manage_school(p_escola_id) THEN
    RAISE EXCEPTION 'sem permissão para escola %', p_escola_id;
  END IF;

  FOR row IN
    SELECT * FROM public.liberar_acesso_alunos_v2(p_escola_id, p_aluno_ids, p_canal)
  LOOP
    PERFORM public.enqueue_outbox_event(
      p_escola_id,
      'auth_provision_student',
      jsonb_build_object(
        'aluno_id', row.aluno_id,
        'canal', p_canal,
        'actor_user_id', auth.uid()
      ),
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

REVOKE EXECUTE ON FUNCTION public.request_liberar_acesso(uuid,uuid[],text),public.liberar_acesso_alunos_v2(uuid,uuid[],text),public.generate_activation_code(),public.student_access_identity_v1(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.request_liberar_acesso(uuid,uuid[],text),public.liberar_acesso_alunos_v2(uuid,uuid[],text) TO authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.generate_activation_code(),public.student_access_identity_v1(uuid,uuid,uuid) TO service_role;
