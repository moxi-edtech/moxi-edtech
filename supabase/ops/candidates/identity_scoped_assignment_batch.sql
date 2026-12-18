-- Candidate only. Classified grants are composed through the same canonical writer.
-- No legacy fallback, bootstrap, delegation creation or business-domain cutover.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $$ BEGIN
 IF to_regprocedure('public.klasse_identity_change_scoped(uuid,uuid,text,text,uuid,uuid,text,timestamptz,text,uuid)') IS NULL
 OR to_regprocedure('klasse_identity.change_authority_scoped(uuid,uuid,text,text,uuid,uuid,text,timestamptz,text,uuid)') IS NULL
 OR has_function_privilege('authenticated','klasse_identity.change_authority_scoped(uuid,uuid,text,text,uuid,uuid,text,timestamptz,text,uuid)','EXECUTE')
 THEN RAISE EXCEPTION 'IDENTITY_SCOPED_BATCH_REQUIRES_CANONICAL_WRITER'; END IF;
END $$;

CREATE FUNCTION public.klasse_identity_assign_scoped_batch(p_school uuid,p_target uuid,p_reason text,p_grants jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE g jsonb; op uuid; expires timestamptz; polo uuid; geography text; role_code text;
 grant_key text; assignment uuid; result jsonb:='[]'::jsonb;
 keys text[]:=ARRAY[]::text[]; ops uuid[]:=ARRAY[]::uuid[];
BEGIN
 IF p_school IS NULL OR p_target IS NULL OR p_reason IS NULL
 OR length(btrim(p_reason)) NOT BETWEEN 5 AND 500
 OR jsonb_typeof(p_grants) IS DISTINCT FROM 'array'
 THEN RAISE EXCEPTION 'IDENTITY_INVALID_SCOPED_BATCH' USING ERRCODE='22023'; END IF;
 IF jsonb_array_length(p_grants) NOT BETWEEN 1 AND 6 OR pg_column_size(p_grants)>8192
 THEN RAISE EXCEPTION 'IDENTITY_INVALID_SCOPED_BATCH' USING ERRCODE='22023'; END IF;
 FOR g IN SELECT value FROM jsonb_array_elements(p_grants) LOOP
  IF jsonb_typeof(g) IS DISTINCT FROM 'object' THEN
   RAISE EXCEPTION 'IDENTITY_INVALID_SCOPED_BATCH' USING ERRCODE='22023'; END IF;
  IF g - ARRAY['role','operation_id','valid_until','geographic_scope','polo_id'] <> '{}'::jsonb
   OR jsonb_typeof(g->'role') IS DISTINCT FROM 'string'
   OR jsonb_typeof(g->'operation_id') IS DISTINCT FROM 'string'
   OR jsonb_typeof(g->'valid_until') IS DISTINCT FROM 'string'
   OR jsonb_typeof(g->'geographic_scope') IS DISTINCT FROM 'string'
   OR (g->>'role') !~ '^[a-z][a-z_]{0,63}$'
   OR (g->>'operation_id') !~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$'
   OR (g->>'valid_until') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}([.][0-9]{1,6})?(Z|[+-][0-9]{2}:[0-9]{2})$'
   OR NOT (CASE g->>'geographic_scope'
     WHEN 'organization' THEN jsonb_typeof(g->'polo_id') IS NOT DISTINCT FROM 'null'
     WHEN 'polo' THEN jsonb_typeof(g->'polo_id') IS NOT DISTINCT FROM 'string'
       AND coalesce((g->>'polo_id') ~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$',false)
     ELSE false END)
  THEN RAISE EXCEPTION 'IDENTITY_INVALID_SCOPED_BATCH' USING ERRCODE='22023'; END IF;
  role_code:=g->>'role'; op:=(g->>'operation_id')::uuid;
  expires:=(g->>'valid_until')::timestamptz; geography:=g->>'geographic_scope'; polo:=(g->>'polo_id')::uuid;
  grant_key:=role_code||':'||geography||':'||coalesce(polo::text,'-');
  IF NOT isfinite(expires) OR grant_key=ANY(keys) OR op=ANY(ops)
  THEN RAISE EXCEPTION 'IDENTITY_INVALID_SCOPED_BATCH' USING ERRCODE='22023'; END IF;
  keys:=array_append(keys,grant_key); ops:=array_append(ops,op);
 END LOOP;
 -- The canonical writer serializes changes per school and rechecks delegation,
 -- target and live session; any failed grant rolls back the entire batch.
 FOR g IN SELECT value FROM jsonb_array_elements(p_grants) LOOP
  assignment:=public.klasse_identity_change_scoped(p_school,p_target,'assign',g->>'role',NULL,
   (g->>'operation_id')::uuid,p_reason,(g->>'valid_until')::timestamptz,g->>'geographic_scope',(g->>'polo_id')::uuid);
  IF assignment IS NULL THEN RAISE EXCEPTION 'IDENTITY_BATCH_INVALID_RESULT'; END IF;
  result:=result||jsonb_build_array(jsonb_build_object('role',g->>'role',
   'operation_id',(g->>'operation_id')::uuid,'assignment_id',assignment,
   'geographic_scope',g->>'geographic_scope','polo_id',(g->>'polo_id')::uuid));
 END LOOP;
 RETURN jsonb_build_object('school_id',p_school,'user_id',p_target,'grants',result,'authoritative',false);
END $$;
REVOKE ALL ON FUNCTION public.klasse_identity_assign_scoped_batch(uuid,uuid,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_identity_assign_scoped_batch(uuid,uuid,text,jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
