-- Reuse the existing global role predicates, but never let stale JWT role
-- claims substitute for a currently active global profile.
CREATE OR REPLACE FUNCTION public.is_super_admin() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM public.profiles p WHERE p.user_id=auth.uid() AND p.role='super_admin' AND p.deleted_at IS NULL)
$$;
CREATE OR REPLACE FUNCTION public.is_global_admin() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM public.profiles p WHERE p.user_id=auth.uid() AND p.role='global_admin' AND p.deleted_at IS NULL)
$$;
CREATE OR REPLACE FUNCTION public.check_super_admin_role() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT public.is_super_admin() OR public.is_global_admin()
$$;

-- Existing profile hydration RPC: context selects the tenant; only an actual
-- membership can authorize it. Preserve result shape and service/Super Admin access.
CREATE OR REPLACE FUNCTION public.tenant_profiles_by_ids(p_user_ids uuid[])
RETURNS TABLE(user_id uuid,nome text,email text,telefone text,role text,numero_processo_login text,escola_id uuid,current_escola_id uuid,created_at timestamptz,last_login timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_escola_id uuid:=public.current_tenant_escola_id();
 v_global boolean:=public.check_super_admin_role(); v_service boolean:=COALESCE(auth.role()='service_role',false);
BEGIN
 IF NOT v_service AND NOT v_global AND
  (auth.uid() IS NULL OR v_escola_id IS NULL OR NOT EXISTS(
    SELECT 1 FROM public.escola_users eu JOIN public.profiles a ON a.user_id=eu.user_id
    WHERE eu.escola_id=v_escola_id AND eu.user_id=auth.uid() AND a.deleted_at IS NULL
  )) THEN RETURN; END IF;
 RETURN QUERY SELECT p.user_id,p.nome,p.email,p.telefone,p.role::text,p.numero_processo_login,p.escola_id,p.current_escola_id,p.created_at,u.last_sign_in_at
 FROM public.profiles p LEFT JOIN auth.users u ON u.id=p.user_id
 WHERE p.user_id=ANY(p_user_ids)
 AND (v_global OR v_service OR EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.user_id=p.user_id AND eu.escola_id=v_escola_id));
END $$;
NOTIFY pgrst,'reload schema';
