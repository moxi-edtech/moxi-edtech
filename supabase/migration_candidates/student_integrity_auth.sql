-- Candidate: durable registration and Auth provisioning through existing outbox.
BEGIN;
CREATE TABLE internal.student_integrity_auth_requests (
 event_id uuid PRIMARY KEY REFERENCES public.outbox_events(id) ON DELETE RESTRICT,
 escola_id uuid NOT NULL, aluno_id uuid NOT NULL UNIQUE REFERENCES public.alunos(id) ON DELETE RESTRICT,
 email text NOT NULL, actor_id uuid NOT NULL, bound_user_id uuid,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(), bound_at timestamptz
);
ALTER TABLE internal.student_integrity_auth_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON internal.student_integrity_auth_requests FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.student_integrity_register(p_escola_id uuid,p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_id uuid; v_request uuid; v_payload public.alunos%ROWTYPE; v_plan text; v_max integer; v_email text; v_existing public.alunos%ROWTYPE;
BEGIN
 PERFORM internal.identity_school_authorize(p_escola_id);
 IF jsonb_typeof(p_payload) IS DISTINCT FROM 'object' OR EXISTS(SELECT 1 FROM jsonb_object_keys(p_payload) k WHERE k NOT IN ('nome','email','data_nascimento','sexo','bi_numero','naturalidade','provincia','responsavel_nome','responsavel_contato','encarregado_relacao')) THEN RAISE EXCEPTION 'INVALID_REGISTRATION' USING ERRCODE='22023'; END IF;
 v_email:=lower(btrim(p_payload->>'email'));
 IF v_email IS NULL OR length(v_email)>254 OR v_email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$' THEN RAISE EXCEPTION 'INVALID_EMAIL' USING ERRCODE='22023'; END IF;
 v_payload:=jsonb_populate_record(NULL::public.alunos,p_payload);
 IF v_payload.nome IS NULL OR length(btrim(v_payload.nome)) NOT BETWEEN 1 AND 160 OR (v_payload.sexo IS NOT NULL AND v_payload.sexo NOT IN ('M','F','O','N')) THEN RAISE EXCEPTION 'INVALID_REGISTRATION' USING ERRCODE='22023'; END IF;
 PERFORM internal.student_identity_fence(p_escola_id);
 v_id:=internal.student_identity_resolve(p_escola_id,v_payload.nome,v_payload.data_nascimento,v_payload.bi_numero,NULL,NULL);
 IF v_id IS NOT NULL THEN
   SELECT * INTO v_existing FROM public.alunos WHERE escola_id=p_escola_id AND id=v_id;
   IF v_payload.data_nascimento IS NULL OR v_existing.data_nascimento IS DISTINCT FROM v_payload.data_nascimento THEN RAISE EXCEPTION 'IDENTITY_REVIEW_REQUIRED' USING ERRCODE='P0001'; END IF;
   SELECT event_id INTO v_request FROM internal.student_integrity_auth_requests WHERE escola_id=p_escola_id AND aluno_id=v_id AND email=v_email AND bound_at IS NULL;
   RETURN jsonb_build_object('ok',true,'id',v_id,'reused',true,'event_id',v_request);
 END IF;
 SELECT lower(btrim(plano_atual::text)) INTO v_plan FROM public.escolas WHERE id=p_escola_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501'; END IF;
 SELECT max_alunos INTO v_max FROM public.app_plan_limits WHERE plan::text=CASE WHEN v_plan IN ('essencial','profissional','premium') THEN v_plan ELSE 'essencial' END;
 IF NOT FOUND THEN RAISE EXCEPTION 'PLAN_CONFIG_UNAVAILABLE' USING ERRCODE='P0001'; END IF;
 IF v_max IS NOT NULL AND (SELECT count(*) FROM public.alunos WHERE escola_id=p_escola_id AND deleted_at IS NULL)>=v_max THEN RAISE EXCEPTION 'PLAN_LIMIT' USING ERRCODE='P0001'; END IF;
 INSERT INTO public.alunos(escola_id,nome,email,data_nascimento,sexo,bi_numero,naturalidade,provincia,responsavel_nome,responsavel_contato,encarregado_relacao)
 VALUES(p_escola_id,btrim(v_payload.nome),v_email,v_payload.data_nascimento,v_payload.sexo,v_payload.bi_numero,v_payload.naturalidade,v_payload.provincia,v_payload.responsavel_nome,v_payload.responsavel_contato,v_payload.encarregado_relacao)
 RETURNING id INTO v_id;
 INSERT INTO public.outbox_events(escola_id,event_type,dedupe_key,idempotency_key,payload,tenant_scope)
 VALUES(p_escola_id,'auth_provision_student_registration','student-registration:'||v_id,'student-registration:'||v_id,jsonb_build_object('aluno_id',v_id),'k12')
 RETURNING id INTO v_request;
 INSERT INTO internal.student_integrity_auth_requests(event_id,escola_id,aluno_id,email,actor_id) VALUES(v_request,p_escola_id,v_id,v_email,auth.uid());
 RETURN jsonb_build_object('ok',true,'id',v_id,'reused',false,'event_id',v_request);
END $$;
REVOKE ALL ON FUNCTION public.student_integrity_register(uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.student_integrity_register(uuid,jsonb) TO authenticated;

-- Service worker only; do not trust a user supplied email or arbitrary user_id.
CREATE FUNCTION public.student_integrity_auth_context(p_event_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r internal.student_integrity_auth_requests%ROWTYPE; a public.alunos%ROWTYPE; v_ids uuid[];
BEGIN
 SELECT * INTO r FROM internal.student_integrity_auth_requests WHERE event_id=p_event_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'AUTH_REQUEST_NOT_FOUND' USING ERRCODE='P0002'; END IF;
 SELECT * INTO a FROM public.alunos WHERE id=r.aluno_id AND escola_id=r.escola_id AND deleted_at IS NULL;
 IF NOT FOUND OR lower(btrim(a.email)) IS DISTINCT FROM r.email THEN RAISE EXCEPTION 'AUTH_REQUEST_STALE' USING ERRCODE='P0001'; END IF;
 SELECT array_agg(u.id) INTO v_ids FROM auth.users u WHERE u.raw_app_meta_data->>'student_integrity_event_id'=p_event_id::text
 AND u.raw_app_meta_data->>'student_integrity_aluno_id'=a.id::text AND lower(u.email)=r.email AND u.deleted_at IS NULL;
 IF coalesce(cardinality(v_ids),0)>1 OR (a.profile_id IS NOT NULL AND a.profile_id IS DISTINCT FROM v_ids[1]) OR (a.usuario_auth_id IS NOT NULL AND a.usuario_auth_id IS DISTINCT FROM v_ids[1]) THEN
 RAISE EXCEPTION 'AUTH_IDENTITY_CONFLICT' USING ERRCODE='P0001'; END IF;
 RETURN jsonb_build_object('email',r.email,'aluno_id',a.id,'escola_id',r.escola_id,'nome',a.nome,'user_id',v_ids[1],'bound',r.bound_at IS NOT NULL);
END $$;

CREATE FUNCTION public.student_integrity_auth_bind(p_event_id uuid,p_user_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r internal.student_integrity_auth_requests%ROWTYPE; a public.alunos%ROWTYPE; p public.profiles%ROWTYPE; v jsonb;
BEGIN
 SELECT * INTO r FROM internal.student_integrity_auth_requests WHERE event_id=p_event_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'AUTH_REQUEST_NOT_FOUND' USING ERRCODE='P0002'; END IF;
 PERFORM internal.student_identity_fence(r.escola_id);
 SELECT * INTO a FROM public.alunos WHERE escola_id=r.escola_id AND id=r.aluno_id AND deleted_at IS NULL FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'AUTH_REQUEST_STALE' USING ERRCODE='P0001'; END IF;
 -- The real GoTrue trigger creates an unassigned encarregado profile before bind.
 -- Lock the Auth user first; the profile role trigger also updates this row.
 PERFORM 1 FROM auth.users WHERE id=p_user_id FOR UPDATE;
 v:=public.student_integrity_auth_context(p_event_id);
 IF p_user_id IS NULL OR (v->>'user_id')::uuid IS DISTINCT FROM p_user_id
    OR (r.bound_user_id IS NOT NULL AND r.bound_user_id IS DISTINCT FROM p_user_id) THEN
   RAISE EXCEPTION 'AUTH_IDENTITY_CONFLICT' USING ERRCODE='P0001';
 END IF;
 IF EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.user_id=p_user_id AND (eu.escola_id IS DISTINCT FROM r.escola_id OR eu.papel IS DISTINCT FROM 'aluno' OR eu.tenant_type IS DISTINCT FROM 'k12'))
 OR EXISTS(SELECT 1 FROM public.alunos other WHERE other.id<>a.id AND (other.profile_id=p_user_id OR other.usuario_auth_id=p_user_id)) THEN RAISE EXCEPTION 'AUTH_IDENTITY_CONFLICT' USING ERRCODE='P0001'; END IF;
 SELECT * INTO p FROM public.profiles WHERE user_id=p_user_id FOR UPDATE;
 IF FOUND THEN
   IF p.deleted_at IS NOT NULL OR p.global_role IS NOT NULL OR lower(btrim(p.email)) IS DISTINCT FROM r.email THEN
     RAISE EXCEPTION 'AUTH_IDENTITY_CONFLICT' USING ERRCODE='P0001';
   END IF;
   IF p.role::text='encarregado' AND p.escola_id IS NULL AND p.current_escola_id IS NULL
      AND p.onboarding_finalizado IS FALSE AND r.bound_at IS NULL
      AND a.profile_id IS NULL AND a.usuario_auth_id IS NULL
      AND NOT EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.user_id=p_user_id)
      AND NOT EXISTS(SELECT 1 FROM public.teachers t WHERE t.profile_id=p_user_id) THEN
     UPDATE public.profiles SET role='aluno',escola_id=r.escola_id,current_escola_id=r.escola_id
      WHERE user_id=p_user_id;
   ELSIF p.role::text IS DISTINCT FROM 'aluno' OR p.escola_id IS DISTINCT FROM r.escola_id
      OR (p.current_escola_id IS NOT NULL AND p.current_escola_id IS DISTINCT FROM r.escola_id) THEN
     RAISE EXCEPTION 'AUTH_IDENTITY_CONFLICT' USING ERRCODE='P0001';
   END IF;
 ELSE
   INSERT INTO public.profiles(user_id,email,nome,role,escola_id,current_escola_id)
   VALUES(p_user_id,r.email,a.nome,'aluno',r.escola_id,r.escola_id);
 END IF;
 INSERT INTO public.escola_users(escola_id,user_id,papel,tenant_type)
 VALUES(r.escola_id,p_user_id,'aluno','k12') ON CONFLICT(escola_id,user_id) DO NOTHING;
 UPDATE public.alunos SET profile_id=p_user_id,usuario_auth_id=p_user_id WHERE id=a.id AND escola_id=r.escola_id;
 UPDATE internal.student_integrity_auth_requests SET bound_user_id=p_user_id,bound_at=coalesce(bound_at,clock_timestamp()) WHERE event_id=p_event_id;
 RETURN jsonb_build_object('ok',true);
END $$;
REVOKE ALL ON FUNCTION public.student_integrity_auth_context(uuid),public.student_integrity_auth_bind(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.student_integrity_auth_context(uuid),public.student_integrity_auth_bind(uuid,uuid) TO service_role;
COMMIT;
