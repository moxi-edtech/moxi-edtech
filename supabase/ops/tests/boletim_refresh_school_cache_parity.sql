-- Bidirectional exact parity on the actual installed MV projection and
-- synthetic source rows (including RAA, non-counting, exemptions, missing
-- instruments, inheritance and curricular opt-outs).
BEGIN ISOLATION LEVEL REPEATABLE READ;
DO $$
DECLARE
  v_school uuid;
  v_diff bigint;
  v_done integer;
  v_dirty_before bigint;
  v_refreshed_before bigint;
  v_dirty_after bigint;
  v_refreshed_after bigint;
BEGIN
  SELECT dirty_version,refreshed_version INTO STRICT v_dirty_before,v_refreshed_before
  FROM internal.boletim_refresh_state WHERE singleton;
  IF v_dirty_before IS DISTINCT FROM v_refreshed_before THEN
    RAISE EXCEPTION 'PARITY_SOURCE_NOT_QUIESCENT_%_%',v_dirty_before,v_refreshed_before;
  END IF;

  v_done := internal.process_boletim_school_queue(20);
  IF v_done<>3 OR EXISTS(SELECT 1 FROM internal.boletim_refresh_school_queue) THEN
    RAISE EXCEPTION 'PARITY_QUEUE_FAILED_%',v_done;
  END IF;
  SELECT count(*) INTO v_diff FROM (
    (SELECT * FROM internal.boletim_por_matricula_school_cache
     EXCEPT ALL SELECT * FROM internal.mv_boletim_por_matricula)
    UNION ALL
    (SELECT * FROM internal.mv_boletim_por_matricula
     EXCEPT ALL SELECT * FROM internal.boletim_por_matricula_school_cache)
  ) differences;
  IF v_diff<>0 THEN RAISE EXCEPTION 'BOLETIM_SCHOOL_CACHE_PARITY_FAILED_%',v_diff; END IF;
  RAISE NOTICE 'Initial exact parity: % rows', (SELECT count(*) FROM internal.mv_boletim_por_matricula);

  -- One real note change and one optional selection must only requeue one school.
  v_school := internal.fixture_id(2,'school',0);
  UPDATE public.notas SET valor=CASE WHEN valor=20 THEN 0 ELSE valor+1 END
  WHERE id=(SELECT id FROM public.notas WHERE escola_id=v_school AND NOT is_isento LIMIT 1);
  UPDATE internal.matricula_curricular_opcoes SET selected=true WHERE escola_id=v_school;
  IF (SELECT count(*) FROM internal.boletim_refresh_school_queue)<>1
     OR NOT EXISTS(SELECT 1 FROM internal.boletim_refresh_school_queue WHERE escola_id=v_school) THEN
    RAISE EXCEPTION 'PARITY_SINGLE_SCHOOL_QUEUE_FAILED'; END IF;
  -- Only the disposable oracle receives a full refresh. Production job untouched.
  REFRESH MATERIALIZED VIEW internal.mv_boletim_por_matricula;
  IF internal.process_boletim_school_queue(1)<>1 THEN RAISE EXCEPTION 'PARITY_ONE_SCHOOL_FAILED'; END IF;
  SELECT count(*) INTO v_diff FROM (
    (SELECT * FROM internal.boletim_por_matricula_school_cache
     EXCEPT ALL SELECT * FROM internal.mv_boletim_por_matricula)
    UNION ALL
    (SELECT * FROM internal.mv_boletim_por_matricula
     EXCEPT ALL SELECT * FROM internal.boletim_por_matricula_school_cache)
  ) differences;
  IF v_diff<>0 THEN RAISE EXCEPTION 'BOLETIM_SCHOOL_CACHE_MUTATION_PARITY_FAILED_%',v_diff; END IF;
  SELECT dirty_version,refreshed_version INTO STRICT v_dirty_after,v_refreshed_after
  FROM internal.boletim_refresh_state WHERE singleton;
  IF v_dirty_after IS DISTINCT FROM v_dirty_before OR v_refreshed_after IS DISTINCT FROM v_refreshed_before
  THEN RAISE EXCEPTION 'PARITY_GLOBAL_REFRESH_STATE_TOUCHED'; END IF;
  RAISE NOTICE 'After scoped change: exact parity across all schools, % rows', (SELECT count(*) FROM internal.mv_boletim_por_matricula);
END $$;
ROLLBACK;
