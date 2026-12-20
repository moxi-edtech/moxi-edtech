DO $test$
DECLARE r text;
BEGIN
 FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
  IF has_function_privilege(r,'internal.joint_editor_integrity_v1(uuid,uuid,uuid)','EXECUTE') THEN
   RAISE EXCEPTION 'integrity helper exposed to %',r;
  END IF;
 END LOOP;
 IF NOT has_function_privilege('authenticated','public.pedagogical_joint_coordinated_v1(uuid,uuid,uuid,uuid,text)','EXECUTE') THEN
  RAISE EXCEPTION 'authenticated RPC access missing';
 END IF;
END $test$;
