-- Forward-only candidate. Preserves installed staff lifecycle and privileges; no activation.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $$ BEGIN
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('public.complete_school_staff_provision_v1(uuid,uuid,uuid,text,text,text,text)')) IS DISTINCT FROM '9c75853b948317eadbe8e149e2e3ae20' THEN RAISE EXCEPTION 'IDENTITY_STAFF_FENCE_PREDECESSOR_MISMATCH: public.complete_school_staff_provision_v1'; END IF;
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('public.school_staff_lifecycle_v1(uuid,uuid,text,text,text)')) IS DISTINCT FROM 'c64771673d07d84200936cc887cc3a2c' THEN RAISE EXCEPTION 'IDENTITY_STAFF_FENCE_PREDECESSOR_MISMATCH: public.school_staff_lifecycle_v1'; END IF;
 IF to_regclass('klasse_identity.membership_state') IS NULL THEN RAISE EXCEPTION 'IDENTITY_STAFF_FENCE_REQUIRES_CORE'; END IF;
END $$;
CREATE OR REPLACE FUNCTION public.complete_school_staff_provision_v1(
 p_actor_id uuid, p_escola_id uuid, p_user_id uuid, p_papel text, p_nome text, p_email text, p_telefone text
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE target_auth jsonb; target_role text;
BEGIN
 IF to_regclass('klasse_identity.membership_state') IS NOT NULL
 AND EXISTS(SELECT 1 FROM public.escolas e WHERE e.id=p_escola_id AND e.tenant_type='k12') THEN
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('identity:'||p_escola_id::text,0));
 END IF;
 IF p_actor_id=p_user_id OR NOT klasse_presence_private.school_staff_authorized_v1(p_actor_id,p_escola_id,p_papel,'create') THEN
   RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 PERFORM klasse_presence_private.require_institutional_staff_rollout_v1(p_escola_id,p_papel);
 SELECT u.raw_app_meta_data INTO target_auth FROM auth.users u
 WHERE u.id=p_user_id AND lower(u.email)=lower(p_email) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'IDENTITY_NOT_FOUND' USING ERRCODE='42501'; END IF;
 -- An ambiguous response can be retried without replacing an existing identity.
 IF target_auth->>'school_staff_provisioned_actor_id'=p_actor_id::text
   AND target_auth->>'school_staff_provisioned_school_id'=p_escola_id::text
   AND EXISTS(SELECT 1 FROM public.escola_users e WHERE e.user_id=p_user_id AND e.escola_id=p_escola_id AND e.papel=p_papel) THEN RETURN; END IF;
 IF target_auth->>'school_staff_pending_actor_id' IS DISTINCT FROM p_actor_id::text
   OR target_auth->>'school_staff_pending_school_id' IS DISTINCT FROM p_escola_id::text
   OR target_auth->>'school_staff_pending_papel' IS DISTINCT FROM p_papel
   OR EXISTS(SELECT 1 FROM public.escola_users e WHERE e.user_id=p_user_id)
   OR NOT EXISTS(SELECT 1 FROM public.profiles p WHERE p.user_id=p_user_id AND p.escola_id IS NULL AND p.current_escola_id IS NULL AND p.deleted_at IS NULL AND p.role::text='encarregado') THEN
   RAISE EXCEPTION 'IDENTITY_NOT_NEW_OR_NOT_SCOPED' USING ERRCODE='42501'; END IF;
 target_role:=CASE WHEN p_papel IN ('admin','admin_escola','staff_admin') THEN 'admin' ELSE p_papel END;
 UPDATE public.profiles SET nome=p_nome,email=p_email,telefone=p_telefone,role=target_role::public.user_role,
   escola_id=p_escola_id,current_escola_id=p_escola_id WHERE user_id=p_user_id;
 INSERT INTO public.escola_users(escola_id,user_id,papel) VALUES(p_escola_id,p_user_id,p_papel);
 UPDATE auth.users SET raw_app_meta_data=(coalesce(raw_app_meta_data,'{}'::jsonb)
  - ARRAY['school_staff_pending_actor_id','school_staff_pending_school_id','school_staff_pending_papel'])
  || jsonb_build_object('role',target_role,'escola_id',p_escola_id,
    'school_staff_provisioned_actor_id',p_actor_id,'school_staff_provisioned_school_id',p_escola_id)
 WHERE id=p_user_id;
END $$;

CREATE OR REPLACE FUNCTION public.school_staff_lifecycle_v1(
 p_actor_id uuid,p_escola_id uuid,p_email text,p_action text,p_papel text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 uid uuid; target public.profiles%ROWTYPE; member public.escola_users%ROWTYPE;
 saved klasse_presence_private.school_staff_suspensions%ROWTYPE;
 current_ban timestamptz; destination text; mapped text;
 suspension_ban CONSTANT timestamptz := '9999-12-31 00:00:00+00';
 staff_roles CONSTANT text[] := ARRAY['admin','admin_escola','staff_admin','admin_financeiro','admin_secretaria','admin_secretario','secretaria','financeiro','secretaria_financeiro','diretor','diretor_pedagogico','formacao_admin','formacao_secretaria','formacao_financeiro'];
BEGIN
 IF p_action IS NULL OR p_action NOT IN ('update','activate','deactivate') OR p_actor_id IS NULL THEN
  RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF to_regclass('klasse_identity.membership_state') IS NOT NULL
 AND EXISTS(SELECT 1 FROM public.escolas e WHERE e.id=p_escola_id AND e.tenant_type='k12') THEN
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('identity:'||p_escola_id::text,0));
 END IF;
 -- Lock the actor in the same order as creation to fence concurrent role revocation.
 IF NOT EXISTS(SELECT 1 FROM public.profiles p WHERE p.user_id=p_actor_id AND p.deleted_at IS NULL) THEN
  RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM public.profiles p WHERE p.user_id=p_actor_id FOR UPDATE;
 PERFORM 1 FROM public.escola_users e WHERE e.user_id=p_actor_id AND e.escola_id=p_escola_id FOR UPDATE;
 SELECT u.id,u.banned_until INTO uid,current_ban FROM auth.users u WHERE lower(u.email)=lower(trim(p_email)) FOR UPDATE;
 IF NOT FOUND OR uid=p_actor_id THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 -- No dual authority: managed memberships cannot be rewritten by the
 -- old lifecycle while the stable-membership transition is incomplete.
 IF to_regclass('klasse_identity.membership_state') IS NOT NULL THEN
  IF EXISTS(SELECT 1 FROM public.escola_users eu JOIN klasse_identity.membership_state st ON st.membership_id=eu.id
    WHERE eu.user_id=uid AND eu.escola_id=p_escola_id AND eu.tenant_type='k12') THEN
   RAISE EXCEPTION 'IDENTITY_LIFECYCLE_TRANSITION_REQUIRED' USING ERRCODE='42501';
  END IF;
 END IF;
 SELECT * INTO target FROM public.profiles p WHERE p.user_id=uid AND p.deleted_at IS NULL FOR UPDATE;
 IF NOT FOUND OR target.role::text IN ('super_admin','global_admin')
   OR coalesce(target.global_role,'guest') NOT IN ('','guest')
   OR EXISTS(SELECT 1 FROM public.escola_users e WHERE e.user_id=uid AND e.escola_id<>p_escola_id)
   OR EXISTS(SELECT 1 FROM public.escola_administradores e WHERE e.user_id=uid)
   OR EXISTS(SELECT 1 FROM public.escola_user_polos e WHERE e.user_id=uid)
   OR EXISTS(SELECT 1 FROM public.fiscal_empresa_users e WHERE e.user_id=uid)
   OR EXISTS(SELECT 1 FROM public.teachers e WHERE e.profile_id=uid)
   OR EXISTS(SELECT 1 FROM public.alunos e WHERE e.profile_id=uid) THEN
  RAISE EXCEPTION 'IDENTITY_REQUIRES_GLOBAL_MANAGEMENT' USING ERRCODE='42501'; END IF;
 SELECT * INTO member FROM public.escola_users e WHERE e.user_id=uid AND e.escola_id=p_escola_id FOR UPDATE;
 SELECT * INTO saved FROM klasse_presence_private.school_staff_suspensions s WHERE s.user_id=uid AND s.school_id=p_escola_id FOR UPDATE;
 IF p_action='activate' AND member.user_id IS NULL THEN
  IF saved.user_id IS NULL OR target.role::text<>'guest' OR target.escola_id IS NOT NULL OR target.current_escola_id IS NOT NULL
    OR current_ban IS DISTINCT FROM suspension_ban THEN RAISE EXCEPTION 'NO_PROVEN_SUSPENSION' USING ERRCODE='42501'; END IF;
  destination:=saved.papel;
 ELSE
  IF member.user_id IS NULL OR target.escola_id IS DISTINCT FROM p_escola_id THEN
    IF p_action='deactivate' AND saved.user_id IS NOT NULL AND target.role::text='guest'
       AND klasse_presence_private.school_staff_authorized_v1(p_actor_id,p_escola_id,saved.papel,p_action) THEN
       RETURN jsonb_build_object('userId',uid,'papel',saved.papel,'active',false); END IF;
    RAISE EXCEPTION 'TARGET_NOT_IN_SCHOOL' USING ERRCODE='42501';
  END IF;
  destination:=member.papel;
 END IF;
 IF destination IS NULL OR NOT destination=ANY(staff_roles)
   OR NOT klasse_presence_private.school_staff_authorized_v1(p_actor_id,p_escola_id,destination,p_action) THEN
  RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_action='update' THEN
  IF p_papel IS NULL OR NOT p_papel=ANY(staff_roles)
    OR NOT klasse_presence_private.school_staff_authorized_v1(p_actor_id,p_escola_id,p_papel,p_action) THEN
   RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
  PERFORM klasse_presence_private.require_institutional_staff_rollout_v1(p_escola_id,p_papel);
  IF p_papel=member.papel THEN RETURN jsonb_build_object('userId',uid,'papel',p_papel,'active',true); END IF;
  mapped:=CASE WHEN p_papel IN ('admin','staff_admin','admin_escola') THEN 'admin' WHEN p_papel='admin_secretario' THEN 'admin_secretaria' ELSE p_papel END;
  UPDATE public.escola_users SET papel=p_papel,role='staff' WHERE id=member.id;
  UPDATE public.profiles SET role=mapped::public.user_role WHERE user_id=uid;
  UPDATE auth.users SET raw_app_meta_data=coalesce(raw_app_meta_data,'{}'::jsonb)||jsonb_build_object('role',mapped,'escola_id',p_escola_id) WHERE id=uid;
  DELETE FROM auth.sessions WHERE user_id=uid;
  RETURN jsonb_build_object('userId',uid,'papel',p_papel,'active',true);
 END IF;
 IF p_papel IS NOT NULL AND p_papel IS DISTINCT FROM destination THEN RAISE EXCEPTION 'ROLE_MISMATCH' USING ERRCODE='42501'; END IF;
 IF p_action='deactivate' THEN
  INSERT INTO klasse_presence_private.school_staff_suspensions(school_id,user_id,papel,legacy_role,profile_role,membership_id,membership_created_at,prior_banned_until,suspended_by)
  VALUES(p_escola_id,uid,member.papel,member.role,target.role::text,member.id,member.created_at,current_ban,p_actor_id);
  DELETE FROM public.escola_users WHERE id=member.id;
  UPDATE public.profiles SET role='guest',escola_id=NULL,current_escola_id=NULL WHERE user_id=uid;
  UPDATE auth.users SET banned_until=suspension_ban,
   raw_app_meta_data=(coalesce(raw_app_meta_data,'{}'::jsonb)-'escola_id')||jsonb_build_object('role','guest') WHERE id=uid;
  DELETE FROM auth.sessions WHERE user_id=uid;
  RETURN jsonb_build_object('userId',uid,'papel',destination,'active',false);
 END IF;
 -- The effective role is derived from the locked membership/suspension, not p_papel.
 PERFORM klasse_presence_private.require_institutional_staff_rollout_v1(p_escola_id,destination);
 IF member.user_id IS NOT NULL THEN RETURN jsonb_build_object('userId',uid,'papel',destination,'active',true); END IF;
 INSERT INTO public.escola_users(id,escola_id,user_id,papel,role,created_at)
 VALUES(saved.membership_id,p_escola_id,uid,saved.papel,saved.legacy_role,coalesce(saved.membership_created_at,now()));
 UPDATE public.profiles SET role=saved.profile_role::public.user_role,escola_id=p_escola_id,current_escola_id=p_escola_id WHERE user_id=uid;
 UPDATE auth.users SET banned_until=saved.prior_banned_until,
  raw_app_meta_data=coalesce(raw_app_meta_data,'{}'::jsonb)||jsonb_build_object('role',saved.profile_role,'escola_id',p_escola_id) WHERE id=uid;
 DELETE FROM klasse_presence_private.school_staff_suspensions WHERE school_id=p_escola_id AND user_id=uid;
 DELETE FROM auth.sessions WHERE user_id=uid;
 RETURN jsonb_build_object('userId',uid,'papel',destination,'active',true);
END $$;
NOTIFY pgrst,'reload schema';
COMMIT;
