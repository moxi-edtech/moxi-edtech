#!/usr/bin/env bash
# Run only against a disposable PostgreSQL database. Independent psql sessions.
set -euo pipefail
: "${PGDATABASE:?Use a disposable database}"
[[ "$PGDATABASE" == pricing_ssot_ci ]] || { echo "Refusing non-CI database"; exit 1; }
tmp=$(mktemp -d)
worker=""
cleanup(){ if [[ -n "$worker" ]]; then kill "$worker" 2>/dev/null || true; wait "$worker" 2>/dev/null || true; fi; rm -rf "$tmp"; }
trap cleanup EXIT
psql -X -v ON_ERROR_STOP=1 <<'SQL'
CREATE TABLE pricing_race (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 escola_id integer NOT NULL, ano_letivo integer NOT NULL,
 curso_id integer, classe_id integer, valor numeric NOT NULL,
 version integer NOT NULL DEFAULT 1,
 UNIQUE NULLS NOT DISTINCT(escola_id,ano_letivo,curso_id,classe_id)
);
SQL
# Wait for a real transactionid lock, not a guessed sleep or sequential rejection.
race(){
 local mode="$1" a_sql="$2" b_sql="$3"
 local a="pricing_ssot_a_$mode" b="pricing_ssot_b_$mode"
 PGAPPNAME="$a" psql -X -v ON_ERROR_STOP=1 >"$tmp/a" 2>&1 <<SQL &
BEGIN;
SET LOCAL statement_timeout='30s';
$a_sql
SELECT pg_sleep(12);
COMMIT;
SQL
 worker=$!
 for _ in {1..100}; do
  [[ "$(psql -XAtc "SELECT count(*) FROM pg_stat_activity WHERE application_name='$a' AND wait_event='PgSleep'")" == 1 ]] && break
  sleep .1
 done
 [[ "$(psql -XAtc "SELECT count(*) FROM pg_stat_activity WHERE application_name='$a' AND wait_event='PgSleep'")" == 1 ]]
 PGAPPNAME="$b" psql -X -v ON_ERROR_STOP=1 >"$tmp/b" 2>&1 <<SQL &
SET statement_timeout='30s';
$b_sql
SQL
 local second=$!
 local blocked=0
 for _ in {1..100}; do
  if [[ "$(psql -XAtc "SELECT count(*) FROM pg_stat_activity b JOIN pg_stat_activity a ON a.pid=ANY(pg_blocking_pids(b.pid)) WHERE b.application_name='$b' AND a.application_name='$a' AND b.wait_event_type='Lock'")" == 1 ]]; then blocked=1; break; fi
  sleep .1
 done
 [[ "$blocked" == 1 ]] || { echo "No overlapping lock observed: $mode"; cat "$tmp/a" "$tmp/b"; wait "$second" || true; return 1; }
 wait "$worker"; worker=""
 wait "$second" || { cat "$tmp/b"; return 1; }
 cat "$tmp/b"
 echo "PASS: observed independent competing sessions ($mode)"
}
race create "INSERT INTO pricing_race(escola_id,ano_letivo,valor) VALUES(1,2026,15000);" "DO \$\$ BEGIN INSERT INTO pricing_race(escola_id,ano_letivo,valor) VALUES(1,2026,3500); RAISE EXCEPTION 'DUPLICATE_ACCEPTED'; EXCEPTION WHEN unique_violation THEN RAISE NOTICE '23505'; END \$\$;"
[[ "$(psql -XAtc 'SELECT count(*)||chr(58)||min(valor) FROM pricing_race')" == "1:15000" ]]
race edit "UPDATE pricing_race SET valor=16000,version=2 WHERE escola_id=1 AND version=1;" "DO \$\$ DECLARE n int; BEGIN UPDATE pricing_race SET valor=3500,version=2 WHERE escola_id=1 AND version=1; GET DIAGNOSTICS n=ROW_COUNT; IF n<>0 THEN RAISE EXCEPTION 'STALE_WRITE_ACCEPTED'; END IF; END \$\$;"
[[ "$(psql -XAtc 'SELECT valor||chr(58)||version FROM pricing_race')" == "16000:2" ]]
echo 'PASS: uniqueness and optimistic version protection with genuine concurrent sessions'
