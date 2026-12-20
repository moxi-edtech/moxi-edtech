#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")/../../.." && pwd)"
pg="${PG17_BIN:-/usr/local/opt/postgresql@17/bin}"
tmp="$(mktemp -d /tmp/klasse-pedagogical-fence.XXXXXX)"
trap '"$pg/pg_ctl" -D "$tmp/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$tmp"' EXIT
"$pg/initdb" -D "$tmp/data" -A trust --no-locale >/dev/null
"$pg/pg_ctl" -D "$tmp/data" -l "$tmp/log" -o "-k $tmp -p 55434 -c listen_addresses=''" start >/dev/null
sql=("$pg/psql" -X -v ON_ERROR_STOP=1 -h "$tmp" -p 55434 -d postgres)
for f in ops/tests/pedagogical_domain_fence_local_fixture.sql ops/tests/pedagogical_domain_fence_fixture.sql ops/candidates/pedagogical_domain_fence.sql ops/tests/pedagogical_domain_fence.sql; do
 "${sql[@]}" -f "$root/supabase/$f"
done
