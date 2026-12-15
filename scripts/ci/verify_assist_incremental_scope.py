"""Owner-authorised #694: exact forward scope, no historical replay.
Hosted evidence is specific to these reviewed candidate blobs. A changed SQL
body requires a new rollback validation and renewed hash pin.
"""
import os
import subprocess
from pathlib import Path
base=os.environ["BASE_SHA"]
head=os.environ["HEAD_SHA"]
def git(*args):return subprocess.check_output(["git",*args],text=True).strip()
expected={
    "supabase/migrations/20280206000100_canonical_tuition_readiness.sql":"64202eb8a4487f96fde6e96fd7d319be30203358",
    "supabase/migrations/20280207000100_assist_domain_intelligence.sql":"e635835af3510b5caa6258261cc012cc1d863144",
    "supabase/migrations/20280208000100_assist_assignment_event.sql":"16f5462849c2afb1dfef82b4f4170e0828e6b9b4",
    "supabase/migrations/20280208000200_assist_assignment_atomic.sql":"24e3c17ab31b43106f50d01c09b969170631f775",
}
actual=git("diff","--name-status","--no-renames",f"{base}...{head}","--","supabase/migrations")
assert actual.splitlines()==["A\t"+p for p in expected],actual
for path,sha in expected.items():
    assert git("hash-object",path)==sha,"Candidate changed; repeat hosted rollback validation: "+path
# The previously failing domains must retain their existing runtime tests
# and actual SQL/HTTP source contracts. This is not a blanket replay exception.
for path in ["services/klasse-connect/","supabase/ops/tests/super_admin_diagnostics_rpc_access.sql",
             "supabase/ops/tests/super_admin_diagnostics_contract.py","supabase/ops/tests/super_admin_diagnostics_rest_contract.sh",
             "supabase/ops/tests/super_admin_operational_fixture.sql","supabase/ops/tests/super_admin_operational_assert.sql"]:
    assert not git("diff","--name-only",f"{base}...{head}","--",path),"Unrelated contract changed: "+path
print("PASS exact four forward migrations; historical and Connect/diagnostics contracts unchanged")
