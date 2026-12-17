#!/usr/bin/env bash
set -euo pipefail
# Only on a newly-created disposable database; never replay historical migrations.
cd "$(git rev-parse --show-toplevel)"
if [[ "${SETUP_HTTP_FIXTURE:-0}" == 1 ]]; then
  # Real GoTrue owns these roles and functions; do not replace them.
  python3 - <<'PY_AUTH' | psql -X -v ON_ERROR_STOP=1
from pathlib import Path
s=Path('supabase/ops/tests/school_setup_resolution_pg17_fixture.sql').read_text()
print("\n".join(line for line in s.splitlines() if not line.startswith(('CREATE ROLE ','CREATE SCHEMA auth;','CREATE FUNCTION auth.uid()'))))
PY_AUTH
else
  psql -X -v ON_ERROR_STOP=1 -f supabase/ops/tests/school_setup_resolution_pg17_fixture.sql
fi
python3 - <<'PY' | psql -X -v ON_ERROR_STOP=1
from pathlib import Path
m=Path('supabase/migrations')
for file,name,tag in [
 ('20261207172221_financeiro_taxas_propinas_ssot_v1.sql','public.financeiro_resolver_preco_v1','$resolver$'),
 ('20261207233227_school_readiness_tenant_hardening.sql','klasse_private.school_operational_readiness_core','$function$'),
 ('20280127000300_school_setup_published_curriculum_consistency.sql','klasse_private.school_setup_metrics_core','$$'),
 ('20280127000100_school_setup_metrics_overview.sql','public.get_school_setup_overview','$$'),
 ('20261207093613_academic_year_authority_575.sql','public.upsert_bulk_periodos_letivos','$function$'),
 ('20271109030000_balcao_notas_historicas_individuais.sql','public.guard_grade_period_source_and_window','$function$'),
 ('20271109030000_balcao_notas_historicas_individuais.sql','public.block_notas_after_lock_date','$function$'),
 ('20271109030000_balcao_notas_historicas_individuais.sql','public.guard_notas_when_turma_fechada','$function$'),
 ('20271109030000_balcao_notas_historicas_individuais.sql','public.guard_avaliacoes_when_turma_fechada','$function$'),
 ('20260301000000_harden_rpc_guards_and_boletim_refresh.sql','public.fechar_periodo_academico','$$'),
 ('20271029235910_lifecycle_persisted_status_contract_v3.sql','public.finalizar_matricula_blindada','$function$')
]:
 s=(m/file).read_text(); a=s.index('CREATE OR REPLACE FUNCTION '+name+'('); b=s.index('AS '+tag,a)+len('AS '+tag); e=s.index(tag+';',b); print(s[a:e+len(tag)+1])
print("REVOKE EXECUTE ON FUNCTION public.upsert_bulk_periodos_letivos(uuid,jsonb) FROM PUBLIC,anon; GRANT EXECUTE ON FUNCTION public.upsert_bulk_periodos_letivos(uuid,jsonb) TO authenticated;")
print("REVOKE ALL ON FUNCTION public.get_school_setup_overview(uuid,integer) FROM PUBLIC,anon,authenticated,service_role; GRANT EXECUTE ON FUNCTION public.get_school_setup_overview(uuid,integer) TO authenticated,service_role;")
PY
psql -X -v ON_ERROR_STOP=1 -f supabase/ops/tests/school_setup_resolution_pg17_grade_fixture.sql
python3 - <<'PY_CALENDAR' | psql -X -v ON_ERROR_STOP=1
from pathlib import Path
s=Path('supabase/migrations/20261119145630_calendario_avaliacoes_auditado_20261119.sql').read_text()
# Actual baseline table definitions plus validator/audit functions. Synthetic auth/RLS only.
print(s[s.index('CREATE TABLE IF NOT EXISTS public.calendario_avaliacoes ('):s.index('DROP TRIGGER IF EXISTS trg_calendario_avaliacoes_validate')])
print("CREATE TRIGGER trg_calendario_avaliacoes_validate BEFORE INSERT OR UPDATE ON public.calendario_avaliacoes FOR EACH ROW EXECUTE FUNCTION public.calendario_avaliacoes_validate();")
print("CREATE TRIGGER trg_calendario_avaliacoes_audit AFTER INSERT OR UPDATE ON public.calendario_avaliacoes FOR EACH ROW EXECUTE FUNCTION public.calendario_avaliacoes_audit_trigger();")
s=Path('supabase/migrations/20261119155654_calendario_avaliacoes_turma_ativa_20261119.sql').read_text()
print(s[s.index('CREATE OR REPLACE FUNCTION'):])
PY_CALENDAR
psql -X -v ON_ERROR_STOP=1 -f supabase/ops/tests/school_setup_resolution_pg17_assessment_fixture.sql
if [[ "${SETUP_HTTP_FIXTURE:-0}" == 1 ]]; then
  grep -v '^CREATE FUNCTION auth.jwt()' supabase/ops/tests/school_setup_resolution_pg17_timetable_fixture.sql | psql -X -v ON_ERROR_STOP=1
else
  psql -X -v ON_ERROR_STOP=1 -f supabase/ops/tests/school_setup_resolution_pg17_timetable_fixture.sql
fi
python3 - <<'PY_TIMETABLE' | psql -X -v ON_ERROR_STOP=1
from pathlib import Path
s=Path('supabase/migrations/20271204031100_horarios_publication_guard.sql').read_text()
for name in ['horario_guard_row_lock','publish_horario_versao','upsert_quadro_horarios_versao_atomic','horario_assert_writer']:
 if name=='horario_assert_writer':s=Path('supabase/migrations/20280127000200_setup_timetable_live_session_guard.sql').read_text()
 a=s.index('CREATE OR REPLACE FUNCTION public.'+name+'('); b=s.index('AS $$',a); e=s.index('$$;',b+5); print(s[a:e+3])
PY_TIMETABLE
psql -X -v ON_ERROR_STOP=1 -f supabase/ops/tests/school_setup_resolution_pg17_teacher_repair_fixture.sql
python3 - <<'PY_TEACHER' | psql -X -v ON_ERROR_STOP=1
from pathlib import Path
base=Path('supabase/migrations/20271204034000_teacher_workload_docencia.sql').read_text()
for name in ['teacher_period_minutes','teacher_weekly_load_internal']:
 a=base.index('CREATE FUNCTION public.'+name+'('); b=base.index('AS $$',a); e=base.index('$$;',b+5); print(base[a:e+3])
s=Path('supabase/migrations/20280108000000_teacher_workload_advisory_only.sql').read_text()
a=s.index('CREATE OR REPLACE FUNCTION public.assign_professor_turma_disciplina_atomic('); b=s.index('AS $function$',a); e=s.index('$function$;',b+13); print(s[a:e+11])
PY_TEACHER
psql -X -v ON_ERROR_STOP=1 -f supabase/migrations/20280128000300_school_setup_resolution_snapshot.sql
if [[ "${SETUP_HTTP_FIXTURE:-0}" == 1 ]]; then
  psql -X -v ON_ERROR_STOP=1 -f supabase/ops/tests/curriculum_real_session_fixture.sql
  psql -X -v ON_ERROR_STOP=1 -f supabase/ops/tests/school_setup_resolution_pg17_planning_http_fixture.sql
  exit 0
fi
psql -X -v ON_ERROR_STOP=1 -f supabase/ops/tests/school_setup_resolution_pg17_assertions.sql
psql -X -v ON_ERROR_STOP=1 -f supabase/ops/tests/school_setup_resolution_pg17_deadlines.sql
python3 supabase/ops/tests/school_setup_resolution_pg17_concurrency.py
psql -X -v ON_ERROR_STOP=1 -f supabase/ops/tests/school_setup_resolution_pg17_grade_consumers.sql
psql -X -v ON_ERROR_STOP=1 -f supabase/ops/tests/school_setup_resolution_pg17_profiles.sql

psql -X -v ON_ERROR_STOP=1 -f supabase/ops/tests/school_setup_resolution_pg17_assessment_assertions.sql

python3 supabase/ops/tests/school_setup_resolution_pg17_assessment_concurrency.py

psql -X -v ON_ERROR_STOP=1 -f supabase/ops/tests/school_setup_resolution_pg17_timetable_assertions.sql

psql -X -v ON_ERROR_STOP=1 -f supabase/ops/tests/school_setup_resolution_pg17_council_assertions.sql

python3 supabase/ops/tests/school_setup_resolution_pg17_council_concurrency.py

psql -X -v ON_ERROR_STOP=1 -f supabase/ops/tests/school_setup_resolution_pg17_teacher_repair_assertions.sql

psql -X -v ON_ERROR_STOP=1 -f supabase/ops/tests/school_setup_resolution_pg17_planning_assertions.sql
