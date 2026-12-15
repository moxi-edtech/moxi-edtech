-- Incremental repair. Do not replay the original batch or writer migrations.
-- Preserves the existing function's owner, ACL, SECURITY mode, search_path and body outside the two comparisons.
BEGIN;
-- Follow the existing isolated-load installer: grant only within the transaction,
-- execute as the existing NOLOGIN/NOBYPASSRLS owner, revoke before commit.
DO $owner_preflight$
BEGIN
 IF (SELECT pg_get_userbyid(proowner) FROM pg_proc WHERE oid='public.curriculo_self_service_batch_v1(uuid,uuid,jsonb,uuid,jsonb,text)'::regprocedure) IS DISTINCT FROM 'klasse_curriculum_writer'
 OR NOT pg_has_role(current_user,'klasse_curriculum_writer','SET')
 OR EXISTS(SELECT 1 FROM pg_roles WHERE rolname='klasse_curriculum_writer' AND (rolcanlogin OR rolbypassrls OR rolsuper OR rolcreaterole))
 OR has_schema_privilege('klasse_curriculum_writer','public','CREATE')
 THEN RAISE EXCEPTION 'CURRICULUM_WRITER_INSTALL_AUTHORITY_MISMATCH'; END IF;
END $owner_preflight$;
GRANT CREATE ON SCHEMA public TO klasse_curriculum_writer;
SET LOCAL ROLE klasse_curriculum_writer;
DO $repair$
DECLARE
  v_oid oid := to_regprocedure('public.curriculo_self_service_batch_v1(uuid,uuid,jsonb,uuid,jsonb,text)');
  v_before record;
  v_after record;
  v_definition text;
  v_fixed text;
  v_old constant text := 'cc.status=CASE WHEN v_draft_only THEN ''draft'' ELSE ''published'' END';
  v_new constant text := 'cc.status=CASE WHEN v_draft_only THEN ''draft''::public.curriculo_status ELSE ''published''::public.curriculo_status END';
BEGIN
  IF v_oid IS NULL OR NOT EXISTS (
    SELECT 1 FROM pg_attribute WHERE attrelid='public.curso_curriculos'::regclass
      AND attname='status' AND atttypid='public.curriculo_status'::regtype AND NOT attisdropped
  ) THEN RAISE EXCEPTION 'CURRICULUM_STATUS_CONTRACT_MISMATCH'; END IF;
  SELECT proowner,proacl,prosecdef,proconfig,provolatile INTO STRICT v_before FROM pg_proc WHERE oid=v_oid;
  SELECT pg_get_functiondef(v_oid) INTO STRICT v_definition;
  IF (length(v_definition)-length(replace(v_definition,v_old,'')))/length(v_old)=2 THEN
    IF md5(v_definition)<>'dd83e34ae5d83eb6847ba1373c33ea5d' THEN RAISE EXCEPTION 'CURRICULUM_STATUS_REPAIR_BASELINE_HASH_MISMATCH'; END IF;
    v_fixed:=replace(v_definition,v_old,v_new);
    EXECUTE v_fixed;
  ELSIF (length(v_definition)-length(replace(v_definition,v_new,'')))/length(v_new)=2
    AND strpos(v_definition,v_old)=0 THEN
    v_fixed:=v_definition;
  ELSE
    RAISE EXCEPTION 'CURRICULUM_STATUS_REPAIR_UNEXPECTED_BASELINE';
  END IF;
  SELECT proowner,proacl,prosecdef,proconfig,provolatile INTO STRICT v_after FROM pg_proc WHERE oid=v_oid;
  IF v_before IS DISTINCT FROM v_after OR pg_get_functiondef(v_oid) IS DISTINCT FROM v_fixed
  THEN RAISE EXCEPTION 'CURRICULUM_STATUS_REPAIR_CONTRACT_CHANGED'; END IF;
END
$repair$;
RESET ROLE;
REVOKE CREATE ON SCHEMA public FROM klasse_curriculum_writer;
DO $verify$
BEGIN
 IF has_schema_privilege('klasse_curriculum_writer','public','CREATE')
 THEN RAISE EXCEPTION 'CURRICULUM_WRITER_SCHEMA_CREATE_LEAK'; END IF;
END $verify$;
COMMIT;
