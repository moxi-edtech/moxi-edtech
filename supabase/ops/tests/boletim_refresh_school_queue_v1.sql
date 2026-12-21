-- Structural gate for boletim_refresh_school_queue_v1.
-- Run after the candidate in a disposable PG17 database.
BEGIN;

DO $$
DECLARE
  v_count integer;
BEGIN
  IF to_regclass('internal.boletim_refresh_school_queue') IS NULL THEN
    RAISE EXCEPTION 'QUEUE_TABLE_MISSING';
  END IF;

  SELECT count(*) INTO v_count
  FROM pg_trigger t
  JOIN pg_class c ON c.oid=t.tgrelid
  JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='public'
    AND c.relname IN (
      'notas','matriculas','avaliacoes','turma_disciplinas',
      'curso_matriz','disciplinas_catalogo',
      'configuracoes_escola','modelos_avaliacao'
    )
    AND t.tgname='trg_klasse_boletim_school_queue'
    AND NOT t.tgisinternal;

  IF v_count <> 8 THEN
    RAISE EXCEPTION 'QUEUE_TRIGGER_COUNT_%', v_count;
  END IF;

  IF (SELECT count(*) FROM pg_trigger t
      JOIN pg_class c ON c.oid=t.tgrelid
      JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public'
        AND c.relname IN (
          'notas','matriculas','avaliacoes','turma_disciplinas',
          'curso_matriz','disciplinas_catalogo',
          'configuracoes_escola','modelos_avaliacao'
        )
        AND t.tgname='trg_klasse_boletim_school_queue'
        AND pg_get_triggerdef(t.oid) LIKE '%REFERENCING NEW TABLE AS new_rows OLD TABLE AS old_rows%')
     <> 8
  THEN
    RAISE EXCEPTION 'QUEUE_TRANSITION_TABLES_MISSING';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_proc p
    WHERE p.oid=to_regprocedure('internal.enqueue_boletim_school_queue()')
      AND p.prosrc LIKE '%FROM new_rows%'
      AND p.prosrc LIKE '%FROM old_rows%'
      AND p.prosrc LIKE '%ON CONFLICT (escola_id)%'
  ) THEN
    RAISE EXCEPTION 'QUEUE_FUNCTION_NOT_DEDUPLICATING';
  END IF;
END $$;

-- No production rows are changed by this gate.
ROLLBACK;
