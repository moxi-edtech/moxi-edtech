#!/usr/bin/env bash
# Private UNIX socket, fresh PostgreSQL 17. Never connect to hosted Supabase.
set -euo pipefail
root="$(cd "$(dirname "$0")/../../.." && pwd)"
pg="${PG17_BIN:-/usr/local/opt/postgresql@17/bin}"
# Exact installer baseline has owner postgres; use this bootstrap role even on macOS.
export PGUSER=postgres
tmp="$(mktemp -d /tmp/klasse-class-plan.XXXXXX)"
trap '"$pg/pg_ctl" -D "$tmp/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf -- "$tmp"' EXIT
"$pg/initdb" -D "$tmp/data" -U postgres -A trust --no-locale --encoding=UTF8 >/dev/null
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
p=(r/'supabase/migrations/20271029140000_global_academic_class_metadata_contract.sql').read_text()
(tmp/'class_identity.sql').write_text(p[p.index('CREATE OR REPLACE FUNCTION public.klasse_class_number_from_name_v1'):p.index('-- Preflight:')]+p[p.index('CREATE OR REPLACE FUNCTION public.klasse_guard_class_identity_v1'):p.index('CREATE OR REPLACE FUNCTION public.klasse_guard_turma_class_binding_v1')])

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

# Exact approved c667 candidate; only on this disposable cluster.
"${sql[@]}" -f "$root/supabase/ops/tests/pedagogical_class_definition_fixture.sql" -f "$tmp/class_identity.sql"
"${sql[@]}" -f "$root/supabase/ops/candidates/pedagogical_class_definition_writer.sql"
"${sql[@]}" -f "$root/supabase/ops/tests/pedagogical_class_definition_assertions.sql"

PGHOST="$tmp" PGPORT=55449 PGDATABASE=postgres PATH="$pg:$PATH" python3 "$root/supabase/ops/tests/pedagogical_class_definition_concurrency.py"
"${sql[@]}" -c "DO \$\$ BEGIN IF (SELECT turno FROM public.classes WHERE id='40000000-0000-4000-8000-000000000003') IS DISTINCT FROM 'T' OR (SELECT count(*) FROM public.audit_logs WHERE action='CLASS_DEFINITION_UPDATED')<>2 THEN RAISE EXCEPTION 'class definition CAS/audit mismatch'; END IF; END \$\$;"

# Approved 0667 SQL, exact baseline, private disposable cluster only.
# Session and audit sink fixtures are synthetic; this is not hosted/JWT evidence.
"${sql[@]}" -f "$root/supabase/ops/tests/pedagogical_course_install_baseline.sql"
"${sql[@]}" -f "$root/supabase/ops/tests/pedagogical_course_install_fixture.sql"
"${sql[@]}" -f "$root/supabase/ops/candidates/pedagogical_course_install_atomic.sql"
"${sql[@]}" -f "$root/supabase/ops/tests/pedagogical_course_install_assertions.sql"

"${sql[@]}" -c "INSERT INTO auth.sessions VALUES ('11000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001')"
PGHOST="$tmp" PGPORT=55449 PGDATABASE=postgres PATH="$pg:$PATH" python3 "$root/supabase/ops/tests/pedagogical_course_install_concurrency.py"
"${sql[@]}" -c "DO \$\$ BEGIN IF (SELECT count(*) FROM public.cursos WHERE curriculum_key='test_offering_race')<>1 OR (SELECT count(*) FROM public.school_education_offerings o JOIN public.cursos c ON c.id=o.course_id WHERE c.curriculum_key='test_offering_race')<>1 OR (SELECT count(*) FROM public.audit_logs WHERE action='PEDAGOGICAL_COURSE_INSTALLED')<>2 THEN RAISE EXCEPTION 'installer race completeness/audit mismatch'; END IF; END \$\$;"

# Approved 7067 candidate, forward-only after 0667, in this private cluster.
# No hosted changes. Verify exact baseline, denial, atomic installation and
# revocation while waiting for the canonical lock.
"${sql[@]}" -f "$root/supabase/ops/tests/pedagogical_course_install_polo_fixture.sql"
"${sql[@]}" -f "$root/supabase/ops/candidates/pedagogical_course_install_polo_scope.sql"
"${sql[@]}" -f "$root/supabase/ops/tests/pedagogical_course_install_polo_assertions.sql"
PGHOST="$tmp" PGPORT=55449 PGDATABASE=postgres PATH="$pg:$PATH" python3 "$root/supabase/ops/tests/pedagogical_course_install_polo_revocation.py"
