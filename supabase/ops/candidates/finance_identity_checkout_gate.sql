-- Candidate only: install after the exact KLASSE ID foundation (#550).
-- This is an additional, live capability fence for checkout writers; it does
-- not widen legacy RLS, route access, pedagogical authority or tenant scope.
-- No school is activated here. Full domain cutover requires every consumer.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
DO $preflight$
BEGIN
 IF md5(pg_get_functiondef(to_regprocedure('klasse_identity.live_member(uuid)')))
    IS DISTINCT FROM '27007c72359194f39d8e9972dc132e38'
 THEN RAISE EXCEPTION 'IDENTITY_CHECKOUT_BASELINE_CHANGED'; END IF;
 IF EXISTS(SELECT 1 FROM klasse_identity.domain_transition WHERE domain='finance_checkout')
 THEN RAISE EXCEPTION 'IDENTITY_CHECKOUT_TRANSITION_ALREADY_EXISTS'; END IF;
END $preflight$;
ALTER TABLE klasse_identity.domain_transition DROP CONSTRAINT domain_transition_mode_check;
ALTER TABLE klasse_identity.domain_transition ADD CONSTRAINT domain_transition_mode_check
 CHECK(mode IN ('legacy','shadow') OR (domain='finance_checkout' AND mode='enforced'));
-- Conservative matrix: Secretariat records, Finance records and validates.
-- The separate actor/transaction checks remain mandatory even with both grants.
INSERT INTO klasse_identity.role_capabilities(role_code,capability) VALUES
 ('secretary','payments.receive'),('finance','payments.validate')
ON CONFLICT DO NOTHING;
CREATE FUNCTION klasse_identity.checkout_enforced(p_school uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM klasse_identity.domain_transition d
 WHERE d.school_id=p_school AND d.domain='finance_checkout' AND d.mode='enforced')
$$;
REVOKE ALL ON FUNCTION klasse_identity.checkout_enforced(uuid) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION klasse_identity.checkout_capability_allowed(p_school uuid,p_capability text)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE member uuid;
BEGIN
 IF auth.uid() IS NULL OR p_school IS NULL OR p_capability IS NULL
 OR p_capability NOT IN ('payments.receive','payments.validate') THEN RETURN false; END IF;
 -- In legacy/shadow this function is only an additional fence; the
 -- caller MUST retain its existing live role and school checks.
 IF NOT klasse_identity.checkout_enforced(p_school) THEN RETURN true; END IF;
 -- Same lock namespace as identity.change_authority (exclusive). A
 -- revocation cannot race an authorised financial mutation mid-transaction.
 PERFORM pg_catalog.pg_advisory_xact_lock_shared(pg_catalog.hashtextextended('identity:'||p_school::text,0));
 member:=klasse_identity.live_member(p_school);
 IF member IS NULL THEN RETURN false; END IF;
 RETURN EXISTS(SELECT 1 FROM klasse_identity.assignments a
 JOIN klasse_identity.role_capabilities rc ON rc.role_code=a.role_code
 WHERE a.membership_id=member AND a.scope_kind='school' AND rc.capability=p_capability
 AND a.revoked_at IS NULL AND a.superseded_at IS NULL
 AND a.valid_from<=clock_timestamp() AND (a.valid_until IS NULL OR a.valid_until>clock_timestamp()));
END $$;
REVOKE ALL ON FUNCTION klasse_identity.checkout_capability_allowed(uuid,text) FROM PUBLIC,anon,authenticated,service_role;
-- Batch wrappers are security invoker. The boolean is caller-bound and
-- cannot read another actor's assignments or grant a financial operation.
GRANT EXECUTE ON FUNCTION klasse_identity.checkout_capability_allowed(uuid,text) TO authenticated;
COMMIT;
