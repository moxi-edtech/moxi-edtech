-- Run with psql on a synthetic homologation tenant (never a real school).
-- Seed two queue runs in the same tenant; both must have recorded steps.
-- dp_session has academic.close and its migrated member has legacy_blocked=true.
-- allowed_run matches the actor's scope; excluded_run includes a turma outside it.
-- psql -v dp_claims='{"sub":"...","session_id":"...","role":"authenticated"}' \
--   -v school_id=... -v allowed_run=... -v excluded_run=... -f <this-file>
\set ON_ERROR_STOP on
BEGIN READ ONLY;

SELECT set_config('request.jwt.claims', :'dp_claims', true);
SELECT set_config('klasse.closure_fixture.school', :'school_id', true),
       set_config('klasse.closure_fixture.allowed', :'allowed_run', true),
       set_config('klasse.closure_fixture.excluded', :'excluded_run', true);

SET LOCAL ROLE authenticated;
DO $check$
DECLARE
  v_school uuid := current_setting('klasse.closure_fixture.school')::uuid;
  v_allowed uuid := current_setting('klasse.closure_fixture.allowed')::uuid;
  v_excluded uuid := current_setting('klasse.closure_fixture.excluded')::uuid;
BEGIN
  IF v_allowed = v_excluded
     OR public.current_tenant_escola_id() IS DISTINCT FROM v_school
     OR NOT klasse_private.pedagogical_domain_restricted(v_school)
     OR public.user_has_role_in_school(v_school, ARRAY['diretor_pedagogico'])
  THEN
    RAISE EXCEPTION 'Invalid fixture: authenticate a migrated Director Pedagógico without legacy authority in the selected synthetic tenant';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.fechamento_academico_jobs WHERE escola_id=v_school AND run_id=v_allowed)
     OR NOT EXISTS (SELECT 1 FROM public.fechamento_academico_job_steps WHERE escola_id=v_school AND run_id=v_allowed)
  THEN
    RAISE EXCEPTION 'Director Pedagógico cannot read the in-scope job and its steps';
  END IF;

  IF EXISTS (SELECT 1 FROM public.fechamento_academico_jobs WHERE escola_id=v_school AND run_id=v_excluded)
     OR EXISTS (SELECT 1 FROM public.fechamento_academico_job_steps WHERE escola_id=v_school AND run_id=v_excluded)
  THEN
    RAISE EXCEPTION 'Director Pedagógico can read an out-of-scope job or its steps';
  END IF;
END
$check$;
ROLLBACK;
