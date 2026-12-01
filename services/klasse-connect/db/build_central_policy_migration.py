#!/usr/bin/env python3
"""Compile the forward-only central policy using the CLI, never a linked DB."""
from datetime import datetime, timedelta
from pathlib import Path
import hashlib
import re
import subprocess
import sys

ledger = Path("supabase/migrations")
source = Path("services/klasse-connect/db/central_automation_policy.sql")
suffix = "_klasse_connect_central_automation_policy.sql"
before = set(ledger.glob("*.sql"))
existing = [p for p in before if p.name.endswith(suffix)]
assert len(existing) <= 1, "duplicate policy migration"
versions = [p.name[:14] for p in before if p not in existing and re.fullmatch(r"[0-9]{14}_.+\.sql", p.name)]
assert "20280102000000" in versions and len(versions) == len(set(versions)), "invalid dependency ledger"
raw = source.read_bytes()
compiled = b"-- Forward-only Connect central policy; source SHA256 " + hashlib.sha256(raw).hexdigest().encode() + b"\n" + raw
if existing:
    target = existing[0]
    assert target.name[:14] > max(versions), "policy migration must follow existing ledger"
    assert target.read_bytes() == compiled, "policy source and migration diverge"
else:
    subprocess.run(["supabase", "migration", "new", "--help"], check=True)
    subprocess.run(["supabase", "migration", "new", "klasse_connect_central_automation_policy"], check=True)
    new = set(ledger.glob("*.sql")) - before
    assert len(new) == 1, "expected one CLI-generated migration"
    generated = new.pop()
    target = generated
    if generated.name[:14] <= max(versions):
        version = (datetime.strptime(max(versions)[:8], "%Y%m%d") + timedelta(days=1)).strftime("%Y%m%d") + "000000"
        target = ledger / (version + suffix)
        assert not target.exists(), "version collision"
        generated.rename(target)
    target.write_bytes(compiled)
out = Path(sys.argv[1])
out.mkdir(parents=True, exist_ok=True)
(out / target.name).write_bytes(compiled)
print("CENTRAL_POLICY_MIGRATION", target.name, "SHA256", hashlib.sha256(compiled).hexdigest())
