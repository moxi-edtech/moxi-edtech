#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")/../../.." && pwd)"
pg="${PG17_BIN:-/usr/local/opt/postgresql@17/bin}"
tmp="$(mktemp -d /private/tmp/klasse-665-activation.XXXXXX)"
cleanup() {
 "$pg/pg_ctl" -D "$tmp/data" -m immediate stop >/dev/null 2>&1 || true
 case "$tmp" in /private/tmp/klasse-665-activation.*) rm -rf -- "$tmp";; esac
}
trap cleanup EXIT
"$pg/initdb" -D "$tmp/data" -A trust --no-locale >/dev/null
"$pg/pg_ctl" -D "$tmp/data" -l "$tmp/log" -o "-k $tmp -p 55443 -c listen_addresses=''" start >/dev/null
sql=("$pg/psql" -X -qAt -v ON_ERROR_STOP=1 -h "$tmp" -p 55443 -d postgres)
"${sql[@]}" -f "$root/supabase/ops/tests/pedagogical_private_read_activation_fixture.sql"
python3 - "$root" <<'PY' | "${sql[@]}"
from pathlib import Path
import sys,re
s=Path(sys.argv[1]+'/supabase/ops/candidates/pedagogical_domain_fence.sql').read_text()
for name in ['is_pedagogical_principal','pedagogical_domain_restricted']:
 m=re.search(r'CREATE FUNCTION klasse_private\.'+name+r'\([\s\S]*?AS (\$\w+\$)[\s\S]*?\1;',s)
 assert m,name
 print(m[0])
 print('REVOKE ALL ON FUNCTION klasse_private.'+name+'('+('uuid' if name.endswith('restricted') else '')+') FROM PUBLIC,anon,authenticated,service_role;')
 print('GRANT EXECUTE ON FUNCTION klasse_private.'+name+'('+('uuid' if name.endswith('restricted') else '')+') TO authenticated;')
PY
"${sql[@]}" -f "$root/supabase/ops/candidates/pedagogical_private_read_contracts.sql"
candidate="$root/supabase/ops/candidates/pedagogical_private_read_activation.sql"
if "${sql[@]}" -f "$candidate" >"$tmp/missing.log" 2>&1; then echo 'FAIL activation accepted missing boundary' >&2; exit 1; fi
grep -q PEDAGOGICAL_READ_ACTIVATION_BASELINE_CHANGED "$tmp/missing.log"
"${sql[@]}" -f "$root/supabase/ops/candidates/pedagogical_raw_read_and_artifact_boundary.sql"
"${sql[@]}" -f "$candidate"
"${sql[@]}" -f "$root/supabase/ops/tests/pedagogical_private_read_activation_assertions.sql"
if "${sql[@]}" -f "$candidate" >"$tmp/replay.log" 2>&1; then echo 'FAIL activation accepted replay' >&2; exit 1; fi
grep -q PEDAGOGICAL_READ_ACTIVATION_BASELINE_CHANGED "$tmp/replay.log"
