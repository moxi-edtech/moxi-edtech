#!/usr/bin/env python3
"""Verify and export the immutable Connect provisioning migration.

Later migrations are successors, not prerequisites. Never access a linked
database or modify historical SQL files.
"""
from pathlib import Path
import sys
from migration_ledger import PROVISIONING, digest, verify_published

LEDGER = Path("supabase/migrations")
SOURCE = Path("services/klasse-connect/db/school_provisioning.sql")


def main():
    if len(sys.argv) != 2:
        raise SystemExit("Usage: build_provisioning_migration.py ARTIFACT_DIRECTORY")
    target = verify_published(LEDGER, PROVISIONING)
    raw = SOURCE.read_bytes()
    compiled = b"-- Forward-only Connect provisioning; source SHA256 " + digest(raw).encode() + b"\n" + raw
    if target.read_bytes() != compiled:
        raise SystemExit("Provisioning source and migration diverge")
    out = Path(sys.argv[1])
    out.mkdir(parents=True, exist_ok=True)
    (out / target.name).write_bytes(compiled)
    print("PROVISIONING_MIGRATION", target.name, "SHA256", digest(compiled))


if __name__ == "__main__":
    main()
