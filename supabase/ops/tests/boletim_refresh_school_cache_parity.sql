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
  -- Snapshot/model kind and option context are also inputs, although the
  -- legacy dirty trigger UPDATE lists do not currently cover these columns.
  -- Update the option's enrollment session in the same transaction.
  UPDATE public.turma_disciplinas
  SET avaliacao_modelo_snapshot='{"tipo":"trimestral","estado":"configuracao_legada","modelo_legado":"SIMPLIFICADO","formula":{"tipo":"aritmetica_simples","mt_formula":["MAC","NPP","PT"]}}'
  WHERE id=internal.fixture_id(2,'td',101);
  UPDATE public.curso_matriz SET obrigatoria=false,grupo_opcao_turma='g7'
  WHERE id=internal.fixture_id(2,'matrix',7);
  UPDATE public.matriculas SET session_id=internal.fixture_id(2,'revised-session',1)
  WHERE id=internal.fixture_id(2,'m',1);
  UPDATE internal.matricula_curricular_opcoes SET session_id=internal.fixture_id(2,'revised-session',1)
  WHERE matricula_id=internal.fixture_id(2,'m',1);
  UPDATE public.modelos_avaliacao SET tipo='pap' WHERE id=internal.fixture_id(2,'model',1);
  IF (SELECT count(*) FROM internal.boletim_refresh_school_queue)<>1
     OR (SELECT generation FROM internal.boletim_refresh_school_queue WHERE escola_id=v_school) IS DISTINCT FROM 5::bigint
  THEN RAISE EXCEPTION 'PARITY_MORE_FIELDS_NOT_QUEUED'; END IF;
  REFRESH MATERIALIZED VIEW internal.mv_boletim_por_matricula;
  IF internal.process_boletim_school_queue(1)<>1 THEN RAISE EXCEPTION 'PARITY_MORE_FIELDS_REFRESH_FAILED'; END IF;
  SELECT count(*) INTO v_diff FROM (
    (SELECT * FROM internal.boletim_por_matricula_school_cache
     EXCEPT ALL SELECT * FROM internal.mv_boletim_por_matricula)
    UNION ALL
    (SELECT * FROM internal.mv_boletim_por_matricula
     EXCEPT ALL SELECT * FROM internal.boletim_por_matricula_school_cache)
  ) differences;
  IF v_diff<>0 THEN RAISE EXCEPTION 'BOLETIM_MORE_FIELDS_PARITY_FAILED_%',v_diff; END IF;
  RAISE NOTICE 'Snapshot, model kind and option context: exact parity across all schools';
  SELECT dirty_version,refreshed_version INTO STRICT v_dirty_after,v_refreshed_after
  FROM internal.boletim_refresh_state WHERE singleton;
  IF v_dirty_after IS DISTINCT FROM v_dirty_before OR v_refreshed_after IS DISTINCT FROM v_refreshed_before
  THEN RAISE EXCEPTION 'PARITY_GLOBAL_REFRESH_STATE_TOUCHED'; END IF;
  RAISE NOTICE 'After scoped change: exact parity across all schools, % rows', (SELECT count(*) FROM internal.mv_boletim_por_matricula);
END $$;
ROLLBACK;
