-- Shadow cache parity gate.
-- Run after boletim_refresh_school_queue_v1.sql and
-- boletim_refresh_school_cache_v1.sql in disposable PG17.
BEGIN;

DO $$
DECLARE
  v_school uuid;
  v_diff bigint;
  v_rows bigint;
  v_dirty_before bigint;
  v_refreshed_before bigint;
  v_dirty_after bigint;
  v_refreshed_after bigint;
BEGIN
  SELECT dirty_version, refreshed_version
  INTO v_dirty_before, v_refreshed_before
  FROM internal.boletim_refresh_state
  WHERE singleton;

  IF v_dirty_before IS DISTINCT FROM v_refreshed_before THEN
    RAISE EXCEPTION 'PARITY_SOURCE_NOT_QUIESCENT_%_%',
      v_dirty_before, v_refreshed_before;
  END IF;

  SELECT escola_id INTO v_school
  FROM internal.mv_boletim_por_matricula
  WHERE escola_id IS NOT NULL
  LIMIT 1;

  IF v_school IS NULL THEN
    RAISE EXCEPTION 'PARITY_FIXTURE_SCHOOL_MISSING';
  END IF;

  v_rows := internal.refresh_boletim_school_cache(v_school);

  SELECT dirty_version, refreshed_version
  INTO v_dirty_after, v_refreshed_after
  FROM internal.boletim_refresh_state
  WHERE singleton;

  IF v_dirty_after IS DISTINCT FROM v_dirty_before
     OR v_refreshed_after IS DISTINCT FROM v_refreshed_before THEN
    RAISE EXCEPTION 'PARITY_SOURCE_MOVED_%_%_%_%',
      v_dirty_before, v_refreshed_before,
      v_dirty_after, v_refreshed_after;
  END IF;

  EXECUTE
    'SELECT count(*) FROM (
       (SELECT * FROM internal.boletim_por_matricula_school_cache
         WHERE escola_id = $1
        EXCEPT ALL
        SELECT * FROM internal.mv_boletim_por_matricula
         WHERE escola_id = $1)
       UNION ALL
       (SELECT * FROM internal.mv_boletim_por_matricula
         WHERE escola_id = $1
        EXCEPT ALL
        SELECT * FROM internal.boletim_por_matricula_school_cache
         WHERE escola_id = $1)
     ) differences'
    INTO v_diff
    USING v_school;

  IF v_diff <> 0 THEN
    RAISE EXCEPTION 'BOLETIM_SCHOOL_CACHE_PARITY_FAILED_%', v_diff;
  END IF;
END $$;

-- No cache rows or schema changes remain after the gate.
ROLLBACK;
