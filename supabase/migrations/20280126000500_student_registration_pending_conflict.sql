DO $patch$
DECLARE d text; v text;
BEGIN
 SELECT pg_get_functiondef('public.student_access_identity_v1(uuid,uuid,uuid)'::regprocedure) INTO STRICT d;
 v := replace(d, 'RAISE EXCEPTION ''STUDENT_REGISTRATION_PENDING'' USING ERRCODE=''55000'';', 'RAISE EXCEPTION ''STUDENT_REGISTRATION_PENDING'' USING ERRCODE=''PT409'';');
 IF v=d OR length(d)-length(replace(d,'RAISE EXCEPTION ''STUDENT_REGISTRATION_PENDING'' USING ERRCODE=''55000'';',''))<>length('RAISE EXCEPTION ''STUDENT_REGISTRATION_PENDING'' USING ERRCODE=''55000'';') THEN
   RAISE EXCEPTION 'STUDENT_ACCESS_EXPECTED_DEFINITION_MISMATCH';
 END IF;
 EXECUTE v;
 IF has_function_privilege('anon','public.student_access_identity_v1(uuid,uuid,uuid)','EXECUTE') OR has_function_privilege('authenticated','public.student_access_identity_v1(uuid,uuid,uuid)','EXECUTE') OR NOT has_function_privilege('service_role','public.student_access_identity_v1(uuid,uuid,uuid)','EXECUTE') THEN
   RAISE EXCEPTION 'STUDENT_ACCESS_ACL_MISMATCH';
 END IF;
END $patch$;
NOTIFY pgrst,'reload schema';
