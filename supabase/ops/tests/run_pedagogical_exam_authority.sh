#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")/../../.." && pwd)"
pg="${PG17_BIN:-/usr/local/opt/postgresql@17/bin}"
tmp="$(mktemp -d /tmp/klasse-pedagogical-exam.XXXXXX)"
trap '"$pg/pg_ctl" -D "$tmp/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$tmp"' EXIT
"$pg/initdb" -D "$tmp/data" -A trust --no-locale >/dev/null
"$pg/pg_ctl" -D "$tmp/data" -l "$tmp/log" -o "-k $tmp -p 55433 -c listen_addresses=''" start >/dev/null
sql=("$pg/psql" -X -v ON_ERROR_STOP=1 -h "$tmp" -p 55433 -d postgres)
"${sql[@]}" -f "$root/supabase/tests/provas_pedagogicas_isolated_setup.sql"
# Explicit module baseline only, in an empty disposable PG17, not hosted replay.
for n in 20271204001000 20271204021000 20271204022000 20271204023000 20271204024000 20271204025000 20271204026000 20271204027000 20271204028000 20271204029000 20271204030000 20271205090400; do
 "${sql[@]}" -f "$root/supabase/migrations/${n}_provas_pedagogicas.sql"
done
"${sql[@]}" -f "$root/supabase/ops/tests/pedagogical_exam_authority_fixture.sql"
"${sql[@]}" -f "$root/supabase/ops/candidates/pedagogical_exam_authority.sql"
for n in isolated system_import figures assigned_access; do
 "${sql[@]}" -f "$root/supabase/tests/provas_pedagogicas_${n}_test.sql"
done
"${sql[@]}" -f "$root/supabase/ops/tests/pedagogical_exam_authority.sql"

for f in ops/tests/pedagogical_grade_authority_fixture.sql ops/tests/pedagogical_domain_fence_fixture.sql ops/candidates/pedagogical_domain_fence.sql ops/candidates/pedagogical_grade_authority.sql ops/tests/pedagogical_grade_authority.sql; do
 "${sql[@]}" -f "$root/supabase/$f"
done

for f in ops/tests/pedagogical_tuition_report_fixture.sql ops/candidates/pedagogical_tuition_report_fence.sql ops/tests/pedagogical_tuition_report_fence.sql; do
 "${sql[@]}" -f "$root/supabase/$f"
done
