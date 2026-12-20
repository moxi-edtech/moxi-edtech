"""Load exact current dependency bodies into a disposable PG17 fixture.
No historical replay or hosted access. The old migration's hash preflight
is not replayed: its installed state is the fixture baseline.
"""
from pathlib import Path
import re
import sys

root = Path(__file__).resolve().parents[2] / "migrations"
def body(filename, name, delimiter):
    text = (root / filename).read_text()
    pattern = rf"CREATE OR REPLACE FUNCTION {re.escape(name)}\(.*?\n{re.escape(delimiter)};"
    matches = re.findall(pattern, text, re.S)
    assert len(matches) == 1, (filename, name, len(matches))
    print(matches[0])

body("20280126000300_school_staff_session_guard.sql", "public.klasse_auth_session_live", "$$")
for name in ("is_super_admin", "is_global_admin", "check_super_admin_role"):
    body("20280126000200_school_staff_effective_read_scope.sql", "public." + name, "$$")
body("20260805100000_fix_rollover_class_mapping_and_idempotency.sql", "public.turma_classe_numero", "$$")
body("20271029235928_med_year_activation_readiness.sql", "internal.med_year_readiness", "$readiness$")
body("20271029235929_guard_med_initial_year.sql", "internal.guard_med_year_activation", "$$")
body("20271029235930_bootstrap_med_terms_on_new_school.sql", "internal.bootstrap_new_school_med_terms", "$$")
print("CREATE TRIGGER trg_guard_med_year_activation BEFORE INSERT OR UPDATE OF ativo ON public.anos_letivos FOR EACH ROW EXECUTE FUNCTION internal.guard_med_year_activation();")
print("CREATE TRIGGER trg_bootstrap_new_school_med_terms AFTER INSERT ON public.anos_letivos FOR EACH ROW EXECUTE FUNCTION internal.bootstrap_new_school_med_terms();")
authority = (root / "20261207093613_academic_year_authority_575.sql").read_text()
anchor = "CREATE OR REPLACE FUNCTION public.aplicar_calendario_med_canonico_v1("
assert authority.count(anchor) == 1
print(authority[authority.index(anchor):])
