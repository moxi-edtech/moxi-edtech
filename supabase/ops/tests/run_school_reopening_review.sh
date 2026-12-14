#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")/../../.." && pwd)"
pg="${PG17_BIN:-/usr/local/opt/postgresql@17/bin}"
tmp="$(mktemp -d /tmp/klasse-reopening-review.XXXXXX)"
cleanup(){ "$pg/pg_ctl" -D "$tmp/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf -- "$tmp"; }
trap cleanup EXIT
"$pg/initdb" -D "$tmp/data" -A trust --no-locale >/dev/null
"$pg/pg_ctl" -D "$tmp/data" -l "$tmp/log" -o "-k $tmp -p 55485 -c listen_addresses=''" start >/dev/null
sql=("$pg/psql" -X -qAt -v ON_ERROR_STOP=1 -h "$tmp" -p 55485 -d postgres)
"${sql[@]}" -f "$root/supabase/ops/tests/school_daily_execution_fixture.sql"
"${sql[@]}" -f "$root/supabase/ops/tests/school_grade_progress_fixture.sql"
"${sql[@]}" -f "$root/supabase/ops/tests/school_reopening_review_fixture.sql"
candidate="$root/supabase/ops/candidates/school_reopening_review_read.sql"
"${sql[@]}" -f "$candidate"
"${sql[@]}" -f "$root/supabase/ops/tests/school_reopening_review_assertions.sql" >"$tmp/assertions.log"
if "${sql[@]}" -f "$candidate" >"$tmp/replay.log" 2>&1; then echo 'unexpected replay'; exit 1; fi
grep -q SCHOOL_REOPENING_REVIEW_BASELINE_CHANGED "$tmp/replay.log"
echo 'PASS: reopening evidence, exact scope, bounded roster, revision, privacy, expiry and segregation'
