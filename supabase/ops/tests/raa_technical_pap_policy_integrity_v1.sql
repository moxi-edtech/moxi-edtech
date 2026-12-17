\set ON_ERROR_STOP on
CREATE SCHEMA IF NOT EXISTS internal;
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon; END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated; END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role; END IF;
END $$;
CREATE TABLE public.assessment_policy_versions(
 id integer PRIMARY KEY, key text NOT NULL, version text NOT NULL,
 education_level text NOT NULL, regulatory_profile text NOT NULL,
 effective_from date, effective_until date, status text NOT NULL,
 updated_at timestamptz, updated_by uuid
);

\ir ../../migration_candidates/raa_technical_pap_policy_integrity_v1.sql

INSERT INTO public.assessment_policy_versions VALUES
 (1,'raa.pap.formacao_media_tecnica','v1','secundario','formacao_media_tecnica_regular','2026-09-01','2027-08-31','approved',NULL,NULL),
 (2,'raa.pap.formacao_media_tecnica','v2','secundario','formacao_media_tecnica_regular','2027-09-01',NULL,'approved',NULL,NULL),
 (3,'raa.pap.formacao_media_tecnica','draft','secundario','formacao_media_tecnica_regular','2027-08-31','2028-08-31','draft',NULL,NULL),
 (4,'different.key','v1','secundario','formacao_media_tecnica_regular','2027-08-31','2028-08-31','approved',NULL,NULL);

DO $$ BEGIN
 BEGIN
  UPDATE public.assessment_policy_versions SET status='approved' WHERE id=3;
  RAISE EXCEPTION 'overlapping approval accepted';
 EXCEPTION WHEN exclusion_violation THEN NULL; END;
 BEGIN
  UPDATE public.assessment_policy_versions SET version='changed' WHERE id=1;
  RAISE EXCEPTION 'published content mutated';
 EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
 BEGIN
  DELETE FROM public.assessment_policy_versions WHERE id=1;
  RAISE EXCEPTION 'approved record removed';
 EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
 BEGIN
  UPDATE public.assessment_policy_versions SET status='deprecated' WHERE id=1;
  RAISE EXCEPTION 'approved historic policy disappeared from its validity window';
 EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
 IF has_function_privilege('authenticated','internal.raa_pap_approved_policy_immutable_v1()','EXECUTE') THEN
  RAISE EXCEPTION 'trigger helper executable by authenticated'; END IF;
 UPDATE public.assessment_policy_versions SET version='changed' WHERE id=4;
 UPDATE public.assessment_policy_versions SET updated_at=now() WHERE id=1;
END $$;
SELECT 'RAA_TECHNICAL_PAP_POLICY_INTEGRITY_PASSED' AS marker;
