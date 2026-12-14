#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")/../../.." && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf -- "$tmp"' EXIT
python3 - "$root" "$tmp" <<'PY'
from pathlib import Path
import sys
root,tmp=map(Path,sys.argv[1:])
sys.path.insert(0,str(root/'supabase/ops/tests'))
from pedagogical_artifact_boundary_fixture import sql as boundary_sql
(tmp/'boundary.sql').write_text(boundary_sql(root))
fence=(root/'supabase/ops/candidates/pedagogical_domain_fence.sql').read_text()
(tmp/'principal.sql').write_text(fence[fence.index('CREATE FUNCTION klasse_private.is_pedagogical_principal()'):fence.index('-- Explicitly reviewed school-keyed financial tables')])
runner=(root/'supabase/ops/tests/run_pedagogical_full_writers.sh').read_text().replace('root="$(cd "$(dirname "$0")/../../.." && pwd)"',f'root="{root}"')
for path in [tmp/'principal.sql',root/'supabase/ops/tests/pedagogical_document_fixture.sql',root/'supabase/ops/candidates/pedagogical_document_contract.sql',root/'supabase/ops/tests/pedagogical_agenda_fixture.sql',root/'supabase/ops/candidates/pedagogical_agenda_contract.sql',tmp/'boundary.sql',root/'supabase/ops/candidates/pedagogical_document_agenda_read_policies.sql',root/'supabase/ops/tests/pedagogical_artifact_policy_assertions.sql']:
 runner+='\n"${sql[@]}" -f "'+str(path)+'"\n'
(tmp/'run.sh').write_text(runner)
PY
bash "$tmp/run.sh"
