-- Controlled one-time activation, 24 reviewed source curriculum versions,
-- 39 turmas / 50 offerings; ACL 10 and Curtume excluded. The generic writer
-- remains inaccessible to app roles. Caller must have a real live school session.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $preflight$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_proc p WHERE p.oid=to_regprocedure('public.curriculo_language_transition_v1(uuid,uuid,uuid,uuid,uuid,jsonb,boolean)')
  AND p.proowner='klasse_curriculum_writer'::regrole AND p.prosecdef
  AND md5(p.prosrc)='2f615be20ce93d70fc3e4e8506f491fb')
 OR EXISTS(SELECT 1 FROM pg_roles WHERE rolname='klasse_curriculum_writer' AND (rolcanlogin OR rolbypassrls OR rolsuper))
 OR has_function_privilege('authenticated','public.curriculo_language_transition_v1(uuid,uuid,uuid,uuid,uuid,jsonb,boolean)','EXECUTE')
 OR has_function_privilege('anon','public.curriculo_language_transition_v1(uuid,uuid,uuid,uuid,uuid,jsonb,boolean)','EXECUTE')
 OR has_function_privilege('service_role','public.curriculo_language_transition_v1(uuid,uuid,uuid,uuid,uuid,jsonb,boolean)','EXECUTE')
 THEN RAISE EXCEPTION 'LANGUAGE_ACTIVATION_BOUNDARY_DRIFT'; END IF;
END $preflight$;
CREATE FUNCTION public.curriculo_language_reconcile_approved_v1(p_expected uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $approved$
DECLARE v_school uuid; v_plan record;
BEGIN
 v_school:=public.current_tenant_escola_id();
 IF public.safe_auth_uid() IS NULL OR public.klasse_auth_session_live() IS DISTINCT FROM true
 OR v_school IS NULL OR public.curriculo_self_service_allowed_v1(v_school) IS DISTINCT FROM true
 THEN RAISE EXCEPTION 'CURRICULO_FORBIDDEN' USING ERRCODE='42501'; END IF;
 SELECT plan.* INTO v_plan FROM (VALUES
 ('717d8803-d1e9-4ce8-b0d0-54e30c21656d'::uuid,'28fd197c-06f7-47a0-a15d-b3a14073697e'::uuid,'7fe7adaf-179d-473f-bbbb-d85afa26454d'::uuid,'ba450831-bd7a-4ec9-adc2-24eb2ccdb75e'::uuid,'2233465c-db09-4fe7-ae58-5ee5adf1e746'::uuid,'{"974c1f1e-5f22-4fc9-b93e-002b2e962825":"en","9e019422-aeec-45a4-ac2e-425069101998":"en","f47a3719-ea75-4cef-800f-6f4d8d42f297":"en"}'::jsonb),
 ('74036054-e57e-416b-ba9a-219fc0a52733'::uuid,'28fd197c-06f7-47a0-a15d-b3a14073697e'::uuid,'7fe7adaf-179d-473f-bbbb-d85afa26454d'::uuid,'d835f4d4-1782-47c6-837a-6f0ce81c8c1d'::uuid,'2233465c-db09-4fe7-ae58-5ee5adf1e746'::uuid,'{"517a44be-68a6-4551-9ad9-eec3bd407fe3":"en","79540e32-584a-4846-bdcf-e424db4f0e31":"en","d26097f4-7a95-4e10-b500-380bbaed8f14":"en"}'::jsonb),
 ('e1159a1b-5ac9-4a9a-9782-1840803fdb19'::uuid,'28fd197c-06f7-47a0-a15d-b3a14073697e'::uuid,'7fe7adaf-179d-473f-bbbb-d85afa26454d'::uuid,'b84b3d48-400b-42d3-97ca-7ca122b7b6d2'::uuid,'2233465c-db09-4fe7-ae58-5ee5adf1e746'::uuid,'{"deacc2ce-6fe7-4194-bfa6-40810105ee65":"en","df7eab29-7f91-4770-9990-d400ec439048":"en"}'::jsonb),
 ('3e015bc6-3bf8-46ca-9121-bd53696c19c3'::uuid,'28fd197c-06f7-47a0-a15d-b3a14073697e'::uuid,'ab5b4d71-1deb-4510-98b7-2159c4da8b58'::uuid,'3c409b63-6194-4898-b7ce-c85bd9c7f266'::uuid,'2233465c-db09-4fe7-ae58-5ee5adf1e746'::uuid,'{"6389f43a-567c-4c1e-b2fc-960d46f4f25a":"en","79f4b44d-c34a-4581-83ee-0ab14e5d672f":"en","efe89cba-8d32-4631-acf5-f43e5749aa2b":"en","ff19baba-fea1-4e87-af1e-9eac2c9b31b1":"en"}'::jsonb),
 ('bc31036b-d5d1-4053-b4cd-68814f77d67f'::uuid,'28fd197c-06f7-47a0-a15d-b3a14073697e'::uuid,'ab5b4d71-1deb-4510-98b7-2159c4da8b58'::uuid,'eb897a05-3e76-4dc6-8a33-f2c6393c0b64'::uuid,'2233465c-db09-4fe7-ae58-5ee5adf1e746'::uuid,'{"6a9a61e7-b593-422a-a2dc-49bf75df6db3":"en","6fc517d3-b6f7-4e82-8bf9-e240a96cdfda":"en","7c79f2e0-48e4-4f7d-aca0-e07301580b23":"en"}'::jsonb),
 ('c2726651-ac27-4547-a425-47f1e16cba63'::uuid,'28fd197c-06f7-47a0-a15d-b3a14073697e'::uuid,'ab5b4d71-1deb-4510-98b7-2159c4da8b58'::uuid,'a4b4c0db-4dcc-49b0-8362-f49162c77fc5'::uuid,'2233465c-db09-4fe7-ae58-5ee5adf1e746'::uuid,'{"7b3eea58-5dd8-4c25-91fb-a41dadcfc388":"en"}'::jsonb),
 ('e01d369c-2683-4708-9f0c-fbfe9e878a12'::uuid,'28fd197c-06f7-47a0-a15d-b3a14073697e'::uuid,'ee3c9d23-8e88-4a2b-b49b-f4cb1e89b75e'::uuid,'925093e8-cbba-4ca0-a433-59019780244d'::uuid,'2233465c-db09-4fe7-ae58-5ee5adf1e746'::uuid,'{"55d9579c-473d-4dc1-a6a6-28411f7a254c":"en","93acf0f9-1264-4161-9224-4819ec57b0f7":"en"}'::jsonb),
 ('95c384c0-b674-4f6a-86c0-62364c4fba81'::uuid,'28fd197c-06f7-47a0-a15d-b3a14073697e'::uuid,'ee3c9d23-8e88-4a2b-b49b-f4cb1e89b75e'::uuid,'be4e4024-522f-4c6d-b2b2-98e46758d691'::uuid,'2233465c-db09-4fe7-ae58-5ee5adf1e746'::uuid,'{"15f94e6a-4b66-42ef-8960-599ac91f77d4":"en","408d7e09-a37f-468c-a06a-4e863f671185":"en","82c6c15c-5d1f-4eef-afa0-aa81edc97692":"en","84b3bf46-00ef-4ed9-9e64-48b25041b0bf":"en"}'::jsonb),
 ('70067968-8d99-4f99-8297-ee59165906d2'::uuid,'28fd197c-06f7-47a0-a15d-b3a14073697e'::uuid,'ee3c9d23-8e88-4a2b-b49b-f4cb1e89b75e'::uuid,'49c3b6b8-2a35-420c-a080-4e0fbf647ee0'::uuid,'2233465c-db09-4fe7-ae58-5ee5adf1e746'::uuid,'{"a68ca0e6-3618-4abc-86e1-d02fb9ea8ff9":"en","a8e4871f-3c30-4206-86e6-b28bd11c275c":"en"}'::jsonb),
 ('dd6bd117-4ba2-4211-9fa7-3fa0325e925a'::uuid,'f406f5a7-a077-431c-b118-297224925726'::uuid,'0859595e-7b6a-4a5a-83f0-713228de64fc'::uuid,'3e35e3e0-85e6-4383-8901-d36f37c72c76'::uuid,'1952fd7b-4094-487c-8ff6-9a700edfad48'::uuid,'{"d830883f-ce78-4b26-b248-a9f646ef6359":"en"}'::jsonb),
 ('755abbde-8dd2-4c21-8bc4-d0546467f231'::uuid,'f406f5a7-a077-431c-b118-297224925726'::uuid,'0859595e-7b6a-4a5a-83f0-713228de64fc'::uuid,'7406f998-9a01-42a8-bff4-9de924523bc7'::uuid,'1952fd7b-4094-487c-8ff6-9a700edfad48'::uuid,'{"5c8eab93-4d0e-4c01-bed5-cc701e1bf27a":"en"}'::jsonb),
 ('c1b1ebce-5c4b-4538-b95b-bf5cc2cbd6d5'::uuid,'f406f5a7-a077-431c-b118-297224925726'::uuid,'0859595e-7b6a-4a5a-83f0-713228de64fc'::uuid,'643ab580-1ad8-4174-8e07-700a1b859a4c'::uuid,'1952fd7b-4094-487c-8ff6-9a700edfad48'::uuid,'{"a2993096-9a02-4233-b23b-220f516d27d2":"en"}'::jsonb),
 ('450e5e4b-988f-4ae8-be2f-1186cb9f9e12'::uuid,'f406f5a7-a077-431c-b118-297224925726'::uuid,'59e98432-31e7-4f2a-8c1e-4e7c446c1ff4'::uuid,'81acedf7-1810-43b6-981c-38d6019fc816'::uuid,'1952fd7b-4094-487c-8ff6-9a700edfad48'::uuid,'{"e94e8c2a-35be-4f20-9650-243d1bf27f09":"en"}'::jsonb),
 ('0afc5b3f-0a7e-49e7-8e81-afb55a33c134'::uuid,'f406f5a7-a077-431c-b118-297224925726'::uuid,'59e98432-31e7-4f2a-8c1e-4e7c446c1ff4'::uuid,'08790f82-bf7b-4d11-b1ac-e6886a5476f1'::uuid,'1952fd7b-4094-487c-8ff6-9a700edfad48'::uuid,'{"56d05a50-add0-4c41-be06-4893c79361ef":"en"}'::jsonb),
 ('7e7b6b1b-3754-4c51-9739-2402aa3309e5'::uuid,'f406f5a7-a077-431c-b118-297224925726'::uuid,'59e98432-31e7-4f2a-8c1e-4e7c446c1ff4'::uuid,'fc7b5350-e63b-41b7-8bb6-f7da950d92d1'::uuid,'1952fd7b-4094-487c-8ff6-9a700edfad48'::uuid,'{"59aa38ab-ba90-4960-97ff-411948ad2961":"en"}'::jsonb),
 ('fb1e8f29-538e-4743-b262-4ab2628619a7'::uuid,'f406f5a7-a077-431c-b118-297224925726'::uuid,'03efadf2-c4ac-4d1a-b7a9-7d39243c7cf3'::uuid,'5ff163bd-75ac-4e72-abf9-e89c320cd248'::uuid,'1952fd7b-4094-487c-8ff6-9a700edfad48'::uuid,'{"0b5ffdcf-6c06-44dd-897a-fbb762603497":"en"}'::jsonb),
 ('30069840-7193-4666-8565-8cfc30a2e487'::uuid,'f406f5a7-a077-431c-b118-297224925726'::uuid,'03efadf2-c4ac-4d1a-b7a9-7d39243c7cf3'::uuid,'7d919fea-c5af-4c58-b977-fc6a10259516'::uuid,'1952fd7b-4094-487c-8ff6-9a700edfad48'::uuid,'{"607ba506-3d82-46d3-b570-3fbba5d3429a":"en"}'::jsonb),
 ('4f12d358-d3aa-42d6-ad3c-2dc7764ce7bc'::uuid,'f406f5a7-a077-431c-b118-297224925726'::uuid,'03efadf2-c4ac-4d1a-b7a9-7d39243c7cf3'::uuid,'d1ed33df-89a8-4ba0-848d-ede80ba4c968'::uuid,'1952fd7b-4094-487c-8ff6-9a700edfad48'::uuid,'{"4eedc9e7-ed8a-4cd9-b253-8d5fb78ecc24":"en"}'::jsonb),
 ('6960aed5-6ec9-4f51-b4b6-399ff31a30e4'::uuid,'f406f5a7-a077-431c-b118-297224925726'::uuid,'612d2402-8e3f-4de5-97ab-2b723414fe32'::uuid,'3482d808-7295-4784-aeaf-a5878475e23f'::uuid,'1952fd7b-4094-487c-8ff6-9a700edfad48'::uuid,'{"4e1a0e6d-05b2-4ec2-bb55-cfff70406e4d":"en"}'::jsonb),
 ('8af30005-2b04-4ac2-b266-1e6135c6374b'::uuid,'f406f5a7-a077-431c-b118-297224925726'::uuid,'612d2402-8e3f-4de5-97ab-2b723414fe32'::uuid,'4a05162a-61ad-4eef-9aad-6d5efd8c1105'::uuid,'1952fd7b-4094-487c-8ff6-9a700edfad48'::uuid,'{"501fc032-ec7b-478e-96c6-0d480b7e80c4":"en"}'::jsonb),
 ('9d358147-13e5-4cbd-bb06-0721af6bf3bb'::uuid,'f406f5a7-a077-431c-b118-297224925726'::uuid,'612d2402-8e3f-4de5-97ab-2b723414fe32'::uuid,'f0f583c4-643e-4a60-8d29-dfbfd48e0f4d'::uuid,'1952fd7b-4094-487c-8ff6-9a700edfad48'::uuid,'{"1dcd7e43-a39c-4d96-afd1-9baf236b321d":"en"}'::jsonb),
 ('82a56ba2-82c5-46e8-9ff6-eaf0687983ea'::uuid,'f406f5a7-a077-431c-b118-297224925726'::uuid,'4a7cd535-ec61-4ad8-aaca-4105c50a51f2'::uuid,'12319220-d22c-4ccd-8a24-8d8c1d94d53f'::uuid,'1952fd7b-4094-487c-8ff6-9a700edfad48'::uuid,'{"52515a97-5aa5-4087-9de2-a771c0fce453":"en"}'::jsonb),
 ('f9a32888-ad5f-4c84-b756-a07ba974eb91'::uuid,'f406f5a7-a077-431c-b118-297224925726'::uuid,'6795de67-d63b-4f0a-9acb-a7bc90baed73'::uuid,'8ae03525-8bda-4470-8927-658e73228c92'::uuid,'1952fd7b-4094-487c-8ff6-9a700edfad48'::uuid,'{"8969350b-1632-454d-b236-6f48273ec851":"en"}'::jsonb),
 ('34e410d5-3343-4468-b0f6-d9c971155630'::uuid,'f406f5a7-a077-431c-b118-297224925726'::uuid,'6795de67-d63b-4f0a-9acb-a7bc90baed73'::uuid,'8bffe5f0-0c6d-45e3-a5d9-75879eafc4b0'::uuid,'1952fd7b-4094-487c-8ff6-9a700edfad48'::uuid,'{"6cc9d8db-710c-4540-81c4-aab7bb802e09":"en"}'::jsonb)
 ) plan(expected_id,school_id,course_id,class_id,year_id,choices)
 WHERE plan.expected_id=p_expected AND plan.school_id=v_school;
 IF NOT FOUND THEN RAISE EXCEPTION 'LANGUAGE_TRANSITION_NOT_APPROVED' USING ERRCODE='42501'; END IF;
 RETURN public.curriculo_language_transition_v1(v_plan.school_id,v_plan.course_id,v_plan.class_id,v_plan.year_id,v_plan.expected_id,v_plan.choices,true);
END $approved$;
REVOKE ALL ON FUNCTION public.curriculo_language_reconcile_approved_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.curriculo_language_reconcile_approved_v1(uuid) TO authenticated;
GRANT CREATE ON SCHEMA public TO klasse_curriculum_writer;
ALTER FUNCTION public.curriculo_language_reconcile_approved_v1(uuid) OWNER TO klasse_curriculum_writer;
REVOKE CREATE ON SCHEMA public FROM klasse_curriculum_writer;
DO $verify$
BEGIN
 IF has_function_privilege('anon','public.curriculo_language_reconcile_approved_v1(uuid)','EXECUTE')
 OR has_function_privilege('service_role','public.curriculo_language_reconcile_approved_v1(uuid)','EXECUTE')
 OR NOT has_function_privilege('authenticated','public.curriculo_language_reconcile_approved_v1(uuid)','EXECUTE')
 OR has_schema_privilege('klasse_curriculum_writer','public','CREATE')
 THEN RAISE EXCEPTION 'LANGUAGE_ACTIVATION_ACL_INVALID'; END IF;
END $verify$;
NOTIFY pgrst,'reload schema';
COMMIT;
