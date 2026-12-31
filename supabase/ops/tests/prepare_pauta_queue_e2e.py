"""Extend the existing disposable signed-JWT fixture for the real queue.
No production connection. Preserve the existing source/readiness test doubles
as explicit limits; install the actual job/claim/item and eligibility functions.
"""
import json,subprocess
from pathlib import Path
from urllib.parse import urlparse
root=Path(__file__).resolve().parents[3]
state=json.loads(subprocess.check_output(["supabase","status","-o","json"], text=True))
db=state["DB_URL"]
assert Path.cwd().name=="pedagogical-domains" and urlparse(db).hostname in {"127.0.0.1","localhost","::1"}
def read(path):return (root/path).read_text()
def install(sql):
 subprocess.run(["psql",db,"-Xq","-v","ON_ERROR_STOP=1"],input=sql,text=True,check=True,stdout=subprocess.DEVNULL)
def install_storage_fixture_owner(sql):
 # Same isolated maintenance role used by prepare_pedagogical_http.py.
 # The exact backend attestation was created by supabase_admin during
 # Storage fixture installation. No change to object ownership or grants.
 container="supabase_db_pedagogical-domains"
 assert Path.cwd().name=="pedagogical-domains"
 assert subprocess.check_output(["docker","inspect","--format","{{.Name}}",container],text=True).strip()=="/"+container
 subprocess.run(["docker","exec","-i",container,"sh","-ec",'export PGPASSWORD="${POSTGRES_PASSWORD:?disposable database password missing}"; exec psql -w -U supabase_admin -d postgres -Xq -v ON_ERROR_STOP=1'],input=sql,text=True,check=True,stdout=subprocess.DEVNULL)
install(read("supabase/ops/tests/pauta_queue_e2e_fixture.sql"))
# The reduced RPC fixture returns only two rotation fields. The real HTTP
# middleware requires the full shape and enforces live GoTrue sessions.
rotation=read("supabase/migrations/20280111000000_password_rotation_authority.sql")
install(rotation.replace("create function public.klasse_password_rotation_status()", "create or replace function public.klasse_password_rotation_status()", 1))
session=read("supabase/migrations/20280126000300_school_staff_session_guard.sql")
install(session[session.index("DO $patch$"):session.index("-- Compose the single existing pre-request hook")])
# Only exact DDL/function excerpts; no historical migration replay.
base=read("supabase/migrations/20260127020139_remote_schema.sql")
for name in ("get_my_escola_id","has_access_to_escola_fast"):
 start=base.index('CREATE OR REPLACE FUNCTION "public"."'+name+'"')
 end=base.index("$$;",start)+3
 install(base[start:end])
install("REVOKE EXECUTE ON FUNCTION public.get_my_escola_id(),public.has_access_to_escola_fast(uuid) FROM PUBLIC,anon; GRANT EXECUTE ON FUNCTION public.get_my_escola_id(),public.has_access_to_escola_fast(uuid) TO authenticated;")
eligibility=read("supabase/migration_candidates/matricula_curricular_selection_v1.sql")
start=eligibility.index("CREATE TABLE internal.matricula_curricular_opcoes")
end=eligibility.index("-- Reuse transactional",start)
install(eligibility[start:end])
install("ALTER TABLE internal.matricula_curricular_opcoes ENABLE ROW LEVEL SECURITY; REVOKE ALL ON internal.matricula_curricular_opcoes FROM PUBLIC,anon,authenticated,service_role;")
cohort=read("supabase/migration_candidates/curricular_cohort_enrollment_v1.sql")
install(cohort[cohort.index("CREATE OR REPLACE FUNCTION internal.matricula_curricular_offers_v1"):cohort.index("CREATE OR REPLACE FUNCTION klasse_private.matricula_curricular_set_v1")])
install("REVOKE ALL ON FUNCTION internal.matricula_curricular_offers_v1(uuid,uuid),internal.matricula_curricular_eligible_v1(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;")
# The original fixture already installed the policy attestation and reader
# fences. Use the real active metadata body, not a permissive double.
activation=read("supabase/ops/candidates/pedagogical_private_read_activation.sql")
install_storage_fixture_owner(activation[activation.index("CREATE OR REPLACE FUNCTION public.klasse_pedagogical_backend_contract_v1"):activation.index("-- Each reader still enforces")])
install(read("supabase/migrations/20261128069000_add_pautas_lote_increment_rpc.sql"))
install("REVOKE EXECUTE ON FUNCTION public.increment_pautas_lote_job(uuid,boolean,boolean) FROM PUBLIC,anon,authenticated; GRANT EXECUTE ON FUNCTION public.increment_pautas_lote_job(uuid,boolean,boolean) TO service_role;")
install(read("supabase/migrations/20280129063700_pautas_lote_cancel_fence.sql"))
# The preview candidate reads exact assessment provenance, unlike the earlier
# reduced queue fixture. In the disposable DB fill those schema prerequisites.
install("""ALTER TABLE public.avaliacoes ADD COLUMN IF NOT EXISTS escola_id uuid,
 ADD COLUMN IF NOT EXISTS periodo_letivo_id uuid, ADD COLUMN IF NOT EXISTS nome text,
 ADD COLUMN IF NOT EXISTS peso numeric;
 UPDATE public.avaliacoes a SET escola_id=td.escola_id,periodo_letivo_id=p.id,nome=coalesce(a.nome,a.tipo),peso=coalesce(a.peso,1)
 FROM public.turma_disciplinas td JOIN public.turmas t ON t.id=td.turma_id
 JOIN public.periodos_letivos p ON p.ano_letivo_id=t.session_id AND p.escola_id=td.escola_id
 WHERE a.turma_disciplina_id=td.id AND p.numero=a.trimestre AND p.tipo='TRIMESTRE' AND p.offering_id IS NULL;
 GRANT SELECT ON public.disciplinas_catalogo TO authenticated;""")
# The portal uses V2 paginated live cells, not the V1 reader in the
# earlier disposable fixture. The V2 scoped read definitions are already
# installed in production. Install only those exact read sections, without
# replaying the writer migrations or substituting their digest guards.
raa=read("supabase/migration_candidates/raa_general_period_contract_v1.sql")
start=raa.index("CREATE FUNCTION internal.raa_general_period_components_v1")
end=raa.index("REVOKE ALL ON FUNCTION internal.raa_general_period_components_v1",start)
install(raa[start:end])
install("REVOKE ALL ON FUNCTION internal.raa_general_period_components_v1(jsonb,integer) FROM PUBLIC,anon,authenticated,service_role;")
v2=read("supabase/ops/candidates/pedagogical_pauta_revalidation_v2.sql")
install(v2[v2.index("CREATE FUNCTION klasse_private.pauta_components_v2"):v2.index("CREATE OR REPLACE FUNCTION public.concluir_pauta_trimestral")])
install(v2[v2.index("CREATE OR REPLACE FUNCTION public.klasse_pedagogical_document_classes_v2"):v2.index("-- HTTP adapters share the same live cells.")])
# Install the same pure summary, invoker row reader and grade staff gate
# used by the released RAA readers. No historical contract replay.
raa_readers=read("supabase/migration_candidates/raa_general_period_readers_v1.sql")
install(raa_readers[raa_readers.index("CREATE FUNCTION internal.raa_general_period_summary_v1"):raa_readers.index("DO $patch$")])
raa_fixture=read("supabase/ops/tests/raa_general_period_http_fixture.sql")
install(raa_fixture[raa_fixture.index("CREATE OR REPLACE FUNCTION public.is_super_admin()"):raa_fixture.index("-- Fixture row visibility")])
install(read("supabase/migration_candidates/raa_general_period_document_rows_v1.sql"))
install(read("supabase/ops/candidates/pedagogical_pauta_lote_raa_rows_v1.sql"))
install(read("supabase/ops/candidates/pedagogical_pauta_preview_v1.sql"))
install(read("supabase/ops/candidates/pauta_official_pending_v1.sql"))
# The real local Storage API supplies user_metadata/checksum evidence. Mirror
# schema-only ancillary fields missing from an older disposable image, not
# any proof, archive state or authenticated caller permission.
install_storage_fixture_owner("""ALTER TABLE storage.objects ADD COLUMN IF NOT EXISTS archived_at timestamptz,
 ADD COLUMN IF NOT EXISTS is_delete_marker boolean DEFAULT false;""")
install("""ALTER TABLE public.alunos ADD COLUMN IF NOT EXISTS profile_id uuid, ADD COLUMN IF NOT EXISTS usuario_auth_id uuid;
 ALTER TABLE public.balcao_academic_operacoes ADD COLUMN IF NOT EXISTS created_at timestamptz DEFAULT now();""")
install(read("supabase/ops/candidates/pauta_public_validation_v1.sql"))
install(read("supabase/ops/candidates/pauta_aluno_snapshot_v1.sql"))
install(read("supabase/ops/candidates/pauta_auto_publish_v1.sql"))
install("NOTIFY pgrst,'reload schema';")
print("Real batch worker fixture prepared; publication-source and MED-readiness doubles remain explicit")
