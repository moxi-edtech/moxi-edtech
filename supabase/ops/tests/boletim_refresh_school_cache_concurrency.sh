#!/usr/bin/env bash
set -euo pipefail
# Disposable CI only. Hold a test-only advisory lock *after* the cache insert,
# then prove a grade writer can commit an invalidation while refresh is blocked.
PSQL=(psql -X -v ON_ERROR_STOP=1)
"${PSQL[@]}" <<'SQL'
DELETE FROM internal.boletim_refresh_school_queue
WHERE escola_id<>internal.fixture_id(1,'school',0);
CREATE FUNCTION internal.fixture_hold_cache_insert() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(8332026::bigint);
  RETURN NULL;
END $$;
CREATE TRIGGER fixture_hold_cache_insert AFTER INSERT ON internal.boletim_por_matricula_school_cache
FOR EACH STATEMENT EXECUTE FUNCTION internal.fixture_hold_cache_insert();
SQL
PGAPPNAME=boletim-fixture-lock "${PSQL[@]}" -c 'SELECT pg_advisory_lock(8332026::bigint); SELECT pg_sleep(30)' &
locker=$!
worker=
trap 'kill "$locker" ${worker:-} 2>/dev/null || true' EXIT
for ((i=0;i<150;i++)); do
  if [[ "$("${PSQL[@]}" -Atc "SELECT count(*) FROM pg_locks WHERE locktype='advisory' AND objid=8332026 AND granted")" == "1" ]]; then break; fi
  sleep 0.1
done
[[ "$("${PSQL[@]}" -Atc "SELECT count(*) FROM pg_locks WHERE locktype='advisory' AND objid=8332026 AND granted")" == "1" ]]
PGAPPNAME=boletim-fixture-worker "${PSQL[@]}" -c 'SELECT internal.process_boletim_school_queue(1)' &
worker=$!
for ((i=0;i<200;i++)); do
  if [[ "$("${PSQL[@]}" -Atc "SELECT count(*) FROM pg_locks WHERE locktype='advisory' AND objid=8332026 AND NOT granted")" == "1" ]]; then break; fi
  sleep 0.1
done
[[ "$("${PSQL[@]}" -Atc "SELECT count(*) FROM pg_locks WHERE locktype='advisory' AND objid=8332026 AND NOT granted")" == "1" ]]
"${PSQL[@]}" <<'SQL'
SET lock_timeout='1s';
UPDATE public.notas SET valor=CASE WHEN valor=20 THEN 0 ELSE valor+1 END
WHERE id=(SELECT id FROM public.notas WHERE escola_id=internal.fixture_id(1,'school',0) AND NOT is_isento LIMIT 1);
SQL
wait "$locker"
wait "$worker"
"${PSQL[@]}" <<'SQL'
DROP TRIGGER fixture_hold_cache_insert ON internal.boletim_por_matricula_school_cache;
DROP FUNCTION internal.fixture_hold_cache_insert();
DO $$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM internal.boletim_refresh_school_queue WHERE escola_id=internal.fixture_id(1,'school',0) AND generation>=2) THEN
   RAISE EXCEPTION 'CONCURRENT_GENERATION_LOST';
 END IF;
 IF internal.process_boletim_school_queue(1)<>1 THEN RAISE EXCEPTION 'CONCURRENT_RETRY_FAILED'; END IF;
 IF EXISTS (SELECT 1 FROM internal.boletim_refresh_school_queue) THEN RAISE EXCEPTION 'CONCURRENT_ACK_FAILED'; END IF;
END $$;
REFRESH MATERIALIZED VIEW internal.mv_boletim_por_matricula;
DO $$
DECLARE s uuid := internal.fixture_id(1,'school',0);
BEGIN
 IF EXISTS (
   (SELECT * FROM internal.boletim_por_matricula_school_cache WHERE escola_id=s
    EXCEPT ALL SELECT * FROM internal.mv_boletim_por_matricula WHERE escola_id=s)
   UNION ALL
   (SELECT * FROM internal.mv_boletim_por_matricula WHERE escola_id=s
    EXCEPT ALL SELECT * FROM internal.boletim_por_matricula_school_cache WHERE escola_id=s)
 ) THEN RAISE EXCEPTION 'CONCURRENT_PARITY_FAILED'; END IF;
END $$;

-- Crash/failure must leave previous complete cache intact and generation queued.
BEGIN;
CREATE TEMP TABLE cache_before AS SELECT * FROM internal.boletim_por_matricula_school_cache;
CREATE FUNCTION internal.fixture_fail_cache_insert() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'fixture forced failed insert'; END $$;
CREATE TRIGGER fixture_fail_cache_insert AFTER INSERT ON internal.boletim_por_matricula_school_cache
FOR EACH STATEMENT EXECUTE FUNCTION internal.fixture_fail_cache_insert();
UPDATE public.notas SET valor=CASE WHEN valor=20 THEN 0 ELSE valor+1 END
WHERE id=(SELECT id FROM public.notas WHERE escola_id=internal.fixture_id(1,'school',0) AND NOT is_isento LIMIT 1);
DO $$ BEGIN
 IF internal.process_boletim_school_queue(1)<>0 THEN RAISE EXCEPTION 'FAILED_REFRESH_FALSE_ACK'; END IF;
 IF NOT EXISTS(SELECT 1 FROM internal.boletim_refresh_school_queue WHERE escola_id=internal.fixture_id(1,'school',0) AND attempts=1 AND last_error='P0001')
 THEN RAISE EXCEPTION 'FAILED_REFRESH_NOT_RETAINED'; END IF;
 IF EXISTS(
   (SELECT * FROM cache_before EXCEPT ALL SELECT * FROM internal.boletim_por_matricula_school_cache)
   UNION ALL
   (SELECT * FROM internal.boletim_por_matricula_school_cache EXCEPT ALL SELECT * FROM cache_before)
 ) THEN RAISE EXCEPTION 'FAILED_REFRESH_LOST_CACHE'; END IF;
END $$;
ROLLBACK;
SQL
