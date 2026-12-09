#!/usr/bin/env bash
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
psql -XAt -v ON_ERROR_STOP=1 -c "SELECT current_setting('server_version_num')::int / 10000" | grep -qx 17
awk '{ print } /^COMMIT;$/ { exit }' supabase/ops/tests/atomic_enrollment_tuition_sync.sql | psql -X -v ON_ERROR_STOP=1
psql -X -v ON_ERROR_STOP=1 -f supabase/ops/tests/financeiro_reaplicar_preco_concurrency_fixture.sql
psql -X -v ON_ERROR_STOP=1 -f supabase/ops/tests/financeiro_reaplicar_preco_start_fixture.sql
python3 - <<'PY' | psql -X -v ON_ERROR_STOP=1
from pathlib import Path
for path,name,tag in [
 ('supabase/migration_candidates/import_financial_start_pending.sql','financeiro.gerar_carnet_anual','$function$'),
 ('supabase/migration_candidates/import_financial_start_pending.sql','public.financeiro_reaplicar_preco_v1','$function$'),
 ('supabase/migrations/20261207172221_financeiro_taxas_propinas_ssot_v1.sql','public.financeiro_resolver_preco_v1','$resolver$'),
]:
 s=Path(path).read_text();a=s.index('CREATE OR REPLACE FUNCTION '+name+'(');b=s.index('AS '+tag,a)+len('AS '+tag);e=s.index(tag+';',b);print(s[a:e+len(tag)+1])
PY
psql -X -v ON_ERROR_STOP=1 -f supabase/migration_candidates/financeiro_start_only_v1.sql
psql -X -v ON_ERROR_STOP=1 -f supabase/ops/tests/financeiro_reaplicar_preco_start_assertions.sql
