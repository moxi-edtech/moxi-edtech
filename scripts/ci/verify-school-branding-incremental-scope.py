"""Exact independent incremental scope; no historical migrations changed."""
import hashlib
import os
from pathlib import Path
import subprocess

allowed = set([
    ".github/workflows/klasse-connect-full-schema.yml",
    ".github/workflows/school-branding-incremental.yml",
    ".github/workflows/super-admin-diagnostics-full-schema.yml",
    "scripts/ci/verify-school-branding-incremental-scope.py",
    "supabase/migrations/20280128000000_school_branding_select_scope.sql",
    "supabase/tests/render_school_branding_reference.py",
    "supabase/tests/school_branding_pg17_fixture.sql",
    "supabase/tests/school_branding_rls_incremental.sql"
])
expected = {'supabase/migrations/20280128000000_school_branding_select_scope.sql': '59472d44da147001b7752d47d59dc7fcbe75149da63dfd10b16c01349f10fe11'}
base = os.environ["BASE_SHA"]
head = os.environ["HEAD_SHA"]
changes = subprocess.check_output(["git", "diff", "--name-status", "--no-renames", "-z", base + "..." + head]).decode().split("\0")
assert changes.pop() == ""
assert len(changes) % 2 == 0
diff = dict(zip(changes[1::2], changes[::2]))
assert not set(diff) - allowed, sorted(set(diff) - allowed)
assert {path:status for path,status in diff.items() if path.startswith("supabase/migrations/")} == {path:"A" for path in expected}
assert all(status in ("A","M") for status in diff.values())
for path, digest in expected.items():
    assert hashlib.sha256(Path(path).read_bytes()).hexdigest() == digest, path
print("PASS: exact incremental scope and SQL hashes; no history modified")
