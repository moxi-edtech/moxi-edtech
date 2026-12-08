"""Extract only existing reference definitions, never replay the ledger."""
from pathlib import Path
import re

root = Path(__file__).resolve().parents[1] / "migrations"
def body(filename, name):
    s = (root / filename).read_text()
    matches = re.findall(r"CREATE OR REPLACE FUNCTION public\." + re.escape(name) + r"\(.*?\n\$\$;", s, re.S)
    assert len(matches) == 1, (filename, name)
    print(matches[0])
body("20260310000024_update_safe_auth_uid.sql", "safe_auth_uid")
for name in ("is_super_admin", "is_global_admin", "check_super_admin_role"):
    body("20280126000200_school_staff_effective_read_scope.sql", name)
body("20271112060000_balcao_secretaria_role_aliases.sql", "user_has_role_in_school")
body("20280126000300_school_staff_session_guard.sql", "klasse_auth_session_live")
source = (root / "20270511130000_create_school_branding_bucket.sql").read_text()
for role in ("insert", "update", "delete"):
    matches = re.findall(r"CREATE POLICY school_branding_" + role + r"\b.*?;", source, re.S)
    assert len(matches) == 1
    print(matches[0])
print("CREATE POLICY klasse_live_session_guard ON storage.objects AS RESTRICTIVE FOR ALL TO authenticated USING ((SELECT public.klasse_auth_session_live())) WITH CHECK ((SELECT public.klasse_auth_session_live()));")
