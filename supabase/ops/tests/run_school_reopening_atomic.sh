#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")/../../.." && pwd)"
pg="${PG17_BIN:-/usr/local/opt/postgresql@17/bin}"
tmp="$(mktemp -d /tmp/klasse-reopening-atomic.XXXXXX)"
cleanup(){ "$pg/pg_ctl" -D "$tmp/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf -- "$tmp"; }
trap cleanup EXIT
"$pg/initdb" -D "$tmp/data" -A trust --no-locale >/dev/null
"$pg/pg_ctl" -D "$tmp/data" -l "$tmp/log" -o "-k $tmp -p 55486 -c listen_addresses=''" start >/dev/null
sql=("$pg/psql" -X -qAt -v ON_ERROR_STOP=1 -h "$tmp" -p 55486 -d postgres)
"${sql[@]}" -f "$root/supabase/ops/tests/school_daily_execution_fixture.sql"
"${sql[@]}" -f "$root/supabase/ops/tests/school_grade_progress_fixture.sql"
"${sql[@]}" -f "$root/supabase/ops/tests/school_reopening_review_fixture.sql"
candidate="$root/supabase/ops/candidates/school_reopening_review_read.sql"
"${sql[@]}" -f "$candidate"
"${sql[@]}" -f "$root/supabase/ops/tests/school_reopening_atomic_fixture.sql"
"${sql[@]}" -f "$root/supabase/ops/candidates/school_reopening_review_atomic.sql"
# Competing writer holds a school-shared lock. Approval must fail promptly.
"${sql[@]}" -c "BEGIN; UPDATE public.notas SET valor=19 WHERE id=fid(60001); SELECT pg_sleep(4); COMMIT" >"$tmp/writer.log" &
writer=$!
for i in $(seq 1 50); do
  if [ "$("${sql[@]}" -c "select count(*) from pg_locks where locktype='advisory' and mode='ShareLock' and granted")" -gt 0 ]; then break; fi
  sleep .05
done
"${sql[@]}" <<'EOF'
SET ROLE authenticated;
SET test.uid='10000000-0000-4000-8000-000000000009'; SET test.school='10000000-0000-4000-8000-000000000001';
SET test.role='admin'; SET test.live='yes'; SET test.polo='yes'; SET test.cap='yes';
SELECT public.reject($$SELECT public.approve_reviewed_reopening_v1(fid(1),fid(81),public.school_reopening_review_v1(fid(1),fid(81),0)->>'revision','Motivo válido',24)$$,'40001');
EOF
wait "$writer"
"${sql[@]}" -f "$root/supabase/ops/tests/school_reopening_atomic_assertions.sql"
echo 'PASS: atomic review, direct write denied, concurrent writer conflicts, stale review denied, valid approval'
