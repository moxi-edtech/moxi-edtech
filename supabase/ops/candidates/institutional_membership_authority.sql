-- Read-only candidate; reconciled with the installed school staff lifecycle and live session guard.
-- Read-only foundation. Does not add roles, memberships, policies or grants
-- on business tables. Never deploy before the prerequisite contract passes.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $$
BEGIN
 IF to_regprocedure('public.klasse_auth_session_live()') IS NULL
 OR to_regprocedure('public.klasse_password_rotation_status()') IS NULL
 OR to_regprocedure('klasse_presence_private.school_staff_authorized_v1(uuid,uuid,text,text)') IS NULL
 OR to_regprocedure('public.school_staff_lifecycle_v1(uuid,uuid,text,text,text)') IS NULL
 OR to_regclass('klasse_presence_private.school_staff_suspensions') IS NULL
 OR to_regclass('klasse_presence_private.institutional_staff_rollout') IS NULL
 OR NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.escola_users'::regclass
   AND tgname='trg_guard_school_authority_write' AND tgenabled IN ('O','A'))
 OR NOT EXISTS(SELECT 1 FROM pg_policy WHERE polrelid='public.escola_users'::regclass
   AND NOT polpermissive AND polname='klasse_live_session_guard')
 OR NOT has_schema_privilege('authenticated','klasse_private','USAGE')
 THEN RAISE EXCEPTION 'INSTITUTIONAL_AUTHORITY_REQUIRES_SECURITY_HARDENING'; END IF;
END $$;

-- Only the authenticated caller's own live K12 membership is authoritative.
-- The profile is an active-identity gate, never a source of the school role.
-- No super-admin bypass, claims-based role, CRM intent, or fallback school.
CREATE OR REPLACE FUNCTION klasse_private.institutional_membership_authority(p_school uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE
 v_uid uuid := auth.uid();
 v_state jsonb;
 v_role text;
 v_portal text;
 v_caps text[];
BEGIN
 IF v_uid IS NULL OR p_school IS NULL THEN RETURN NULL; END IF;
 -- This includes the live session generation check after hardening. Check
 -- the helper explicitly as defence against deploying an older status RPC.
 IF NOT coalesce(public.klasse_auth_session_live(),false) THEN RETURN NULL; END IF;
 v_state := public.klasse_password_rotation_status();
 IF (v_state->>'required') IS DISTINCT FROM 'false'
    OR (v_state->>'session_stale') IS DISTINCT FROM 'false' THEN RETURN NULL; END IF;
 SELECT eu.papel INTO v_role
 FROM public.escola_users eu JOIN public.escolas e ON e.id=eu.escola_id
 JOIN public.profiles p ON p.user_id=eu.user_id AND p.deleted_at IS NULL
 WHERE eu.user_id=v_uid AND eu.escola_id=p_school AND eu.tenant_type='k12'
   AND e.tenant_type='k12' AND e.status='ativa'
   AND p.role::text <> 'guest'
   AND NOT EXISTS (SELECT 1 FROM klasse_presence_private.school_staff_suspensions x
      WHERE x.school_id=p_school AND x.user_id=v_uid);
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF v_role IN ('diretor_geral','diretor_pedagogico') AND NOT EXISTS (
   SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
   WHERE g.school_id=p_school AND g.enabled
 ) THEN RETURN NULL; END IF;
 -- Conservative bridge for existing staff. These capabilities are the
 -- initial presentation ceiling, NOT approval of a legacy API or route.
 -- Director capabilities are a presentation ceiling. No role assignment or domain grant here.
 CASE v_role
 WHEN 'admin','admin_escola','staff_admin' THEN
   v_portal := 'admin'; v_caps := ARRAY['dashboard.read','academic.summary','finance.summary','staff.summary','operations.summary'];
 WHEN 'admin_financeiro' THEN
   v_portal := 'operacoes'; v_caps := ARRAY['dashboard.read','academic.summary','finance.summary','staff.summary','operations.summary'];
 WHEN 'secretaria','admin_secretaria','admin_secretario' THEN
   v_portal := 'secretaria'; v_caps := ARRAY['dashboard.read','operations.summary'];
 WHEN 'secretaria_financeiro' THEN
   v_portal := 'secretaria'; v_caps := ARRAY['dashboard.read','operations.summary','finance.summary'];
 WHEN 'financeiro' THEN
   v_portal := 'financeiro'; v_caps := ARRAY['dashboard.read','finance.summary'];
 WHEN 'diretor_geral' THEN
   v_portal := 'admin'; v_caps := ARRAY['dashboard.read','academic.summary','curriculum.read'];
 WHEN 'diretor_pedagogico' THEN
   v_portal := 'operacoes'; v_caps := ARRAY['dashboard.read','academic.summary','curriculum.read','curriculum.manage'];
 ELSE RETURN NULL;
 END CASE;
 RETURN jsonb_build_object('user_id',v_uid,'school_id',p_school,'membership_role',v_role,
   'portal',v_portal,'capabilities',to_jsonb(v_caps),'approved_route_templates','[]'::jsonb);
END $$;
REVOKE ALL ON FUNCTION klasse_private.institutional_membership_authority(uuid)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_private.institutional_membership_authority(uuid) TO authenticated;

-- Public RPC runs as invoker. Private helper has a fixed search_path and
-- only accepts a school, never a subject ID or a requested role/capability.
CREATE OR REPLACE FUNCTION public.klasse_institutional_membership_authority(p_school uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT klasse_private.institutional_membership_authority(p_school)
$$;
REVOKE ALL ON FUNCTION public.klasse_institutional_membership_authority(uuid)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_institutional_membership_authority(uuid) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
