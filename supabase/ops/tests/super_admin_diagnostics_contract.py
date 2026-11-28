"""Incremental ACL contract on disposable PostgreSQL 17; not a live-schema or REST test."""
import os
from pathlib import Path
import re
import subprocess

ROOT = Path(__file__).resolve().parents[3]
MIGRATIONS = ROOT / "supabase/migrations"
TESTS = ROOT / "supabase/ops/tests"
host = os.environ.get("PGHOST", "")
if host not in {"localhost", "127.0.0.1", "::1"} and not host.startswith("/tmp/klasse-superadmin."):
    raise SystemExit("Refusing non-disposable PostgreSQL host")
if os.environ.get("PGDATABASE") != "sa_contract_fixture" or os.environ.get("PGUSER") != "postgres" or os.environ.get("PGSERVICE") or os.environ.get("PGHOSTADDR"):
    raise SystemExit("Explicit disposable fixture database and role required")

def psql(sql=None, path=None, capture=False):
    args = ["psql", "-X", "-v", "ON_ERROR_STOP=1"]
    if capture:
        args += ["-At"]
    if path:
        args += ["-f", str(path)]
    result = subprocess.run(args, input=sql, text=True, check=True, stdout=subprocess.PIPE if capture else None)
    return result.stdout.strip() if capture else None

guard = psql("""SELECT current_database() = 'sa_contract_fixture'
  AND current_user = 'postgres'
  AND current_setting('server_version_num')::int BETWEEN 170000 AND 179999
  AND NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('public','cron'))
  AND NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role'));""", capture=True)
if guard != "t":
    raise SystemExit("Refusing non-empty or incompatible PostgreSQL fixture")

source = (MIGRATIONS / "20260127020139_remote_schema.sql").read_text()
canonical = []
for name in ("get_outbox_status_summary", "get_recent_cron_runs"):
    ident = '"public"."' + name + '"'
    escaped = re.escape(ident)
    functions = re.findall(r'^CREATE OR REPLACE FUNCTION ' + escaped + r'\([^\n]*\).*?\n\$\$;', source, re.M | re.S)
    owners = re.findall(r'^ALTER FUNCTION ' + escaped + r'[^\n]+ OWNER TO "postgres";$', source, re.M)
    grants = re.findall(r'^(?:REVOKE ALL|GRANT ALL) ON FUNCTION ' + escaped + r'[^\n]+;$', source, re.M)
    if len(functions) != 1 or len(owners) != 1 or len(grants) != 4:
        raise SystemExit("Canonical RPC contract changed: " + name)
    canonical.extend(functions + owners + grants)

psql("""CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE service_role;
CREATE SCHEMA cron;
CREATE TABLE cron.job_run_details(jobid bigint,status text,start_time timestamptz,end_time timestamptz,return_message text);
CREATE TABLE public.outbox_events(status text,created_at timestamptz);
INSERT INTO public.outbox_events VALUES ('pending',now()),('pending',now()),('failed',now());
INSERT INTO cron.job_run_details VALUES (1,'succeeded',now(),now(),'fixture');
""")
psql("\n".join(canonical))
# Restore the versioned pre-change ACL using the actual historical migration.
psql(path=MIGRATIONS / "20270718170000_revoke_anon_sensitive_operational_reads.sql")
acl = """SELECT oid::regprocedure,proacl FROM pg_proc WHERE oid IN
('public.get_outbox_status_summary()'::regprocedure,'public.get_recent_cron_runs(integer)'::regprocedure) ORDER BY oid;"""
before = psql(acl, capture=True)
if psql("""SELECT has_function_privilege('authenticated','public.get_outbox_status_summary()','EXECUTE')
AND has_function_privilege('authenticated','public.get_recent_cron_runs(integer)','EXECUTE');""", capture=True) != "t":
    raise SystemExit("Fixture does not represent the pre-change ACL")
migration = MIGRATIONS / "20271205090200_super_admin_diagnostics_rpc_access.sql"
body = re.sub(r"^(BEGIN|COMMIT);[ \t]*$", "", migration.read_text(), flags=re.M)
psql("BEGIN;\n" + body + "\nROLLBACK;")
if before != psql(acl, capture=True):
    raise SystemExit("ACL rollback changed privileges")
for attempt in range(2):
    print(f"ACL apply/assert attempt {attempt + 1}", flush=True)
    psql(path=migration)
    psql(path=TESTS / "super_admin_diagnostics_rpc_access.sql")
    psql("""BEGIN;
SET LOCAL ROLE service_role;
DO $$ BEGIN
  IF (SELECT sum(total) FROM public.get_outbox_status_summary()) IS DISTINCT FROM 3::numeric
     OR (SELECT count(*) FROM public.get_recent_cron_runs(1)) <> 1
  THEN RAISE EXCEPTION 'Unexpected canonical RPC result'; END IF;
END $$;
ROLLBACK;""")
print("PASS: canonical RPC contract, rollback, two applications, ACL and service results")
