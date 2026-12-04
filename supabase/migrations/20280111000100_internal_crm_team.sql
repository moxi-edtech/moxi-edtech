BEGIN;

-- Internal CRM uses the existing lead identity; legacy attribution stays intact.
CREATE SCHEMA IF NOT EXISTS klasse_private;
REVOKE ALL ON SCHEMA klasse_private FROM PUBLIC;
GRANT USAGE ON SCHEMA klasse_private TO authenticated;
-- Apply the authoritative password rotation requirement even to direct CRM RPCs.
CREATE FUNCTION klasse_private.crm_password_allows_access()
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=''
AS $$
DECLARE v_state jsonb;
BEGIN
 IF auth.uid() IS NULL THEN RETURN false; END IF;
 v_state:=public.klasse_password_rotation_status();
 RETURN NOT coalesce((v_state->>'required')::boolean,true)
    AND NOT coalesce((v_state->>'session_stale')::boolean,true);
END;
$$;
REVOKE ALL ON FUNCTION klasse_private.crm_password_allows_access() FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION klasse_private.crm_admin()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT klasse_private.crm_password_allows_access() AND EXISTS (SELECT 1 FROM public.profiles p JOIN auth.users u ON u.id=p.user_id WHERE p.user_id = (SELECT auth.uid())
    AND u.email_confirmed_at IS NOT NULL AND (u.banned_until IS NULL OR u.banned_until<=now())
    AND p.deleted_at IS NULL AND p.role::text IN ('super_admin','global_admin','superadmin'));
$$;
REVOKE ALL ON FUNCTION klasse_private.crm_admin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION klasse_private.crm_admin() TO authenticated;

CREATE TABLE public.crm_internal_members (
  user_id uuid PRIMARY KEY REFERENCES public.profiles(user_id) ON DELETE RESTRICT,
  nome text NOT NULL CHECK (length(btrim(nome)) BETWEEN 1 AND 255),
  area text NOT NULL CHECK (area IN ('comercial','implementacao','suporte','financeiro','tecnologia')),
  ativo boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.crm_internal_members ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.crm_internal_members FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.crm_internal_members TO authenticated;
CREATE POLICY crm_internal_members_admin ON public.crm_internal_members
  FOR ALL TO authenticated USING ((SELECT klasse_private.crm_admin()))
  WITH CHECK ((SELECT klasse_private.crm_admin()));

ALTER TABLE public.crm_leads
  ALTER COLUMN afiliado_codigo DROP NOT NULL,
  ADD COLUMN internal_owner_id uuid REFERENCES public.crm_internal_members(user_id) ON DELETE RESTRICT;
CREATE INDEX crm_leads_internal_owner_idx ON public.crm_leads(internal_owner_id);
DROP POLICY IF EXISTS crm_leads_select_policy ON public.crm_leads;
DROP POLICY IF EXISTS crm_leads_insert_policy ON public.crm_leads;
DROP POLICY IF EXISTS crm_leads_update_policy ON public.crm_leads;
DROP POLICY IF EXISTS crm_leads_super_admin ON public.crm_leads;
CREATE POLICY crm_leads_admin_select ON public.crm_leads FOR SELECT TO authenticated
  USING ((SELECT klasse_private.crm_admin()));
CREATE POLICY crm_leads_admin_insert ON public.crm_leads FOR INSERT TO authenticated
  WITH CHECK ((SELECT klasse_private.crm_admin()) AND afiliado_codigo IS NULL);
CREATE POLICY crm_leads_admin_update ON public.crm_leads FOR UPDATE TO authenticated
  USING ((SELECT klasse_private.crm_admin())) WITH CHECK ((SELECT klasse_private.crm_admin()));
GRANT SELECT, INSERT, UPDATE ON public.crm_leads TO authenticated;

-- Resolve a real, active Auth-backed profile by exact email without granting a global role.
CREATE OR REPLACE FUNCTION public.crm_internal_add_member(p_email text, p_area text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE v_user uuid; v_name text;
BEGIN
  IF NOT klasse_private.crm_admin() THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
  BEGIN
    SELECT user_id,nome INTO STRICT v_user,v_name FROM public.profiles
      WHERE lower(btrim(email)) = lower(btrim(p_email)) AND deleted_at IS NULL FOR SHARE;
  EXCEPTION WHEN no_data_found OR too_many_rows THEN
    RAISE EXCEPTION 'Conta activa não encontrada ou ambígua' USING ERRCODE='22023';
  END;
  INSERT INTO public.crm_internal_members(user_id,nome,area) VALUES(v_user,v_name,p_area);
  RETURN v_user;
END;
$$;
REVOKE ALL ON FUNCTION public.crm_internal_add_member(text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_internal_add_member(text,text) TO authenticated;

-- Serialize assignment with changes to the member and forbid assignment to inactive accounts.
CREATE OR REPLACE FUNCTION klasse_private.crm_guard_owner()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.internal_owner_id IS NOT DISTINCT FROM OLD.internal_owner_id THEN RETURN NEW; END IF;
  IF NEW.internal_owner_id IS NOT NULL THEN
    PERFORM 1 FROM public.crm_internal_members m JOIN public.profiles p ON p.user_id=m.user_id
      WHERE m.user_id=NEW.internal_owner_id AND m.ativo AND p.deleted_at IS NULL FOR SHARE OF m,p;
    IF NOT FOUND THEN RAISE EXCEPTION 'Responsável inactivo ou indisponível' USING ERRCODE='23514'; END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION klasse_private.crm_guard_owner() FROM PUBLIC;
CREATE TRIGGER crm_guard_owner BEFORE INSERT OR UPDATE OF internal_owner_id ON public.crm_leads
FOR EACH ROW EXECUTE FUNCTION klasse_private.crm_guard_owner();

-- Record the authenticated actor for internal team and lead operations, atomically.
CREATE OR REPLACE FUNCTION klasse_private.crm_internal_audit()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT klasse_private.crm_admin() THEN RETURN NEW; END IF;
  INSERT INTO public.audit_logs(user_id,acao,entity,entity_id,details)
  VALUES(auth.uid(), 'CRM_INTERNAL_' || TG_OP, TG_TABLE_NAME,
    coalesce(to_jsonb(NEW)->>'id',to_jsonb(NEW)->>'user_id'),
    CASE WHEN TG_TABLE_NAME='crm_leads' THEN
      jsonb_build_object('owner',to_jsonb(NEW)->'internal_owner_id','stage',to_jsonb(NEW)->'etapa')
    ELSE jsonb_build_object('area',to_jsonb(NEW)->'area','active',to_jsonb(NEW)->'ativo') END);
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION klasse_private.crm_internal_audit() FROM PUBLIC;
CREATE TRIGGER crm_internal_lead_audit AFTER INSERT OR UPDATE OF internal_owner_id,etapa,proxima_acao,proxima_acao_data ON public.crm_leads
FOR EACH ROW EXECUTE FUNCTION klasse_private.crm_internal_audit();
CREATE TRIGGER crm_internal_member_audit AFTER INSERT OR UPDATE ON public.crm_internal_members
FOR EACH ROW EXECUTE FUNCTION klasse_private.crm_internal_audit();

-- Disable legacy session access without deleting commercial or commission history.
CREATE OR REPLACE FUNCTION public.create_influencer_portal_session(p_codigo text,p_member_id uuid,p_pin text,p_ttl_minutes integer DEFAULT 480)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = ''
AS $$ SELECT jsonb_build_object('ok',false,'error','portal_disabled') $$;
CREATE OR REPLACE FUNCTION public.get_influencer_portal_session(p_session_id uuid,p_codigo text DEFAULT NULL)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = ''
AS $$ SELECT jsonb_build_object('ok',false,'error','portal_disabled') $$;
DELETE FROM public.influencer_portal_sessions;
COMMIT;
