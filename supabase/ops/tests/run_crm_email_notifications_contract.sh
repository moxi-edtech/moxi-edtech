#!/usr/bin/env bash
set -euo pipefail
psql -X -v ON_ERROR_STOP=1 -f supabase/ops/tests/crm_email_notifications_contract.sql
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
# The first transaction deliberately holds its row lock while the second claims.
PGAPPNAME=crm_email_claim_a psql -X -Atq -v ON_ERROR_STOP=1 >"$tmp/a" <<'SQL' &
BEGIN;
SET LOCAL ROLE service_role;
SELECT id FROM public.crm_claim_email_notifications(1);
SELECT pg_sleep(5);
COMMIT;
SQL
first=$!
# Verify that session A is still inside its open transaction, not merely that
# a prior sequential claim completed. The second session must skip the lock.
holding=0
for i in $(seq 1 100); do
  if [[ "$(psql -X -Atq -c "SELECT count(*) FROM pg_stat_activity WHERE application_name='crm_email_claim_a' AND wait_event='PgSleep'")" = 1 ]]; then holding=1; break; fi
  sleep 0.05
done
test "$holding" = 1
psql -X -Atq -v ON_ERROR_STOP=1 -c "SET ROLE service_role; SELECT id FROM public.crm_claim_email_notifications(1);" >"$tmp/b"
test "$(psql -X -Atq -c "SELECT count(*) FROM pg_stat_activity WHERE application_name='crm_email_claim_a' AND wait_event='PgSleep'")" = 1
wait "$first"
a=$(grep -E '^[0-9a-f-]{36}$' "$tmp/a")
b=$(grep -E '^[0-9a-f-]{36}$' "$tmp/b")
test "$a" != "$b"
test "$(psql -X -Atq -c "SELECT count(*) FROM public.crm_email_notifications WHERE status='processing'")" = 2
echo "CRM email concurrent claim contract passed"
