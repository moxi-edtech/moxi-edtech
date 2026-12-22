-- Representative 5,000-enrolment synthetic workload; both plans use identical
-- PG17 settings and the actual canonical MV query. This compares computation
-- temp blocks, not a production end-to-end cron/consumer rollout.
BEGIN;
SELECT internal.fixture_seed_school(4,1440);
SELECT internal.fixture_seed_school(5,1443);
ANALYZE;
SET LOCAL work_mem='3500kB';
SET LOCAL max_parallel_workers_per_gather=0;
DO $$
DECLARE
  v_school uuid := internal.fixture_id(2,'school',0); -- 929 pupils
  v_global jsonb;
  v_school_plan jsonb;
  v_global_temp bigint;
  v_school_temp bigint;
  v_definition text;
BEGIN
  IF (SELECT count(*) FROM public.matriculas)<>5000 THEN RAISE EXCEPTION 'PERF_FIXTURE_INCOMPLETE'; END IF;
  v_definition := rtrim(pg_get_viewdef('internal.mv_boletim_por_matricula'::regclass,false),E';\n ');
  EXECUTE 'EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) '||v_definition INTO v_global;
  EXECUTE 'EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) '||internal.boletim_school_source_sql()
    INTO v_school_plan USING v_school;
  v_global_temp := coalesce((v_global->0->'Plan'->>'Temp Written Blocks')::bigint,0);
  v_school_temp := coalesce((v_school_plan->0->'Plan'->>'Temp Written Blocks')::bigint,0);
  RAISE NOTICE 'BENCHMARK global_rows=% scoped_rows=% global_ms=% scoped_ms=% global_temp_blocks=% scoped_temp_blocks=%',
    v_global->0->'Plan'->>'Actual Rows',v_school_plan->0->'Plan'->>'Actual Rows',
    v_global->0->>'Execution Time',v_school_plan->0->>'Execution Time',v_global_temp,v_school_temp;
  IF v_global_temp=0 THEN RAISE EXCEPTION 'BOLETIM_PERF_NO_BASELINE_TEMP_WRITES'; END IF;
  IF v_school_temp::numeric > v_global_temp::numeric*0.30 THEN
    RAISE EXCEPTION 'BOLETIM_TEMP_REDUCTION_BELOW_70_PERCENT_%_%',v_global_temp,v_school_temp;
  END IF;
END $$;
ROLLBACK;
