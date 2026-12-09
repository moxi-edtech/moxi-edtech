-- Forward-only candidate. Do not install until the institutional portal and
-- domain permissions are ready. No historical replay or automatic role assignment.
-- Reuse the canonical installed staff functions, preserving their signatures and ACLs.
DO $$
BEGIN
 IF to_regprocedure('public.klasse_auth_session_live()') IS NULL
 OR to_regprocedure('public.complete_school_staff_provision_v1(uuid,uuid,uuid,text,text,text,text)') IS NULL
 OR to_regprocedure('public.school_staff_lifecycle_v1(uuid,uuid,text,text,text)') IS NULL
 OR to_regprocedure('klasse_presence_private.school_staff_authorized_v1(uuid,uuid,text,text)') IS NULL
 THEN RAISE EXCEPTION 'INSTITUTIONAL_STAFF_REQUIRES_CANONICAL_LIFECYCLE'; END IF;
END $$;
ALTER TYPE public.user_role ADD VALUE IF NOT EXISTS 'diretor_geral';
ALTER TYPE public.user_role ADD VALUE IF NOT EXISTS 'diretor_pedagogico';

BEGIN;
SET LOCAL lock_timeout='5s';
-- Preserve all previously accepted roles. The existing constraint is replaced
-- only after its superset is validated; no memberships are changed.
ALTER TABLE public.escola_users ADD CONSTRAINT escola_users_papel_institutional_check
 CHECK (papel IN ('admin','staff_admin','financeiro','secretaria','aluno','professor','admin_escola','admin_financeiro','secretaria_financeiro','diretor','diretor_geral','formacao_admin','formacao_secretaria','formacao_financeiro','formador','formando','admin_secretaria','admin_secretario','diretor_pedagogico')) NOT VALID;
ALTER TABLE public.escola_users VALIDATE CONSTRAINT escola_users_papel_institutional_check;
ALTER TABLE public.escola_users DROP CONSTRAINT escola_users_papel_check;
ALTER TABLE public.escola_users RENAME CONSTRAINT escola_users_papel_institutional_check TO escola_users_papel_check;

-- Database-owned, per-school rollout gate. Missing row means disabled.
-- Never infer rollout eligibility from the role supplied by a client.
CREATE TABLE IF NOT EXISTS klasse_presence_private.institutional_staff_rollout (
 school_id uuid PRIMARY KEY REFERENCES public.escolas(id) ON DELETE CASCADE,
 enabled boolean NOT NULL DEFAULT false
);
ALTER TABLE klasse_presence_private.institutional_staff_rollout ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE klasse_presence_private.institutional_staff_rollout FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION klasse_presence_private.require_institutional_staff_rollout_v1(p_school uuid,p_role text)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $rollout$
DECLARE allowed boolean;
BEGIN
 IF p_role NOT IN ('diretor_geral','diretor_pedagogico') OR p_role IS NULL THEN RETURN; END IF;
 SELECT g.enabled INTO allowed FROM klasse_presence_private.institutional_staff_rollout g
 JOIN public.escolas e ON e.id=g.school_id AND e.tenant_type='k12' AND e.status='ativa'
 WHERE g.school_id=p_school FOR SHARE OF g,e;
 IF allowed IS DISTINCT FROM true THEN
  RAISE EXCEPTION 'INSTITUTIONAL_STAFF_ROLLOUT_CLOSED' USING ERRCODE='42501';
 END IF;
END $rollout$;
REVOKE ALL ON FUNCTION klasse_presence_private.require_institutional_staff_rollout_v1(uuid,text) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION klasse_presence_private.school_staff_authorized_v1(
 p_actor_id uuid, p_escola_id uuid, p_papel text, p_action text
) RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE actual_role text; global_actor boolean; school_type text;
BEGIN
 SELECT p.role::text IN ('super_admin','global_admin') INTO global_actor
 FROM public.profiles p WHERE p.user_id=p_actor_id AND p.deleted_at IS NULL FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 SELECT s.tenant_type INTO school_type FROM public.escolas s
 WHERE s.id=p_escola_id AND s.status NOT IN ('suspensa','excluida') FOR SHARE;
 IF NOT FOUND OR school_type NOT IN ('k12','formacao') THEN RETURN false; END IF;
 IF p_papel IS NULL OR NOT (
  (school_type='k12' AND p_papel IN ('admin','admin_escola','staff_admin','admin_financeiro','admin_secretaria','secretaria','financeiro','secretaria_financeiro','aluno','professor','diretor_geral','diretor_pedagogico'))
  OR (school_type='formacao' AND p_papel IN ('formacao_admin','formacao_secretaria','formacao_financeiro','formador','formando'))
 ) THEN RETURN false; END IF;
 IF global_actor THEN RETURN true; END IF;
 SELECT e.papel INTO actual_role FROM public.escola_users e WHERE e.user_id=p_actor_id AND e.escola_id=p_escola_id FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 RETURN COALESCE(
    (school_type='k12' AND actual_role IN ('admin','admin_escola','staff_admin'))
    OR (school_type='k12' AND actual_role='diretor' AND p_papel NOT IN ('diretor_geral','diretor_pedagogico'))
    OR (school_type='formacao' AND actual_role='formacao_admin')
    OR (school_type='k12' AND actual_role IN ('admin_secretaria','admin_secretario') AND p_papel='secretaria')
    OR (school_type='k12' AND actual_role='admin_financeiro' AND p_action='create' AND p_papel='secretaria'),false);
END $$;
REVOKE ALL ON FUNCTION klasse_presence_private.school_staff_authorized_v1(uuid,uuid,text,text) FROM PUBLIC,anon,authenticated;

-- New accounts have no school context until the trusted operation completes.
-- The Auth job must supply the pending marker in app_metadata, never user_metadata.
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
REVOKE ALL ON FUNCTION public.complete_school_staff_provision_v1(uuid,uuid,uuid,text,text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.complete_school_staff_provision_v1(uuid,uuid,uuid,text,text,text,text) TO service_role;

-- Existing job is the sole application caller. Scope mutations to one known staff
-- identity. Do not destroy or globally change shared or specialised identities.
CREATE OR REPLACE FUNCTION public.school_staff_lifecycle_v1(
 p_actor_id uuid,p_escola_id uuid,p_email text,p_action text,p_papel text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 uid uuid; target public.profiles%ROWTYPE; member public.escola_users%ROWTYPE;
 saved klasse_presence_private.school_staff_suspensions%ROWTYPE;
 current_ban timestamptz; destination text; mapped text;
 suspension_ban CONSTANT timestamptz := '9999-12-31 00:00:00+00';
 staff_roles CONSTANT text[] := ARRAY['admin','admin_escola','staff_admin','admin_financeiro','admin_secretaria','admin_secretario','secretaria','financeiro','secretaria_financeiro','diretor_geral','diretor_pedagogico','formacao_admin','formacao_secretaria','formacao_financeiro'];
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
REVOKE ALL ON FUNCTION public.school_staff_lifecycle_v1(uuid,uuid,text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.school_staff_lifecycle_v1(uuid,uuid,text,text,text) TO service_role;
NOTIFY pgrst,'reload schema';

COMMIT;
