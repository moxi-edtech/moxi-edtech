#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")/../../.." && pwd)"
pg="${PG17_BIN:-/usr/local/opt/postgresql@17/bin}"
scratch="$(mktemp -d /private/tmp/klasse-identity-pg.XXXXXX)"
trap '"$pg/pg_ctl" -D "$scratch/data" -m immediate stop >/dev/null 2>&1 || true' EXIT
"$pg/initdb" -D "$scratch/data" -A trust --no-locale >/dev/null
"$pg/pg_ctl" -D "$scratch/data" -l "$scratch/server.log" -o "-k $scratch -p 55439 -c listen_addresses='' -c statement_timeout=20000" start >/dev/null
sql=("$pg/psql" -X -v ON_ERROR_STOP=1 -h "$scratch" -p 55439 -d postgres)
"${sql[@]}" -f "$root/supabase/ops/tests/identity_core_fixture.sql"
"${sql[@]}" -f "$root/supabase/ops/candidates/identity_core.sql"
"${sql[@]}" -f "$root/supabase/migrations/20271112060000_balcao_secretaria_role_aliases.sql"
"${sql[@]}" -f "$root/supabase/ops/candidates/identity_legacy_revocation.sql"
"${sql[@]}" -f "$root/supabase/ops/tests/identity_core.sql"
"${sql[@]}" -f "$root/supabase/ops/tests/identity_lifecycle.sql"
"${sql[@]}" -f "$root/supabase/ops/tests/identity_legacy_revocation.sql"
"${sql[@]}" -f "$root/supabase/ops/tests/identity_installer.sql"

PATH="$pg:$PATH" PGHOST="$scratch" PGPORT=55439 PGDATABASE=postgres python3 "$root/supabase/ops/tests/identity_core_concurrency.py"

"${sql[@]}" -f "$root/supabase/ops/candidates/identity_admin_read.sql"
"${sql[@]}" -f "$root/supabase/ops/candidates/identity_admin_read_indexes.sql"
"${sql[@]}" -f "$root/supabase/ops/tests/identity_admin_read.sql"
PATH="$pg:$PATH" PGHOST="$scratch" PGPORT=55439 PGDATABASE=postgres python3 "$root/supabase/ops/tests/identity_admin_profile_concurrency.py"

"${sql[@]}" -f "$root/supabase/ops/candidates/identity_assignment_batch.sql"
"${sql[@]}" -f "$root/supabase/ops/tests/identity_assignment_batch.sql"

"${sql[@]}" -f "$root/supabase/ops/candidates/identity_legacy_role_revocation.sql"
"${sql[@]}" -f "$root/supabase/ops/candidates/identity_role_controls.sql"
"${sql[@]}" -f "$root/supabase/ops/tests/identity_legacy_role_revocation.sql"
"${sql[@]}" -f "$root/supabase/ops/tests/identity_polo_fixture.sql"
"${sql[@]}" -f "$root/supabase/ops/candidates/identity_polo_scope_indexes.sql"
"${sql[@]}" -f "$root/supabase/ops/candidates/identity_polo_scope.sql"
"${sql[@]}" -f "$root/supabase/ops/tests/identity_polo_scope.sql"

"${sql[@]}" -f "$root/supabase/ops/candidates/identity_polo_writer.sql"
"${sql[@]}" -f "$root/supabase/ops/tests/identity_polo_writer.sql"
"${sql[@]}" -f "$root/supabase/ops/candidates/identity_scoped_assignment_batch.sql"
"${sql[@]}" -f "$root/supabase/ops/tests/identity_scoped_assignment_batch.sql"
"${sql[@]}" -f "$root/supabase/ops/tests/identity_catalog_contract.sql"

"${sql[@]}" -f "$root/supabase/ops/candidates/identity_my_areas.sql"
"${sql[@]}" -f "$root/supabase/ops/tests/identity_my_areas.sql"

"${sql[@]}" -f "$root/supabase/ops/candidates/identity_sod_rollout.sql"
"${sql[@]}" -f "$root/supabase/ops/tests/identity_sod_rollout.sql"
