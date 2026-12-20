-- Candidate: direct authority writes must not inherit operational role groups.
-- Existing privileged, independently authorized RPCs retain their execution context.
CREATE OR REPLACE FUNCTION klasse_presence_private.guard_school_authority_write()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
  global_actor boolean;
  target_school uuid;
  target_user uuid;
  actor_role text;
  target_role text;
BEGIN
  IF current_user NOT IN ('authenticated','anon') THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  SELECT EXISTS (SELECT 1 FROM public.profiles p WHERE p.user_id=actor
    AND p.deleted_at IS NULL AND p.role::text IN ('super_admin','global_admin')) INTO global_actor;
  IF global_actor THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  IF TG_TABLE_NAME = 'profiles' THEN
    IF TG_OP <> 'UPDATE' THEN RAISE EXCEPTION 'PROFILE_AUTHORITY_WRITE_FORBIDDEN' USING ERRCODE='42501'; END IF;
    IF NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.role IS DISTINCT FROM OLD.role
      OR NEW.global_role IS DISTINCT FROM OLD.global_role OR NEW.escola_id IS DISTINCT FROM OLD.escola_id
      OR NEW.deleted_at IS DISTINCT FROM OLD.deleted_at THEN
      RAISE EXCEPTION 'PROFILE_AUTHORITY_WRITE_FORBIDDEN' USING ERRCODE='42501';
    END IF;
    IF NEW.current_escola_id IS DISTINCT FROM OLD.current_escola_id AND NEW.current_escola_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM public.escola_users e WHERE e.user_id=actor AND e.escola_id=NEW.current_escola_id) THEN
      RAISE EXCEPTION 'SCHOOL_SWITCH_FORBIDDEN' USING ERRCODE='42501';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_TABLE_NAME = 'escola_administradores' THEN
    RAISE EXCEPTION 'SCHOOL_ADMIN_AUTHORITY_WRITE_FORBIDDEN' USING ERRCODE='42501';
  END IF;
  IF TG_OP='DELETE' THEN
    target_school:=OLD.escola_id; target_user:=OLD.user_id; target_role:=OLD.papel;
  ELSE
    target_school:=NEW.escola_id; target_user:=NEW.user_id; target_role:=NEW.papel;
  END IF;
  SELECT e.papel INTO actor_role FROM public.escola_users e
    WHERE e.user_id=actor AND e.escola_id=target_school;
  -- Direct operational provisioning is not staff delegation. Existing student/teacher
  -- writers still require an exact actor link and target profile in the same school.
  IF actor IS NULL OR actor=target_user OR actor_role IS NULL
    OR actor_role NOT IN ('admin','admin_escola','staff_admin','admin_financeiro','admin_secretaria','admin_secretario','secretaria','secretaria_financeiro','formacao_admin','formacao_secretaria')
    OR target_role IS NULL OR target_role NOT IN ('aluno','professor','encarregado','formando','formador')
    OR NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.user_id=target_user AND p.escola_id=target_school AND p.deleted_at IS NULL
      AND (p.role::text=target_role OR (target_role='aluno' AND p.role::text='encarregado'))) THEN
    RAISE EXCEPTION 'SCHOOL_MEMBERSHIP_AUTHORITY_WRITE_FORBIDDEN' USING ERRCODE='42501';
  END IF;
  IF TG_OP='UPDATE' THEN
    IF NEW.escola_id IS DISTINCT FROM OLD.escola_id OR NEW.user_id IS DISTINCT FROM OLD.user_id
      OR NEW.papel IS DISTINCT FROM OLD.papel OR NEW.role IS DISTINCT FROM OLD.role
      OR NEW.tenant_type IS DISTINCT FROM OLD.tenant_type THEN
      RAISE EXCEPTION 'SCHOOL_MEMBERSHIP_IDENTITY_WRITE_FORBIDDEN' USING ERRCODE='42501';
    END IF;
  END IF;
  IF TG_OP='INSERT' AND COALESCE(NEW.role,'staff') NOT IN ('staff','aluno','professor','encarregado','formando','formador') THEN
    RAISE EXCEPTION 'SCHOOL_MEMBERSHIP_LEGACY_ROLE_FORBIDDEN' USING ERRCODE='42501';
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END $$;
REVOKE ALL ON FUNCTION klasse_presence_private.guard_school_authority_write() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_guard_school_authority_write ON public.profiles;
CREATE TRIGGER trg_guard_school_authority_write BEFORE INSERT OR UPDATE OR DELETE ON public.profiles FOR EACH ROW EXECUTE FUNCTION klasse_presence_private.guard_school_authority_write();
DROP TRIGGER IF EXISTS trg_guard_school_authority_write ON public.escola_users;
CREATE TRIGGER trg_guard_school_authority_write BEFORE INSERT OR UPDATE OR DELETE ON public.escola_users FOR EACH ROW EXECUTE FUNCTION klasse_presence_private.guard_school_authority_write();
DROP TRIGGER IF EXISTS trg_guard_school_authority_write ON public.escola_administradores;
CREATE TRIGGER trg_guard_school_authority_write BEFORE INSERT OR UPDATE OR DELETE ON public.escola_administradores FOR EACH ROW EXECUTE FUNCTION klasse_presence_private.guard_school_authority_write();

-- Atomic completion of a newly created Auth identity, called only by the existing Auth job.
CREATE OR REPLACE FUNCTION public.complete_school_staff_provision_v1(
 p_actor_id uuid, p_escola_id uuid, p_user_id uuid, p_papel text, p_nome text, p_email text, p_telefone text
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor_role text; actor_global boolean; target_role text; target_auth jsonb;
BEGIN
 IF p_actor_id IS NULL OR p_actor_id=p_user_id THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 SELECT p.role::text IN ('super_admin','global_admin') INTO actor_global
 FROM public.profiles p WHERE p.user_id=p_actor_id AND p.deleted_at IS NULL FOR UPDATE;
 SELECT e.papel INTO actor_role FROM public.escola_users e WHERE e.user_id=p_actor_id AND e.escola_id=p_escola_id FOR UPDATE;
 IF NOT EXISTS(SELECT 1 FROM public.escolas s WHERE s.id=p_escola_id AND s.status NOT IN ('suspensa','excluida')) THEN
   RAISE EXCEPTION 'SCHOOL_UNAVAILABLE' USING ERRCODE='42501';
 END IF;
 IF p_papel IS NULL OR p_papel NOT IN ('admin','admin_escola','staff_admin','admin_financeiro','secretaria','financeiro','secretaria_financeiro','aluno','professor','encarregado','formacao_admin','formacao_secretaria','formacao_financeiro','formador','formando') THEN
   RAISE EXCEPTION 'TARGET_ROLE_FORBIDDEN' USING ERRCODE='42501';
 END IF;
 IF NOT COALESCE(actor_global,false) AND NOT COALESCE(
   (actor_role='admin_financeiro' AND p_papel='secretaria')
   OR (actor_role IN ('admin','staff_admin','admin_escola') AND p_papel IN ('admin','admin_escola','staff_admin','admin_financeiro','secretaria','financeiro','secretaria_financeiro','aluno','professor','encarregado'))
   OR (actor_role IN ('admin_secretaria','admin_secretario') AND p_papel='secretaria')
   OR (actor_role='formacao_admin' AND p_papel IN ('formacao_admin','formacao_secretaria','formacao_financeiro','formador','formando')),false) THEN
   RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.profiles p WHERE p.user_id=p_actor_id AND p.deleted_at IS NULL) THEN
   RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501';
 END IF;
 SELECT u.raw_app_meta_data INTO target_auth FROM auth.users u WHERE u.id=p_user_id AND lower(u.email)=lower(p_email) FOR UPDATE;
 IF NOT FOUND OR target_auth->>'escola_id' IS DISTINCT FROM p_escola_id::text
   OR EXISTS(SELECT 1 FROM public.escola_users e WHERE e.user_id=p_user_id)
   OR NOT EXISTS(SELECT 1 FROM public.profiles p WHERE p.user_id=p_user_id AND p.escola_id=p_escola_id AND p.deleted_at IS NULL AND p.role::text NOT IN ('super_admin','global_admin')) THEN
   RAISE EXCEPTION 'IDENTITY_NOT_NEW_OR_NOT_SCOPED' USING ERRCODE='42501';
 END IF;
 target_role:=CASE WHEN p_papel IN ('admin','admin_escola','staff_admin') THEN 'admin' ELSE p_papel END;
 UPDATE public.profiles SET nome=p_nome,email=p_email,telefone=p_telefone,role=target_role::public.user_role,
   escola_id=p_escola_id,current_escola_id=p_escola_id WHERE user_id=p_user_id;
 INSERT INTO public.escola_users(escola_id,user_id,papel) VALUES(p_escola_id,p_user_id,p_papel);
END $$;
REVOKE ALL ON FUNCTION public.complete_school_staff_provision_v1(uuid,uuid,uuid,text,text,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_school_staff_provision_v1(uuid,uuid,uuid,text,text,text,text) TO service_role;
