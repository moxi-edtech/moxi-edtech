#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")/../../.." && pwd)"
: "${PGURL:?Set PGURL to a disposable PostgreSQL 17 database}"
# This runner is deliberately isolated: refuse all databases except the CI fixture.
psql "$PGURL" -X -v ON_ERROR_STOP=1 <<'SQL'
DO $$ BEGIN
 IF current_database() <> 'raa_period_fixture' THEN RAISE EXCEPTION 'DISPOSABLE_FIXTURE_REQUIRED'; END IF;
END $$;
CREATE SCHEMA internal;
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN;
CREATE ROLE klasse_curriculum_writer NOLOGIN;
SQL
# Extract only the actual pure helper definitions from the candidate. Never run
# installation or replay migrations in this minimal fixture.
python3 - "$root" <<'PY' | psql "$PGURL" -X -v ON_ERROR_STOP=1
from pathlib import Path
import sys
root = Path(sys.argv[1])
for file, name in [
    ("raa_general_period_contract_v1.sql", "raa_general_period_components_v1"),
    ("raa_general_period_readers_v1.sql", "raa_general_period_summary_v1"),
    ("raa_general_period_document_rows_v1.sql", "raa_general_exam_final_from_percurso_v1"),
    ("raa_general_period_document_rows_v1.sql", "raa_general_final_score_v1"),
]:
    text = (root/"supabase"/"migration_candidates"/file).read_text()
    start = text.index("CREATE FUNCTION internal."+name+"(")
    end = text.index("END $$;", start)+len("END $$;")
    print(text[start:end])
PY
psql "$PGURL" -X -v ON_ERROR_STOP=1 -f "$root/supabase/ops/tests/raa_general_period_components_v1.sql"
psql "$PGURL" -X -v ON_ERROR_STOP=1 -f "$root/supabase/ops/tests/raa_general_period_summary_v1.sql"
psql "$PGURL" -X -v ON_ERROR_STOP=1 -f "$root/supabase/ops/tests/raa_general_period_final_v1.sql"
echo RAA_GENERAL_PERIOD_HELPERS_PASSED
