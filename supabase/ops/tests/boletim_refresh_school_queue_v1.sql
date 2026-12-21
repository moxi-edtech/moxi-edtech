-- Structural gate for boletim_refresh_school_queue_v1.
-- Run after the candidate in a disposable PG17 database.
BEGIN;

DO $$
DECLARE
  v_count integer;
  v_transition_count integer;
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
    AND t.tgname IN (
      'trg_klasse_boletim_school_queue_i',
      'trg_klasse_boletim_school_queue_u',
      'trg_klasse_boletim_school_queue_d'
    )
    AND NOT t.tgisinternal;

  IF v_count <> 24 THEN
    RAISE EXCEPTION 'QUEUE_TRIGGER_COUNT_%', v_count;
  END IF;

  SELECT count(*) INTO v_transition_count
  FROM pg_trigger t
  JOIN pg_class c ON c.oid=t.tgrelid
  JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='public'
    AND c.relname IN (
      'notas','matriculas','avaliacoes','turma_disciplinas',
      'curso_matriz','disciplinas_catalogo',
      'configuracoes_escola','modelos_avaliacao'
    )
    AND (
      (t.tgname LIKE '%_i' AND pg_get_triggerdef(t.oid) LIKE '%REFERENCING NEW TABLE AS new_rows%')
      OR (t.tgname LIKE '%_u' AND pg_get_triggerdef(t.oid) LIKE '%REFERENCING NEW TABLE AS new_rows OLD TABLE AS old_rows%')
      OR (t.tgname LIKE '%_d' AND pg_get_triggerdef(t.oid) LIKE '%REFERENCING OLD TABLE AS old_rows%')
    );

  IF v_transition_count <> 24 THEN
    RAISE EXCEPTION 'QUEUE_TRANSITION_TABLES_MISSING';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_proc
    WHERE oid=to_regprocedure('internal.enqueue_boletim_school_queue_new()')
      AND prosrc LIKE '%FROM new_rows%'
      AND prosrc LIKE '%ON CONFLICT (escola_id)%'
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_proc
    WHERE oid=to_regprocedure('internal.enqueue_boletim_school_queue_old()')
      AND prosrc LIKE '%FROM old_rows%'
      AND prosrc LIKE '%ON CONFLICT (escola_id)%'
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_proc
    WHERE oid=to_regprocedure('internal.enqueue_boletim_school_queue_new_old()')
      AND prosrc LIKE '%FROM new_rows%'
      AND prosrc LIKE '%FROM old_rows%'
      AND prosrc LIKE '%ON CONFLICT (escola_id)%'
  ) THEN
    RAISE EXCEPTION 'QUEUE_FUNCTION_NOT_DEDUPLICATING';
  END IF;
END $$;

-- Runtime and parity fixtures run in a disposable database, not here.
ROLLBACK;
