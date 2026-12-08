"""PR #612: narrow no-replay gate; historical and unrelated schema remain frozen."""
import hashlib
import os
import re
import subprocess
from pathlib import Path

MIGRATION = "supabase/migrations/20280128000300_school_setup_resolution_snapshot.sql"
EXPECTED_SHA256 = "87febd538077ce88c7b716870dec8b31af7671a36ac7f5a50d396742928cf0ba"
base, head = (os.environ[key] for key in ("BASE_SHA", "HEAD_SHA"))
for ref in (base, head):
    if not re.fullmatch(r"[0-9a-f]{40}", ref):
        raise SystemExit("Invalid immutable PR ref")
def git(*args):
    return subprocess.check_output(["git", *args])
diff = f"{base}...{head}"
changes = git("diff", "--name-status", "--no-renames", diff, "--", "supabase/migrations").decode().splitlines()
if changes != ["A\t" + MIGRATION]:
    raise SystemExit(f"Expected only the reviewed new migration, found: {changes}")
unrelated = git("diff", "--name-only", diff, "--",
                "services/klasse-connect", "supabase/ops/tests/super_admin_diagnostics*",
                "supabase/ops/tests/super_admin_operational*", "supabase/config.toml",
                "supabase/seed.sql").decode().strip()
if unrelated:
    raise SystemExit("Unrelated schema changes require their original contract: " + unrelated)
candidate = git("show", f"{head}:{MIGRATION}")
if hashlib.sha256(candidate).hexdigest() != EXPECTED_SHA256 or Path(MIGRATION).read_bytes() != candidate:
    raise SystemExit("School setup candidate differs from reviewed SQL")
print("Exact incremental scope verified; historical migrations unchanged.")
