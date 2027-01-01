#!/usr/bin/env bash
# Empty, disposable PostgreSQL 17 only (PGHOST/PGUSER/PGDATABASE).
# With FULL_SCHEMA=1 the database is already a disposable copy of the complete schema and the real flows also run.
set -euo pipefail
cd "$(dirname "$0")"
log="$(mktemp)"; trap 'rm -f "$log"' EXIT
run() { local code=0; psql -Xq -v ON_ERROR_STOP=1 "$@" >"$log" 2>&1 || code=$?; grep -oE "ok: .*|ERROR.*|DETAIL.*|CONTEXT.*" "$log" || true; return "$code"; }
if [ "${FULL_SCHEMA:-0}" != 1 ]; then
  run -f school_finance_capabilities_fixture.sql
  python3 school_finance_capabilities_install.py | psql -Xq -v ON_ERROR_STOP=1 >/dev/null
fi
run -f school_finance_capabilities_seed.sql
run -f ../candidates/school_profile_backfill_v1.sql
# The installation refuses to run before the explicit backfill.
psql -Xq -v ON_ERROR_STOP=1 -f ../candidates/school_finance_capabilities_v1.sql >"$log" 2>&1 || true
grep -q SCHOOL_PROFILE_BACKFILL_REQUIRED "$log"; echo 'ok: refuses without backfill'
run -f school_finance_capabilities_cases.sql
if [ "${FULL_SCHEMA:-0}" = 1 ]; then run -f school_finance_capabilities_flows.sql; fi
bash school_finance_capabilities_concurrency.sh
run -f school_finance_capabilities_rollback.sql
