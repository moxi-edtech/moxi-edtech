-- Requires the exact installed document classes v2 contract; no migration replay.
-- Active year: exclude archived classes before pagination and gap calculations.
-- Closed years: keep historical rows available.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $patch$
DECLARE f constant regprocedure:=to_regprocedure('public.klasse_pedagogical_document_classes_v2(uuid,uuid,integer,integer)');
 d text; replacement text; acl aclitem[]; owner_id oid;
 anchor constant text:='SELECT t.* FROM public.turmas t WHERE t.escola_id=p_school AND t.session_id=p_year';
 target constant text:='SELECT t.* FROM public.turmas t WHERE t.escola_id=p_school AND t.session_id=p_year AND (NOT (y.ativo AND y.arquivado_em IS NULL) OR t.status_validacao IS DISTINCT FROM ''arquivado'')';
BEGIN
 IF f IS NULL THEN RAISE EXCEPTION 'DOCUMENT_CLASS_LIST_V2_REQUIRED'; END IF;
 d:=pg_get_functiondef(f);
 IF md5(d) IS DISTINCT FROM '62cf5274526e59a6bbfbaaf3971351e9'
 OR (length(d)-length(replace(d,anchor,'')))/length(anchor)<>1 THEN
  RAISE EXCEPTION 'DOCUMENT_CLASS_LIST_V2_PREDECESSOR_CHANGED';
 END IF;
 SELECT proacl,proowner INTO acl,owner_id FROM pg_proc WHERE oid=f;
 replacement:=replace(d,anchor,target);
 IF md5(replacement) IS DISTINCT FROM 'f79e61150821ba67bde198bd9d94914b' THEN RAISE EXCEPTION 'DOCUMENT_CLASS_LIST_V2_PATCH_CHANGED'; END IF;
 EXECUTE replacement;
 IF md5(pg_get_functiondef(f)) IS DISTINCT FROM 'f79e61150821ba67bde198bd9d94914b'
 OR EXISTS(SELECT 1 FROM pg_proc WHERE oid=f AND (proacl IS DISTINCT FROM acl OR proowner IS DISTINCT FROM owner_id))
 THEN RAISE EXCEPTION 'DOCUMENT_CLASS_LIST_V2_CONTRACT_CHANGED'; END IF;
END $patch$;
COMMIT;
