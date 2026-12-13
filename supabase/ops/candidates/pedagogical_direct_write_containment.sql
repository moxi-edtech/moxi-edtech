-- PR #662: containment only; no new pedagogical grants.
-- Candidate, not a ledger migration. Requires approval and local homologation.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

DO $preflight$
DECLARE rel text;
BEGIN
  IF to_regprocedure('klasse_private.is_pedagogical_principal()') IS NULL
     OR to_regprocedure('klasse_private.pedagogical_domain_restricted(uuid)') IS NULL
  THEN RAISE EXCEPTION 'PEDAGOGICAL_DIRECT_WRITE_PREREQUISITES_MISSING'; END IF;
  FOREACH rel IN ARRAY ARRAY[
    'planos_aula', 'configuracoes_escola', 'configuracoes_pedagogicas',
    'pautas_lote_jobs', 'pautas_lote_itens'
  ] LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relname = rel AND c.relrowsecurity
    ) THEN RAISE EXCEPTION 'PEDAGOGICAL_DIRECT_WRITE_REQUIRES_RLS: %', rel; END IF;
  END LOOP;
END $preflight$;

-- Restrictive policies intersect existing permissive policies; they grant nothing.
-- Authenticated DP must use reviewed canonical writers, never raw table DML.
-- Live helper preserves the existing multi-membership semantics.
DO $fences$
DECLARE rel text; predicate text;
BEGIN
  FOREACH rel IN ARRAY ARRAY[
    'planos_aula', 'configuracoes_escola', 'configuracoes_pedagogicas',
    'pautas_lote_jobs'
  ] LOOP
    predicate := 'CASE WHEN (SELECT klasse_private.is_pedagogical_principal())
      THEN NOT coalesce(klasse_private.pedagogical_domain_restricted(escola_id), true)
      ELSE true END';
    EXECUTE format(
      'CREATE POLICY pedagogical_direct_insert_fence ON public.%I AS RESTRICTIVE
       FOR INSERT TO authenticated WITH CHECK (%s)', rel, predicate);
    EXECUTE format(
      'CREATE POLICY pedagogical_direct_update_fence ON public.%I AS RESTRICTIVE
       FOR UPDATE TO authenticated USING (%s) WITH CHECK (%s)', rel, predicate, predicate);
    EXECUTE format(
      'CREATE POLICY pedagogical_direct_delete_fence ON public.%I AS RESTRICTIVE
       FOR DELETE TO authenticated USING (%s)', rel, predicate);
  END LOOP;
END $fences$;

-- Items carry no escola_id: resolve their school from the existing parent job.
CREATE POLICY pedagogical_direct_insert_fence ON public.pautas_lote_itens
AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK (
  CASE WHEN (SELECT klasse_private.is_pedagogical_principal()) THEN EXISTS (
    SELECT 1 FROM public.pautas_lote_jobs j WHERE j.id = job_id
      AND NOT coalesce(klasse_private.pedagogical_domain_restricted(j.escola_id), true)
  ) ELSE true END
);
CREATE POLICY pedagogical_direct_update_fence ON public.pautas_lote_itens
AS RESTRICTIVE FOR UPDATE TO authenticated USING (
  CASE WHEN (SELECT klasse_private.is_pedagogical_principal()) THEN EXISTS (
    SELECT 1 FROM public.pautas_lote_jobs j WHERE j.id = job_id
      AND NOT coalesce(klasse_private.pedagogical_domain_restricted(j.escola_id), true)
  ) ELSE true END
) WITH CHECK (
  CASE WHEN (SELECT klasse_private.is_pedagogical_principal()) THEN EXISTS (
    SELECT 1 FROM public.pautas_lote_jobs j WHERE j.id = job_id
      AND NOT coalesce(klasse_private.pedagogical_domain_restricted(j.escola_id), true)
  ) ELSE true END
);
CREATE POLICY pedagogical_direct_delete_fence ON public.pautas_lote_itens
AS RESTRICTIVE FOR DELETE TO authenticated USING (
  CASE WHEN (SELECT klasse_private.is_pedagogical_principal()) THEN EXISTS (
    SELECT 1 FROM public.pautas_lote_jobs j WHERE j.id = job_id
      AND NOT coalesce(klasse_private.pedagogical_domain_restricted(j.escola_id), true)
  ) ELSE true END
);

NOTIFY pgrst, 'reload schema';
COMMIT;
