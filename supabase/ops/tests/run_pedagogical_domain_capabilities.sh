#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")/../../.." && pwd)"
pg="${PG17_BIN:-/usr/local/opt/postgresql@17/bin}"
tmp="$(mktemp -d /private/tmp/klasse-662-domains.XXXXXX)"
cleanup() {
 "$pg/pg_ctl" -D "$tmp/data" -m immediate stop >/dev/null 2>&1 || true
 case "$tmp" in /private/tmp/klasse-662-domains.*) rm -rf -- "$tmp" ;; esac
}
trap cleanup EXIT
"$pg/initdb" -D "$tmp/data" -A trust --no-locale >/dev/null
"$pg/pg_ctl" -D "$tmp/data" -l "$tmp/log" -o "-k $tmp -p 55441 -c listen_addresses=''" start >/dev/null
sql=("$pg/psql" -X -qAt -v ON_ERROR_STOP=1 -h "$tmp" -p 55441 -d postgres)
for f in pedagogical_domain_fence_local_fixture pedagogical_domain_fence_fixture pedagogical_direct_write_fixture pedagogical_domain_capabilities_baseline; do
 "${sql[@]}" -f "$root/supabase/ops/tests/$f.sql"
done
"${sql[@]}" -f "$root/supabase/ops/candidates/pedagogical_domain_fence.sql"
"${sql[@]}" -f "$root/supabase/ops/tests/pedagogical_domain_capabilities_fixture.sql"
candidate="$root/supabase/ops/candidates/pedagogical_domain_capability_gates.sql"
if "${sql[@]}" -f "$candidate" >"$tmp/predecessor.log" 2>&1; then
 echo 'FAIL: authority accepted absent containment' >&2; exit 1
fi
grep -q 'PEDAGOGICAL_DOMAIN_AUTHORITY_BASELINE_CHANGED' "$tmp/predecessor.log"
"${sql[@]}" -f "$root/supabase/ops/candidates/pedagogical_direct_write_containment.sql"
# A drifted client ACL must block installation before adding any column.
"${sql[@]}" -c 'GRANT UPDATE ON klasse_presence_private.institutional_staff_rollout TO authenticated'
if "${sql[@]}" -f "$candidate" >"$tmp/acl.log" 2>&1; then
 echo 'FAIL: authority accepted client write ACL' >&2; exit 1
fi
grep -q 'PEDAGOGICAL_DOMAIN_AUTHORITY_BASELINE_CHANGED' "$tmp/acl.log"
"${sql[@]}" -c 'REVOKE UPDATE ON klasse_presence_private.institutional_staff_rollout FROM authenticated'
"${sql[@]}" -c 'CREATE TABLE public.fixture_authority_policy_baseline AS SELECT schemaname,tablename,policyname,permissive,roles,cmd,qual,with_check FROM pg_policies'
"${sql[@]}" -f "$candidate"
"${sql[@]}" -f "$root/supabase/ops/tests/pedagogical_domain_capabilities_assertions.sql" | node "$root/supabase/ops/tests/verify_pedagogical_domain_payloads.cjs"
if "${sql[@]}" -f "$candidate" >"$tmp/replay.log" 2>&1; then
 echo 'FAIL: authority accepted replay against changed baseline' >&2; exit 1
fi
grep -q 'PEDAGOGICAL_DOMAIN_AUTHORITY_BASELINE_CHANGED' "$tmp/replay.log"
"${sql[@]}" -f "$root/supabase/ops/tests/pedagogical_domain_capabilities_assertions.sql" | node "$root/supabase/ops/tests/verify_pedagogical_domain_payloads.cjs"
echo 'PASS: twelve gates, defaults, dependencies, tenant/role/session boundaries, owner/ACL/RLS, preflight and SQL/TS parity'
