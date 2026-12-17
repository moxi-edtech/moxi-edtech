-- The worker and status APIs read the SQL queue as the initiating actor.
-- Reuse KLASSE ID for this narrow read; leave reservation and writers intact.
BEGIN;

ALTER POLICY fechamento_academico_jobs_select ON public.fechamento_academico_jobs
USING (
  escola_id = (SELECT public.current_tenant_escola_id())
  AND CASE WHEN klasse_private.pedagogical_domain_restricted(escola_id) THEN
    klasse_private.pedagogical_closure_job_scope(escola_id, ano_letivo_id, turma_ids, NULL)
    AND (
      coalesce(cardinality(matricula_ids), 0) = 0
      OR klasse_private.pedagogical_closure_job_scope(escola_id, ano_letivo_id, turma_ids, matricula_ids)
    )
  ELSE
    public.user_has_role_in_school(escola_id, ARRAY[
      'admin','admin_escola','staff_admin','admin_financeiro','secretaria','diretor'
    ]::text[])
  END
);

ALTER POLICY fechamento_academico_steps_select ON public.fechamento_academico_job_steps
USING (
  escola_id = (SELECT public.current_tenant_escola_id())
  AND CASE WHEN klasse_private.pedagogical_domain_restricted(escola_id) THEN
    EXISTS (
      SELECT 1 FROM public.fechamento_academico_jobs j
      WHERE j.escola_id = fechamento_academico_job_steps.escola_id
        AND j.run_id = fechamento_academico_job_steps.run_id
    )
  ELSE
    public.user_has_role_in_school(escola_id, ARRAY[
      'admin','admin_escola','staff_admin','admin_financeiro','secretaria','diretor'
    ]::text[])
  END
);

COMMIT;
