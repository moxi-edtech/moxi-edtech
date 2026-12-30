#!/usr/bin/env bash
set -euo pipefail
# Extension to the existing synthetic school-setup PG17 fixture. Never hosted.
[[ "$PGDATABASE" == setup_resolution_fixture && ("$PGHOST" == localhost || "$PGHOST" == 127.0.0.1) ]]
psql -XAt -v ON_ERROR_STOP=1 -c "SELECT current_setting('server_version_num')::int BETWEEN 170000 AND 179999" | grep -qx t
cd "$(git rev-parse --show-toplevel)"
psql -X -v ON_ERROR_STOP=1 <<'SQL'
ALTER TABLE public.horario_slots ADD CONSTRAINT fixture_slot_pk PRIMARY KEY(id);
ALTER TABLE public.horario_slots ADD CONSTRAINT fixture_slot_tenant UNIQUE(id,escola_id);
ALTER TABLE public.professores ADD CONSTRAINT fixture_professores_id_key UNIQUE(id);
SQL
# Install exact predecessor constraints and functions in the synthetic fixture.
psql -X -v ON_ERROR_STOP=1 -f supabase/migrations/20261216030000_horario_slots_temporal_guardrails.sql
psql -X -v ON_ERROR_STOP=1 -f supabase/migrations/20260507140000_fase_4_substituicoes_professores.sql
psql -X -v ON_ERROR_STOP=1 -f supabase/ops/candidates/horario_slots_reorder_interval_v1.sql
psql -X -v ON_ERROR_STOP=1 -f supabase/ops/candidates/pedagogical_timetable_slots_manage_v1.sql
python3 - <<'PY' | psql -X -v ON_ERROR_STOP=1
from pathlib import Path
import re
s=Path('supabase/migrations/20280108000000_teacher_workload_advisory_only.sql').read_text()
m=re.search(r'CREATE OR REPLACE FUNCTION internal\.assert_teacher_duration_load\([\s\S]*?\bAS\s+(\$\w*\$)[\s\S]*?\1\s*;',s,re.I)
assert m
print(m.group(0))
PY
for candidate in foundation plan; do
  psql -X -v ON_ERROR_STOP=1 -f "supabase/ops/candidates/horario_temporal_revision_${candidate}_v1.sql"
done
# The foundation assertions require rolling back their isolated tenant data.
{ echo BEGIN\;; cat supabase/ops/tests/horario_temporal_revision_foundation_assert.sql; echo ROLLBACK\;; } | psql -X -v ON_ERROR_STOP=1
for candidate in writer readers; do
  psql -X -v ON_ERROR_STOP=1 -f "supabase/ops/candidates/horario_temporal_revision_${candidate}_v1.sql"
done
psql -X -v ON_ERROR_STOP=1 -f supabase/ops/tests/horario_temporal_revision_writer_auth_assert.sql
for use_existing_draft in true false; do
  psql -X -v ON_ERROR_STOP=1 -v existing_draft="$use_existing_draft"     -f supabase/ops/tests/horario_temporal_revision_writer_invariants_assert.sql
done
python3 supabase/ops/tests/horario_temporal_revision_writer_security.py
