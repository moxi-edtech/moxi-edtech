#!/bin/bash
# CI disposable PostgreSQL service only. Never run against a hosted project.
set -euo pipefail
test "${PGHOST:-}" = 127.0.0.1
test "${PGDATABASE:-}" = operational_sequence_fixture
test "${PGUSER:-}" = fixture_bootstrap
psql -X -v ON_ERROR_STOP=1 <<'SQL'
CREATE ROLE postgres LOGIN CREATEROLE PASSWORD 'fixture-only';
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE anon NOLOGIN;
CREATE ROLE service_role NOLOGIN;
CREATE ROLE supabase_auth_admin NOLOGIN;
GRANT authenticated,anon,service_role TO postgres WITH ADMIN OPTION;
SELECT format('ALTER DATABASE %I OWNER TO postgres',current_database()) \gexec
CREATE SCHEMA auth AUTHORIZATION supabase_auth_admin;
SET ROLE supabase_auth_admin;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$SELECT coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb,'{}')$$;
CREATE TABLE auth.users(id uuid PRIMARY KEY,deleted_at timestamptz,banned_until timestamptz);
CREATE TABLE auth.sessions(id uuid PRIMARY KEY,user_id uuid,not_after timestamptz);
REVOKE ALL ON SCHEMA auth FROM PUBLIC;
REVOKE ALL ON FUNCTION auth.uid(),auth.jwt() FROM PUBLIC;
GRANT USAGE ON SCHEMA auth TO postgres,authenticated,service_role;
GRANT EXECUTE ON FUNCTION auth.uid(),auth.jwt() TO postgres,authenticated,service_role;
GRANT SELECT,INSERT ON auth.users,auth.sessions TO postgres;
RESET ROLE;
SQL
export PGUSER=postgres
python3 supabase/ops/tests/build_operational_governance_fixture.py
psql -X -v ON_ERROR_STOP=1 -f supabase/ops/tests/operational_settings_real_http_fixture.sql
for f in 20280131000000_family_lookup_auth_schema_compatibility.sql 20280201000000_academic_support_http_conflict.sql 20280202000000_school_operational_governance.sql 20280203000000_operational_governance_authority.sql; do
  echo "INSTALL $f"
  psql -X -v ON_ERROR_STOP=1 -f "supabase/migrations/$f"
done
psql -X -v ON_ERROR_STOP=1 -c "SELECT NOT has_schema_privilege('klasse_family_lookup_executor','auth','USAGE') AS restricted_auth, NOT has_table_privilege('klasse_family_lookup_executor','auth.users','SELECT') AS restricted_users, NOT has_table_privilege('klasse_family_lookup_executor','auth.sessions','SELECT') AS restricted_sessions;"
psql -X -v ON_ERROR_STOP=1 -f supabase/ops/tests/operational_governance_sequence_assertions.sql
echo SEQUENCE_PASS
