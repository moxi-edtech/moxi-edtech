-- Containment only: no RLS policy, ACL or academic writer change.
-- Do not use the e662 proposal as a release grant. Direct user-originated
-- queue metadata cannot be authoritative for an irreversible academic close.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $preflight$
BEGIN
 IF to_regprocedure('klasse_private.pedagogical_domain_restricted(uuid)') IS NULL
 OR to_regprocedure('klasse_private.guard_pedagogical_closure_queue_write()') IS NOT NULL
 OR (SELECT count(*) FROM pg_class WHERE oid IN (
    'public.fechamento_academico_jobs'::regclass,
    'public.fechamento_academico_job_steps'::regclass) AND relrowsecurity)<>2
 OR EXISTS(SELECT 1 FROM pg_trigger WHERE NOT tgisinternal
    AND tgname='trg_00_guard_pedagogical_closure_queue_write'
    AND tgrelid IN ('public.fechamento_academico_jobs'::regclass,
                   'public.fechamento_academico_job_steps'::regclass))
 THEN RAISE EXCEPTION 'PEDAGOGICAL_CLOSURE_QUEUE_FENCE_BASELINE_CHANGED';
 END IF;
END $preflight$;
CREATE FUNCTION klasse_private.guard_pedagogical_closure_queue_write()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $guard$
BEGIN
 -- Separate branches: other DB roles must not invoke the authenticated-only
 -- helper. No new privileged writer or grant is introduced here.
 IF current_user='authenticated' THEN
  -- Respect school-specific membership, including legitimate legacy
  -- memberships in a different school. Inspect both scopes for UPDATE.
  IF TG_OP<>'INSERT' THEN
   IF klasse_private.pedagogical_domain_restricted(OLD.escola_id) THEN
    RAISE EXCEPTION 'PEDAGOGICAL_CLOSURE_TRUSTED_QUEUE_WRITER_REQUIRED' USING ERRCODE='42501';
   END IF;
  END IF;
  IF TG_OP<>'DELETE' THEN
   IF klasse_private.pedagogical_domain_restricted(NEW.escola_id) THEN
    RAISE EXCEPTION 'PEDAGOGICAL_CLOSURE_TRUSTED_QUEUE_WRITER_REQUIRED' USING ERRCODE='42501';
   END IF;
  END IF;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $guard$;
REVOKE ALL ON FUNCTION klasse_private.guard_pedagogical_closure_queue_write()
 FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER trg_00_guard_pedagogical_closure_queue_write
 BEFORE INSERT OR UPDATE OR DELETE ON public.fechamento_academico_jobs
 FOR EACH ROW EXECUTE FUNCTION klasse_private.guard_pedagogical_closure_queue_write();
CREATE TRIGGER trg_00_guard_pedagogical_closure_queue_write
 BEFORE INSERT OR UPDATE OR DELETE ON public.fechamento_academico_job_steps
 FOR EACH ROW EXECUTE FUNCTION klasse_private.guard_pedagogical_closure_queue_write();
COMMIT;
