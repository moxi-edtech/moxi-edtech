#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")/../../.." && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf -- "$tmp"' EXIT
python3 - "$root" "$tmp" <<'PYINNER'
from pathlib import Path
import sys
root,tmp=map(Path,sys.argv[1:])
tests=root/'supabase/ops/tests'
fence=(root/'supabase/ops/candidates/pedagogical_domain_fence.sql').read_text()
(tmp/'principal.sql').write_text(fence[fence.index('CREATE FUNCTION klasse_private.is_pedagogical_principal()'):fence.index('-- Explicitly reviewed school-keyed financial tables')])
runner=(tests/'run_pedagogical_full_writers.sh').read_text()
runner=runner.replace('root="$(cd "$(dirname "$0")/../../.." && pwd)"',f'root="{root}"')
for f in (tests/'pedagogical_closure_queue_fixture.sql',root/'supabase/migrations/20261202090000_create_fechamento_academico_jobs.sql',root/'supabase/migrations/20261204130000_fechamento_async_telemetry_indexes.sql',root/'supabase/migrations/20271029235924_guard_fechamento_academico_jobs_rls.sql',tests/'pedagogical_closure_queue_baseline.sql',tmp/'principal.sql',root/'supabase/ops/candidates/pedagogical_closure_queue_write_fence.sql',root/'supabase/ops/candidates/pedagogical_closure_trusted_queue.sql',root/'supabase/ops/candidates/pedagogical_closure_queue_read_scope.sql',root/'supabase/ops/candidates/pedagogical_closure_overview_reader.sql',tests/'pedagogical_trusted_queue_assertions.sql'):
 runner+='\n"${sql[@]}" -f "'+str(f)+'"\n'
(tmp/'run.sh').write_text(runner)
PYINNER
bash "$tmp/run.sh"
