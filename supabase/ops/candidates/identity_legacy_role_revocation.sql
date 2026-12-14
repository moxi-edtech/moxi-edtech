-- Forward-only, after identity_core and identity_legacy_revocation.
-- Denial only: no legacy grant is created by a KLASSE ID assignment.
-- Do not install on a live school before explicit assignment reconciliation
-- and the consumer cutover for that role. No Auth or academic writes.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE FUNCTION public.klasse_identity_legacy_role_allowed(p_school uuid,p_role text)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $body$
DECLARE member uuid;
BEGIN
 IF auth.uid() IS NULL OR p_school IS NULL OR p_role IS NULL
 OR p_role NOT IN ('teacher','class_director') THEN RETURN false; END IF;
 IF NOT klasse_identity.legacy_allowed(p_school) THEN RETURN false; END IF;
 SELECT m.id INTO member FROM public.escola_users m
 JOIN klasse_identity.membership_state st ON st.membership_id=m.id
 WHERE m.escola_id=p_school AND m.user_id=auth.uid() AND m.tenant_type='k12';
 IF member IS NULL THEN RETURN true; END IF; -- existing legacy predicate still decides
 -- Until this specific role has been reconciled, do not affect the legacy
 -- predicate. Once it has history, only a current grant can remove the denial.
 IF NOT EXISTS(SELECT 1 FROM klasse_identity.assignments a WHERE a.membership_id=member AND a.role_code=p_role)
 THEN RETURN true; END IF;
 RETURN EXISTS(SELECT 1 FROM klasse_identity.assignments a
 WHERE a.membership_id=member AND a.role_code=p_role
 AND a.revoked_at IS NULL AND a.superseded_at IS NULL
 AND a.valid_from<=statement_timestamp()
 AND (a.valid_until IS NULL OR a.valid_until>statement_timestamp()));
END $body$;
REVOKE ALL ON FUNCTION public.klasse_identity_legacy_role_allowed(uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_identity_legacy_role_allowed(uuid,text) TO authenticated;

-- Keep the already-installed alias matrix and membership fence exactly.
-- Remove only 'professor' from a mixed request when the teaching role is
-- revoked; e.g. ['professor','secretaria'] still evaluates Secretaria.
DO $body$
DECLARE definition text; anchor constant text:='IF public.check_super_admin_role() THEN';
BEGIN
 SELECT pg_get_functiondef(p.oid) INTO definition FROM pg_proc p
 WHERE p.oid=to_regprocedure('public.user_has_role_in_school(uuid,text[])');
 IF definition IS NULL OR position('klasse_identity.legacy_allowed(p_escola_id)' IN definition)=0
 OR position('unnest(coalesce(p_roles' IN definition)=0
 OR position(anchor IN definition)=0
 OR position('klasse_identity_legacy_role_allowed' IN definition)>0
 THEN RAISE EXCEPTION 'IDENTITY_ROLE_FENCE_BASELINE_DRIFT'; END IF;
 EXECUTE replace(definition,anchor,
 'IF EXISTS(SELECT 1 FROM unnest(coalesce(p_roles,ARRAY[]::text[])) AS requested(r) WHERE lower(trim(r))=''professor'')\n     AND NOT public.klasse_identity_legacy_role_allowed(p_escola_id,''teacher'') THEN
    p_roles := ARRAY(SELECT r FROM unnest(coalesce(p_roles,ARRAY[]::text[])) AS roles(r)
      WHERE lower(trim(r)) IS DISTINCT FROM ''professor'');
  END IF;
  '||anchor);
END $body$;
NOTIFY pgrst,'reload schema';
COMMIT;
