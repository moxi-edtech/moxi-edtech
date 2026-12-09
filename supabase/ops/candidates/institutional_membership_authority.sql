-- Read-only candidate; reconciled with the installed school staff lifecycle and live session guard.
-- Read-only foundation. Does not add roles, memberships, policies or grants
-- on business tables. Never deploy before the prerequisite contract passes.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $$
BEGIN
 -- Earlier one-argument candidate was never released. Refuse a mixed
 -- installation rather than leaving a PostgREST overload or stale grant.
 IF to_regprocedure('public.klasse_institutional_membership_authority(uuid)') IS NOT NULL
 OR to_regprocedure('klasse_private.institutional_membership_authority(uuid)') IS NOT NULL
 THEN RAISE EXCEPTION 'INSTITUTIONAL_AUTHORITY_OVERLOAD_RECONCILIATION_REQUIRED'; END IF;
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
-- No claims-based role, CRM intent, or fallback school. Global actors are separate
-- and returned only for explicit backend context mode.
CREATE OR REPLACE FUNCTION klasse_private.institutional_membership_authority(p_school uuid, p_context_only boolean DEFAULT false, p_roles text[] DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE
 v_uid uuid := auth.uid();
 v_state jsonb;
 v_role text;
 v_profile_role text;
 v_global boolean;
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
 -- One live source for every K12 guard, including global actor verification.
 -- A global profile is never a substitute for a school membership.
 SELECT eu.papel,p.role::text, p.role::text IN ('super_admin','global_admin')
 INTO v_role,v_profile_role,v_global
 FROM public.profiles p
 JOIN public.escolas e ON e.id=p_school AND e.tenant_type='k12'
 LEFT JOIN public.escola_users eu ON eu.user_id=p.user_id AND eu.escola_id=e.id AND eu.tenant_type='k12'
 WHERE p.user_id=v_uid AND p.deleted_at IS NULL AND p.role::text <> 'guest'
   AND e.status='ativa'
   AND NOT EXISTS (SELECT 1 FROM klasse_presence_private.school_staff_suspensions x
      WHERE x.school_id=p_school AND x.user_id=v_uid);
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF v_role IS NULL AND NOT (p_context_only IS TRUE AND v_global) THEN RETURN NULL; END IF;
 IF v_role IS NOT NULL AND v_role NOT IN ('admin','admin_escola','staff_admin','admin_financeiro','admin_secretaria','admin_secretario','diretor','secretaria','secretaria_financeiro','financeiro','professor','aluno','encarregado','diretor_geral','diretor_pedagogico') THEN RETURN NULL; END IF;
 IF v_role IN ('diretor_geral','diretor_pedagogico') AND NOT EXISTS (
   SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
   WHERE g.school_id=p_school AND g.enabled
 ) THEN RETURN NULL; END IF;
 IF p_context_only IS TRUE THEN
   -- The SQL role resolver is canonical for inherited legacy role allowlists.
   -- New directors have exact identity only, without legacy inheritance.
   RETURN jsonb_build_object('user_id',v_uid,'school_id',p_school,'membership_role',v_role,
      'global_actor',v_global,'profile_role',CASE WHEN v_global THEN v_profile_role ELSE NULL END,
      'role_allowed',CASE WHEN p_roles IS NULL THEN NULL
       WHEN v_global THEN true
       WHEN v_role IN ('diretor_geral','diretor_pedagogico') THEN coalesce(v_role=ANY(p_roles),false)
       ELSE coalesce(public.user_has_role_in_school(p_school,p_roles),false) END);
 END IF;
 IF v_global THEN RETURN NULL; END IF;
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
   v_portal := 'operacoes'; v_caps := ARRAY['dashboard.read','academic.summary','staff.summary'];
 WHEN 'diretor_pedagogico' THEN
   v_portal := 'admin'; v_caps := ARRAY['dashboard.read','academic.summary','staff.summary'];
 ELSE RETURN NULL;
 END CASE;
 IF v_role IN ('diretor_geral','diretor_pedagogico') THEN
   RETURN jsonb_build_object('user_id',v_uid,'school_id',p_school,'membership_role',v_role,
    'portal',v_portal,'capabilities',to_jsonb(v_caps),'approved_route_templates','[]'::jsonb,
    'summary',(SELECT CASE WHEN count(*)=1 THEN jsonb_build_object(
      'alunos',max(c.alunos_ativos),'turmas',max(c.turmas_total),'docentes',max(c.professores_total)) ELSE NULL END
      FROM public.vw_admin_dashboard_counts c WHERE c.escola_id=p_school));
 END IF;
 RETURN jsonb_build_object('user_id',v_uid,'school_id',p_school,'membership_role',v_role,
   'portal',v_portal,'capabilities',to_jsonb(v_caps),'approved_route_templates','[]'::jsonb);
END $$;
REVOKE ALL ON FUNCTION klasse_private.institutional_membership_authority(uuid,boolean,text[])
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_private.institutional_membership_authority(uuid,boolean,text[]) TO authenticated;

-- Public RPC runs as invoker. Private helper has a fixed search_path and
-- accepts a school and optional role predicate, never a subject ID or an asserted actor role.
CREATE OR REPLACE FUNCTION public.klasse_institutional_membership_authority(p_school uuid, p_context_only boolean DEFAULT false, p_roles text[] DEFAULT NULL)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT klasse_private.institutional_membership_authority(p_school,p_context_only,p_roles)
$$;
REVOKE ALL ON FUNCTION public.klasse_institutional_membership_authority(uuid,boolean,text[])
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_institutional_membership_authority(uuid,boolean,text[]) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
