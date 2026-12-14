"""PR #657 only: byte-pinned new SQL and exact changed-file scope."""
import hashlib
import os
from pathlib import Path
import re
import subprocess

MIGRATION = "supabase/migrations/20280205000000_aluno_boletim_acompanhamento.sql"
DIGEST = "b710b898b5bc4e202b61fe6d2591d8d6f8702813e8be7266c326fb0a485014eb"
ALLOWED = {
    MIGRATION,
    ".github/workflows/academic-grade-rls-p0.yml",
    ".github/workflows/boletim-portal-contracts.yml",
    ".github/workflows/klasse-connect-full-schema.yml",
    ".github/workflows/super-admin-diagnostics-full-schema.yml",
    ".github/workflows/boletim-acompanhamento-incremental.yml",
    "apps/web/src/app/api/aluno/boletim/pdf/route.ts",
    "apps/web/src/app/api/aluno/boletim/route.ts",
    "apps/web/src/lib/aluno/boletimNotas.ts",
    "apps/web/src/lib/aluno/boletimPdf.ts",
    "apps/web/src/lib/pdf/documentTemplate.ts",
    "apps/web/tests/unit/aluno-boletim-acompanhamento.spec.mjs",
    "scripts/ci/guard-fiscal-scope.mjs",
    "scripts/ci/tests/guard-fiscal-scope.spec.mjs",
    "scripts/ci/verify_boletim_incremental_scope.py",
    "supabase/ops/tests/academic_grade_rls_p0_acompanhamento_bootstrap.sql",
    "supabase/ops/tests/academic_grade_rls_p0_acompanhamento_regression.sql",
}
base, head = (os.environ[k] for k in ("BASE_SHA", "HEAD_SHA"))
for ref in (base, head):
    if not re.fullmatch("[0-9a-f]{40}", ref):
        raise SystemExit("Invalid immutable PR ref")

def git(*args):
    return subprocess.check_output(["git", *args])

if subprocess.run(["git", "merge-base", "--is-ancestor", base, head]).returncode:
    raise SystemExit("Reconcile with the exact base before incremental validation")
changes = git("diff", "--name-status", "--no-renames", base, head).decode().splitlines()
paths = set()
for line in changes:
    status, path = line.split("\t", 1)
    if status not in ("A", "M") or path not in ALLOWED:
        raise SystemExit("Unexpected change outside the reviewed bulletin scope: " + line)
    paths.add(path)
if paths != ALLOWED:
    raise SystemExit("Reviewed scope incomplete: " + str(sorted(ALLOWED - paths)))
migrations = [line for line in changes if "\tsupabase/migrations/" in line]
if migrations != ["A\t" + MIGRATION]:
    raise SystemExit("Only the exact forward migration may change: " + str(migrations))
candidate = git("show", head + ":" + MIGRATION)
if hashlib.sha256(candidate).hexdigest() != DIGEST or Path(MIGRATION).read_bytes() != candidate:
    raise SystemExit("Reviewed migration bytes differ")
print("PASS: exact #657 scope, one byte-pinned migration, no changes to historical, Connect or diagnostics contracts")
