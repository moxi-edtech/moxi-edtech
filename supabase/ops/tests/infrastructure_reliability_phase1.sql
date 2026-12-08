-- Run against isolated homologation after both migrations, in a rollback transaction.
BEGIN;
DO $test$
DECLARE
  v_school uuid;
  v_full jsonb;
  v_projected jsonb;
  v_model text;
  v_result text;
BEGIN
  SELECT id INTO v_school FROM public.escolas ORDER BY id LIMIT 1;
  IF v_school IS NOT NULL THEN
    v_full := public.get_secretaria_produtividade_hoje(v_school);
    v_projected := public.get_secretaria_produtividade_hoje(v_school,false);
    IF v_full IS DISTINCT FROM public.get_secretaria_produtividade_hoje(v_school,true)
      OR (v_full - 'admissoes_hoje' - 'atividades_recentes') IS DISTINCT FROM
         (v_projected - 'admissoes_hoje' - 'atividades_recentes')
      OR v_projected->'admissoes_hoje' IS DISTINCT FROM '0'::jsonb
      OR v_projected->'atividades_recentes' IS DISTINCT FROM '[]'::jsonb THEN
      RAISE EXCEPTION 'Productivity projection contract mismatch';
    END IF;
  ELSE
    RAISE EXCEPTION 'Homologation fixture school required';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc WHERE oid IN
    ('public.get_secretaria_produtividade_hoje(uuid)'::regprocedure,
     'public.get_secretaria_produtividade_hoje(uuid,boolean)'::regprocedure)
    AND prosecdef) THEN
    RAISE EXCEPTION 'Productivity must remain SECURITY INVOKER';
  END IF;
  FOREACH v_model IN ARRAY ARRAY['escola_info','escola_cursos_stats'] LOOP
    v_result := internal.refresh_school_catalog_if_changed(v_model);
    IF v_result NOT IN ('unchanged','refreshed') THEN
      RAISE EXCEPTION 'Catalog refresh not available: %',v_model;
    END IF;
    IF internal.refresh_school_catalog_if_changed(v_model) <> 'unchanged' THEN
      RAISE EXCEPTION 'Second catalog check did not skip: %',v_model;
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM unnest(ARRAY['anon','authenticated','service_role']) AS roles(role_name)
    WHERE has_function_privilege(role_name,'internal.refresh_school_catalog_if_changed(text)','EXECUTE')) THEN
    RAISE EXCEPTION 'Catalog worker privilege exposed';
  END IF;
  IF (SELECT count(*) FROM cron.job WHERE active AND
      ((jobname='refresh_mv_escola_info' AND schedule='3 * * * *' AND command='SELECT internal.refresh_school_catalog_if_changed(''escola_info'');')
      OR (jobname='refresh_mv_escola_cursos_stats' AND schedule='4 * * * *' AND command='SELECT internal.refresh_school_catalog_if_changed(''escola_cursos_stats'');'))) <> 2 THEN
    RAISE EXCEPTION 'Catalog cron drift';
  END IF;
END;
$test$;
ROLLBACK;
