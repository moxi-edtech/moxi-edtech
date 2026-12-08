"""PR #610: fail-closed scope for a single incremental migration. No history replay."""
import hashlib
import os
import subprocess
from pathlib import Path

ALLOWED = set(['.github/workflows/class-direction-incremental.yml', '.github/workflows/klasse-connect-full-schema.yml', '.github/workflows/super-admin-diagnostics-full-schema.yml', 'apps/web/src/app/api/escolas/[id]/professores/[profileId]/direccao-turma/route.ts', 'apps/web/src/app/api/professor/direccao-turma/route.ts', 'apps/web/src/app/api/professor/turmas/[id]/alunos/route.ts', 'apps/web/src/app/api/professor/turmas/[id]/horario/propostas/route.ts', 'apps/web/src/app/api/professor/turmas/[id]/horario/route.ts', 'apps/web/src/app/api/secretaria/turmas/[id]/detalhes/route.ts', 'apps/web/src/app/api/secretaria/turmas/[id]/diretor/route.ts', 'apps/web/src/app/api/secretaria/turmas/[id]/mini-pauta/route.ts', 'apps/web/src/app/api/secretaria/turmas/[id]/pauta-trimestral/route.ts', 'apps/web/src/app/escola/[id]/(portal)/professores/page.tsx', 'apps/web/src/app/escola/[id]/professor/direccao-turma/page.tsx', 'apps/web/src/app/professor/direccao-turma/page.tsx', 'apps/web/src/app/professor/page.tsx', 'apps/web/src/components/escola/horarios/HorarioEditor.tsx', 'apps/web/src/components/layout/klasse/AppShell.tsx', 'apps/web/src/components/professor/ProfessorClassOverview.tsx', 'apps/web/src/components/professor/ProfessorStudentGrades.tsx', 'apps/web/src/components/professor/ProfessorTurmaHorario.tsx', 'apps/web/src/components/professor/ProfessorTurmaRoster.tsx', 'apps/web/src/components/professor/layout/ProfessorDirectionContext.tsx', 'apps/web/src/components/professor/layout/ProfessorPortalLayout.tsx', 'apps/web/src/components/secretaria/DiretorForm.tsx', 'apps/web/src/components/secretaria/TeacherClassDirection.tsx', 'apps/web/src/components/secretaria/TurmaDetailClient.tsx', 'apps/web/src/components/shared/TimetableProposals.tsx', 'apps/web/src/lib/pedagogico/pauta-anual.ts', 'apps/web/src/lib/pedagogico/pauta-geral.ts', 'apps/web/src/lib/professor/route-contract.ts', 'apps/web/src/lib/professorNav.ts', 'apps/web/tests/unit/professor-bottom-nav.spec.ts', 'apps/web/tests/unit/professor-direction-read-contract.spec.ts', 'docs/product/direccao-turma.md', 'scripts/ci/verify-class-direction-incremental-scope.py', 'supabase/migrations/20280128000300_class_direction_atomic.sql', 'supabase/ops/tests/balcao_finance_replay_compat.py', 'supabase/ops/tests/class_direction_atomic_pg17.sql', 'supabase/ops/tests/class_direction_benchmark_pg17.sql', 'supabase/ops/tests/class_direction_http.py'])
CANDIDATE = 'supabase/migrations/20280128000300_class_direction_atomic.sql'
CANDIDATE_SHA = '0a9fe3c1c83d2b1b05c0d8d8d7ddbc681703c85b57ca906607b4fe9c260f45fe'
raw = subprocess.check_output(["git","diff","--name-status","--no-renames","-z",os.environ["BASE_SHA"]+"..."+os.environ["HEAD_SHA"]]).decode().split("\0")
assert raw.pop() == "" and len(raw) % 2 == 0
changes = dict(zip(raw[1::2], raw[::2]))
assert set(changes) <= ALLOWED, sorted(set(changes)-ALLOWED)
assert {k:v for k,v in changes.items() if k.startswith("supabase/migrations/")} == {CANDIDATE:"A"}
assert all(v in ("A","M") for v in changes.values()), changes
assert hashlib.sha256(Path(CANDIDATE).read_bytes()).hexdigest() == CANDIDATE_SHA
print("PASS: exact direction scope; immutable history; one forward migration")
