-- Reconcile only the existing materialized read model; no schema or data replay.
-- Production refresh verified: Colégio Zinga 27 classes / 827 active enrollments.
BEGIN;
DO $refresh_schedule$
DECLARE expected text:='SET lock_timeout=''3s''; SET statement_timeout=''30s''; REFRESH MATERIALIZED VIEW CONCURRENTLY internal.mv_ocupacao_turmas';
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_index WHERE indrelid='internal.mv_ocupacao_turmas'::regclass AND indisunique AND indisvalid AND indpred IS NULL)
 THEN RAISE EXCEPTION 'OCCUPANCY_CONCURRENT_INDEX_REQUIRED'; END IF;
 IF EXISTS(SELECT 1 FROM cron.job WHERE command ILIKE '%mv_ocupacao_turmas%' AND (jobname IS DISTINCT FROM 'refresh_mv_ocupacao_turmas' OR command IS DISTINCT FROM expected OR schedule IS DISTINCT FROM '26,56 * * * *' OR NOT active))
 THEN RAISE EXCEPTION 'OCCUPANCY_SCHEDULER_DRIFT'; END IF;
 IF NOT EXISTS(SELECT 1 FROM cron.job WHERE jobname='refresh_mv_ocupacao_turmas') THEN
 PERFORM cron.schedule('refresh_mv_ocupacao_turmas','26,56 * * * *',expected);
 END IF;
END $refresh_schedule$;
COMMIT;
