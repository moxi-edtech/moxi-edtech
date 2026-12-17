"""PR #604 only: fail closed if the no-replay scope expands."""
import hashlib
from pathlib import Path
import subprocess
import sys

base, head = sys.argv[1:]
candidate = "supabase/migrations/20280127010000_central_academic_year_authority.sql"
allowed = set([
    ".github/workflows/central-academic-year-pg17.yml",
    ".github/workflows/klasse-connect-full-schema.yml",
    ".github/workflows/super-admin-diagnostics-full-schema.yml",
    "apps/web/src/app/api/escola/[id]/admin/ano-letivo/upsert/route.ts",
    "apps/web/src/app/api/secretaria/fechamento-academico/route.ts",
    "apps/web/src/app/api/secretaria/operacoes-academicas/virada/cutover/route.ts",
    "apps/web/src/app/escola/[id]/(portal)/admin/configuracoes/calendario/page.tsx",
    "apps/web/src/app/super-admin/escolas/[id]/edit/page.tsx",
    "apps/web/src/components/super-admin/AcademicYearReleaseSettings.tsx",
    "apps/web/src/lib/academico/prepare-canonical-calendar.ts",
    "apps/web/src/lib/secretaria/fechamentoAcademicoOrchestrator.ts",
    "apps/web/tests/unit/academic-calendar-school-scope.spec.ts",
    "apps/web/tests/unit/calendar-consumers-contract.spec.ts",
    "apps/web/tests/unit/raa-balcao-workspace-contract.spec.ts",
    "apps/web/tests/unit/settings-loading-skeletons.spec.ts",
    "docs/architecture/academic-calendar-authority-release-gate-20261208.md",
    "scripts/ci/check-central-academic-year-incremental-scope.py",
    "scripts/ci/guard-fiscal-scope.mjs",
    "scripts/ci/tests/guard-fiscal-scope.spec.mjs",
    "supabase/migrations/20280127010000_central_academic_year_authority.sql",
    "supabase/ops/tests/central_academic_year_release_cases.sql",
    "supabase/ops/tests/central_academic_year_release_concurrency.sh",
    "supabase/ops/tests/central_academic_year_release_fixture.sql",
    "supabase/ops/tests/central_academic_year_release_install.py",
    "supabase/ops/tests/regression_central_academic_year_release.sql"
])
result = subprocess.check_output(["git", "diff", "--name-status", "--no-renames", "-z", base + "..." + head])
parts = result.decode("utf-8").split("\0")
assert parts.pop() == ""
assert len(parts) % 2 == 0
changes = {path: status for status, path in zip(parts[::2], parts[1::2])}
unexpected = set(changes) - allowed
assert not unexpected, f"Out-of-scope changes in no-replay PR: {sorted(unexpected)}"
assert {p: s for p, s in changes.items() if p.startswith("supabase/migrations/")} == {candidate: "A"}, "Exactly one new academic migration required"
assert all(s in ("A", "M") for s in changes.values()), "Unexpected deletion, rename, or file type change"
assert hashlib.sha256(Path(candidate).read_bytes()).hexdigest() == "a6718db478d511feff9454f8f187c881503d081ef49d4fa255a9279d0757d96a"
print("PASS: scoped no-replay PR, exactly one reviewed migration, original history and replay script unchanged")
