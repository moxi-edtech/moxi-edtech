#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")/../../.." && pwd)"
: "${PGURL:?Disposable PostgreSQL 17 required}"
p=(psql "$PGURL" -X -v ON_ERROR_STOP=1)
"${p[@]}" -c "DO \$\$ BEGIN IF current_database()<>'pedagogical_period_fixture' OR current_setting('server_version_num')::int/10000<>17 THEN RAISE EXCEPTION 'DISPOSABLE_PG17_REQUIRED'; END IF; END \$\$;"
"${p[@]}" -f "$root/supabase/ops/tests/bootstrap_notas_writer_minimal.sql" -f "$root/supabase/ops/tests/pedagogical_grade_period_fixture.sql"
python3 - "$root" <<'PY' | "${p[@]}"
from pathlib import Path
import sys
root=Path(sys.argv[1])
s=(root/'supabase/migration_candidates/raa_general_period_contract_v1.sql').read_text()
a=s.index('CREATE FUNCTION internal.raa_general_period_components_v1(')
b=s.index('END $$;',a)+len('END $$;')
print(s[a:b])
s=(root/'supabase/ops/candidates/pedagogical_grade_entry.sql').read_text()
for name, end in [('klasse_private.pedagogical_grade_entry_context','END $ctx$;'),('klasse_private.pedagogical_grade_entry_read','END $entry$;'),('public.lancar_notas_batch','END;\n$function$;'),('public.klasse_professor_grade_save_v1','END $function$;')]:
    a=s.index('FUNCTION '+name+'(')
    a=s.rfind('CREATE ',0,a)
    b=s.index(end,a)+len(end)
    print(s[a:b])
PY
"${p[@]}" -f "$root/supabase/ops/tests/pedagogical_grade_period_assert.sql"

"${p[@]}" -f "$root/supabase/ops/candidates/pedagogical_individual_grade_entry_v1.sql" -f "$root/supabase/ops/tests/pedagogical_grade_period_individual.sql"
"${p[@]}" -f "$root/supabase/ops/candidates/pedagogical_grade_general_class_guard_v1.sql" -f "$root/supabase/ops/candidates/pedagogical_grade_grid_availability_v1.sql"
"${p[@]}" -f "$root/supabase/ops/candidates/pedagogical_grade_roster_alphabetic_v1.sql" -f "$root/supabase/ops/tests/pedagogical_grade_period_alphabetic_roster.sql"

# Alphabetic fixture previously installed this normalizer only inside its rolled-back transaction.
"${p[@]}" -c "CREATE OR REPLACE FUNCTION public.normalize_search_text(VARIADIC parts text[]) RETURNS text LANGUAGE sql IMMUTABLE AS \$\$SELECT lower(btrim(array_to_string(parts,' ')))\$\$;"
"${p[@]}" -f "$root/supabase/ops/candidates/pedagogical_technical_quarterly_grid_v1.sql" -f "$root/supabase/ops/tests/pedagogical_grade_period_assert.sql" -f "$root/supabase/ops/tests/pedagogical_grade_period_technical.sql"
