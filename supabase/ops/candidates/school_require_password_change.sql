-- New incremental candidate. No historical replay, password hash write or new table.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $preflight$
BEGIN
 IF (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.klasse_teacher_credentials_target_v1(uuid,uuid)')) IS DISTINCT FROM '0f93a87213a19cdbcf03351ddcc4ed94'
 OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('klasse_presence_private.school_staff_authorized_v1(uuid,uuid,text,text)')) IS DISTINCT FROM '42fa8704531b63df22665a7c5a49e4ac'
 OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('klasse_auth_security.record_password_rotation()')) IS DISTINCT FROM '5a249882d2cc5e5f6a5e2d2b309c29ef'
 OR NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='auth.users'::regclass AND tgname='klasse_password_rotation_record' AND tgenabled IN ('O','A'))
 THEN RAISE EXCEPTION 'SCHOOL_PASSWORD_CHANGE_BASELINE_DRIFT'; END IF;
END $preflight$;

-- Auth schema is private. This narrow authenticated capability is the only
-- entry point; caller is derived from the signed session, never from input.
CREATE FUNCTION public.school_require_password_change_v1(p_school uuid,p_user uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' AS $body$
DECLARE
 actor uuid:=auth.uid(); actor_role text; target_role text; target public.profiles%ROWTYPE;
 account auth.users%ROWTYPE; rotation jsonb; v_generation uuid; expected_role text; student_id uuid; student_context jsonb;
BEGIN
 IF actor IS NULL OR p_school IS NULL OR p_user IS NULL OR actor=p_user OR NOT public.klasse_auth_session_live()
 THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM public.profiles p WHERE p.user_id=actor AND p.deleted_at IS NULL FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM public.escolas e WHERE e.id=p_school AND e.tenant_type='k12' AND e.status='ativa' FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 SELECT m.papel INTO actor_role FROM public.escola_users m WHERE m.escola_id=p_school AND m.user_id=actor AND m.tenant_type='k12' FOR UPDATE;
 IF NOT FOUND OR actor_role NOT IN ('admin','admin_escola','staff_admin','admin_financeiro','secretaria','secretaria_financeiro') OR EXISTS(
   SELECT 1 FROM klasse_presence_private.school_staff_suspensions s WHERE s.user_id=actor)
 THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 rotation:=public.klasse_password_rotation_status();
 IF (rotation->>'required') IS DISTINCT FROM 'false' OR (rotation->>'session_stale') IS DISTINCT FROM 'false'
 THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 -- Student operations use the existing identity fence and bound record.
 IF EXISTS(SELECT 1 FROM public.escola_users m WHERE m.user_id=p_user AND m.escola_id=p_school AND m.tenant_type='k12' AND m.papel='aluno') THEN
   PERFORM internal.student_identity_fence(p_school);
   SELECT a.id INTO student_id FROM public.alunos a
   WHERE a.escola_id=p_school AND a.profile_id=p_user AND a.usuario_auth_id=p_user
     AND a.deleted_at IS NULL AND a.status='ativo' AND a.acesso_liberado IS TRUE AND NOT coalesce(a.acesso_bloqueado,false)
   FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'ACCOUNT_UNAVAILABLE' USING ERRCODE='42501'; END IF;
   student_context:=public.student_access_identity_v1(p_school,student_id,NULL);
   IF student_context->>'user_id' IS DISTINCT FROM p_user::text OR (student_context->>'bound') IS DISTINCT FROM 'true'
   THEN RAISE EXCEPTION 'ACCOUNT_SHARED' USING ERRCODE='42501'; END IF;
 ELSIF actor_role IN ('secretaria','secretaria_financeiro') THEN
   RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501';
 END IF;
 SELECT * INTO account FROM auth.users u WHERE u.id=p_user AND u.deleted_at IS NULL FOR UPDATE;
 IF NOT FOUND OR account.email_confirmed_at IS NULL OR nullif(account.encrypted_password,'') IS NULL
 OR coalesce(account.banned_until>clock_timestamp(),false)
 OR coalesce(account.raw_app_meta_data->>'global_role','guest') NOT IN ('','guest')
 OR account.raw_app_meta_data->>'role' IN ('super_admin','global_admin','superadmin')
 THEN RAISE EXCEPTION 'ACCOUNT_UNAVAILABLE' USING ERRCODE='42501'; END IF;
 SELECT * INTO target FROM public.profiles p WHERE p.user_id=p_user AND p.deleted_at IS NULL FOR UPDATE;
 IF NOT FOUND OR target.escola_id IS DISTINCT FROM p_school
 OR target.role::text IN ('guest','super_admin','global_admin','superadmin')
 OR coalesce(target.global_role,'guest') NOT IN ('','guest')
 OR nullif(lower(trim(account.email)),'') IS NULL
 OR lower(trim(account.email)) IS DISTINCT FROM lower(trim(coalesce(nullif(target.email_auth,''),target.email)))
 THEN RAISE EXCEPTION 'ACCOUNT_UNAVAILABLE' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM public.escola_users m WHERE m.user_id=p_user FOR UPDATE;
 SELECT m.papel INTO target_role FROM public.escola_users m WHERE m.user_id=p_user AND m.escola_id=p_school AND m.tenant_type='k12';
 IF NOT FOUND OR (SELECT count(*) FROM public.escola_users m WHERE m.user_id=p_user)<>1
 OR EXISTS(SELECT 1 FROM klasse_presence_private.school_staff_suspensions s WHERE s.user_id=p_user)
 THEN RAISE EXCEPTION 'ACCOUNT_SHARED' USING ERRCODE='42501'; END IF;
 IF target_role='aluno' THEN
   IF student_id IS NULL OR target.role::text<>'aluno' OR account.raw_app_meta_data->>'role' IS DISTINCT FROM 'aluno'
   OR EXISTS(SELECT 1 FROM public.escola_usuarios m WHERE m.user_id=p_user AND (m.escola_id IS DISTINCT FROM p_school OR m.papel IS DISTINCT FROM 'aluno'))
   THEN RAISE EXCEPTION 'ACCOUNT_SHARED' USING ERRCODE='42501'; END IF;
 ELSIF target_role='professor' THEN
   IF NOT public.klasse_teacher_credentials_target_v1(p_school,p_user)
   OR coalesce(account.raw_app_meta_data->>'role','professor') NOT IN ('professor','encarregado')
   THEN RAISE EXCEPTION 'ACCOUNT_SHARED' USING ERRCODE='42501'; END IF;
 ELSE
   expected_role:=CASE WHEN target_role IN ('admin','admin_escola','staff_admin') THEN 'admin' WHEN target_role='admin_secretario' THEN 'admin_secretaria' ELSE target_role END;
   IF target.role::text IS DISTINCT FROM expected_role OR account.raw_app_meta_data->>'role' IS DISTINCT FROM expected_role
   OR target_role NOT IN ('admin','admin_escola','staff_admin','admin_financeiro','admin_secretaria','admin_secretario','secretaria','financeiro','secretaria_financeiro','diretor','diretor_pedagogico')
   OR NOT klasse_presence_private.school_staff_authorized_v1(actor,p_school,target_role,'update')
   OR EXISTS(SELECT 1 FROM public.teachers t WHERE t.profile_id=p_user)
   OR EXISTS(SELECT 1 FROM public.professores t WHERE t.profile_id=p_user)
   OR EXISTS(SELECT 1 FROM public.escola_usuarios m WHERE m.user_id=p_user AND (m.escola_id IS DISTINCT FROM p_school OR m.papel IS DISTINCT FROM target_role))
   THEN RAISE EXCEPTION 'ACCOUNT_SHARED' USING ERRCODE='42501'; END IF;
 END IF;
 -- A global credential change must never affect another known user context.
 IF EXISTS(SELECT 1 FROM public.escola_administradores x WHERE x.user_id=p_user)
 OR EXISTS(SELECT 1 FROM public.escola_user_polos x WHERE x.user_id=p_user)
 OR EXISTS(SELECT 1 FROM public.fiscal_empresa_users x WHERE x.user_id=p_user)
 OR EXISTS(SELECT 1 FROM public.alunos x WHERE (x.profile_id=p_user OR x.usuario_auth_id=p_user) AND (student_id IS NULL OR x.id<>student_id))
 OR EXISTS(SELECT 1 FROM public.encarregados x WHERE
   nullif(lower(trim(x.email)),'') IN (nullif(lower(trim(target.email)),''),nullif(lower(trim(target.email_auth)),''),nullif(lower(trim(target.email_real)),''))
   OR nullif(regexp_replace(x.telefone,'[^0-9]','','g'),'')=nullif(regexp_replace(target.telefone,'[^0-9]','','g'),'')
   OR nullif(upper(trim(x.bi_numero)),'')=nullif(upper(trim(target.bi_numero)),''))
 OR EXISTS(SELECT 1 FROM public.alunos x WHERE
   nullif(lower(trim(x.encarregado_email)),'') IN (nullif(lower(trim(target.email)),''),nullif(lower(trim(target.email_auth)),''),nullif(lower(trim(target.email_real)),''))
   OR nullif(regexp_replace(x.encarregado_telefone,'[^0-9]','','g'),'')=nullif(regexp_replace(target.telefone,'[^0-9]','','g'),''))
 THEN RAISE EXCEPTION 'ACCOUNT_SHARED' USING ERRCODE='42501'; END IF;
 -- Same trusted rotation marker and trigger as initial credential issuance.
 -- Already pending is idempotent; do not generate another requirement.
 SELECT r.generation INTO v_generation FROM klasse_auth_security.password_rotations r WHERE r.user_id=p_user ORDER BY r.event_id DESC LIMIT 1;
 IF v_generation IS NOT NULL AND EXISTS(SELECT 1 FROM klasse_auth_security.password_rotations r WHERE r.user_id=p_user AND r.generation=v_generation AND r.completed_at IS NULL)
 THEN RETURN jsonb_build_object('ok',true,'required',true); END IF;
 v_generation:=gen_random_uuid();
 UPDATE auth.users SET raw_app_meta_data=coalesce(raw_app_meta_data,'{}'::jsonb)||jsonb_build_object('password_rotation_id',v_generation),
   raw_user_meta_data=coalesce(raw_user_meta_data,'{}'::jsonb)||jsonb_build_object('must_change_password',true)
 WHERE id=p_user;
 IF NOT EXISTS(SELECT 1 FROM klasse_auth_security.password_rotations r WHERE r.user_id=p_user AND r.generation=v_generation AND r.completed_at IS NULL)
 THEN RAISE EXCEPTION 'PASSWORD_CHANGE_UNCONFIRMED' USING ERRCODE='PT409'; END IF;
 DELETE FROM auth.sessions WHERE user_id=p_user;
 DELETE FROM auth.one_time_tokens WHERE user_id=p_user AND token_type::text IN ('recovery_token','reauthentication_token');
 INSERT INTO public.audit_logs(escola_id,acao,action,entity,tabela,entity_id,registro_id,portal,actor_id,user_id,actor_role,details)
 VALUES(p_school,'SCHOOL_PASSWORD_CHANGE_REQUIRED','SCHOOL_PASSWORD_CHANGE_REQUIRED','escola_users','escola_users',p_user::text,p_user::text,'admin_escola',actor,actor,actor_role,jsonb_build_object('papel',target_role,'generation',v_generation));
 RETURN jsonb_build_object('ok',true,'required',true);
END $body$;
REVOKE ALL ON FUNCTION public.school_require_password_change_v1(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.school_require_password_change_v1(uuid,uuid) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
