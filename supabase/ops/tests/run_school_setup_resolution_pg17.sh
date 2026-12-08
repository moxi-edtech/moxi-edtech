#!/usr/bin/env bash
set -euo pipefail
# Only on a newly-created disposable database; never replay historical migrations.
cd "$(git rev-parse --show-toplevel)"
psql -X -v ON_ERROR_STOP=1 -f supabase/ops/tests/school_setup_resolution_pg17_fixture.sql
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
src=Path('supabase/migration_candidates/curriculum_template_first_atomic.sql').read_text()
a=src.index('CREATE OR REPLACE FUNCTION public.curriculo_install_orchestrated(')
b=src.index('$function$;',src.index('AS $function$',a))+len('$function$;')
print(src[a:b])
print("REVOKE EXECUTE ON FUNCTION public.upsert_bulk_periodos_letivos(uuid,jsonb) FROM PUBLIC,anon; GRANT EXECUTE ON FUNCTION public.upsert_bulk_periodos_letivos(uuid,jsonb) TO authenticated;")
print("REVOKE ALL ON FUNCTION public.get_school_setup_overview(uuid,integer) FROM PUBLIC,anon,authenticated,service_role; GRANT EXECUTE ON FUNCTION public.get_school_setup_overview(uuid,integer) TO authenticated,service_role;")
PY
psql -X -v ON_ERROR_STOP=1 -f supabase/ops/tests/school_setup_resolution_pg17_grade_fixture.sql
psql -X -v ON_ERROR_STOP=1 -f supabase/migrations/20280128000300_school_setup_resolution_snapshot.sql
psql -X -v ON_ERROR_STOP=1 -f supabase/ops/tests/school_setup_resolution_pg17_assertions.sql
psql -X -v ON_ERROR_STOP=1 -f supabase/ops/tests/school_setup_resolution_pg17_deadlines.sql
python3 supabase/ops/tests/school_setup_resolution_pg17_concurrency.py
psql -X -v ON_ERROR_STOP=1 -f supabase/ops/tests/school_setup_resolution_pg17_grade_consumers.sql
psql -X -v ON_ERROR_STOP=1 -f supabase/ops/tests/school_setup_resolution_pg17_profiles.sql

# Separate schema for the installed curriculum writer and its exact predecessor.
# Roles are cluster-wide; the database itself is newly created.
createdb school_setup_contextual_class_fixture
export PGDATABASE=school_setup_contextual_class_fixture
psql -X -v ON_ERROR_STOP=1 -v reuse_roles=1 -f supabase/ops/tests/curriculum_template_first_atomic_fixture.sql
psql -X -v ON_ERROR_STOP=1 -f supabase/ops/tests/school_setup_resolution_pg17_class_fixture.sql
sed -n '/^-- BEGIN CONTEXTUAL CURRICULUM INSTALL$/,/^-- END CONTEXTUAL CURRICULUM INSTALL$/p' supabase/migrations/20280128000300_school_setup_resolution_snapshot.sql | psql -X -v ON_ERROR_STOP=1
psql -X -v ON_ERROR_STOP=1 -f supabase/ops/tests/school_setup_resolution_pg17_class.sql
python3 supabase/ops/tests/school_setup_resolution_pg17_class_concurrency.py
