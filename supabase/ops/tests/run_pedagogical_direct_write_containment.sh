#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")/../../.." && pwd)"
pg="${PG17_BIN:-/usr/local/opt/postgresql@17/bin}"
tmp="$(mktemp -d /private/tmp/klasse-662-containment.XXXXXX)"
cleanup() {
  "$pg/pg_ctl" -D "$tmp/data" -m immediate stop >/dev/null 2>&1 || true
  case "$tmp" in /private/tmp/klasse-662-containment.*) rm -rf -- "$tmp" ;; esac
}
trap cleanup EXIT
"$pg/initdb" -D "$tmp/data" -A trust --no-locale >/dev/null
"$pg/pg_ctl" -D "$tmp/data" -l "$tmp/log" -o "-k $tmp -p 55439 -c listen_addresses=''" start >/dev/null
sql=("$pg/psql" -X -q -v ON_ERROR_STOP=1 -h "$tmp" -p 55439 -d postgres)
"${sql[@]}" -f "$root/supabase/ops/tests/pedagogical_domain_fence_local_fixture.sql"
"${sql[@]}" -f "$root/supabase/ops/tests/pedagogical_domain_fence_fixture.sql"
"${sql[@]}" -f "$root/supabase/ops/tests/pedagogical_direct_write_fixture.sql"
candidate="$root/supabase/ops/candidates/pedagogical_direct_write_containment.sql"
# Missing predecessor: entire delta must fail before changing a policy.
if "${sql[@]}" -f "$candidate" >"$tmp/missing.log" 2>&1; then
  echo 'FAIL: accepted missing predecessor' >&2; exit 1
fi
grep -q 'PEDAGOGICAL_DIRECT_WRITE_PREREQUISITES_MISSING' "$tmp/missing.log"
"${sql[@]}" -f "$root/supabase/ops/candidates/pedagogical_domain_fence.sql"
"${sql[@]}" -f "$candidate"
"${sql[@]}" -f "$root/supabase/ops/tests/pedagogical_direct_write_assertions.sql"
# Unknown existing policy must fail rather than silently replace it.
if "${sql[@]}" -f "$candidate" >"$tmp/replay.log" 2>&1; then
  echo 'FAIL: accepted duplicate installation' >&2; exit 1
fi
grep -q 'already exists' "$tmp/replay.log"
"${sql[@]}" -f "$root/supabase/ops/tests/pedagogical_direct_write_assertions.sql"
echo 'PASS: predecessor failure and duplicate installation fail atomically'
