#!/usr/bin/env python3
"""Verify and export the immutable central policy migration, never access a linked DB."""
from pathlib import Path
import sys
from migration_ledger import CENTRAL_POLICY, digest, verify_published

LEDGER = Path("supabase/migrations")
SOURCE = Path("services/klasse-connect/db/central_automation_policy.sql")

def main():
    if len(sys.argv) != 2:
        raise SystemExit("Usage: build_central_policy_migration.py ARTIFACT_DIRECTORY")
    target = verify_published(LEDGER, CENTRAL_POLICY)
    raw = SOURCE.read_bytes()
    compiled = b"-- Forward-only Connect central policy; source SHA256 " + digest(raw).encode() + b"\n" + raw
    if target.read_bytes() != compiled:
        raise SystemExit("Central policy source and migration diverge")
    out = Path(sys.argv[1])
    out.mkdir(parents=True, exist_ok=True)
    (out / target.name).write_bytes(compiled)
    print("CENTRAL_POLICY_MIGRATION", target.name, "SHA256", digest(compiled))

if __name__ == "__main__":
    main()
