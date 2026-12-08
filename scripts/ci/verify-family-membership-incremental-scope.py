"""Exact independent incremental scope; no historical migrations changed."""
import hashlib
import os
from pathlib import Path
import subprocess

allowed = set([
    ".github/workflows/family-membership-incremental.yml",
    ".github/workflows/klasse-connect-full-schema.yml",
    ".github/workflows/super-admin-diagnostics-full-schema.yml",
    "apps/web/src/app/api/escola/[id]/admin/financeiro/agregados-familiares/route.ts",
    "apps/web/src/app/api/secretaria/admissoes/convert/route.ts",
    "apps/web/src/app/escola/[id]/(portal)/admin/configuracoes/financeiro/page.tsx",
    "apps/web/src/components/secretaria/AdmissaoWizardClient.tsx",
    "apps/web/src/lib/aluno/family-suggestions.ts",
    "scripts/ci/verify-family-membership-incremental-scope.py",
    "supabase/migrations/20280127000400_family_suggestions_indexed.sql",
    "supabase/migrations/20280127000500_family_membership_atomic.sql",
    "supabase/ops/tests/family_membership_atomic_pg17.sql",
    "supabase/ops/tests/family_suggestions_indexed_pg17.sql"
])
expected = {'supabase/migrations/20280127000400_family_suggestions_indexed.sql': '9184cf220e87ff5cb71ddbcd08bcb3172a96af5f92afb0967f693bba058fbe06', 'supabase/migrations/20280127000500_family_membership_atomic.sql': '8735e2553596ca84c0ddec943e12e6f3a8ed3b04d29447ca6a95961976a056c4'}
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
