#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")/../../.." && pwd)"
pg="${PG17_BIN:-/usr/local/opt/postgresql@17/bin}"
tmp="$(mktemp -d /tmp/klasse-full-academic.XXXXXX)"
cleanup() { "$pg/pg_ctl" -D "$tmp/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf -- "$tmp"; }
trap cleanup EXIT
"$pg/initdb" -D "$tmp/data" -A trust --no-locale >/dev/null
"$pg/pg_ctl" -D "$tmp/data" -l "$tmp/log" -o "-k $tmp -p 55443 -c listen_addresses=''" start >/dev/null
sql=("$pg/psql" -X -qAt -v ON_ERROR_STOP=1 -h "$tmp" -p 55443 -d postgres)
"${sql[@]}" -f "$root/supabase/tests/provas_pedagogicas_isolated_setup.sql"
# Existing module history in an empty disposable cluster, never hosted replay.
for n in 20271204001000 20271204021000 20271204022000 20271204023000 20271204024000 20271204025000 20271204026000 20271204027000 20271204028000 20271204029000 20271204030000 20271205090400; do
 "${sql[@]}" -f "$root/supabase/migrations/${n}_provas_pedagogicas.sql"
done
"${sql[@]}" -f "$root/supabase/ops/tests/pedagogical_exam_authority_fixture.sql"
"${sql[@]}" -f "$root/supabase/ops/candidates/pedagogical_exam_authority.sql"
for n in isolated system_import figures assigned_access; do
 "${sql[@]}" -f "$root/supabase/tests/provas_pedagogicas_${n}_test.sql"
done
"${sql[@]}" -f "$root/supabase/ops/tests/pedagogical_exam_authority.sql"
"${sql[@]}" -f "$root/supabase/ops/tests/pedagogical_full_writers_fixture.sql"
candidate="$root/supabase/ops/candidates/pedagogical_exam_authoring_and_preferences.sql"
if "${sql[@]}" -c "SET test.boundary='false'" -f "$candidate" >"$tmp/boundary.log" 2>&1; then
 echo 'FAIL: unready private boundary accepted'; exit 1
fi
grep -q PEDAGOGICAL_PRIVATE_BOUNDARY_NOT_READY "$tmp/boundary.log"
"${sql[@]}" -f "$candidate"
if "${sql[@]}" -f "$candidate" >"$tmp/replay.log" 2>&1; then
 echo 'FAIL: writer replay accepted'; exit 1
fi
grep -q PEDAGOGICAL_FULL_WRITERS_BASELINE_CHANGED "$tmp/replay.log"
"${sql[@]}" -f "$root/supabase/ops/tests/pedagogical_closure_writers_fixture.sql"
"${sql[@]}" -f "$root/supabase/ops/candidates/pedagogical_closure_writers.sql"
# The profile release must reject the still-incomplete closure/document chain.
if "${sql[@]}" -f "$root/supabase/ops/candidates/pedagogical_full_academic_profile.sql" >"$tmp/profile.log" 2>&1; then
 echo 'FAIL: incomplete academic release accepted'; exit 1
fi
grep -q PEDAGOGICAL_FULL_PROFILE_BASELINE_CHANGED "$tmp/profile.log"
# Exercise the exact proposed resolver separately from its release preflight.
python3 - "$root" "$tmp/authority.sql" <<'PY'
from pathlib import Path
import sys
text = (Path(sys.argv[1]) / 'supabase/ops/candidates/pedagogical_full_academic_profile.sql').read_text()
Path(sys.argv[2]).write_text(text[text.index('CREATE OR REPLACE FUNCTION'):text.index("NOTIFY pgrst")])
PY
"${sql[@]}" -f "$tmp/authority.sql"
"${sql[@]}" -f "$root/supabase/ops/tests/pedagogical_full_writers_assertions.sql"
"${sql[@]}" -f "$root/supabase/ops/tests/pedagogical_closure_writers_assertions.sql"
echo 'PASS: canonical exam authoring/distribution/preferences, private projections, polo/year/tenant/session, CAS, audit, legacy contracts, and fail-closed release'
