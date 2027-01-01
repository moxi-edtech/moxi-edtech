#!/usr/bin/env bash
# Two real sessions. Run after school_finance_capabilities_cases.sql, on a disposable database only.
set -euo pipefail
out="$(mktemp -d)"; trap 'rm -rf "$out"' EXIT
sql() { psql -XqAt -v ON_ERROR_STOP=1 -v VERBOSITY=terse "$@"; }
claims="SELECT set_config('request.jwt.claims','{\"sub\":\"a0000000-0000-4000-8000-000000000001\",\"role\":\"authenticated\",\"session_id\":\"70000000-0000-4000-8000-000000000001\"}',false);"
change() { echo "$claims SELECT 'changed:'||(public.set_school_operating_profile_v2(qa.school(5),'$1','private','$2',false,'Concorrência QA')->>'finance_model');"; }
current() { sql -c "SELECT id FROM public.school_operating_profiles WHERE school_id=qa.school(5) AND status='active'"; }
sql -c "DELETE FROM public.pagamentos WHERE escola_id=qa.school(5)"

# 1. Two people change the same screen: one wins, the other is told to reload.
id="$(current)"
sql -c "BEGIN; $(change "$id" emoluments_only) SELECT pg_sleep(1.5); COMMIT;" >"$out/a" 2>&1 & a=$!
sleep .5; sql -c "$(change "$id" budget)" >"$out/b" 2>&1 && { echo 'both changes were accepted'; exit 1; } || true
wait "$a"; grep -q changed:emoluments_only "$out/a"; grep -q PROFILE_STALE "$out/b"

# 2. A payment in progress is seen by the change that would strand it.
id="$(current)"
sql -c "BEGIN; SELECT qa.pay(5,qa.service(5)); SELECT pg_sleep(1.5); COMMIT;" >"$out/a" 2>&1 & a=$!
sleep .5; sql -c "$(change "$id" budget)" >"$out/b" 2>&1 && { echo 'pending payment was stranded'; exit 1; } || true
wait "$a"; grep -q PROFILE_PENDING_PAYMENTS "$out/b"

# 3. A change in progress is seen by the next payment.
sql -c "DELETE FROM public.pagamentos WHERE escola_id=qa.school(5)"
sql -c "BEGIN; $(change "$id" budget) SELECT pg_sleep(1.5); COMMIT;" >"$out/a" 2>&1 & a=$!
sleep .5; sql -c "SELECT qa.pay(5,qa.service(5))" >"$out/b" 2>&1 && { echo 'charge under a replaced profile'; exit 1; } || true
wait "$a"; grep -q changed:budget "$out/a"; grep -q FINANCE_MODEL_NOT_SUPPORTED "$out/b"

# 4. Charges of the same school do not wait for each other.
start=$(date +%s%N)
sql -c "BEGIN; SELECT qa.pay(3,qa.service(3)); SELECT pg_sleep(1.5); COMMIT;" >/dev/null & a=$!
sleep .3; sql -c "SELECT internal.assert_school_finance_v1(qa.school(3),'emolument')" >/dev/null
test $(( ($(date +%s%N)-start)/1000000 )) -lt 1300; wait "$a"
echo 'concurrency ok'
