-- Avoid no-op refreshes of two small catalog MVs, without write-path triggers.
BEGIN;
CREATE OR REPLACE FUNCTION internal.refresh_school_catalog_if_changed(p_model text)
RETURNS text LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $fn$
DECLARE
  v_rel regclass;
  v_view_sql text;
  v_changed boolean;
BEGIN
  CASE p_model
    WHEN 'escola_info' THEN v_rel := 'internal.mv_escola_info'::regclass;
    WHEN 'escola_cursos_stats' THEN v_rel := 'internal.mv_escola_cursos_stats'::regclass;
    ELSE RAISE EXCEPTION 'Unsupported catalog read model';
  END CASE;
  IF NOT pg_catalog.pg_try_advisory_xact_lock(184103,pg_catalog.hashtext('school_catalog:' || p_model)) THEN
    RETURN 'busy';
  END IF;
  -- Read the canonical stored query, not a duplicated projection. The allowlist
  -- contains only internal MVs with simple deterministic source SELECTs.
  v_view_sql := pg_catalog.regexp_replace(pg_catalog.pg_get_viewdef(v_rel,true),';[[:space:]]*$','');
  EXECUTE pg_catalog.format(
    'WITH live AS MATERIALIZED (%s), cached AS MATERIALIZED (SELECT * FROM %s)
     SELECT EXISTS ((SELECT * FROM live EXCEPT ALL SELECT * FROM cached)
                    UNION ALL
                    (SELECT * FROM cached EXCEPT ALL SELECT * FROM live))',
    v_view_sql,v_rel)
    INTO v_changed;
  IF NOT v_changed THEN RETURN 'unchanged'; END IF;
  EXECUTE pg_catalog.format('REFRESH MATERIALIZED VIEW CONCURRENTLY %s',v_rel);
  RETURN 'refreshed';
END;
$fn$;
REVOKE ALL ON FUNCTION internal.refresh_school_catalog_if_changed(text) FROM PUBLIC, anon, authenticated, service_role;

-- No new jobs. Preserve IDs, owners, schedules and enabled state; abort on drift.
DO $cutover$
DECLARE
  v_target record;
  v_job record;
BEGIN
  FOR v_target IN SELECT * FROM (VALUES
    ('refresh_mv_escola_info','escola_info','REFRESH MATERIALIZED VIEW CONCURRENTLY internal.mv_escola_info'),
    ('refresh_mv_escola_cursos_stats','escola_cursos_stats','REFRESH MATERIALIZED VIEW CONCURRENTLY internal.mv_escola_cursos_stats')
  ) AS targets(jobname,model,old_command)
  LOOP
    SELECT jobid,command,username,active INTO STRICT v_job
      FROM cron.job WHERE jobname=v_target.jobname;
    IF NOT v_job.active OR v_job.username <> current_user THEN
      RAISE EXCEPTION 'Unexpected catalog cron state: %',v_target.jobname;
    END IF;
    IF pg_catalog.btrim(v_job.command) = v_target.old_command THEN
      PERFORM cron.alter_job(v_job.jobid,command := pg_catalog.format(
        'SELECT internal.refresh_school_catalog_if_changed(%L);',v_target.model));
    ELSIF pg_catalog.btrim(v_job.command) <> pg_catalog.format(
        'SELECT internal.refresh_school_catalog_if_changed(%L);',v_target.model) THEN
      RAISE EXCEPTION 'Unexpected catalog cron command: %',v_target.jobname;
    END IF;
  END LOOP;
END;
$cutover$;
COMMIT;
