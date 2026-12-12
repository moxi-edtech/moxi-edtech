"""Emit an existing-boundary fixture, never install hosted prerequisites."""
from pathlib import Path
def sql(root:Path,real_polo=False):
    augment=(root/"supabase/ops/tests/pedagogical_artifact_boundary_fixture.sql").read_text()
    if real_polo:
        augment=augment.replace("CREATE OR REPLACE FUNCTION cc_security.is_enforced(uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT true $$;","")
    if not real_polo:
        # PG17-only operation double. Real HTTP setup must use the installed
        # Storage helper, never a fixture function or caller-supplied setting.
        augment += """
CREATE FUNCTION storage.allow_any_operation(text[]) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT coalesce(nullif(current_setting('test.storage_operation',true),'')=ANY($1),false)
$$;
"""
    readers=(root/"supabase/ops/candidates/pedagogical_private_read_contracts.sql").read_text()
    fences=(root/"supabase/ops/candidates/pedagogical_raw_read_and_artifact_boundary.sql").read_text()
    fences=fences[fences.index("-- RLS is row-level:"):fences.index("NOTIFY pgrst")]
    boundary=(root/"supabase/ops/candidates/pedagogical_private_read_activation.sql").read_text()
    boundary=boundary[boundary.index("CREATE FUNCTION klasse_private.pedagogical_read_boundary_ready()"):boundary.index("DO $boundary_preflight$")]
    boundary=boundary.replace("CREATE FUNCTION klasse_private.pedagogical_read_boundary_ready()","CREATE OR REPLACE FUNCTION klasse_private.pedagogical_read_boundary_ready()",1)
    return augment+"\n"+readers+"\n"+fences+"\n"+boundary+"\nDO $$ BEGIN IF klasse_private.pedagogical_read_boundary_ready() IS DISTINCT FROM true THEN RAISE EXCEPTION 'FIXTURE_REAL_BOUNDARY_NOT_READY'; END IF; END $$;\n"
if __name__=="__main__":
    print(sql(Path(__file__).resolve().parents[3]))
