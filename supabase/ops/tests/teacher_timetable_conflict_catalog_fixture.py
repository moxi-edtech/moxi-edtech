"""Load the already-installed #752 writer definitions into a disposable fixture.
Not a migration; do not run against hosted or persistent databases.
The successor candidate independently checks the production body digests.
"""
import os
from pathlib import Path
assert os.environ.get("PGDATABASE") == "setup_resolution_fixture"
source = Path("supabase/ops/candidates/pedagogical_first_assignment_timetable_sync_v1.sql").read_text()
marker = "CREATE OR REPLACE FUNCTION public.assign_professor_turma_disciplina_atomic("
assert source.count(marker) == 1
assert source.rstrip().endswith("COMMIT;")
print("BEGIN;\n" + source[source.index(marker):])
