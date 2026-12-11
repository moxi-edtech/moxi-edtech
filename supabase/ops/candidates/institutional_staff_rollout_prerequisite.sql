-- Additive prerequisite only; no role, membership, writer or gate activation.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $preflight$
BEGIN
 IF to_regnamespace('klasse_presence_private') IS NULL
 OR to_regclass('klasse_presence_private.institutional_staff_rollout') IS NOT NULL
 OR to_regclass('public.escolas') IS NULL
 OR EXISTS(SELECT 1 FROM public.escola_users WHERE papel='diretor_pedagogico')
 THEN RAISE EXCEPTION 'INSTITUTIONAL_ROLLOUT_BASELINE_CHANGED'; END IF;
END $preflight$;
CREATE TABLE klasse_presence_private.institutional_staff_rollout (
 school_id uuid PRIMARY KEY REFERENCES public.escolas(id) ON DELETE CASCADE,
 enabled boolean NOT NULL DEFAULT false
);
ALTER TABLE klasse_presence_private.institutional_staff_rollout ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE klasse_presence_private.institutional_staff_rollout FROM PUBLIC,anon,authenticated,service_role;
DO $verify$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_class WHERE oid='klasse_presence_private.institutional_staff_rollout'::regclass AND relrowsecurity)
 OR has_table_privilege('anon','klasse_presence_private.institutional_staff_rollout','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
 OR has_table_privilege('authenticated','klasse_presence_private.institutional_staff_rollout','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
 OR has_table_privilege('service_role','klasse_presence_private.institutional_staff_rollout','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
 OR EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout)
 THEN RAISE EXCEPTION 'INSTITUTIONAL_ROLLOUT_UNSAFE'; END IF;
END $verify$;
COMMIT;
