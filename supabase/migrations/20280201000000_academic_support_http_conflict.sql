-- Forward-only correction: business conflicts are not serialization failures.
-- Preserve the approved academic-support migration and its security boundary.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $patch$
DECLARE
  v_oid oid:='public.klasse_admin_academic_integrity_v1(uuid,uuid,boolean,text,integer,integer)'::regprocedure;
  v_definition text;
  v_body text;
  v_acl aclitem[];
  v_old constant text:='RAISE EXCEPTION ''ACADEMIC_SUPPORT_PREVIEW_CHANGED'' USING ERRCODE=''40001''';
  v_new constant text:='RAISE EXCEPTION ''ACADEMIC_SUPPORT_PREVIEW_CHANGED'' USING ERRCODE=''PT409''';
BEGIN
  SELECT pg_get_functiondef(p.oid),p.prosrc,p.proacl INTO STRICT v_definition,v_body,v_acl
  FROM pg_proc p WHERE p.oid=v_oid AND p.prosecdef
    AND p.proowner=(SELECT oid FROM pg_roles WHERE rolname='postgres')
    AND p.proconfig=ARRAY['search_path=""'];
  IF md5(v_body)<>'2f0f58d189ff6c7e17cdd3033b320855'
    OR (length(v_definition)-length(replace(v_definition,v_old,'')))/length(v_old)<>3
  THEN RAISE EXCEPTION 'ACADEMIC_SUPPORT_CONFLICT_BASELINE_DRIFT'; END IF;
  EXECUTE replace(v_definition,v_old,v_new);
  IF NOT EXISTS(SELECT 1 FROM pg_proc p WHERE p.oid=v_oid AND p.prosecdef
    AND p.proowner=(SELECT oid FROM pg_roles WHERE rolname='postgres')
    AND p.proconfig=ARRAY['search_path=""'] AND p.proacl IS NOT DISTINCT FROM v_acl
    AND p.prosrc=replace(v_body,v_old,v_new))
    OR has_function_privilege('anon',v_oid,'EXECUTE')
    OR has_function_privilege('service_role',v_oid,'EXECUTE')
    OR NOT has_function_privilege('authenticated',v_oid,'EXECUTE')
  THEN RAISE EXCEPTION 'ACADEMIC_SUPPORT_CONFLICT_AUTHORITY_DRIFT'; END IF;
END $patch$;
COMMIT;
