#!/usr/bin/env bash
set -euo pipefail
tmp="$(mktemp -d)"
first=''
trap 'if [ -n "$first" ]; then kill "$first" 2>/dev/null || true; fi; rm -rf "$tmp"' EXIT
call="BEGIN; SET ROLE authenticated; SELECT public.fixture_professor_claims(); SET LOCAL fixture.session_live='true'; SELECT public.fixture_grade_transaction('parallel-key',payload) FROM public.fixture_transaction_payload;"
PGAPPNAME=grade-replay-a psql -X -v ON_ERROR_STOP=1 -Atc "$call SELECT pg_sleep(3); COMMIT;" >"$tmp/a.log" 2>&1 &
first=$!
ready=0
for attempt in $(seq 1 60); do
  if [ "$(psql -X -Atc "SELECT count(*) FROM pg_stat_activity WHERE application_name='grade-replay-a' AND wait_event='PgSleep'")" = 1 ]; then ready=1; break; fi
  sleep .1
done
if [ "$ready" != 1 ]; then cat "$tmp/a.log"; exit 1; fi
if psql -X -v ON_ERROR_STOP=1 -Atc "$call COMMIT;" >"$tmp/b.log" 2>&1; then
  echo "Same-key request unexpectedly committed during active transaction"; exit 1
fi
grep -q GRADE_REQUEST_IN_PROGRESS "$tmp/b.log"
wait "$first"; first=''
# A committed result may be retried, using the original revision and payload.
before="$(psql -X -Atc 'SELECT count(*) FROM public.audit_logs')"
psql -X -v ON_ERROR_STOP=1 -Atc "$call COMMIT;" >"$tmp/replay.log" 2>&1
after="$(psql -X -Atc 'SELECT count(*) FROM public.audit_logs')"
test "$before" = "$after"
test "$(psql -X -Atc 'SELECT valor=11 FROM public.notas')" = t
test "$(psql -X -Atc "SELECT count(*) FROM public.idempotency_keys WHERE scope='professor_grade_save_v1'")" = 3
echo 'PASS authenticated independent sessions: in-flight same key rejected, committed replay did not write again'
