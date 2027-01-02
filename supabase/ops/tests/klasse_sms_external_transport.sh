#!/usr/bin/env bash
# Disposable PostgreSQL 17 only. FULL_SCHEMA=1 expects a local copy of the whole schema instead of the Connect fixture.
set -euo pipefail
case "${PGHOST:-}" in 127.0.0.1|localhost) ;; *) echo "local database only" >&2; exit 2;; esac
root="$(cd "$(dirname "$0")/../../.." && pwd)"; cd "$root"
db="services/klasse-connect/db"; ops="supabase/ops"
run() { psql -X -q -v ON_ERROR_STOP=1 "$@"; }
defs() { psql -XAtq -c "SELECT md5(string_agg(pg_get_functiondef(p.oid),'' ORDER BY p.oid::regprocedure::text)) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='klasse_connect_private' OR p.proname LIKE 'klasse\_%'" \
 -c "SELECT md5(string_agg(conrelid::regclass||pg_get_constraintdef(oid),'' ORDER BY conrelid::regclass::text,conname)) FROM pg_constraint WHERE connamespace='klasse_connect_private'::regnamespace" \
 -c "SELECT md5(string_agg(attrelid::regclass||attname||attnotnull,'' ORDER BY attrelid::regclass::text,attname)) FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid WHERE c.relnamespace='klasse_connect_private'::regnamespace AND attnum>0 AND NOT attisdropped"; }
if [ "${FULL_SCHEMA:-}" = 1 ]; then run -f "$ops/tests/klasse_sms_external_transport_seed.sql"; else run -f "$db/test_school_provisioning.sql" >/dev/null; fi
before="$(defs)"
run -f "$ops/candidates/klasse_sms_external_transport_v1.sql"
run -f "$ops/candidates/klasse_sms_external_transport_v1_rollback.sql"
[ "$before" = "$(defs)" ] && echo "ok: rollback restores functions, constraints and columns"
run -f "$ops/candidates/klasse_sms_external_transport_v1.sql"
run -o /dev/null -f "$ops/tests/klasse_sms_external_transport_cases.sql"
if [ -d node_modules ]; then
 SMS_TEST_PG="postgres://${PGUSER}:${PGPASSWORD:-x}@${PGHOST}:${PGPORT:-5432}/${PGDATABASE}" node --test --test-reporter=tap apps/web/tests/unit/klasse-sms-provider.spec.mjs | grep -E "^(ok|not ok|# (pass|fail|skipped))|error:|expected|actual" ; test "${PIPESTATUS[0]}" = 0
 if run -f "$ops/candidates/klasse_sms_external_transport_v1_rollback.sql" 2>/dev/null; then echo "rollback discarded evidence" >&2; exit 1; fi
 echo "ok: rollback refuses to discard evidence"
fi
