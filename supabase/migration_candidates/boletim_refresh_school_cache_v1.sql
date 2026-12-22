-- Boletim refresh incremental V1: cache sombra por escola.
-- Depende de boletim_refresh_school_queue_v1.sql.
-- Não troca consumidores nem desliga o refresh global.
BEGIN;

CREATE TABLE IF NOT EXISTS internal.boletim_por_matricula_school_cache
AS SELECT * FROM internal.mv_boletim_por_matricula WITH NO DATA;

ALTER TABLE internal.boletim_por_matricula_school_cache ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE internal.boletim_por_matricula_school_cache
  FROM PUBLIC, anon, authenticated, service_role;

CREATE UNIQUE INDEX IF NOT EXISTS ux_boletim_school_cache_key
  ON internal.boletim_por_matricula_school_cache
    (escola_id, matricula_id, disciplina_id, trimestre);

CREATE INDEX IF NOT EXISTS ix_boletim_school_cache_school_matricula
  ON internal.boletim_por_matricula_school_cache (escola_id, matricula_id);

-- Reuse the installed MV SQL; constrain its matrícula base before the expensive
-- joins and aggregates. The final tenant filter is a second safety boundary.
-- Fail closed if the canonical anchor changes (review against the new MV).
CREATE OR REPLACE FUNCTION internal.boletim_school_source_sql()
RETURNS text
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $fn$
DECLARE
  v_definition text;
  v_anchor constant text := 'WHERE (m.status = ANY';
BEGIN
  v_definition := pg_catalog.rtrim(
    pg_catalog.pg_get_viewdef(
      'internal.mv_boletim_por_matricula'::pg_catalog.regclass, false
    ), E';\n '
  );
  IF (pg_catalog.length(v_definition) -
      pg_catalog.length(pg_catalog.replace(v_definition, v_anchor, '')))
       <> pg_catalog.length(v_anchor) THEN
    RAISE EXCEPTION 'BOLETIM_CANONICAL_ANCHOR_CHANGED';
  END IF;
  RETURN 'SELECT * FROM (' || pg_catalog.replace(
    v_definition, v_anchor, 'WHERE m.escola_id = $1 AND (m.status = ANY'
  ) || ') source WHERE source.escola_id = $1';
END;
$fn$;

REVOKE ALL ON FUNCTION internal.boletim_school_source_sql()
  FROM PUBLIC, anon, authenticated, service_role;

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
  v_definition := internal.boletim_school_source_sql();

  -- Only cache writers share this advisory lock. Source writers never acquire it.
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('boletim-school:' || p_escola_id::text, 0)
  );
  DELETE FROM internal.boletim_por_matricula_school_cache
  WHERE escola_id=p_escola_id;

  EXECUTE 'INSERT INTO internal.boletim_por_matricula_school_cache ' || v_definition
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
  v_claimed integer := 0;
  v_school_ids uuid[] := ARRAY[]::uuid[];
  v_generations bigint[] := ARRAY[]::bigint[];
  v_errors text[] := ARRAY[]::text[];
  v_started timestamptz[] := ARRAY[]::timestamptz[];
  v_finished timestamptz[] := ARRAY[]::timestamptz[];
  v_idx integer;
BEGIN
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 20 THEN
    RAISE EXCEPTION 'BOLETIM_QUEUE_LIMIT_INVALID';
  END IF;

  -- Do not hold queue row locks across aggregates: an academic writer must be
  -- free to commit a new generation even while a refresh is in progress.
  FOR v_item IN
    SELECT escola_id, generation
    FROM internal.boletim_refresh_school_queue
    ORDER BY requested_at, escola_id
  LOOP
    EXIT WHEN v_claimed >= p_limit;
    IF NOT pg_catalog.pg_try_advisory_xact_lock(
      pg_catalog.hashtextextended('boletim-school:' || v_item.escola_id::text, 0)
    ) THEN
      CONTINUE;
    END IF;
    v_claimed := v_claimed + 1;
    v_school_ids := pg_catalog.array_append(v_school_ids, v_item.escola_id);
    v_generations := pg_catalog.array_append(v_generations, v_item.generation);
    v_started := pg_catalog.array_append(v_started, pg_catalog.clock_timestamp());
    BEGIN
      PERFORM internal.refresh_boletim_school_cache(v_item.escola_id);
      v_errors := pg_catalog.array_append(v_errors, NULL::text);
      v_done := v_done + 1;
    EXCEPTION WHEN OTHERS THEN
      -- A failed refresh rolls back that school's DELETE/INSERT, preserving its
      -- previous complete cache. Persist only a machine error code, no grades.
      v_errors := pg_catalog.array_append(v_errors, SQLSTATE);
    END;
    v_finished := pg_catalog.array_append(v_finished, pg_catalog.clock_timestamp());
  END LOOP;

  -- ACK only the exact generation processed. Concurrent invalidations remain
  -- queued. Acquire row locks only now, in a stable order shared by triggers.
  FOR v_idx IN
    SELECT idx FROM pg_catalog.generate_subscripts(v_school_ids,1) idx
    ORDER BY v_school_ids[idx]
  LOOP
    IF v_errors[v_idx] IS NULL THEN
      DELETE FROM internal.boletim_refresh_school_queue
      WHERE escola_id = v_school_ids[v_idx]
        AND generation = v_generations[v_idx];
    ELSE
      UPDATE internal.boletim_refresh_school_queue
      SET attempts = attempts + 1,
          last_error = v_errors[v_idx],
          last_started_at = v_started[v_idx],
          last_finished_at = v_finished[v_idx],
          updated_at = pg_catalog.clock_timestamp(),
          requested_at = pg_catalog.clock_timestamp()
      WHERE escola_id = v_school_ids[v_idx]
        AND generation = v_generations[v_idx];
    END IF;
  END LOOP;

  RETURN v_done;
END;
$fn$;

REVOKE ALL ON FUNCTION internal.process_boletim_school_queue(integer)
  FROM PUBLIC, anon, authenticated, service_role;

COMMIT;
