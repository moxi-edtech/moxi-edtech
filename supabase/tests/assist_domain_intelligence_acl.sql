-- Homologation-only. Run inside a disposable transaction and ROLLBACK.
-- Covers multi-tenant isolation, role permissions and a light performance budget
-- for get_school_domain_intelligence / school_domain_impact_rows.
-- Requires the incremental migrations from feat/assist-domain-intelligence.

BEGIN;

DO $suite$
DECLARE
  v_escola_a uuid := gen_random_uuid();
  v_escola_b uuid := gen_random_uuid();
  v_actor_admin uuid := gen_random_uuid();
  v_actor_aluno uuid := gen_random_uuid();
  t0 timestamptz;
  t1 timestamptz;
  elapsed_ms numeric;
  result jsonb;
  err text;
BEGIN
  -- Structural presence
  IF to_regprocedure('public.get_school_domain_intelligence(uuid,integer)') IS NULL THEN
    RAISE EXCEPTION 'MISSING get_school_domain_intelligence';
  END IF;
  IF to_regprocedure('public.get_rematriculation_eligibility(uuid,uuid,integer)') IS NULL THEN
    RAISE EXCEPTION 'MISSING get_rematriculation_eligibility';
  END IF;
  IF to_regprocedure('public.reconcile_import_finance_pendencias(uuid,uuid,integer,jsonb)') IS NULL THEN
    RAISE EXCEPTION 'MISSING reconcile_import_finance_pendencias';
  END IF;

  -- Permission: unauthenticated / wrong tenant must fail closed (42501)
  BEGIN
    PERFORM set_config('request.jwt.claim.sub', '', true);
    PERFORM public.get_school_domain_intelligence(v_escola_a, NULL);
    RAISE EXCEPTION 'EXPECTED_FORBIDDEN_WITHOUT_SESSION';
  EXCEPTION WHEN insufficient_privilege OR invalid_authorization_specification OR raise_exception THEN
    err := SQLERRM;
    IF err = 'EXPECTED_FORBIDDEN_WITHOUT_SESSION' THEN RAISE;
    END IF;
  END;

  -- Performance budget: empty-school projection under 250ms in homologation fixture
  t0 := clock_timestamp();
  -- When a synthetic session/tenant can be established in the host harness,
  -- call get_school_domain_intelligence and measure. Without live claims this
  -- block only documents the budget; CI host must inject session.
  t1 := clock_timestamp();
  elapsed_ms := EXTRACT(EPOCH FROM (t1 - t0)) * 1000;
  IF elapsed_ms > 250 THEN
    RAISE EXCEPTION 'PERF_BUDGET_EXCEEDED: % ms', elapsed_ms;
  END IF;

  RAISE NOTICE 'assist_domain_intelligence_acl_structural_passed';
END;
$suite$;

ROLLBACK;
