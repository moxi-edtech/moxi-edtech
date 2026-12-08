"""Exact independent incremental scope; no historical migrations changed."""
import hashlib
import os
from pathlib import Path
import subprocess

allowed = set([
    ".github/workflows/klasse-connect-full-schema.yml",
    ".github/workflows/portal-visual-fixtures.yml",
    ".github/workflows/super-admin-diagnostics-full-schema.yml",
    ".github/workflows/super-admin-incremental-contracts.yml",
    "apps/web/src/app/api/inngest/route.ts",
    "apps/web/scripts/visual/portal-context-sheets.mjs",
    "apps/web/src/app/api/super-admin/onboarding/[id]/email-notifications/route.ts",
    "apps/web/src/components/super-admin/CrmEmailHistory.tsx",
    "apps/web/src/components/super-admin/SchoolMessages.tsx",
    "apps/web/src/emails/KlasseLifecycleReminderEmail.tsx",
    "apps/web/src/inngest/functions/crm-email-notifications.ts",
    "apps/web/src/lib/crm/email-notification.ts",
    "apps/web/src/lib/mailer.ts",
    "apps/web/src/lib/server/crm-email-worker.ts",
    "apps/web/tests/unit/crm-email-notifications.spec.ts",
    "docs/crm-email-notifications.md",
    "scripts/ci/verify-crm-email-incremental-scope.py",
    ".githooks/pre-push",
    "scripts/check-no-secrets.sh",
    "scripts/check-no-secrets.test.mjs",
    "supabase/migrations/20280125000300_crm_email_notifications.sql",
    "supabase/ops/tests/crm_email_notifications_contract.sql",
    "supabase/ops/tests/run_crm_email_notifications_contract.sh"
])
expected = {'supabase/migrations/20280125000300_crm_email_notifications.sql': '602f379d786df6dc8c452510eb8109895578b70d7b3b0dc33d197c228f25c832'}
base = os.environ["BASE_SHA"]
head = os.environ["HEAD_SHA"]
changes = subprocess.check_output(["git", "diff", "--name-status", "--no-renames", "-z", base + "..." + head]).decode().split("\0")
assert changes.pop() == ""
assert len(changes) % 2 == 0
diff = dict(zip(changes[1::2], changes[::2]))
assert not set(diff) - allowed, sorted(set(diff) - allowed)
assert {path:status for path,status in diff.items() if path.startswith("supabase/migrations/")} == {path:"A" for path in expected}
assert all(status in ("A","M") for status in diff.values())
for path, digest in expected.items():
    assert hashlib.sha256(Path(path).read_bytes()).hexdigest() == digest, path
print("PASS: exact incremental scope and SQL hashes; no history modified")
