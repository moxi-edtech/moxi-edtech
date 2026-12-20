#!/usr/bin/env bash
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
psql -X -v ON_ERROR_STOP=1 -f supabase/ops/tests/pedagogical_timetable_fixture.sql
python3 - <<'PY_SQL' | psql -X -v ON_ERROR_STOP=1
from pathlib import Path
import re
for f,names in [
 ('supabase/migrations/20271204031100_horarios_publication_guard.sql',['ensure_horario_versao','trg_horario_version_write_guard','trg_validate_quadro_published_conflicts','trg_horario_publication_guard','trg_horario_slot_snapshot_guard']),
 ('supabase/migrations/20261217000000_horario_curriculo_audit_guardrails.sql',['log_horario_event'])]:
 s=Path(f).read_text()
 for n in names:
  m=re.search(r'CREATE (?:OR REPLACE )?FUNCTION public.'+n+r'\([\s\S]*?\bAS\s+(\$\w*\$)[\s\S]*?\1\s*;',s,re.I)
  assert m,n
  print(m.group(0))
print("""
CREATE TRIGGER trg_00_horario_version_write_guard BEFORE INSERT OR UPDATE OR DELETE ON public.horario_versoes FOR EACH ROW EXECUTE FUNCTION public.trg_horario_version_write_guard();
CREATE TRIGGER trg_horario_publication_guard BEFORE INSERT OR UPDATE OF status ON public.horario_versoes FOR EACH ROW EXECUTE FUNCTION public.trg_horario_publication_guard();
CREATE TRIGGER trg_validate_quadro_published_conflicts BEFORE INSERT OR UPDATE OR DELETE ON public.quadro_horarios FOR EACH ROW EXECUTE FUNCTION public.trg_validate_quadro_published_conflicts();
CREATE TRIGGER trg_horario_slot_snapshot_guard BEFORE INSERT OR UPDATE OR DELETE ON public.horario_slots FOR EACH ROW EXECUTE FUNCTION public.trg_horario_slot_snapshot_guard();
REVOKE ALL ON FUNCTION public.publish_horario_versao(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.log_horario_event(uuid,uuid,uuid,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.ensure_horario_versao(uuid,uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.ensure_horario_versao(uuid,uuid,uuid,text) TO authenticated,service_role;
""")
PY_SQL
psql -X -v ON_ERROR_STOP=1 -f supabase/ops/candidates/pedagogical_timetable_authority.sql
psql -X -v ON_ERROR_STOP=1 -f supabase/ops/tests/pedagogical_timetable_assertions.sql
