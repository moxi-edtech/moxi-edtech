-- Forward-only candidate, install after identity_core.sql. Denial fence only:
-- never unions new grants into the legacy role model.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE FUNCTION klasse_identity.legacy_allowed(p_school uuid)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE member uuid; status text; blocked boolean;
BEGIN
 IF auth.uid() IS NULL OR p_school IS NULL THEN RETURN false; END IF;
 SELECT m.id,st.state,st.legacy_blocked INTO member,status,blocked
 FROM public.escola_users m JOIN klasse_identity.membership_state st ON st.membership_id=m.id
 WHERE m.escola_id=p_school AND m.user_id=auth.uid();
 IF NOT FOUND THEN RETURN true; END IF; -- No grant; old function still decides.
 RETURN status='active' AND NOT blocked AND klasse_identity.live_member(p_school)=member;
END $$;
REVOKE ALL ON FUNCTION klasse_identity.legacy_allowed(uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Preserve the exact installed role/alias matrix, owner, signature and ACL.
-- Refuse an unexpected implementation rather than replacing it blindly.
DO $$ DECLARE definition text; source text; BEGIN
 SELECT pg_get_functiondef(p.oid) INTO definition FROM pg_proc p
 WHERE p.oid=to_regprocedure('public.user_has_role_in_school(uuid,text[])');
 IF definition IS NULL OR position('IF public.check_super_admin_role() THEN' IN definition)=0
 OR position('klasse_identity.legacy_allowed' IN definition)>0 THEN
   RAISE EXCEPTION 'IDENTITY_LEGACY_ROLE_RECONCILIATION_REQUIRED'; END IF;
 EXECUTE replace(definition,'IF public.check_super_admin_role() THEN',
   E'IF NOT klasse_identity.legacy_allowed(p_escola_id) THEN RETURN false; END IF;\n  IF public.check_super_admin_role() THEN');
 SELECT regexp_replace(p.prosrc,';[[:space:]]*$','') INTO source
 FROM pg_proc p JOIN pg_language l ON l.oid=p.prolang
 WHERE p.oid=to_regprocedure('public.has_access_to_escola_fast(uuid)') AND l.lanname='sql';
 IF source IS NULL OR position('public.escola_users' IN source)=0
 OR position('klasse_identity.legacy_allowed' IN source)>0 THEN
   RAISE EXCEPTION 'IDENTITY_LEGACY_ACCESS_RECONCILIATION_REQUIRED'; END IF;
 EXECUTE format('CREATE OR REPLACE FUNCTION public.has_access_to_escola_fast(p_escola_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='''' AS %L',
   'SELECT klasse_identity.legacy_allowed(p_escola_id) AND ('||source||')');
END $$;
COMMIT;
