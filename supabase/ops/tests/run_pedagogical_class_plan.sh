#!/usr/bin/env bash
# Private UNIX socket, fresh PostgreSQL 17. Never connect to hosted Supabase.
set -euo pipefail
root="$(cd "$(dirname "$0")/../../.." && pwd)"
pg="${PG17_BIN:-/usr/local/opt/postgresql@17/bin}"
tmp="$(mktemp -d /tmp/klasse-class-plan.XXXXXX)"
trap '"$pg/pg_ctl" -D "$tmp/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf -- "$tmp"' EXIT
"$pg/initdb" -D "$tmp/data" -A trust --no-locale >/dev/null
"$pg/pg_ctl" -D "$tmp/data" -l "$tmp/log" -o "-k $tmp -p 55449 -c listen_addresses=''" start >/dev/null
sql=("$pg/psql" -X -qAt -v ON_ERROR_STOP=1 -h "$tmp" -p 55449 -d postgres)
python3 - "$root" "$tmp" <<'PYINNER'
from pathlib import Path
import sys
r,tmp=map(Path,sys.argv[1:])
c=r/'supabase/ops/candidates'
p=(c/'pedagogical_full_academic_profile.sql').read_text()
(tmp/'authority.sql').write_text(p[p.index('CREATE OR REPLACE FUNCTION'):p.index("NOTIFY pgrst")])
p=(r/'supabase/migrations/20271022142000_cc003_canonical_polo_rls.sql').read_text()
(tmp/'polo.sql').write_text(p[p.index('CREATE OR REPLACE FUNCTION cc_security.is_school_admin'):p.index('-- A student is visible')])
p=(c/'operational_governance_class_integration.sql').read_text()
(tmp/'baseline.sql').write_text(p[p.index('ALTER TABLE public.school_next_year_class_plans'):p.index('CREATE FUNCTION public.klasse_materialize_next_year_class_plan_v1')])
PYINNER
"${sql[@]}" -f "$root/supabase/ops/tests/pedagogical_class_plan_fixture.sql"
"${sql[@]}" -f "$tmp/authority.sql" -f "$tmp/polo.sql"
"${sql[@]}" -f "$root/supabase/ops/tests/pedagogical_structure_catalogue_fixture.sql"
"${sql[@]}" -f "$root/supabase/ops/candidates/pedagogical_structure_catalogue.sql"
"${sql[@]}" -f "$root/supabase/ops/tests/pedagogical_structure_catalogue_assertions.sql"

"${sql[@]}" -f "$root/supabase/ops/candidates/operational_next_year_class_plan.sql" -f "$tmp/baseline.sql"
candidate="$root/supabase/ops/candidates/pedagogical_class_plan_authority.sql"
"${sql[@]}" -f "$candidate"
if "${sql[@]}" -f "$candidate" >"$tmp/replay.log" 2>&1; then
 echo 'FAIL: candidate replay accepted'; exit 1
fi
grep -q PEDAGOGICAL_CLASS_PLAN_BASELINE_CHANGED "$tmp/replay.log"
"${sql[@]}" -f "$root/supabase/ops/tests/pedagogical_class_plan_assertions.sql"
PGHOST="$tmp" PGPORT=55449 PGDATABASE=postgres PATH="$pg:$PATH" python3 "$root/supabase/ops/tests/pedagogical_class_plan_concurrency.py"
"${sql[@]}" -f "$root/supabase/ops/tests/pedagogical_class_plan_final_assertions.sql"
