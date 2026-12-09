#!/usr/bin/env python3
"""Owner-approved #592 replay exception, limited to the two new files."""
import os
import hashlib
import subprocess
from pathlib import Path

expected = ["supabase/migrations/20280128000100_secretaria_productivity_projection.sql","supabase/migrations/20280128000200_school_catalog_skip_unchanged.sql"]
base = os.environ["BASE_SHA"]
head = os.environ["HEAD_SHA"]
changes = subprocess.check_output(["git","diff","--no-renames","--name-status",f"{base}...{head}","--","supabase/migrations/"],text=True).splitlines()
if sorted(changes) != sorted("A\t"+path for path in expected):
    raise SystemExit(f"Unexpected migration scope; no replay exception: {changes}")
for path in expected:
    if not Path(path).is_file():
        raise SystemExit(f"Missing candidate: {path}")
# Never allow changes to Connect or Super Admin contracts behind the exception.
other = subprocess.check_output(["git","diff","--name-only",f"{base}...{head}","--","services/klasse-connect/","supabase/ops/tests/super_admin_diagnostics","supabase/ops/tests/super_admin_operational"],text=True).strip()
if other:
    raise SystemExit(f"Unrelated contract changes require separate validation: {other}")
print("PASS: #592 adds exactly two infrastructure migrations; no historical migration changes")

canonical = Path("supabase/migrations/20280127000600_dashboard_scoped_reads.sql")
assert hashlib.sha256(canonical.read_bytes()).hexdigest() == "9256fdfb631a3b6831b086413ec20ef8a20bc6939e829f4100746dcdc6ed949a", "Canonical dashboard migration changed"
