-- Forward-only, after identity_core and identity_legacy_revocation.
-- Explicit per-school enforcement; a shadow assignment never changes access.
-- Do not install on a live school before explicit assignment reconciliation
-- and the consumer cutover for that role. No Auth or academic writes.
BEGIN;
SET LOCAL lock_timeout='5s';
-- NULL means the school is still using the existing role model. Never
-- activate authority merely because a shadow assignment was created.
CREATE FUNCTION klasse_identity.teaching_role_decision(p_school uuid,p_role text)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $body$
DECLARE member uuid;
BEGIN
 IF auth.uid() IS NULL OR p_school IS NULL OR p_role IS NULL
 OR p_role NOT IN ('teacher','class_director') THEN RETURN false; END IF;
 IF NOT klasse_identity.legacy_allowed(p_school) THEN RETURN false; END IF;
 IF NOT EXISTS(SELECT 1 FROM klasse_identity.domain_transition d WHERE d.school_id=p_school AND d.domain='teaching_access' AND d.mode='enforced')
 THEN RETURN NULL; END IF;
 member:=klasse_identity.live_member(p_school);
 RETURN member IS NOT NULL AND EXISTS(SELECT 1 FROM klasse_identity.assignments a
 WHERE a.membership_id=member AND a.role_code=p_role
 AND a.revoked_at IS NULL AND a.superseded_at IS NULL
 AND a.valid_from<=statement_timestamp()
 AND (a.valid_until IS NULL OR a.valid_until>statement_timestamp()));
END $body$;
CREATE FUNCTION public.klasse_identity_legacy_role_allowed(p_school uuid,p_role text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $body$
 SELECT coalesce(klasse_identity.teaching_role_decision(p_school,p_role),true)
$body$;
CREATE FUNCTION public.klasse_identity_teacher_role_granted(p_school uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $body$
 SELECT coalesce(klasse_identity.teaching_role_decision(p_school,'teacher'),false)
$body$;
REVOKE ALL ON FUNCTION klasse_identity.teaching_role_decision(uuid,text),public.klasse_identity_legacy_role_allowed(uuid,text),public.klasse_identity_teacher_role_granted(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_identity_legacy_role_allowed(uuid,text),public.klasse_identity_teacher_role_granted(uuid) TO authenticated;

-- Keep the already-installed alias matrix and membership fence exactly.
-- Explicitly granted teaching role may satisfy only the requested professor
-- role. Remove only that alternative when denied; Secretaria remains independent.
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
 'IF EXISTS(SELECT 1 FROM unnest(coalesce(p_roles,ARRAY[]::text[])) AS requested(r) WHERE lower(trim(r))=''professor'') THEN
    IF public.klasse_identity_teacher_role_granted(p_escola_id) THEN RETURN true; END IF;
    IF NOT public.klasse_identity_legacy_role_allowed(p_escola_id,''teacher'') THEN
      p_roles := ARRAY(SELECT r FROM unnest(coalesce(p_roles,ARRAY[]::text[])) AS roles(r)
        WHERE lower(trim(r)) IS DISTINCT FROM ''professor'');
    END IF;
  END IF;
  '||anchor);
END $body$;
NOTIFY pgrst,'reload schema';
COMMIT;
