-- PROPOSAL ONLY: f6670000-0000-4000-8000-000000000001.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $preflight$ BEGIN
 IF to_regprocedure('klasse_private.pedagogical_domain_restricted(uuid)') IS NULL
 OR to_regprocedure('klasse_private.pedagogical_closure_job_scope(uuid,uuid,uuid[],uuid[])') IS NULL
 OR to_regprocedure('public.klasse_trusted_closure_queue_write_v1(uuid,uuid,uuid,text,jsonb)') IS NULL
 OR (SELECT count(*) FROM pg_policies WHERE schemaname='public'
  AND tablename IN ('fechamento_academico_jobs','fechamento_academico_job_steps')
  AND policyname='klasse_live_session_guard' AND permissive='RESTRICTIVE'
  AND cmd='ALL' AND roles=ARRAY['authenticated']::name[])<>2
 OR EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND policyname IN
 ('pedagogical_closure_jobs_read_scope','pedagogical_closure_steps_read_scope',
 'pedagogical_closure_jobs_insert','pedagogical_closure_jobs_update','pedagogical_closure_steps_insert'))
 THEN RAISE EXCEPTION 'TRUSTED_CLOSURE_READ_BASELINE_CHANGED'; END IF;
END $preflight$;
CREATE POLICY pedagogical_closure_jobs_read_scope
 ON public.fechamento_academico_jobs AS RESTRICTIVE FOR SELECT TO authenticated
 USING(CASE WHEN klasse_private.pedagogical_domain_restricted(escola_id) THEN
   klasse_private.pedagogical_closure_job_scope(escola_id,ano_letivo_id,turma_ids,matricula_ids)
 ELSE true END);
CREATE POLICY pedagogical_closure_steps_read_scope
 ON public.fechamento_academico_job_steps AS RESTRICTIVE FOR SELECT TO authenticated
 USING(CASE WHEN klasse_private.pedagogical_domain_restricted(escola_id) THEN EXISTS(
  SELECT 1 FROM public.fechamento_academico_jobs j
  WHERE j.run_id=fechamento_academico_job_steps.run_id
   AND j.escola_id=fechamento_academico_job_steps.escola_id
   AND klasse_private.pedagogical_closure_job_scope(j.escola_id,j.ano_letivo_id,j.turma_ids,j.matricula_ids)
 ) ELSE true END);
NOTIFY pgrst,'reload schema';
COMMIT;
