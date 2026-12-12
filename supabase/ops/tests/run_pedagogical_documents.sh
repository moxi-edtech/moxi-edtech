#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")/../../.." && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf -- "$tmp"' EXIT
python3 - "$root" "$tmp" <<'PY'
from pathlib import Path
import sys
root,tmp=map(Path,sys.argv[1:])
fence=(root/'supabase/ops/candidates/pedagogical_domain_fence.sql').read_text()
(tmp/'principal.sql').write_text(fence[fence.index('CREATE FUNCTION klasse_private.is_pedagogical_principal()'):fence.index('-- Explicitly reviewed school-keyed financial tables')])
runner=(root/'supabase/ops/tests/run_pedagogical_full_writers.sh').read_text()
runner=runner.replace('root="$(cd "$(dirname "$0")/../../.." && pwd)"',f'root="{root}"')
for path in (tmp/'principal.sql',root/'supabase/ops/tests/pedagogical_document_fixture.sql',root/'supabase/ops/candidates/pedagogical_document_contract.sql',root/'supabase/ops/tests/pedagogical_document_readers_fixture.sql',root/'supabase/ops/candidates/pedagogical_document_readers.sql',root/'supabase/ops/tests/pedagogical_document_readers_assertions.sql',root/'supabase/ops/tests/pedagogical_document_assertions.sql'):
 runner+='\n"${sql[@]}" -f "'+str(path)+'"\n'
for path in (root/'supabase/ops/tests/pedagogical_occupancy_fixture.sql',root/'supabase/ops/candidates/pedagogical_occupancy_reader.sql',root/'supabase/ops/tests/pedagogical_occupancy_assertions.sql'):
 runner+='\n"${sql[@]}" -f "'+str(path)+'"\n'
runner+='\nif "${sql[@]}" -f "'+str(root/'supabase/ops/candidates/pedagogical_document_contract.sql')+'" >"$tmp/document-replay.log" 2>&1; then exit 1; fi\ngrep -q PEDAGOGICAL_DOCUMENT_BASELINE_CHANGED "$tmp/document-replay.log"\n'
(tmp/'run.sh').write_text(runner)
PY
bash "$tmp/run.sh"
