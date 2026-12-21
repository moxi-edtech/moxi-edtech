-- Shadow cache parity gate.
-- Run after boletim_refresh_school_queue_v1.sql and
-- boletim_refresh_school_cache_v1.sql in disposable PG17.
BEGIN;

DO $$
DECLARE
  v_school uuid;
  v_diff bigint;
  v_rows bigint;
BEGIN
  SELECT escola_id INTO v_school
  FROM internal.mv_boletim_por_matricula
  WHERE escola_id IS NOT NULL
  LIMIT 1;

  IF v_school IS NULL THEN
    RAISE EXCEPTION 'PARITY_FIXTURE_SCHOOL_MISSING';
  END IF;

  v_rows := internal.refresh_boletim_school_cache(v_school);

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
