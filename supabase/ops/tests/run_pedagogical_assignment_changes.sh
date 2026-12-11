#!/usr/bin/env bash
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
psql -X -v ON_ERROR_STOP=1 <<'SQL'
ALTER TABLE public.audit_logs ADD COLUMN IF NOT EXISTS user_id uuid, ADD COLUMN IF NOT EXISTS acao text, ADD COLUMN IF NOT EXISTS tabela text, ADD COLUMN IF NOT EXISTS registro_id text;
SQL
# The setup fixture has the real version/slot triggers installed by the
# preceding timetable runner. Install the actual deferred sync/pair guards.
psql -X -v ON_ERROR_STOP=1 -f supabase/migrations/20261130181901_teacher_timetable_sync.sql
python3 - <<'PY_SQL' | psql -X -v ON_ERROR_STOP=1
from pathlib import Path
import re
for f,names in [
 ('supabase/migrations/20280106000000_teacher_assignment_pair_integrity.sql',['internal.assert_teacher_assignment_pair','internal.guard_teacher_assignment_pair','public.remove_teacher_assignment_atomic']),
 ('supabase/migrations/20280108000000_teacher_workload_advisory_only.sql',['public.trocar_professor_turma_disciplina_atomic','internal.guard_teacher_timetable_publication','public.guard_monodocencia_assignment'])]:
 s=Path(f).read_text()
 for n in names:
  m=re.search(r'CREATE (?:OR REPLACE )?FUNCTION '+re.escape(n)+r'\([\s\S]*?\bAS\s+(\$\w*\$)[\s\S]*?\1\s*;',s,re.I)
  assert m,n
  print(m.group(0))
print("""
CREATE TRIGGER trg_guard_mono_td BEFORE INSERT OR UPDATE ON public.turma_disciplinas FOR EACH ROW EXECUTE FUNCTION public.guard_monodocencia_assignment();
CREATE TRIGGER trg_guard_mono_tdp BEFORE INSERT OR UPDATE ON public.turma_disciplinas_professores FOR EACH ROW EXECUTE FUNCTION public.guard_monodocencia_assignment();
CREATE CONSTRAINT TRIGGER trg_teacher_assignment_pair_td AFTER INSERT OR UPDATE OR DELETE ON public.turma_disciplinas DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION internal.guard_teacher_assignment_pair();
CREATE CONSTRAINT TRIGGER trg_teacher_assignment_pair_tdp AFTER INSERT OR UPDATE OR DELETE ON public.turma_disciplinas_professores DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION internal.guard_teacher_assignment_pair();
REVOKE ALL ON FUNCTION public.remove_teacher_assignment_atomic(uuid,uuid,uuid,uuid,text,uuid[]) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.remove_teacher_assignment_atomic(uuid,uuid,uuid,uuid,text,uuid[]) TO authenticated,service_role;
REVOKE ALL ON FUNCTION public.trocar_professor_turma_disciplina_atomic(uuid,uuid,uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.trocar_professor_turma_disciplina_atomic(uuid,uuid,uuid,uuid,uuid) TO authenticated,service_role;
""")
PY_SQL
psql -X -v ON_ERROR_STOP=1 -f supabase/ops/candidates/pedagogical_assignment_change_authority.sql
psql -X -v ON_ERROR_STOP=1 -f supabase/ops/tests/pedagogical_assignment_changes_assertions.sql
