"""PR #633: exact six forward migrations, no changes to historical or unrelated schema."""
import hashlib
import os
from pathlib import Path
import re
import subprocess

EXPECTED = {
    "20280129000000_operational_school_settings.sql": "e5433ca93dd208b3e7f194c15c8deb27fa875d36a136a10af112c7047d616383",
    "20280130000000_academic_support_authority.sql": "d86731fcf784228886bc6b36ef57ffe4c1ff08e1a52b18bdac44b1215f37b574",
    "20280131000000_family_lookup_auth_schema_compatibility.sql": "782273187aed0518b978182eabe72db178e8502ffeb6d5174da8ebf1c4fb1dfc",
    "20280201000000_academic_support_http_conflict.sql": "354f34ff9996e6860c25bd622320a82a9ca019361a44f658f4a91b1c1c4b4f4d",
    "20280202000000_school_operational_governance.sql": "3738a244a79f27182326b5c14ebee199b55f1dee5b2253d58794f3adc993b630",
    "20280203000000_operational_governance_authority.sql": "49a6047e5d17d614eeb70332f2f056bbb669899f5d5b9c123b939f378736989d",
}
base, head = (os.environ[key] for key in ("BASE_SHA", "HEAD_SHA"))
for ref in (base, head):
    if not re.fullmatch(r"[0-9a-f]{40}", ref):
        raise SystemExit("Invalid immutable PR ref")

def git(*args):
    return subprocess.check_output(["git", *args])

# Compare actual base to head: no divergence can conceal a historical deletion.
if subprocess.run(["git", "merge-base", "--is-ancestor", base, head]).returncode:
    raise SystemExit("Reconcile with the exact base before incremental validation")
changes = git("diff", "--name-status", "--no-renames", base, head, "--", "supabase/migrations").decode().splitlines()
expected = ["A\tsupabase/migrations/" + name for name in sorted(EXPECTED)]
if changes != expected:
    raise SystemExit(f"Unexpected migration scope: {changes}")
unrelated = git("diff", "--name-only", base, head, "--",
                "services/klasse-connect", "supabase/ops/tests/super_admin_diagnostics*",
                "supabase/ops/tests/super_admin_operational*", "supabase/ops/tests/balcao*replay*.py",
                "supabase/config.toml", "supabase/seed.sql").decode().strip()
if unrelated:
    raise SystemExit("Unrelated schema/service changes require their original contract: " + unrelated)
for name, digest in EXPECTED.items():
    path = "supabase/migrations/" + name
    candidate = git("show", f"{head}:{path}")
    if hashlib.sha256(candidate).hexdigest() != digest or Path(path).read_bytes() != candidate:
        raise SystemExit("Reviewed SQL drift: " + path)
print("Six byte-pinned forward migrations verified; no historical or unrelated changes.")
