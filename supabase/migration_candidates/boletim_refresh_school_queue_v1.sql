-- Boletim refresh incremental V1: fila de escolas afectadas.
-- Candidato: não altera o cron nem os consumidores nesta fase.
-- A MV actual continua a ser a fonte canónica até a prova de paridade.
BEGIN;

CREATE TABLE IF NOT EXISTS internal.boletim_refresh_school_queue (
  escola_id uuid PRIMARY KEY,
  requested_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  generation bigint NOT NULL DEFAULT 1 CHECK (generation > 0),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_started_at timestamptz,
  last_finished_at timestamptz,
  last_error text,
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp()
);

REVOKE ALL ON TABLE internal.boletim_refresh_school_queue
  FROM PUBLIC, anon, authenticated, service_role;

CREATE INDEX IF NOT EXISTS ix_boletim_refresh_school_queue_requested
  ON internal.boletim_refresh_school_queue (requested_at, escola_id);

CREATE OR REPLACE FUNCTION internal.enqueue_boletim_school_queue_new()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $fn$
BEGIN
  INSERT INTO internal.boletim_refresh_school_queue(escola_id)
  SELECT DISTINCT escola_id
  FROM new_rows
  WHERE escola_id IS NOT NULL
  ORDER BY escola_id
  ON CONFLICT (escola_id) DO UPDATE
    SET generation = internal.boletim_refresh_school_queue.generation + 1,
        requested_at = pg_catalog.clock_timestamp(),
        last_error = NULL,
        updated_at = pg_catalog.clock_timestamp();
  RETURN NULL;
END;
$fn$;

CREATE OR REPLACE FUNCTION internal.enqueue_boletim_school_queue_old()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $fn$
BEGIN
  INSERT INTO internal.boletim_refresh_school_queue(escola_id)
  SELECT DISTINCT escola_id
  FROM old_rows
  WHERE escola_id IS NOT NULL
  ORDER BY escola_id
  ON CONFLICT (escola_id) DO UPDATE
    SET generation = internal.boletim_refresh_school_queue.generation + 1,
        requested_at = pg_catalog.clock_timestamp(),
        last_error = NULL,
        updated_at = pg_catalog.clock_timestamp();
  RETURN NULL;
END;
$fn$;

CREATE OR REPLACE FUNCTION internal.enqueue_boletim_school_queue_new_old()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $fn$
BEGIN
  INSERT INTO internal.boletim_refresh_school_queue(escola_id)
  SELECT DISTINCT escola_id
  FROM (
    SELECT escola_id FROM new_rows
    UNION ALL
    SELECT escola_id FROM old_rows
  ) affected
  WHERE escola_id IS NOT NULL
  ORDER BY escola_id
  ON CONFLICT (escola_id) DO UPDATE
    SET generation = internal.boletim_refresh_school_queue.generation + 1,
        requested_at = pg_catalog.clock_timestamp(),
        last_error = NULL,
        updated_at = pg_catalog.clock_timestamp();
  RETURN NULL;
END;
$fn$;

REVOKE ALL ON FUNCTION internal.enqueue_boletim_school_queue_new()
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION internal.enqueue_boletim_school_queue_old()
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION internal.enqueue_boletim_school_queue_new_old()
  FROM PUBLIC, anon, authenticated, service_role;

-- PostgreSQL only permits transition tables on a single event per trigger.
-- Three statement-level triggers preserve bulk deduplication without row
-- trigger overhead. UPDATE captures both old and new tenants.
DO $install$
DECLARE
  v_table text;
  v_schema text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY[
    'notas','matriculas','avaliacoes','turma_disciplinas',
    'curso_matriz','disciplinas_catalogo',
    'configuracoes_escola','modelos_avaliacao','matricula_curricular_opcoes'
  ]
  LOOP
    v_schema := CASE WHEN v_table='matricula_curricular_opcoes' THEN 'internal' ELSE 'public' END;
    EXECUTE format('DROP TRIGGER IF EXISTS trg_klasse_boletim_school_queue_i ON %I.%I', v_schema, v_table);
    EXECUTE format('DROP TRIGGER IF EXISTS trg_klasse_boletim_school_queue_u ON %I.%I', v_schema, v_table);
    EXECUTE format('DROP TRIGGER IF EXISTS trg_klasse_boletim_school_queue_d ON %I.%I', v_schema, v_table);

    EXECUTE format(
      'CREATE TRIGGER trg_klasse_boletim_school_queue_i
         AFTER INSERT ON %I.%I
         REFERENCING NEW TABLE AS new_rows
         FOR EACH STATEMENT
         EXECUTE FUNCTION internal.enqueue_boletim_school_queue_new()',
      v_schema, v_table);

    EXECUTE format(
      'CREATE TRIGGER trg_klasse_boletim_school_queue_u
         AFTER UPDATE ON %I.%I
         REFERENCING NEW TABLE AS new_rows OLD TABLE AS old_rows
         FOR EACH STATEMENT
         EXECUTE FUNCTION internal.enqueue_boletim_school_queue_new_old()',
      v_schema, v_table);

    EXECUTE format(
      'CREATE TRIGGER trg_klasse_boletim_school_queue_d
         AFTER DELETE ON %I.%I
         REFERENCING OLD TABLE AS old_rows
         FOR EACH STATEMENT
         EXECUTE FUNCTION internal.enqueue_boletim_school_queue_old()',
      v_schema, v_table);
  END LOOP;
END
$install$;

-- Include existing tenants before any future cutover; a new school is also
-- admitted by its first source-table change. No consumer reads the shadow yet.
INSERT INTO internal.boletim_refresh_school_queue(escola_id)
SELECT DISTINCT escola_id
FROM (
  SELECT escola_id FROM public.matriculas
  UNION ALL
  SELECT escola_id FROM internal.mv_boletim_por_matricula
) affected
WHERE escola_id IS NOT NULL
ORDER BY escola_id
ON CONFLICT (escola_id) DO NOTHING;

ALTER TABLE internal.boletim_refresh_school_queue ENABLE ROW LEVEL SECURITY;

COMMIT;
