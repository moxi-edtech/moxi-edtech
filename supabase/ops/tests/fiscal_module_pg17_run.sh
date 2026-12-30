#!/usr/bin/env bash
# Creates a fresh local database, applies the published migrations plus every fiscal candidate,
# and runs the module assertions. Local PostgreSQL 17 only: refuses any other host.
set -euo pipefail
cd "$(dirname "$0")/../../.."
: "${PGHOST:?}" "${PGUSER:?}" "${PGPASSWORD:?}"
case "$PGHOST" in localhost|127.0.0.1) ;; *) echo "Refusing non-local host" >&2; exit 1 ;; esac
db="${FISCAL_MODULE_DB:-fiscal_module_test}"
[[ "$db" == fiscal_module_* ]] || { echo "Refusing database name $db" >&2; exit 1; }
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
source_sql=supabase/migrations/20271203004000_documentos_individuais_gratuidade_ssot.sql
awk '/^CREATE OR REPLACE FUNCTION public\._aluno_documento_autorizar\(/{on=1} on{print} on&&/^REVOKE ALL ON FUNCTION public\._aluno_documento_autorizar/{exit}' "$source_sql" > "$tmp/portal_auth.sql"
grep -q 'DOCUMENT_STUDENT_FORBIDDEN' "$tmp/portal_auth.sql" || { echo "Portal authority not found in $source_sql" >&2; exit 1; }
export PGOPTIONS='-c client_min_messages=warning'
PGDATABASE=postgres psql -qX -v ON_ERROR_STOP=1 -c "DROP DATABASE IF EXISTS $db WITH (FORCE)" -c "CREATE DATABASE $db"
export PGDATABASE="$db"
psql -qX -v ON_ERROR_STOP=1 -o /dev/null -v portal_auth_sql="$tmp/portal_auth.sql" -f supabase/ops/tests/fiscal_module_pg17_fixture.sql
[[ "${1:-}" == --prepare-only ]] && exit 0
psql -qX -v ON_ERROR_STOP=1 -o /dev/null -f supabase/ops/tests/fiscal_module_pg17_assert.sql
echo "PASS: fiscal module on PostgreSQL $(psql -XAtc 'show server_version')"
