#!/usr/bin/env bash
# Reproduce e662, then verify containment. No hosted credentials or migration replay.
set -euo pipefail
root="$(cd "$(dirname "$0")/../../.." && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf -- "$tmp"' EXIT
python3 - "$root" "$tmp" <<'PYINNER'
from pathlib import Path
import sys
root,tmp=map(Path,sys.argv[1:])
tests=root/'supabase/ops/tests'
doc=(root/'docs/security/pedagogical-closure-queue-approval-e662.md').read_text()
diff=doc.split('@@ -0,0 +1,94 @@\n',1)[1].split('\n```',1)[0]
(tmp/'approved.sql').write_text('\n'.join(x[1:] for x in diff.splitlines() if x.startswith('+'))+'\n')
fence=(root/'supabase/ops/candidates/pedagogical_domain_fence.sql').read_text()
# Load the exact canonical principal and domain helpers, not authorization mocks.
(tmp/'principal.sql').write_text(fence[fence.index('CREATE FUNCTION klasse_private.is_pedagogical_principal()'):fence.index('-- Explicitly reviewed school-keyed financial tables')])
runner=(tests/'run_pedagogical_full_writers.sh').read_text()
runner=runner.replace('root="$(cd "$(dirname "$0")/../../.." && pwd)"',f'root="{root}"')
for f in (tests/'pedagogical_closure_queue_fixture.sql',root/'supabase/migrations/20261202090000_create_fechamento_academico_jobs.sql',root/'supabase/migrations/20271029235924_guard_fechamento_academico_jobs_rls.sql',tests/'pedagogical_closure_queue_baseline.sql',tmp/'principal.sql',tmp/'approved.sql'):
 runner+='\n"${sql[@]}" -f "'+str(f)+'"\n'
runner+=f'''
if "${{sql[@]}}" -f "{tests/'pedagogical_closure_queue_integrity_assertions.sql'}" >"$tmp/e662.log" 2>&1; then
 echo 'FAIL: historical e662 regression not reproduced'; exit 1
fi
grep -q 'UNVERIFIED_ANNUAL_COMPLETION_ACCEPTED=t; UNVERIFIED_STEP_COMPLETION_ACCEPTED=t' "$tmp/e662.log"
grep -q 'ERROR:  UNVERIFIED_QUEUE_COMPLETION_ACCEPTED' "$tmp/e662.log"
echo 'EXPECTED NEGATIVE TEST: reproduced historical e662 vulnerability before containment (disposable PG17 only)'
cat "$tmp/e662.log"
"${{sql[@]}}" -f "{root/'supabase/ops/candidates/pedagogical_closure_queue_write_fence.sql'}"
"${{sql[@]}}" -f "{tests/'pedagogical_closure_queue_fence_assertions.sql'}"
if "${{sql[@]}}" -f "{root/'supabase/ops/candidates/pedagogical_closure_queue_write_fence.sql'}" >"$tmp/fence-replay.log" 2>&1; then
 echo 'FAIL: queue fence replay accepted'; exit 1
fi
grep -q PEDAGOGICAL_CLOSURE_QUEUE_FENCE_BASELINE_CHANGED "$tmp/fence-replay.log"
'''
(tmp/'run.sh').write_text(runner)
PYINNER
bash "$tmp/run.sh"
