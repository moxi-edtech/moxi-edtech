-- Structural + transactional queue gate, independent of deparser ordering.
BEGIN;
DO $$
DECLARE
  v_count integer;
  v_school uuid := internal.fixture_id(1,'school',0);
  v_other uuid := internal.fixture_id(2,'school',0);
  v_before bigint;
  v_other_before bigint;
  v_role text;
  v_fn text;
BEGIN
  WITH expected_source(schema_name,table_name) AS (
    VALUES ('public','notas'),('public','matriculas'),('public','avaliacoes'),
      ('public','turma_disciplinas'),('public','curso_matriz'),
      ('public','disciplinas_catalogo'),('public','configuracoes_escola'),
      ('public','modelos_avaliacao'),('internal','matricula_curricular_opcoes')
  ), expected_event(suffix,tgtype,old_table,new_table,fn) AS (
    VALUES ('i',4,NULL::name,'new_rows'::name,'internal.enqueue_boletim_school_queue_new()'),
      ('u',16,'old_rows'::name,'new_rows'::name,'internal.enqueue_boletim_school_queue_new_old()'),
      ('d',8,'old_rows'::name,NULL::name,'internal.enqueue_boletim_school_queue_old()')
  )
  SELECT count(*) INTO v_count
  FROM expected_source s CROSS JOIN expected_event e
  JOIN pg_trigger t ON t.tgname=('trg_klasse_boletim_school_queue_'||e.suffix)
  JOIN pg_class c ON c.oid=t.tgrelid
  JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname=s.schema_name AND c.relname=s.table_name
    AND t.tgtype=e.tgtype AND NOT t.tgisinternal AND t.tgenabled='O'
    AND t.tgoldtable IS NOT DISTINCT FROM e.old_table
    AND t.tgnewtable IS NOT DISTINCT FROM e.new_table
    AND t.tgfoid=to_regprocedure(e.fn);
  IF v_count <> 27 THEN RAISE EXCEPTION 'QUEUE_TRIGGER_CONTRACT_%',v_count; END IF;

  FOREACH v_role IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    IF has_table_privilege(v_role,'internal.boletim_refresh_school_queue','SELECT,INSERT,UPDATE,DELETE')
       OR has_table_privilege(v_role,'internal.boletim_por_matricula_school_cache','SELECT,INSERT,UPDATE,DELETE') THEN
      RAISE EXCEPTION 'PRIVATE_CACHE_TABLE_ACL_%',v_role;
    END IF;
    FOREACH v_fn IN ARRAY ARRAY[
      'internal.enqueue_boletim_school_queue_new()','internal.enqueue_boletim_school_queue_old()',
      'internal.enqueue_boletim_school_queue_new_old()','internal.boletim_school_source_sql()',
      'internal.refresh_boletim_school_cache(uuid)','internal.process_boletim_school_queue(integer)'
    ] LOOP
      IF has_function_privilege(v_role,v_fn,'EXECUTE') THEN
        RAISE EXCEPTION 'PRIVATE_CACHE_FUNCTION_ACL_%_%',v_role,v_fn; END IF;
    END LOOP;
  END LOOP;
  IF EXISTS(SELECT 1 FROM pg_class WHERE oid IN (
    'internal.boletim_refresh_school_queue'::regclass,'internal.boletim_por_matricula_school_cache'::regclass
  ) AND NOT relrowsecurity) THEN RAISE EXCEPTION 'PRIVATE_CACHE_RLS_MISSING'; END IF;

  IF (SELECT count(*) FROM internal.boletim_refresh_school_queue) <> 3 THEN
    RAISE EXCEPTION 'QUEUE_BOOTSTRAP_MISSING';
  END IF;
  SELECT generation INTO v_before FROM internal.boletim_refresh_school_queue WHERE escola_id=v_school;
  SELECT generation INTO v_other_before FROM internal.boletim_refresh_school_queue WHERE escola_id=v_other;
  UPDATE public.matriculas SET status=status WHERE escola_id=v_school;
  IF (SELECT generation FROM internal.boletim_refresh_school_queue WHERE escola_id=v_school)<>v_before+1
     OR (SELECT generation FROM internal.boletim_refresh_school_queue WHERE escola_id=v_other)<>v_other_before
  THEN RAISE EXCEPTION 'QUEUE_BULK_DEDUP_FAILED'; END IF;

  UPDATE public.notas SET escola_id=v_other
  WHERE id=(SELECT id FROM public.notas WHERE escola_id=v_school LIMIT 1);
  IF (SELECT generation FROM internal.boletim_refresh_school_queue WHERE escola_id=v_school)<>v_before+2
     OR (SELECT generation FROM internal.boletim_refresh_school_queue WHERE escola_id=v_other)<>v_other_before+1
  THEN RAISE EXCEPTION 'QUEUE_OLD_NEW_TENANTS_FAILED'; END IF;
  UPDATE internal.matricula_curricular_opcoes SET selected=true WHERE escola_id=v_school;
  IF (SELECT generation FROM internal.boletim_refresh_school_queue WHERE escola_id=v_school)<>v_before+3
  THEN RAISE EXCEPTION 'QUEUE_CURRICULAR_OPTIONS_MISSING'; END IF;

  -- Changes omitted by the current global UPDATE OF dirty triggers. Capture
  -- them in the shadow queue without altering those installed triggers.
  UPDATE public.turma_disciplinas SET avaliacao_modelo_snapshot=avaliacao_modelo_snapshot WHERE escola_id=v_school;
  UPDATE public.curso_matriz SET obrigatoria=obrigatoria,grupo_opcao_turma=grupo_opcao_turma WHERE escola_id=v_school;
  UPDATE public.matriculas SET session_id=session_id WHERE escola_id=v_school;
  UPDATE public.modelos_avaliacao SET tipo=tipo WHERE escola_id=v_school;
  IF (SELECT generation FROM internal.boletim_refresh_school_queue WHERE escola_id=v_school)<>v_before+7
  THEN RAISE EXCEPTION 'QUEUE_ADDITIONAL_DEPENDENT_FIELDS_MISSING'; END IF;
END $$;
ROLLBACK;

DO $$ BEGIN
  IF EXISTS(SELECT 1 FROM internal.boletim_refresh_school_queue WHERE generation<>1)
  THEN RAISE EXCEPTION 'QUEUE_ROLLBACK_FAILED'; END IF;
END $$;
