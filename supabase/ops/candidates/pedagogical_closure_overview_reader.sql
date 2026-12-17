-- Forward-only projection of the existing closing queue. No RLS changes or writer grants.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $preflight$ BEGIN
 IF to_regprocedure('klasse_private.pedagogical_closure_job_scope(uuid,uuid,uuid[],uuid[])') IS NULL
 OR to_regprocedure('klasse_private.has_academic_capability(uuid,text)') IS NULL
 OR to_regprocedure('public.klasse_pedagogical_closure_overview_v1(uuid,timestamptz,text)') IS NOT NULL
 OR (SELECT count(*) FROM pg_policies WHERE schemaname='public'
  AND roles=ARRAY['authenticated']::name[] AND permissive='RESTRICTIVE' AND cmd='SELECT'
  AND ((tablename='fechamento_academico_jobs' AND policyname='pedagogical_closure_jobs_read_scope')
    OR (tablename='fechamento_academico_job_steps' AND policyname='pedagogical_closure_steps_read_scope')))<>2
 THEN RAISE EXCEPTION 'PEDAGOGICAL_CLOSURE_OVERVIEW_BASELINE_CHANGED'; END IF;
END $preflight$;
CREATE FUNCTION public.klasse_pedagogical_closure_overview_v1(p_school uuid,p_since timestamptz,p_status text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $reader$
BEGIN
 IF NOT klasse_private.has_academic_capability(p_school,'academic.close') THEN
  RAISE EXCEPTION 'PEDAGOGICAL_CLOSURE_OVERVIEW_FORBIDDEN' USING ERRCODE='42501';
 END IF;
 IF p_since IS NULL OR p_since<now()-interval '31 days' OR p_since>now()
 OR p_status IS NULL OR p_status NOT IN ('all','success','failed','processing') THEN
  RAISE EXCEPTION 'PEDAGOGICAL_CLOSURE_OVERVIEW_FILTER_INVALID' USING ERRCODE='22023';
 END IF;
 RETURN (
  WITH scoped AS (
   SELECT j.run_id,j.estado,j.fechamento_tipo,j.created_at,j.updated_at
   FROM public.fechamento_academico_jobs j
   WHERE j.escola_id=p_school AND j.created_at>=p_since
    AND klasse_private.pedagogical_closure_job_scope(j.escola_id,j.ano_letivo_id,j.turma_ids,j.matricula_ids)
    AND (p_status='all' OR (p_status='success' AND j.estado='DONE') OR (p_status='failed' AND j.estado='FAILED')
     OR (p_status='processing' AND j.estado IN ('PENDING_VALIDATION','CLOSING_PERIOD','FINALIZING_ENROLLMENTS','GENERATING_HISTORY','OPENING_NEXT_PERIOD')))
   ORDER BY j.created_at DESC,j.run_id LIMIT 6
  ), numbered AS (SELECT *,row_number() OVER(ORDER BY created_at DESC,run_id) AS rn FROM scoped)
  SELECT jsonb_build_object('items',coalesce(jsonb_agg(to_jsonb(n)-'rn' ORDER BY rn) FILTER(WHERE rn<=5),'[]'::jsonb),
    'has_more',count(*)>5) FROM numbered n
 );
END $reader$;
REVOKE ALL ON FUNCTION public.klasse_pedagogical_closure_overview_v1(uuid,timestamptz,text) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_pedagogical_closure_overview_v1(uuid,timestamptz,text) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
