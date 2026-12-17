#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")/../../.." && pwd)"
pg="${PG17_BIN:-/usr/local/opt/postgresql@17/bin}"
tmp="$(mktemp -d /tmp/klasse-calendar-settings.XXXXXX)"
cleanup() { "$pg/pg_ctl" -D "$tmp/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf -- "$tmp"; }
trap cleanup EXIT
"$pg/initdb" -D "$tmp/data" -A trust --no-locale --encoding=UTF8 >/dev/null
"$pg/pg_ctl" -D "$tmp/data" -l "$tmp/log" -o "-k $tmp -p 55447 -c listen_addresses=''" start >/dev/null
sql=("$pg/psql" -X -qAt -v ON_ERROR_STOP=1 -h "$tmp" -p 55447 -d postgres)
"${sql[@]}" -f "$root/supabase/ops/tests/central_academic_year_release_fixture.sql"
python3 - "$root" "$tmp/baseline.sql" <<'PY'
from pathlib import Path
import re,sys
root=Path(sys.argv[1])
text=(root/'supabase/migrations/20280128000300_school_setup_resolution_snapshot.sql').read_text()
match=re.findall(r'CREATE OR REPLACE FUNCTION public.upsert_bulk_periodos_letivos\(.*?\n\$function\$;',text,re.S)
assert len(match)==1
capability=(root/'supabase/ops/candidates/pedagogical_exam_authoring_and_preferences.sql').read_text()
start=capability.index('CREATE FUNCTION klasse_private.has_academic_capability(')
stop=capability.index('-- Boolean only.',start)
Path(sys.argv[2]).write_text(match[0]+'\n'+capability[start:stop])
PY
"${sql[@]}" -f "$root/supabase/ops/tests/pedagogical_calendar_settings_fixture.sql"
"${sql[@]}" -f "$tmp/baseline.sql"
"${sql[@]}" -f "$root/supabase/ops/candidates/pedagogical_academic_capability_contract.sql"
"${sql[@]}" -f "$root/supabase/ops/candidates/pedagogical_calendar_settings_authority.sql"
"${sql[@]}" -f "$root/supabase/ops/tests/pedagogical_calendar_settings_assertions.sql"
python3 "$root/supabase/ops/tests/pedagogical_calendar_settings_revocation.py" "${sql[@]}"
if "${sql[@]}" -f "$root/supabase/ops/candidates/pedagogical_calendar_settings_authority.sql" >"$tmp/replay.log" 2>&1; then
 echo 'FAIL calendar candidate accepted replay'; exit 1
fi
grep -q PEDAGOGICAL_CALENDAR_SETTINGS_BASELINE_CHANGED "$tmp/replay.log"
