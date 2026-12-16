"""PR #728 owner-approved forward-only scope. Other PRs retain historical replay."""
import hashlib
import os
import subprocess
from pathlib import Path

base, head = os.environ["BASE_SHA"], os.environ["HEAD_SHA"]
expected_paths = {
    ".github/workflows/klasse-connect-full-schema.yml",
    ".github/workflows/secretaria-collections-incremental.yml",
    ".github/workflows/super-admin-diagnostics-full-schema.yml",
    "apps/web/src/app/api/escola/[id]/admin/comunicacao/whatsapp/bulk/route.ts",
    "apps/web/src/app/api/financeiro/alunos/route.ts",
    "apps/web/src/app/api/financeiro/cobrancas/campanhas/nova/route.ts",
    "apps/web/src/app/api/financeiro/cobrancas/campanhas/route.ts",
    "apps/web/src/app/api/financeiro/cobrancas/resumo/route.ts",
    "apps/web/src/app/api/financeiro/cobrancas/templates/route.ts",
    "apps/web/src/app/api/financeiro/radar/actions/route.ts",
    "apps/web/src/app/api/financeiro/route.ts",
    "apps/web/src/app/api/secretaria/balcao/pagamentos/route.ts",
    "apps/web/src/app/api/secretaria/pagamentos/processar/route.ts",
    "apps/web/src/app/escola/[id]/(portal)/financeiro/cobrancas/CarteiraCobrancasClient.tsx",
    "apps/web/src/app/escola/[id]/(portal)/financeiro/radar/page.tsx",
    "apps/web/src/app/escola/[id]/(portal)/financeiro/turmas-alunos/modal-extrato-aluno.tsx",
    "apps/web/src/app/escola/[id]/(portal)/financeiro/turmas-alunos/page.tsx",
    "apps/web/src/app/escola/[id]/(portal)/secretaria/(portal-secretaria)/propinas/page.tsx",
    "apps/web/src/app/escola/[id]/(portal)/secretaria/(portal-secretaria)/radar/page.tsx",
    "apps/web/src/app/escola/[id]/(portal)/secretaria/(portal-secretaria)/turmas-alunos/page.tsx",
    "apps/web/src/app/financeiro/_components/RadarInadimplenciaActive.tsx",
    "apps/web/src/components/secretaria/ModalPagamentoRapido.tsx",
    "apps/web/src/lib/academic-year/navigation.ts",
    "apps/web/src/lib/navigation.ts",
    "apps/web/src/lib/secretaria/require-financial-read.ts",
    "apps/web/src/lib/server/whatsappUtility.ts",
    "apps/web/src/lib/sidebarNav.ts",
    "apps/web/tests/unit/pedagogical-canonical-backend.spec.cjs",
    "apps/web/tests/unit/sidebar-portal-organization.spec.ts",
    "scripts/ci/guard-fiscal-scope.mjs",
    "scripts/ci/tests/guard-fiscal-scope.spec.mjs",
    "scripts/ci/verify_secretaria_collections_incremental_scope.py",
    "supabase/migrations/20280209000200_secretaria_financial_sms_access.sql",
    "supabase/ops/tests/secretaria_financial_sms_access_incremental.sql",
}
changed = set(
    p for p in subprocess.check_output(
        ["git", "diff", "--name-only", "-z", f"{base}...{head}"]
    ).decode("utf-8").split("\0") if p
)
if changed != expected_paths:
    raise SystemExit(f"Unexpected #728 scope: extra={sorted(changed-expected_paths)} missing={sorted(expected_paths-changed)}")
migration = "supabase/migrations/20280209000200_secretaria_financial_sms_access.sql"
migration_diff = subprocess.check_output(
    ["git", "diff", "--name-status", f"{base}...{head}", "--", "supabase/migrations"]
).decode("utf-8").strip()
if migration_diff != f"A\t{migration}":
    raise SystemExit(f"Expected a single forward-only migration; got {migration_diff}")
if hashlib.sha256(Path(migration).read_bytes()).hexdigest() != "9b071172a23c1f29a8f4e563fd92ab0a5e69a7583ca7af6160e2c02a875db286":
    raise SystemExit("Reviewed Secretaria SMS authorization migration changed")
print("PR #728 exact incremental scope and migration digest verified; no historical replay")
