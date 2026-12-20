-- Incremental candidate, limited to the policy key already consumed by PAP.
-- This does not seed/approve a policy or remove a PAP activation gate.
BEGIN;

-- The policy selector uses inclusive dates, so an equal boundary overlaps.
-- The database arbitrates conflicting approvals even in concurrent transactions.
ALTER TABLE public.assessment_policy_versions
 ADD CONSTRAINT raa_pap_policy_approved_windows_v1
 EXCLUDE USING gist (daterange(effective_from,effective_until,'[]') WITH &&)
 WHERE (key='raa.pap.formacao_media_tecnica'
   AND regulatory_profile='formacao_media_tecnica_regular'
   AND education_level='secundario'
   AND status='approved');

CREATE FUNCTION internal.raa_pap_approved_policy_immutable_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 IF OLD.key='raa.pap.formacao_media_tecnica'
    AND OLD.regulatory_profile='formacao_media_tecnica_regular'
    AND OLD.education_level='secundario'
    AND OLD.status='approved' THEN
   IF TG_OP='DELETE' THEN
    RAISE EXCEPTION 'RAA_PAP_APPROVED_POLICY_IMMUTABLE' USING ERRCODE='55000';
   END IF;
   IF (to_jsonb(NEW) - 'updated_at' - 'updated_by')
      IS DISTINCT FROM (to_jsonb(OLD) - 'updated_at' - 'updated_by') THEN
    RAISE EXCEPTION 'RAA_PAP_APPROVED_POLICY_IMMUTABLE' USING ERRCODE='55000';
   END IF;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION internal.raa_pap_approved_policy_immutable_v1()
 FROM PUBLIC,anon,authenticated,service_role;

CREATE TRIGGER raa_pap_approved_policy_immutable_v1
 BEFORE UPDATE OR DELETE ON public.assessment_policy_versions
 FOR EACH ROW EXECUTE FUNCTION internal.raa_pap_approved_policy_immutable_v1();

COMMIT;
