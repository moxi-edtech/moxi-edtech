#!/usr/bin/env python3
"""Generate the forward-only Connect provisioning migration using the CLI.
Never access a linked database. Historical files are read only.
"""
from pathlib import Path
from datetime import datetime, timedelta
import hashlib
import subprocess
import sys
import re

ledger=Path("supabase/migrations")
source=Path("services/klasse-connect/db/school_provisioning.sql")
suffix="_klasse_connect_school_provisioning.sql"
before=set(ledger.glob("*.sql"))
existing=[p for p in before if p.name.endswith(suffix)]
assert len(existing)<=1, "duplicate provisioning migration"
versions=[p.name[:14] for p in before if p not in existing and re.fullmatch(r"[0-9]{14}_.+\.sql",p.name)]
assert versions and "20280101000100" in versions, "missing Connect role migration"
assert len(versions)==len(set(versions)), "historical ledger version collision"
raw=source.read_bytes()
compiled=b"-- Forward-only Connect provisioning; source SHA256 "+hashlib.sha256(raw).hexdigest().encode()+b"\n"+raw
if existing:
    target=existing[0]
    # A published migration is immutable; later unrelated migrations are valid.
    # Only the generation path allocates a version after the entire ledger.
    assert target.name=="20280102000000_klasse_connect_school_provisioning.sql","published provisioning migration version changed"
    assert target.name[:14] not in versions,"provisioning migration version collision"
    assert target.name[:14]>"20280101000100","provisioning migration must follow Connect role dependency"
    assert target.read_bytes()==compiled,"provisioning source and migration diverge"
else:
    subprocess.run(["supabase","migration","new","--help"],check=True)
    subprocess.run(["supabase","migration","new","klasse_connect_school_provisioning"],check=True)
    new=set(ledger.glob("*.sql"))-before
    assert len(new)==1,"expected exactly one CLI-generated migration"
    generated=new.pop()
    # Existing repository uses a future-dated dependency ledger. Use the next
    # valid day rather than an earlier wall-clock version or invalid time suffix.
    if generated.name[:14]<=max(versions):
        version=(datetime.strptime(max(versions)[:8],"%Y%m%d")+timedelta(days=1)).strftime("%Y%m%d")+"000000"
        target=ledger/(version+suffix)
        assert not target.exists(),"version collision"
        generated.rename(target)
    else:
        target=generated
    target.write_bytes(compiled)
out=Path(sys.argv[1])
out.mkdir(parents=True,exist_ok=True)
(out/target.name).write_bytes(compiled)
print("PROVISIONING_MIGRATION",target.name,"SHA256",hashlib.sha256(compiled).hexdigest())
