#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")/../../.." && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf -- "$tmp"' EXIT
python3 - "$root" "$tmp" <<'PY'
from pathlib import Path
import sys
root,tmp=map(Path,sys.argv[1:])
source=(root/'supabase/ops/candidates/pedagogical_domain_fence.sql').read_text()
(tmp/'principal.sql').write_text(source[source.index('CREATE FUNCTION klasse_private.is_pedagogical_principal()'):source.index('-- Explicitly reviewed school-keyed financial tables')])
runner=(root/'supabase/ops/tests/run_pedagogical_full_writers.sh').read_text()
runner=runner.replace('root="$(cd "$(dirname "$0")/../../.." && pwd)"',f'root="{root}"')
for path in (tmp/'principal.sql',root/'supabase/ops/tests/pedagogical_agenda_fixture.sql',root/'supabase/ops/candidates/pedagogical_agenda_contract.sql',root/'supabase/ops/tests/pedagogical_agenda_assertions.sql'):
 runner+='\n"${sql[@]}" -f "'+str(path)+'"\n'
runner+='\nif "${sql[@]}" -f "'+str(root/'supabase/ops/candidates/pedagogical_agenda_contract.sql')+'" >"$tmp/agenda-replay.log" 2>&1; then exit 1; fi\ngrep -q PEDAGOGICAL_AGENDA_BASELINE_CHANGED "$tmp/agenda-replay.log"\n'
(tmp/'run.sh').write_text(runner)
PY
bash "$tmp/run.sh"
