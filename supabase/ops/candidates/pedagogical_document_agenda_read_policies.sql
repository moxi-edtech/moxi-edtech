-- REVIEW CANDIDATE ONLY: requires APPROVE a8670000-0000-4000-8000-000000000001.
-- Apply only after document + agenda contracts; never historical replay.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $preflight$
BEGIN
 IF klasse_private.pedagogical_read_boundary_ready() IS DISTINCT FROM true
 OR NOT EXISTS(SELECT 1 FROM pg_catalog.pg_policy WHERE polrelid='storage.objects'::regclass
  AND polname='pedagogical_official_artifact_fence' AND NOT polpermissive AND polcmd='*'
  AND md5(pg_get_expr(polqual,polrelid))='e9982db79a393a5951d8c80e15185e81'
  AND md5(pg_get_expr(polwithcheck,polrelid))='e9982db79a393a5951d8c80e15185e81')
 OR to_regprocedure('storage.allow_any_operation(text[])') IS NULL
 OR to_regprocedure('klasse_private.pedagogical_document_storage_scope(text,text)') IS NULL
 OR to_regprocedure('klasse_private.pedagogical_agenda_year_scope(uuid,uuid,boolean)') IS NULL
 OR EXISTS(SELECT 1 FROM pg_policy WHERE polname IN ('pedagogical_artifact_read_fence','pedagogical_artifact_insert_fence','pedagogical_artifact_update_fence','pedagogical_artifact_delete_fence','pedagogical_artifact_scoped_read','pedagogical_agenda_read_fence'))
 THEN RAISE EXCEPTION 'PEDAGOGICAL_DOCUMENT_POLICY_BASELINE_CHANGED'; END IF;
END $preflight$;
-- Narrow per-command replacement; unrelated buckets and legacy profiles retain their fences.
CREATE POLICY pedagogical_artifact_read_fence ON storage.objects AS RESTRICTIVE FOR SELECT TO authenticated
 USING(bucket_id NOT IN ('pautas_zip','pautas_oficiais_fechadas')
 OR NOT klasse_private.is_pedagogical_principal()
 OR (storage.allow_any_operation(ARRAY['object.get_authenticated','object.get_authenticated_info']::text[])
     AND klasse_private.pedagogical_document_storage_scope(bucket_id,name)));
CREATE POLICY pedagogical_artifact_insert_fence ON storage.objects AS RESTRICTIVE FOR INSERT TO authenticated
 WITH CHECK(bucket_id NOT IN ('pautas_zip','pautas_oficiais_fechadas') OR NOT klasse_private.is_pedagogical_principal());
CREATE POLICY pedagogical_artifact_update_fence ON storage.objects AS RESTRICTIVE FOR UPDATE TO authenticated
 USING(bucket_id NOT IN ('pautas_zip','pautas_oficiais_fechadas') OR NOT klasse_private.is_pedagogical_principal())
 WITH CHECK(bucket_id NOT IN ('pautas_zip','pautas_oficiais_fechadas') OR NOT klasse_private.is_pedagogical_principal());
CREATE POLICY pedagogical_artifact_delete_fence ON storage.objects AS RESTRICTIVE FOR DELETE TO authenticated
 USING(bucket_id NOT IN ('pautas_zip','pautas_oficiais_fechadas') OR NOT klasse_private.is_pedagogical_principal());
CREATE POLICY pedagogical_artifact_scoped_read ON storage.objects FOR SELECT TO authenticated
 USING(klasse_private.is_pedagogical_principal() AND klasse_private.pedagogical_document_storage_scope(bucket_id,name));
DROP POLICY pedagogical_official_artifact_fence ON storage.objects;
CREATE POLICY pedagogical_agenda_read_fence ON public.events AS RESTRICTIVE FOR SELECT TO authenticated
 USING(NOT klasse_private.is_pedagogical_principal() OR (
 publico_alvo IN ('todos','alunos','professores','responsaveis')
 AND EXISTS(SELECT 1 FROM public.anos_letivos y WHERE y.escola_id=events.escola_id
  AND (events.inicio_at AT TIME ZONE 'Africa/Luanda')::date<=y.data_fim
  AND (coalesce(events.fim_at,events.inicio_at) AT TIME ZONE 'Africa/Luanda')::date>=y.data_inicio
  AND klasse_private.pedagogical_agenda_year_scope(events.escola_id,y.id,false))));
-- Freeze the exact newly installed expressions as literals in the existing attestation.
-- No writable manifest, name-only check or dynamic acceptance of future policy drift.
DO $attest$
DECLARE def text; old_row text; new_rows text; storage_count integer;
BEGIN
 SELECT pg_get_functiondef('klasse_private.pedagogical_read_boundary_ready()'::regprocedure) INTO def;
 old_row:='(''storage.objects'',''pedagogical_official_artifact_fence'',''*'',''e9982db79a393a5951d8c80e15185e81'',''e9982db79a393a5951d8c80e15185e81''),';
 IF strpos(def,old_row)=0 OR strpos(def,'SELECT count(*)=7')=0 THEN
  RAISE EXCEPTION 'PEDAGOGICAL_READ_ATTESTATION_BASELINE_CHANGED'; END IF;
 -- Match the attestation's empty search_path when deparsing expressions.
 -- This changes no policy predicate; it prevents schema-qualification drift.
 PERFORM set_config('search_path','',true);
 SELECT count(*),string_agg(format('(%L,%L,%L,%L,%L,%L)',
 CASE WHEN polrelid='storage.objects'::regclass THEN 'storage.objects' ELSE 'public.events' END,
 polname,polcmd::text,md5(pg_get_expr(polqual,polrelid)),md5(pg_get_expr(polwithcheck,polrelid)),polpermissive),',' ORDER BY polname)
 INTO storage_count,new_rows FROM pg_policy WHERE
 (polrelid='storage.objects'::regclass AND polname IN
 ('pedagogical_artifact_read_fence','pedagogical_artifact_insert_fence','pedagogical_artifact_update_fence','pedagogical_artifact_delete_fence','pedagogical_artifact_scoped_read'))
 OR (polrelid='public.events'::regclass AND polname='pedagogical_agenda_read_fence');
 IF storage_count<>6 THEN RAISE EXCEPTION 'PEDAGOGICAL_STORAGE_POLICY_COUNT'; END IF;
 -- Add a policy-kind field to the six unchanged, exact raw-table fingerprints.
 def:=replace(def,'expected(relation,policy,command,qual_hash,check_hash)','expected(relation,policy,command,qual_hash,check_hash,permissive)');
 def:=replace(def,old_row,new_rows||',');
 def:=regexp_replace(def,'(NULL)\)','\1,false)','g');
 def:=replace(def,'SELECT count(*)=7','SELECT count(*)=12');
 def:=replace(def,'NOT p.polpermissive AND','p.polpermissive=e.permissive::boolean AND');
 -- INSERT-only policies have no USING expression: compare NULL exactly.
 def:=replace(def,'md5(pg_catalog.pg_get_expr(p.polqual,p.polrelid))=e.qual_hash',
  'md5(pg_catalog.pg_get_expr(p.polqual,p.polrelid)) IS NOT DISTINCT FROM e.qual_hash');
 -- Pin the helper bodies which define the new exceptional read paths as well.
 def:=replace(def,'AND NOT EXISTS(SELECT 1 FROM storage.buckets',
  format('AND (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=%L::regprocedure)=%L AND NOT EXISTS(SELECT 1 FROM storage.buckets',
  'klasse_private.pedagogical_document_storage_scope(text,text)',
  (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid='klasse_private.pedagogical_document_storage_scope(text,text)'::regprocedure)));
 EXECUTE def;
 IF klasse_private.pedagogical_read_boundary_ready() IS DISTINCT FROM true THEN
 RAISE EXCEPTION 'PEDAGOGICAL_READ_ATTESTATION_FAILED'; END IF;
END $attest$;
NOTIFY pgrst,'reload schema';
COMMIT;
