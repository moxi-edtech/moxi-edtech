-- Candidate: one institutional rollout source, independent of authority mode.
-- No school is activated by this installer. Fiscal transport is excluded
-- until the company/school ownership and pre-network claim contract is known.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $$ BEGIN
 IF to_regclass('klasse_identity.domain_transition') IS NULL
 OR EXISTS(SELECT 1 FROM pg_class WHERE oid='klasse_identity.domain_transition'::regclass AND NOT relrowsecurity)
 THEN RAISE EXCEPTION 'SOD_REQUIRES_PRIVATE_DOMAIN_TRANSITION'; END IF;
 IF EXISTS(SELECT 1 FROM pg_roles r WHERE r.rolname IN ('anon','authenticated','service_role','klasse_identity_executor')
  AND (has_any_column_privilege(r.oid,'klasse_identity.domain_transition','INSERT')
    OR has_any_column_privilege(r.oid,'klasse_identity.domain_transition','UPDATE')
    OR has_table_privilege(r.oid,'klasse_identity.domain_transition','DELETE')
    OR has_table_privilege(r.oid,'klasse_identity.domain_transition','TRUNCATE')))
 THEN RAISE EXCEPTION 'SOD_DOMAIN_CONFIGURATION_NOT_PLATFORM_OWNED'; END IF;
END $$;
ALTER TABLE klasse_identity.domain_transition
 ADD COLUMN sod_required boolean NOT NULL DEFAULT false,
 ADD CONSTRAINT identity_sod_domain_scope CHECK (
   NOT sod_required OR (domain IN ('finance','enrollment','documents') AND mode='shadow'));
COMMENT ON COLUMN klasse_identity.domain_transition.sod_required IS
 'Independent maker-checker requirement. Default false. Platform-managed, not a grant of any capability.';

-- Private narrow read. Invoker triggers can read only the boolean, never
-- modify the rollout or access assignments. No public RPC or actor input.
CREATE FUNCTION klasse_identity.sod_required(p_school uuid,p_domain text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT coalesce((SELECT t.sod_required FROM klasse_identity.domain_transition t
    WHERE t.school_id=p_school AND t.domain=p_domain),false)
$$;
REVOKE ALL ON FUNCTION klasse_identity.sod_required(uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT USAGE ON SCHEMA klasse_identity TO authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_identity.sod_required(uuid,text) TO authenticated,service_role;

-- Once required, routine config edits may not silently remove the control.
-- Emergency rollback requires a reviewed platform change, not a UI switch.
CREATE FUNCTION klasse_identity.guard_sod_rollout() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF OLD.sod_required THEN
   IF TG_OP='DELETE' THEN RAISE EXCEPTION 'STATE: SOD_ROLLOUT_DOWNGRADE_DENIED' USING ERRCODE='23514'; END IF;
   IF NEW.sod_required IS DISTINCT FROM true OR NEW.school_id IS DISTINCT FROM OLD.school_id
      OR NEW.domain IS DISTINCT FROM OLD.domain OR NEW.mode IS DISTINCT FROM OLD.mode THEN
     RAISE EXCEPTION 'STATE: SOD_ROLLOUT_DOWNGRADE_DENIED' USING ERRCODE='23514';
   END IF;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION klasse_identity.guard_sod_rollout() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER identity_sod_rollout_guard BEFORE UPDATE OR DELETE ON klasse_identity.domain_transition
 FOR EACH ROW EXECUTE FUNCTION klasse_identity.guard_sod_rollout();
COMMIT;
