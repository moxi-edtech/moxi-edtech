-- Candidate only. Atomic composition of the existing writer, not a new authority.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $$ BEGIN
 IF to_regprocedure('public.klasse_identity_change(uuid,uuid,text,text,uuid,uuid,text,timestamptz)') IS NULL
 OR NOT (SELECT prosecdef FROM pg_proc WHERE oid=to_regprocedure('public.klasse_identity_change(uuid,uuid,text,text,uuid,uuid,text,timestamptz)'))
 OR has_function_privilege('authenticated','klasse_identity.change_authority(uuid,uuid,text,text,uuid,uuid,text,timestamptz)','EXECUTE')
 THEN RAISE EXCEPTION 'IDENTITY_BATCH_REQUIRES_HARDENED_CORE'; END IF;
END $$;
CREATE FUNCTION public.klasse_identity_assign_batch(p_school uuid,p_target uuid,p_reason text,p_grants jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE g jsonb; role_code text; op uuid; expires timestamptz; assignment uuid;
 result jsonb:='[]'::jsonb; roles text[]:=ARRAY[]::text[]; ops uuid[]:=ARRAY[]::uuid[];
BEGIN
 IF p_school IS NULL OR p_target IS NULL OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 5 AND 500
 OR jsonb_typeof(p_grants) IS DISTINCT FROM 'array' THEN
  RAISE EXCEPTION 'IDENTITY_INVALID_BATCH' USING ERRCODE='22023'; END IF;
 IF jsonb_array_length(p_grants) NOT BETWEEN 1 AND 6 OR pg_column_size(p_grants)>8192 THEN
  RAISE EXCEPTION 'IDENTITY_INVALID_BATCH' USING ERRCODE='22023'; END IF;
 -- Validate the entire shape before invoking any writer. Each grant has its
 -- own immutable operation ID; retry the exact payload, not regenerated IDs.
 FOR g IN SELECT value FROM jsonb_array_elements(p_grants) LOOP
  IF jsonb_typeof(g) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'IDENTITY_INVALID_BATCH' USING ERRCODE='22023'; END IF;
  IF g - ARRAY['role','operation_id','valid_until'] <> '{}'::jsonb
   OR jsonb_typeof(g->'role') IS DISTINCT FROM 'string'
   OR jsonb_typeof(g->'operation_id') IS DISTINCT FROM 'string'
   OR jsonb_typeof(g->'valid_until') IS DISTINCT FROM 'string'
   OR length(g->>'role') NOT BETWEEN 1 AND 64
   OR (g->>'operation_id') !~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$'
   OR (g->>'valid_until') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}([.][0-9]{1,6})?(Z|[+-][0-9]{2}:[0-9]{2})$'
  THEN RAISE EXCEPTION 'IDENTITY_INVALID_BATCH' USING ERRCODE='22023'; END IF;
  role_code:=g->>'role'; op:=(g->>'operation_id')::uuid; expires:=(g->>'valid_until')::timestamptz;
  IF NOT isfinite(expires) OR role_code=ANY(roles) OR op=ANY(ops) THEN
   RAISE EXCEPTION 'IDENTITY_INVALID_BATCH' USING ERRCODE='22023'; END IF;
  roles:=array_append(roles,role_code); ops:=array_append(ops,op);
 END LOOP;
 -- Same transaction, school advisory lock, target/delegation locks and RLS
 -- as the canonical single-grant writer. Never catch a writer error here.
 FOR g IN SELECT value FROM jsonb_array_elements(p_grants) LOOP
  assignment:=public.klasse_identity_change(p_school,p_target,'assign',g->>'role',NULL,
   (g->>'operation_id')::uuid,p_reason,(g->>'valid_until')::timestamptz);
  IF assignment IS NULL THEN RAISE EXCEPTION 'IDENTITY_BATCH_INVALID_RESULT'; END IF;
  result:=result||jsonb_build_array(jsonb_build_object('role',g->>'role','operation_id',(g->>'operation_id')::uuid,'assignment_id',assignment));
 END LOOP;
 RETURN jsonb_build_object('school_id',p_school,'user_id',p_target,'grants',result,'authoritative',false);
END $$;
REVOKE ALL ON FUNCTION public.klasse_identity_assign_batch(uuid,uuid,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_identity_assign_batch(uuid,uuid,text,jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
