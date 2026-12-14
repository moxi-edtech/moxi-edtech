"""PR #676: fail-closed, forward-only academic SQL scope. No database replay."""
import hashlib
import os
from pathlib import Path
import re
import subprocess

EXPECTED = {
    'supabase/migrations/20280129063700_pautas_lote_cancel_fence.sql': '40e4fa537488c7f0aef1b78e6ebc2ddca47f08e90f0e29165539bd77082e638d',
    'supabase/migrations/20280204064100_professor_grade_save_transaction.sql': '0356f3293e35b6dcd6b2581cd00740fa7ae8550272aac7da0c89d51ca6d15a35',
    'supabase/migrations/20280205000000_aluno_boletim_acompanhamento.sql': 'b710b898b5bc4e202b61fe6d2591d8d6f8702813e8be7266c326fb0a485014eb',
    'supabase/ops/candidates/notification_recipient_scope.sql': 'da71b666c9bc6f98c45dac0582495800f34c24a68c1fcee9d9c1a75296a89053',
    'supabase/ops/candidates/pedagogical_student_results_read.sql': '97c6d75cfd7d39d362de74795f439d65efc04955bafd6a25467782a5f70370fe',
    'supabase/ops/candidates/professor_attendance_atomic_retry.sql': 'dba0768b497fb7f9758d854bbfe80a823da999b2c7d99d2aff5e8cb3460795dc',
    'supabase/ops/candidates/professor_attendance_period_serialization.sql': '9938e1b448bc91da0451c93369a462b98a679a89ca6e35c6af261673d21fdb3c',
    'supabase/ops/candidates/professor_lesson_plan_lifecycle_guard.sql': '8dd04bc66c9218519b72328d699e71f8c45cc0379dc69c51e2660af66d9fa257',
    'supabase/ops/candidates/professor_lesson_plan_private_read.sql': '1bfc72b24fda1ef7acf01e7b945737ca70991f36ded4e03d36dd92e467f23f1c',
    'supabase/ops/candidates/school_daily_execution_read.sql': 'e718d3d0a1d800807ab727bba657aebe2a4046dff89ce70eaf982c3d38c06bb3',
    'supabase/ops/candidates/school_grade_progress_read.sql': '24c7853349421e225bca78e4ff58f2c61930e545ef767ac5e6bce40c28908260',
    'supabase/ops/candidates/school_reopening_review_atomic.sql': '02c9ff46b4ca0e844bf4243e4a0699be8c924cf8f3b1be29dc7e2049f02b561d',
    'supabase/ops/candidates/school_reopening_review_read.sql': '95c757b3fdcba6b9e77107cb5b9d17776d5c5376e73fa5225d0bc213328aa430',
    'supabase/ops/candidates/teacher_assignment_autonomy.sql': '447f9c35ac53ad9b1774a9e97a4ab15959307226c4f5d67263a81d9aa7f98620',
}

def git(*args):
    return subprocess.check_output(["git", *args])

base, head = (os.environ[k] for k in ("BASE_SHA", "HEAD_SHA"))
for ref in (base, head):
    if not re.fullmatch(r"[0-9a-f]{40}", ref):
        raise SystemExit("Invalid immutable PR ref")
subprocess.run(["git", "merge-base", "--is-ancestor", base, head], check=True)
if git("diff", "--name-only", head, "HEAD"):
    raise SystemExit("Checkout diverges from reviewed head")
changed = git("diff", "--name-status", "--no-renames", base, head, "--",
              "supabase/migrations", "supabase/ops/candidates",
              "supabase/migration_candidates", "supabase/migration_drafts").decode().splitlines()
if set(changed) != {"A\t" + p for p in EXPECTED}:
    raise SystemExit("Unexpected SQL scope: " + repr(changed))
for path, digest in EXPECTED.items():
    content = git("show", head + ":" + path)
    if hashlib.sha256(content).hexdigest() != digest or Path(path).read_bytes() != content:
        raise SystemExit("Unreviewed SQL bytes: " + path)
# The displaced full-schema suites cover Connect and Super Admin diagnostics.
# Their implementation and replay harness must remain identical to main.
unchanged = [
    "services/klasse-connect", "apps/web/src/app/api/super-admin",
    "apps/web/src/app/super-admin", "apps/web/src/components/super-admin",
    "supabase/ops/tests/balcao_finance_replay_compat.py",
    "supabase/ops/tests/balcao_full_replay_assert.py",
    "supabase/ops/tests/super_admin_diagnostics_contract.py",
    "supabase/ops/tests/super_admin_diagnostics_rest_contract.sh",
    ".github/workflows/klasse-connect-provisioning.yml",
    ".github/workflows/super-admin-incremental-contracts.yml",
]
subprocess.run(["git", "diff", "--exit-code", base, head, "--", *unchanged], check=True)
print("PASS: exact 3 incremental migrations, 11 SQL candidates; historical SQL and displaced service contracts unchanged")
