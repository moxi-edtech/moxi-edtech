#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")/../../.." && pwd)"
pg="${PG17_BIN:-/usr/local/opt/postgresql@17/bin}"
tmp="$(mktemp -d /tmp/klasse-institutional-pg.XXXXXX)"
trap '"$pg/pg_ctl" -D "$tmp/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$tmp"' EXIT
"$pg/initdb" -D "$tmp/data" -A trust --no-locale >/dev/null
"$pg/pg_ctl" -D "$tmp/data" -l "$tmp/postgres.log" -o "-k $tmp -p 55432 -c listen_addresses=''" start >/dev/null
psql=("$pg/psql" -X -v ON_ERROR_STOP=1 -h "$tmp" -p 55432 -d postgres)
# Model only the GoTrue identity/session tables and claim readers; signed JWT
# transport is tested independently by school-staff-authority-http.yml.
"${psql[@]}" <<'SQL'
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE service_role BYPASSRLS;
CREATE SCHEMA auth;
GRANT USAGE ON SCHEMA auth TO anon,authenticated,service_role;
CREATE TABLE auth.users(id uuid PRIMARY KEY,email text UNIQUE,raw_app_meta_data jsonb DEFAULT '{}',raw_user_meta_data jsonb DEFAULT '{}',encrypted_password text,banned_until timestamptz,deleted_at timestamptz,last_sign_in_at timestamptz);
CREATE TABLE auth.sessions(id uuid PRIMARY KEY,user_id uuid REFERENCES auth.users(id),created_at timestamptz DEFAULT now(),not_after timestamptz);
CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb $$;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(auth.jwt()->>'sub','')::uuid $$;
CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT auth.jwt()->>'role' $$;
SQL
"${psql[@]}" -f "$root/supabase/ops/tests/school_staff_authority_fixture.sql"
# Load only the safe_auth_uid definition and the deployed role resolver,
# not the historical migration chain.
sed -n '/^CREATE OR REPLACE FUNCTION public.safe_auth_uid()/,/^\$\$;/p' "$root/supabase/migrations/20260310000024_update_safe_auth_uid.sql" | "${psql[@]}"
"${psql[@]}" -f "$root/supabase/migrations/20271112060000_balcao_secretaria_role_aliases.sql"
# Prove missing installed dependencies fail closed.
if "${psql[@]}" -f "$root/supabase/ops/candidates/institutional_membership_authority.sql" >"$tmp/preflight.log" 2>&1; then
  echo "FAIL: authority installed without prerequisites" >&2
  exit 1
fi
grep -q 'INSTITUTIONAL_AUTHORITY_REQUIRES_SECURITY_HARDENING' "$tmp/preflight.log"
"${psql[@]}" -f "$root/supabase/migrations/20280111000000_password_rotation_authority.sql"
for migration in 20280126000000_school_staff_authority_guard.sql 20280126000100_school_staff_lifecycle.sql 20280126000200_school_staff_effective_read_scope.sql 20280126000300_school_staff_session_guard.sql; do
  "${psql[@]}" -f "$root/supabase/migrations/$migration"
done
"${psql[@]}" -f "$root/supabase/ops/candidates/20280128000000_institutional_membership_authority.sql"
"${psql[@]}" -f "$root/supabase/ops/candidates/institutional_director_staff_lifecycle.sql"
"${psql[@]}" -f "$root/supabase/ops/candidates/institutional_membership_authority.sql"
"${psql[@]}" -f "$root/supabase/ops/tests/institutional_membership_authority.sql"
