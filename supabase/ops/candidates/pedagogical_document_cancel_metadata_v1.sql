-- Add only the existing cancellation timestamp to the already-authorised
-- batch list and detail projections. No new data scope, grants or RLS changes.
BEGIN;
DO $patch$
DECLARE d text; fragment text; replacement text; baseline_acl aclitem[]; baseline_owner oid; baseline_definer boolean;
BEGIN
 SELECT pg_get_functiondef(p.oid),p.proacl,p.proowner,p.prosecdef
 INTO d,baseline_acl,baseline_owner,baseline_definer
 FROM pg_proc p WHERE p.oid='public.klasse_pedagogical_job_metadata_v1(uuid,uuid,integer)'::regprocedure;
 IF md5(d) IS DISTINCT FROM '9742b156898e12c4320de00e77a9affb' OR baseline_definer IS DISTINCT FROM true
 THEN RAISE EXCEPTION 'PEDAGOGICAL_JOB_METADATA_BASELINE_CHANGED'; END IF;
 fragment:=$s$'periodo_letivo_id',j.periodo_letivo_id,'status',j.status,$s$;
 replacement:=fragment||$s$'cancel_requested_at',j.cancel_requested_at,$s$;
 IF (length(d)-length(replace(d,fragment,'')))/length(fragment)<>2
 THEN RAISE EXCEPTION 'PEDAGOGICAL_JOB_METADATA_PROJECTION_CHANGED'; END IF;
 EXECUTE replace(d,fragment,replacement);
 IF NOT EXISTS(SELECT 1 FROM pg_proc p WHERE p.oid='public.klasse_pedagogical_job_metadata_v1(uuid,uuid,integer)'::regprocedure
  AND p.proacl IS NOT DISTINCT FROM baseline_acl AND p.proowner=baseline_owner AND p.prosecdef=baseline_definer
  AND md5(pg_get_functiondef(p.oid))='8d5e1a61957ad905fac4efb5c071bc12')
 THEN RAISE EXCEPTION 'PEDAGOGICAL_JOB_METADATA_CONTRACT_CHANGED'; END IF;
END $patch$;
COMMIT;
