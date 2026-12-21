-- Boletim refresh incremental V1: cache sombra por escola.
-- Depende de boletim_refresh_school_queue_v1.sql.
-- Não troca consumidores nem desliga o refresh global.
BEGIN;

CREATE TABLE IF NOT EXISTS internal.boletim_por_matricula_school_cache
AS SELECT * FROM internal.mv_boletim_por_matricula WITH NO DATA;

REVOKE ALL ON TABLE internal.boletim_por_matricula_school_cache
  FROM PUBLIC, anon, authenticated, service_role;

CREATE UNIQUE INDEX IF NOT EXISTS ux_boletim_school_cache_key
  ON internal.boletim_por_matricula_school_cache
    (escola_id, matricula_id, disciplina_id, trimestre);

CREATE INDEX IF NOT EXISTS ix_boletim_school_cache_school_matricula
  ON internal.boletim_por_matricula_school_cache (escola_id, matricula_id);

CREATE OR REPLACE FUNCTION internal.refresh_boletim_school_cache(p_escola_id uuid)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  v_definition text;
  v_rows bigint;
BEGIN
  IF p_escola_id IS NULL THEN
    RAISE EXCEPTION 'BOLETIM_SCHOOL_REQUIRED';
  END IF;

  v_definition := pg_catalog.rtrim(
    pg_catalog.pg_get_viewdef(
      'internal.mv_boletim_por_matricula'::pg_catalog.regclass,
      true
    ),
    E';\n '
  );

  EXECUTE
    'DELETE FROM internal.boletim_por_matricula_school_cache
      WHERE escola_id = $1'
    USING p_escola_id;

  EXECUTE
    'INSERT INTO internal.boletim_por_matricula_school_cache
       SELECT * FROM (' || v_definition || ') source
        WHERE source.escola_id = $1'
    USING p_escola_id;

  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN v_rows;
END;
$fn$;

REVOKE ALL ON FUNCTION internal.refresh_boletim_school_cache(uuid)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.process_boletim_school_queue(p_limit integer DEFAULT 1)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  v_item record;
  v_done integer := 0;
  v_rows bigint;
BEGIN
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 20 THEN
    RAISE EXCEPTION 'BOLETIM_QUEUE_LIMIT_INVALID';
  END IF;

  FOR v_item IN
    SELECT escola_id, requested_at
    FROM internal.boletim_refresh_school_queue
    ORDER BY requested_at, escola_id
    FOR UPDATE SKIP LOCKED
    LIMIT p_limit
  LOOP
    BEGIN
      UPDATE internal.boletim_refresh_school_queue
      SET attempts = attempts + 1,
          last_started_at = pg_catalog.clock_timestamp(),
          updated_at = pg_catalog.clock_timestamp()
      WHERE escola_id = v_item.escola_id;

      v_rows := internal.refresh_boletim_school_cache(v_item.escola_id);

      DELETE FROM internal.boletim_refresh_school_queue
      WHERE escola_id = v_item.escola_id
        AND requested_at <= v_item.requested_at;

      v_done := v_done + 1;
    EXCEPTION WHEN OTHERS THEN
      UPDATE internal.boletim_refresh_school_queue
      SET last_error = SQLERRM,
          last_finished_at = pg_catalog.clock_timestamp(),
          updated_at = pg_catalog.clock_timestamp()
      WHERE escola_id = v_item.escola_id;
    END;
  END LOOP;

  RETURN v_done;
END;
$fn$;

REVOKE ALL ON FUNCTION internal.process_boletim_school_queue(integer)
  FROM PUBLIC, anon, authenticated, service_role;

COMMIT;
