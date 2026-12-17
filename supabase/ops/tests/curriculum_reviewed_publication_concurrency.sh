#!/usr/bin/env bash
set -euo pipefail
: "${PGURL:?Use a disposable PostgreSQL 17 database}"
cd "$(git rev-parse --show-toplevel)"
tmp="$(mktemp -d)"
holder=""
cleanup() {
  if [[ -n "$holder" ]]; then kill "$holder" 2>/dev/null || true; wait "$holder" 2>/dev/null || true; fi
  rm -rf "$tmp"
}
trap cleanup EXIT
export REVIEW_TEST_DIR="$tmp"
# Isolated contract fixture: only authority and read-only projection are stubbed.
# The reviewed publication function is extracted verbatim from the candidate.
psql "$PGURL" -X -v ON_ERROR_STOP=1 <<'SQL'
CREATE ROLE authenticated NOLOGIN;
CREATE SCHEMA internal;
CREATE FUNCTION public.current_tenant_escola_id() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT '10000000-0000-0000-0000-000000000001'::uuid $$;
CREATE FUNCTION public.safe_auth_uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT '10000000-0000-0000-0000-000000000002'::uuid $$;
CREATE FUNCTION public.klasse_auth_session_live() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT true $$;
CREATE FUNCTION public.curriculo_self_service_allowed_v1(uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT true $$;
CREATE FUNCTION internal.curriculum_assessment_impact_v1(uuid,uuid,uuid,integer,uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT jsonb_build_object('digest',repeat('a',32),'items','[]'::jsonb) $$;
SQL
awk '/^CREATE OR REPLACE FUNCTION public.curriculo_publish_reviewed_v1\(/ {copy=1} copy {print} copy && /^END \$function\$;/ {found=1;exit} END {if(!found)exit 1}' supabase/migration_candidates/curriculum_assessment_impact_v1.sql > "$tmp/writer.sql"
psql "$PGURL" -X -v ON_ERROR_STOP=1 -f "$tmp/writer.sql"
# Use the exact production lock keys; hold A open until B has finished.
for lock in course teacher; do
  rm -f "$tmp/ready" "$tmp/release" "$tmp/a.pid"
  if [[ "$lock" == course ]]; then
    key='10000000-0000-0000-0000-000000000001:10000000-0000-0000-0000-000000000003:10000000-0000-0000-0000-000000000004'
  else
    key='klasse:teacher-assign:10000000-0000-0000-0000-000000000001'
  fi
  psql "$PGURL" -X -v ON_ERROR_STOP=1 -v lock_key="$key" > "$tmp/a.log" 2>&1 <<'SQL' &
BEGIN;
SELECT pg_advisory_xact_lock(hashtextextended(:'lock_key',0));
\pset tuples_only on
\pset format unaligned
\o | cat > "$REVIEW_TEST_DIR/a.pid"
SELECT pg_backend_pid();
\o
\! touch "$REVIEW_TEST_DIR/ready"
\! timeout 20 bash -c 'until test -f "$REVIEW_TEST_DIR/release"; do sleep 0.1; done'
ROLLBACK;
SQL
  holder=$!
  for _ in $(seq 1 100); do
    [[ -f "$tmp/ready" ]] && break
    kill -0 "$holder" 2>/dev/null || { cat "$tmp/a.log"; exit 1; }
    sleep 0.1
  done
  [[ -f "$tmp/ready" ]] || { cat "$tmp/a.log"; exit 1; }
  a_pid="$(tr -d '[:space:]' < "$tmp/a.pid")"
  [[ "$a_pid" =~ ^[0-9]+$ ]]
  # Confirm A actually owns a granted advisory lock during B's transaction.
  psql "$PGURL" -X -v ON_ERROR_STOP=1 -v a_pid="$a_pid" <<'SQL'
BEGIN;
SET LOCAL statement_timeout='5s';
SELECT set_config('review_test.holder',:'a_pid',true);
DO $test$
DECLARE holder integer:=current_setting('review_test.holder')::int;
BEGIN
 IF holder=pg_backend_pid() OR NOT EXISTS(SELECT 1 FROM pg_locks WHERE pid=holder AND locktype='advisory' AND granted)
 THEN RAISE EXCEPTION 'SESSIONS_NOT_OVERLAPPING'; END IF;
END $test$;
SET LOCAL ROLE authenticated;
DO $test$
BEGIN
 BEGIN
  PERFORM public.curriculo_publish_reviewed_v1('10000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000003','10000000-0000-0000-0000-000000000004',1,NULL,repeat('b',32));
  RAISE EXCEPTION 'CONCURRENT_PUBLICATION_ACCEPTED';
 EXCEPTION WHEN serialization_failure THEN
  IF SQLERRM<>'ACADEMIC_CONTEXT_RETRY' THEN RAISE; END IF;
 END;
END $test$;
RESET ROLE;
DO $test$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_locks WHERE pid=current_setting('review_test.holder')::int AND locktype='advisory' AND granted)
 THEN RAISE EXCEPTION 'HOLDER_RELEASED_EARLY'; END IF;
END $test$;
SELECT pg_backend_pid() AS contender_pid, current_setting('review_test.holder') AS holder_pid, 'ACADEMIC_CONTEXT_RETRY' AS result;
ROLLBACK;
SQL
  touch "$tmp/release"
  wait "$holder"
  holder=""
  echo "Verified simultaneous $lock lock contention"
done
# Once locks are released, the same request reaches the actual stale-digest guard.
psql "$PGURL" -X -v ON_ERROR_STOP=1 <<'SQL'
SET ROLE authenticated;
DO $test$
BEGIN
 BEGIN
  PERFORM public.curriculo_publish_reviewed_v1('10000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000003','10000000-0000-0000-0000-000000000004',1,NULL,repeat('b',32));
  RAISE EXCEPTION 'STALE_REVIEW_ACCEPTED';
 EXCEPTION WHEN serialization_failure THEN
  IF SQLERRM<>'CURRICULUM_IMPACT_STALE' THEN RAISE; END IF;
 END;
END $test$;
SQL
