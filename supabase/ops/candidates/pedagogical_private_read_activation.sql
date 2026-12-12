-- Forward-only activation of existing private readers. No role aliases,
-- raw-table grants, policy changes, tenant activation or historical replay.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
DO $preflight$
BEGIN
 IF (SELECT md5(btrim(prosrc)) FROM pg_catalog.pg_proc WHERE oid=pg_catalog.to_regprocedure('public.klasse_pedagogical_backend_contract_v1(uuid)'))
    IS DISTINCT FROM 'cfc8552a43081d7c210c9bfc717e0dea'
 OR pg_catalog.to_regprocedure('klasse_private.pedagogical_read_boundary_ready()') IS NOT NULL
 OR pg_catalog.to_regprocedure('public.klasse_pedagogical_job_metadata_v1(uuid,uuid,integer)') IS NULL
 THEN RAISE EXCEPTION 'PEDAGOGICAL_READ_ACTIVATION_BASELINE_CHANGED'; END IF;
END $preflight$;

-- Attest the actual restrictive policy expressions, not only policy names.
-- Any removed/relaxed fence, changed scope helper, public bucket or reader
-- implementation drift closes the discovery contract again.
CREATE FUNCTION klasse_private.pedagogical_read_boundary_ready()
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $boundary$
 WITH expected(relation,policy,command,qual_hash,check_hash) AS (VALUES
  ('storage.objects','pedagogical_official_artifact_fence','*','e9982db79a393a5951d8c80e15185e81','e9982db79a393a5951d8c80e15185e81'),
  ('public.profiles','pedagogical_private_raw_read_fence','r','03c209aeb87b4dbe261d5314aac023af',NULL),
  ('public.matriculas','pedagogical_private_raw_read_fence','r','35e61111001c0df7354dfb7a3eba4f92',NULL),
  ('public.alunos','pedagogical_private_raw_read_fence','r','35e61111001c0df7354dfb7a3eba4f92',NULL),
  ('public.teachers','pedagogical_private_raw_read_fence','r','35e61111001c0df7354dfb7a3eba4f92',NULL),
  ('public.pautas_lote_jobs','pedagogical_private_raw_read_fence','r','35e61111001c0df7354dfb7a3eba4f92',NULL),
  ('public.pautas_lote_itens','pedagogical_private_raw_read_fence','r','188ce1a26d606aea687d84cf5374a97b',NULL)
 )
 SELECT
  (SELECT count(*)=7 FROM expected e
   JOIN pg_catalog.pg_class c ON c.oid=pg_catalog.to_regclass(e.relation) AND c.relrowsecurity
   JOIN pg_catalog.pg_policy p ON p.polrelid=c.oid AND p.polname=e.policy
    AND NOT p.polpermissive AND p.polcmd::text=e.command
    AND p.polroles=ARRAY['authenticated'::regrole::oid]
    AND md5(pg_catalog.pg_get_expr(p.polqual,p.polrelid))=e.qual_hash
    AND md5(pg_catalog.pg_get_expr(p.polwithcheck,p.polrelid)) IS NOT DISTINCT FROM e.check_hash)
  AND NOT EXISTS(SELECT 1 FROM storage.buckets WHERE id IN ('pautas_zip','pautas_oficiais_fechadas') AND public)
  AND
  (SELECT md5(btrim(prosrc)) FROM pg_catalog.pg_proc WHERE oid=pg_catalog.to_regprocedure('klasse_private.is_pedagogical_principal()'))='5779a8aec2bbc13d5456296ebcbf62f1'
  AND   (SELECT md5(btrim(prosrc)) FROM pg_catalog.pg_proc WHERE oid=pg_catalog.to_regprocedure('klasse_private.pedagogical_domain_restricted(uuid)'))='a24e5e2338534379ed5abc999f03a382'
  AND   (SELECT md5(btrim(prosrc)) FROM pg_catalog.pg_proc WHERE oid=pg_catalog.to_regprocedure('public.klasse_pedagogical_students_page_v1(uuid,uuid,jsonb)'))='192d7138b8393c28c4133862834fcfdd'
  AND   (SELECT md5(btrim(prosrc)) FROM pg_catalog.pg_proc WHERE oid=pg_catalog.to_regprocedure('public.klasse_pedagogical_teachers_page_v1(uuid,text,integer,integer)'))='0f2927d3951acdc22912efb98bfbe235'
$boundary$;
REVOKE ALL ON FUNCTION klasse_private.pedagogical_read_boundary_ready() FROM PUBLIC,anon,authenticated,service_role;

DO $boundary_preflight$
BEGIN
 IF klasse_private.pedagogical_read_boundary_ready() IS DISTINCT FROM true THEN
  RAISE EXCEPTION 'PEDAGOGICAL_READ_BOUNDARY_NOT_READY';
 END IF;
END $boundary_preflight$;

CREATE OR REPLACE FUNCTION public.klasse_pedagogical_backend_contract_v1(p_school uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $contract$
DECLARE v_actor uuid:=auth.uid(); v_worker boolean:=false; v_year boolean; a jsonb; v_privacy boolean;
BEGIN
 v_worker := current_setting('role',true)='service_role' AND auth.role()='service_role' AND v_actor IS NULL;
 IF p_school IS NULL OR NOT EXISTS(SELECT 1 FROM public.escolas e WHERE e.id=p_school AND e.tenant_type='k12')
 THEN RAISE EXCEPTION 'PEDAGOGICAL_CONTRACT_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF NOT coalesce(v_worker,false) THEN
  IF v_actor IS NULL OR public.klasse_auth_session_live() IS DISTINCT FROM true
  THEN RAISE EXCEPTION 'PEDAGOGICAL_CONTRACT_FORBIDDEN' USING ERRCODE='42501'; END IF;
  a:=klasse_private.institutional_membership_authority(p_school);
  IF (a->>'user_id' IS DISTINCT FROM v_actor::text OR a->>'school_id' IS DISTINCT FROM p_school::text)
     AND NOT coalesce(public.check_super_admin_role(),false)
  THEN RAISE EXCEPTION 'PEDAGOGICAL_CONTRACT_FORBIDDEN' USING ERRCODE='42501'; END IF;
 END IF;
 SELECT EXISTS(SELECT 1 FROM pg_catalog.pg_attribute pa
   WHERE pa.attrelid='public.pautas_lote_jobs'::regclass
     AND pa.attname='ano_letivo_id' AND pa.atttypid='uuid'::regtype AND NOT pa.attisdropped) INTO v_year;
 v_privacy:=coalesce(klasse_private.pedagogical_read_boundary_ready(),false);
 RETURN jsonb_build_object('version',1,'school_id',p_school,'actor_id',v_actor,
  'worker',coalesce(v_worker,false),'privacy',v_privacy,
  'students',v_privacy AND has_function_privilege('authenticated','public.klasse_pedagogical_students_page_v1(uuid,uuid,jsonb)','EXECUTE'),
  'teachers',v_privacy AND has_function_privilege('authenticated','public.klasse_pedagogical_teachers_page_v1(uuid,text,integer,integer)','EXECUTE'),
  'document_jobs_year',v_year);
END $contract$;
-- Each reader still enforces the live institutional membership, exact actor,
-- current school, per-domain competence, polo and academic year itself.
REVOKE ALL ON FUNCTION public.klasse_pedagogical_students_page_v1(uuid,uuid,jsonb),
 public.klasse_pedagogical_teachers_page_v1(uuid,text,integer,integer) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_pedagogical_students_page_v1(uuid,uuid,jsonb),
 public.klasse_pedagogical_teachers_page_v1(uuid,text,integer,integer) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
