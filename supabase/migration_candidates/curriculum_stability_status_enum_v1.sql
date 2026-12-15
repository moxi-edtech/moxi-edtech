-- Incremental repair. Do not replay the original batch or writer migrations.
-- Preserves the existing function's owner, ACL, SECURITY mode, search_path and body outside the two comparisons.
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
