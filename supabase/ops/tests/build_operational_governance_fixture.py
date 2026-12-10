"""Extract only exact installed function definitions for disposable contract tests."""
from pathlib import Path
import re
import hashlib
ROOT = Path(__file__).resolve().parents[3]
def extract(filename, name):
    source = (ROOT / "supabase/migrations" / filename).read_text()
    match = re.search(r"CREATE OR REPLACE FUNCTION " + re.escape(name) + r"\(.*?AS (\$[a-z_]*\$).*?\1;", source, re.S | re.I)
    if not match:
        raise RuntimeError(f"Missing fixture definition: {name}")
    return match.group(0)
clone = extract("20260510000008_rpc_clone_academic_structure.sql", "public.clone_academic_structure_v1").replace("ON CONFLICT (turma_id, disciplina_id) DO NOTHING", "ON CONFLICT (escola_id, turma_id, curso_matriz_id) DO NOTHING")
assert hashlib.md5(clone.split("AS $$", 1)[1].rsplit("$$;", 1)[0].encode()).hexdigest() == "b2f805e610999e5b744a17c5474cbf9c"
readiness = extract("20261207233227_school_readiness_tenant_hardening.sql", "public.get_school_operational_readiness")
assert hashlib.md5(readiness.split("AS $guarded$", 1)[1].rsplit("$guarded$;", 1)[0].encode()).hexdigest() == "dd5b07f3b56d69007a773699b27c30a9"
Path(__file__).with_name("operational_governance_installed_functions_fixture.generated.sql").write_text(clone + "\n" + extract("20260804190000_prepare_curriculum_before_rollover.sql", "public.clone_academic_structure_v2") + "\n" + readiness + "\n")
