#!/usr/bin/env python3
"""Verify every versioned original+runner-only migration was applied exactly once.

All non-versioned SQL is stored under supabase/ops/legacy, not migrations.
Fail if a legacy/ad hoc script re-enters the replayable migrations directory.
"""
import os
from pathlib import Path
import re
import subprocess
import sys

migration_dir = Path("supabase/migrations")
files = list(migration_dir.glob("*.sql"))
expected = {
    name.group(1)
    for file in files
    if (name := re.fullmatch(r"([0-9]{14})_.+\.sql", file.name))
}
unversioned = [file.name for file in files if not re.fullmatch(r"[0-9]{14}_.+\.sql", file.name)]
if unversioned:
    raise SystemExit(f"Unexpected unversioned migrations: {sorted(unversioned)!r}")
if len(expected) != len(files) - len(unversioned):
    raise SystemExit("Duplicate version IDs in staging; cannot verify exactly")
url = os.environ.get("PGURL")
if not url or "127.0.0.1" not in url:
    raise SystemExit("Refusing to inspect anything but local disposable Postgres")
result = subprocess.run([
    "psql", url, "-At", "-v", "ON_ERROR_STOP=1",
    "-c", "SELECT version FROM supabase_migrations.schema_migrations ORDER BY version"
], check=True, text=True, capture_output=True)
versions = result.stdout.splitlines()
actual = set(versions)
missing = sorted(expected - actual)
unexpected = sorted(actual - expected)
print(f"Expected {len(expected)} individual versioned migrations, applied {len(versions)}")
print("Migration directory contains no unversioned SQL")
if missing or unexpected or len(versions) != len(actual):
    print(f"Missing: {missing[:20]}; unexpected: {unexpected[:20]}",
          file=sys.stderr)
    raise SystemExit("Replay is incomplete or diverged")
print("PASS: every versioned original and staging migration is recorded, exactly once")
# The replay must not merely reach the last migration: both public publication
# overloads must retain the installed wrapper bodies and restricted ACLs.
subprocess.run([
    "psql", url, "-X", "-v", "ON_ERROR_STOP=1", "-c", """
DO $contract$
DECLARE f record; expected record;
BEGIN
  FOR expected IN SELECT * FROM (VALUES
    ('public.curriculo_publish(uuid,uuid,uuid,integer,boolean)', 1, '8626817cf61dca6e0f4d0841305d811f'),
    ('public.curriculo_publish(uuid,uuid,uuid,integer,boolean,uuid)', 0, '861c0cc51bb9be0cfc82aa4b43905557')
  ) AS v(signature, defaults, body_hash)
  LOOP
    SELECT oid, pronargdefaults, prosecdef, md5(btrim(prosrc)) AS body_hash
      INTO f FROM pg_proc WHERE oid=to_regprocedure(expected.signature);
    IF NOT FOUND OR f.pronargdefaults IS DISTINCT FROM expected.defaults
       OR f.prosecdef OR f.body_hash IS DISTINCT FROM expected.body_hash
       OR has_function_privilege('anon', f.oid, 'EXECUTE')
       OR NOT has_function_privilege('authenticated', f.oid, 'EXECUTE')
       OR NOT has_function_privilege('service_role', f.oid, 'EXECUTE')
    THEN RAISE EXCEPTION 'CI_CURRICULUM_PUBLISH_CONTRACT_MISMATCH: %', expected.signature;
    END IF;
  END LOOP;
END $contract$;
"""
], check=True)
print("PASS: curriculum publication overloads match installed defaults, bodies and ACLs")
