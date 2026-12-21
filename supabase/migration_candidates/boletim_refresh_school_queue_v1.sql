-- Boletim refresh incremental V1: fila de escolas afectadas.
-- Candidato: não altera o cron nem os consumidores nesta fase.
-- A MV actual continua a ser a fonte canónica até a prova de paridade.
BEGIN;

CREATE TABLE IF NOT EXISTS internal.boletim_refresh_school_queue (
  escola_id uuid PRIMARY KEY,
  requested_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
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

CREATE OR REPLACE FUNCTION internal.enqueue_boletim_school_queue()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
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
  ON CONFLICT (escola_id) DO UPDATE
    SET requested_at = pg_catalog.clock_timestamp(),
        last_error = NULL,
        updated_at = pg_catalog.clock_timestamp();

  RETURN NULL;
END;
$fn$;

REVOKE ALL ON FUNCTION internal.enqueue_boletim_school_queue()
  FROM PUBLIC, anon, authenticated, service_role;

-- Statement-level triggers avoid one queue write per student/note.
-- Transition tables include both sides of UPDATE, so school moves enqueue
-- both the old and the new tenant.
DO $install$
DECLARE
  v_table text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY[
    'notas',
    'matriculas',
    'avaliacoes',
    'turma_disciplinas',
    'curso_matriz',
    'disciplinas_catalogo',
    'configuracoes_escola',
    'modelos_avaliacao'
  ]
  LOOP
    EXECUTE format(
      'DROP TRIGGER IF EXISTS trg_klasse_boletim_school_queue ON public.%I',
      v_table
    );

    EXECUTE format(
      'CREATE TRIGGER trg_klasse_boletim_school_queue
         AFTER INSERT OR UPDATE OR DELETE ON public.%I
         REFERENCING NEW TABLE AS new_rows OLD TABLE AS old_rows
         FOR EACH STATEMENT
         EXECUTE FUNCTION internal.enqueue_boletim_school_queue()',
      v_table
    );
  END LOOP;
END
$install$;

COMMIT;
