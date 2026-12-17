-- Existing registration reserves identities by event. Legacy access release
-- operates on an already registered student and must not create another dossier.
CREATE OR REPLACE FUNCTION public.student_access_identity_v1(p_escola_id uuid,p_aluno_id uuid,p_user_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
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
     RAISE EXCEPTION 'STUDENT_REGISTRATION_PENDING' USING ERRCODE='55000'; END IF;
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
END $$;
REVOKE ALL ON FUNCTION public.student_access_identity_v1(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.student_access_identity_v1(uuid,uuid,uuid) TO service_role;
NOTIFY pgrst,'reload schema';
