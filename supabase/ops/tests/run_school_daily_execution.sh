#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")/../../.." && pwd)"
pg="${PG17_BIN:-/usr/local/opt/postgresql@17/bin}"
tmp="$(mktemp -d /tmp/klasse-daily-execution.XXXXXX)"
cleanup(){ "$pg/pg_ctl" -D "$tmp/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf -- "$tmp"; }
trap cleanup EXIT
"$pg/initdb" -D "$tmp/data" -A trust --no-locale >/dev/null
"$pg/pg_ctl" -D "$tmp/data" -l "$tmp/log" -o "-k $tmp -p 55483 -c listen_addresses=''" start >/dev/null
sql=("$pg/psql" -X -qAt -v ON_ERROR_STOP=1 -h "$tmp" -p 55483 -d postgres)
"${sql[@]}" -f "$root/supabase/ops/tests/school_daily_execution_fixture.sql"
candidate="$root/supabase/ops/candidates/school_daily_execution_read.sql"
"${sql[@]}" -f "$candidate"
"${sql[@]}" -f "$root/supabase/ops/tests/school_daily_execution_assertions.sql" >"$tmp/assertions.log"
if "${sql[@]}" -f "$candidate" >"$tmp/replay.log" 2>&1; then echo 'unexpected replay'; exit 1; fi
grep -q DAILY_EXECUTION_BASELINE_CHANGED "$tmp/replay.log"
echo 'PASS: published schedule, 203 actual rows, 1201 attendance rows, no false slot matching, summary parity, exact eligible missing/complete roster, raw privacy fence, school/polo/capability isolation'
