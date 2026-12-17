"""Prepare a reduced domain schema in EMPTY local Supabase, preserving real Auth/Storage.
Canonical function bodies are reused; reporting must identify the PDF/readiness doubles.
Never runs against a hosted URL. No assertions, fake auth.uid(), fake JWT or fake sessions.
"""
import json,re,subprocess,sys
from pathlib import Path
from urllib.parse import urlparse
root=Path(__file__).resolve().parents[3]
state=json.loads(subprocess.check_output(["supabase","status","-o","json"],text=True))
db=state["DB_URL"]
assert urlparse(db).hostname in {"127.0.0.1","localhost","::1"}
def install(text):
    subprocess.run(["psql",db,"-Xq","-v","ON_ERROR_STOP=1"],input=text,text=True,check=True,stdout=subprocess.DEVNULL)
def install_storage_owner(text):
    # The local CLI's postgres role does not own storage.objects. Use the
    # disposable database container's maintenance role for schema setup only;
    # do not transfer Storage ownership, grant privileges to app roles or
    # bypass any actor-facing test. The fixed project name is CI-only.
    container = "supabase_db_pedagogical-domains"
    project = Path.cwd().name
    if project != "pedagogical-domains":
        raise RuntimeError("Storage setup requires the dedicated disposable project")
    identity = subprocess.check_output(["docker", "inspect", "--format", "{{.Name}}", container], text=True).strip()
    if identity != "/" + container:
        raise RuntimeError("Unexpected disposable database container")
    subprocess.run(["docker", "exec", "-i", container, "sh", "-ec", 'export PGPASSWORD="${POSTGRES_PASSWORD:?disposable database password missing}"; exec psql -w -U supabase_admin -d postgres -Xq -v ON_ERROR_STOP=1'], input=text, text=True, check=True, stdout=subprocess.DEVNULL)
def read(path):return (root/path).read_text()
assert subprocess.check_output(["psql",db,"-XAt","-c","SELECT to_regclass('public.escolas') IS NULL"],text=True).strip()=="t"
s=read("supabase/tests/provas_pedagogicas_isolated_setup.sql")
s=re.sub(r"CREATE ROLE [^\n]+\n","",s)
s=re.sub(r"CREATE SCHEMA auth;\n|CREATE TABLE auth.users[^\n]+\n|CREATE FUNCTION auth.uid\(\)[^\n]+\n","",s)
s=s.replace("INSERT INTO auth.users VALUES","INSERT INTO auth.users(id) VALUES")
install(s)
for n in ["20271204001000","20271204021000","20271204022000","20271204023000","20271204024000","20271204025000","20271204026000","20271204027000","20271204028000","20271204029000","20271204030000","20271205090400"]:
    install(read(f"supabase/migrations/{n}_provas_pedagogicas.sql"))
s=read("supabase/ops/tests/pedagogical_exam_authority_fixture.sql")
s=re.sub(r"CREATE TABLE auth.sessions[^\n]+\n","",s)
s=re.sub(r"CREATE FUNCTION public.klasse_auth_session_live\(\)[\s\S]*?\$\$;","",s,count=1)
install(s)
# Real installed session writer: no request.test session substitute.
s=read("supabase/migrations/20280126000300_school_staff_session_guard.sql")
install(s[:s.index("-- Extend the existing middleware authority")])
install(read("supabase/ops/candidates/pedagogical_exam_authority.sql"))
s=read("supabase/ops/tests/pedagogical_full_writers_fixture.sql")
s=re.sub(r"ALTER TABLE auth\.(users|sessions) ADD COLUMN [^\n]+\n","",s)
s=re.sub(r"CREATE FUNCTION auth.jwt\(\)[^\n]+\n","",s)
# The PG17 fixture supplies test-only polo tables and an enforcement double.
# HTTP installs the canonical tables and functions below, exactly once.
for pattern in (r"^CREATE FUNCTION cc_security\.is_enforced\(uuid\)[^\n]*\n",
                r"^CREATE TABLE public\.escola_polos\([^\n]*\n",
                r"^CREATE TABLE public\.escola_user_polos\([^\n]*\n"):
    s, count = re.subn(pattern, "", s, flags=re.M)
    if count != 1:
        raise RuntimeError("Unexpected disposable polo fixture: " + pattern)
install(s)
install(read("supabase/ops/candidates/pedagogical_exam_authoring_and_preferences.sql"))
install(read("supabase/ops/tests/pedagogical_closure_writers_fixture.sql"))
install(read("supabase/ops/candidates/pedagogical_closure_writers.sql"))
s=read("supabase/ops/candidates/pedagogical_full_academic_profile.sql")
install(s[s.index("CREATE OR REPLACE FUNCTION"):s.index("NOTIFY pgrst")])
# Synthetic tenant only. Real current-tenant claim, not test.school.
install("""CREATE OR REPLACE FUNCTION public.current_tenant_escola_id() RETURNS uuid LANGUAGE sql STABLE AS $$
 SELECT nullif(auth.jwt()->'app_metadata'->>'escola_id','')::uuid $$;""")
# Actual canonical polo scope helpers on reduced tables, not an allowed_turma stub.
install("""CREATE FUNCTION public.check_super_admin_role() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM public.profiles WHERE user_id=auth.uid() AND role IN ('super_admin','global_admin')) $$;""")
install("""CREATE TABLE public.escola_polos(id uuid,escola_id uuid,ativo boolean);
CREATE TABLE public.escola_user_polos(escola_id uuid,user_id uuid,polo_id uuid);
CREATE TABLE public.escola_turma_polos(escola_id uuid,turma_id uuid,ano_letivo integer,polo_id uuid);
CREATE TABLE cc_security.enforced_schools(escola_id uuid,enabled boolean);""")
s=read("supabase/migrations/20271022142000_cc003_canonical_polo_rls.sql")
install(s[s.index("CREATE OR REPLACE FUNCTION cc_security.is_school_admin"):s.index("-- A student is visible")])
s=read("supabase/ops/candidates/pedagogical_domain_fence.sql")
install(s[s.index("CREATE FUNCTION klasse_private.is_pedagogical_principal()"):s.index("-- Explicitly reviewed school-keyed financial tables")])
s=read("supabase/ops/tests/pedagogical_document_fixture.sql")
s=re.sub(r"CREATE OR REPLACE FUNCTION auth.role\(\)[^\n]+\n","",s)
s=re.sub(r"CREATE SCHEMA storage;\n|CREATE TABLE storage.objects[^\n]+\n|CREATE TABLE storage.buckets[^\n]+\n","",s)
# Buckets are created through the trusted Storage HTTP API by the test runner.
s=re.sub(r"INSERT INTO storage.buckets[^\n]+\n","",s)
install(s)
install("REVOKE INSERT,UPDATE,DELETE,TRUNCATE ON public.pautas_oficiais FROM anon,authenticated,service_role;")
for path in ["supabase/ops/candidates/pedagogical_document_contract.sql",
 "supabase/ops/tests/pedagogical_document_readers_fixture.sql","supabase/ops/candidates/pedagogical_document_readers.sql",
 "supabase/ops/tests/pedagogical_agenda_fixture.sql","supabase/ops/candidates/pedagogical_agenda_contract.sql",
 "supabase/ops/tests/pedagogical_occupancy_fixture.sql","supabase/ops/candidates/pedagogical_occupancy_reader.sql"]:
    install(read(path))
# Same queue, writers and approved f667 read scope exercised by the PG17 suite.
# Only the empty disposable database receives these fixtures.
for path in ["supabase/ops/tests/pedagogical_closure_queue_fixture.sql",
 "supabase/migrations/20261202090000_create_fechamento_academico_jobs.sql",
 "supabase/migrations/20261204130000_fechamento_async_telemetry_indexes.sql",
 "supabase/migrations/20271029235924_guard_fechamento_academico_jobs_rls.sql",
 "supabase/ops/tests/pedagogical_closure_queue_baseline.sql",
 "supabase/ops/candidates/pedagogical_closure_queue_write_fence.sql",
 "supabase/ops/candidates/pedagogical_closure_trusted_queue.sql",
 "supabase/ops/candidates/pedagogical_closure_queue_read_scope.sql",
 "supabase/migrations/20280325000001_pedagogical_closure_queue_scoped_read.sql"]:
    install(read(path))
install("NOTIFY pgrst,'reload schema';")
from pedagogical_artifact_boundary_fixture import sql as boundary_sql
install_storage_owner(boundary_sql(root,real_polo=True))
install_storage_owner(read("supabase/ops/candidates/pedagogical_document_agenda_read_policies.sql"))
install("NOTIFY pgrst,'reload schema';")
print("Prepared disposable domain fixture with genuine Auth/session/JWT and canonical polo helpers; PDF/readiness doubles remain explicit.")

