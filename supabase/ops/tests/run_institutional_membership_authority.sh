#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")/../../.." && pwd)"
: "${HARDENING_ROOT:?Path to checkout containing the unpublished security hardening contracts}"
pg="${PG17_BIN:-/usr/local/opt/postgresql@17/bin}"
tmp="$(mktemp -d /tmp/klasse-institutional-pg.XXXXXX)"
trap '"$pg/pg_ctl" -D "$tmp/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$tmp"' EXIT
"$pg/initdb" -D "$tmp/data" -A trust --no-locale >/dev/null
"$pg/pg_ctl" -D "$tmp/data" -l "$tmp/postgres.log" -o "-k $tmp -p 55432 -c listen_addresses='' -c wal_level=logical" start >/dev/null
psql=("$pg/psql" -X -v ON_ERROR_STOP=1 -h "$tmp" -p 55432 -d postgres)
"${psql[@]}" -f "$HARDENING_ROOT/supabase/ops/tests/live_session_revocation.sql"
# Before the membership/tenant prerequisites, migration must refuse installation.
if "${psql[@]}" -f "$root/supabase/ops/candidates/20280128000000_institutional_membership_authority.sql" >"$tmp/preflight.log" 2>&1; then
  echo "FAIL: authority installed without membership hardening" >&2
  exit 1
fi
grep -q 'INSTITUTIONAL_AUTHORITY_REQUIRES_SECURITY_HARDENING' "$tmp/preflight.log"
echo "PASS authority installation refuses missing prerequisites"
# Reuse exact dependency definitions, not permissive stubs.
python3 - "$HARDENING_ROOT" "$tmp/helpers.sql" <<'PY'
import pathlib,sys
base=pathlib.Path(sys.argv[1])/'supabase/migrations'
def extract(name,start,end):
    s=(base/name).read_text()
    return s[s.index(start):s.index(end,s.index(start))]
parts=[
 extract('20280125000400_k12_canonical_user_management.sql','CREATE TABLE internal.klasse_k12_revoked_memberships','-- This RPC'),
 extract('20280126000000_live_tenant_authorization.sql','CREATE OR REPLACE FUNCTION public.has_access_to_escola_fast','CREATE OR REPLACE FUNCTION public.has_access_to_escola('),
 extract('20280125000300_security_financial_read_boundaries.sql','CREATE FUNCTION internal.klasse_live_global_admin','-- A stale global claim'),
]
pathlib.Path(sys.argv[2]).write_text('\n'.join(parts))
PY
"${psql[@]}" -v hardening_helpers="$tmp/helpers.sql" -v candidate="$root/supabase/ops/candidates/20280128000000_institutional_membership_authority.sql" -f "$root/supabase/ops/tests/institutional_membership_authority.sql"
