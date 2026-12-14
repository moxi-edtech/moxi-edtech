-- Incremental candidate against inspected production routines.
-- Do not touch administrative grade writes, teacher assignments, or history.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE FUNCTION klasse_identity.require_teaching_write(p_school uuid)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path='' AS $body$
BEGIN
 IF p_school IS NULL OR auth.uid() IS NULL THEN RAISE EXCEPTION 'TEACHING_ACCESS_BLOCKED' USING ERRCODE='42501'; END IF;
 -- Only participating schools pay the lock cost. The canonical identity
 -- writer uses the exclusive version of this school lock; concurrent
 -- teaching writers share it. Recheck after waiting, before any write or
 -- idempotent response. The rollout itself requires a quiescent cutover.
 IF EXISTS(SELECT 1 FROM klasse_identity.domain_transition d
 WHERE d.school_id=p_school AND d.domain='teaching_access' AND d.mode='enforced') THEN
   PERFORM pg_catalog.pg_advisory_xact_lock_shared(pg_catalog.hashtextextended('identity:'||p_school::text,0));
 END IF;
 IF NOT public.klasse_identity_legacy_role_allowed(p_school,'teacher') THEN
   RAISE EXCEPTION 'TEACHING_ACCESS_BLOCKED' USING ERRCODE='42501';
 END IF;
END $body$;
REVOKE ALL ON FUNCTION klasse_identity.require_teaching_write(uuid) FROM PUBLIC,anon,authenticated,service_role;

DO $body$
DECLARE r record; definition text; source_hash text;
BEGIN
 FOR r IN SELECT * FROM (VALUES
 ('public.klasse_professor_grade_save_v1(uuid,uuid,uuid,uuid,uuid,integer,text,jsonb,text)','4271e2bfacedff9182688093ed614616',
  ' IF p_request_key IS NULL OR length(p_request_key) NOT BETWEEN 1 AND 256',
  E' PERFORM klasse_identity.require_teaching_write(p_escola_id);\n IF p_request_key IS NULL OR length(p_request_key) NOT BETWEEN 1 AND 256'),
 ('public.update_teacher_self_contact_atomic(uuid,jsonb)','728d0e6d02a28dccd0d36c8e23cc0db0',
  '  v_phone := nullif(pg_catalog.btrim(p_contact ->> ''telefone_principal''), '''');',
  E'  PERFORM klasse_identity.require_teaching_write(p_escola_id);\n  v_phone := nullif(pg_catalog.btrim(p_contact ->> ''telefone_principal''), '''');')
 ) AS v(signature,expected_hash,anchor,replacement)
 LOOP
 SELECT pg_get_functiondef(p.oid),md5(btrim(p.prosrc)) INTO definition,source_hash
 FROM pg_proc p WHERE p.oid=to_regprocedure(r.signature) AND p.proowner=(SELECT oid FROM pg_roles WHERE rolname=current_user) AND p.prosecdef;
 IF definition IS NULL OR source_hash IS DISTINCT FROM r.expected_hash
 OR length(definition)-length(replace(definition,r.anchor,''))<>length(r.anchor)
 THEN RAISE EXCEPTION 'IDENTITY_TEACHING_WRITE_BASELINE_DRIFT: %',r.signature; END IF;
 EXECUTE replace(definition,r.anchor,r.replacement);
 END LOOP;
END $body$;
NOTIFY pgrst,'reload schema';
COMMIT;
