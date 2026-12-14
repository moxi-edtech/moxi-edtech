\set ON_ERROR_STOP on
BEGIN;
-- Dedicated synthetic tenant, no use of earlier test state or real accounts.
INSERT INTO auth.users(id) VALUES(public.test_id(7101)),(public.test_id(7102)),(public.test_id(7103));
INSERT INTO auth.sessions(id,user_id) VALUES(public.test_id(7111),public.test_id(7101)),(public.test_id(7112),public.test_id(7102));
INSERT INTO public.profiles(user_id) VALUES(public.test_id(7101)),(public.test_id(7102)),(public.test_id(7103));
INSERT INTO public.escolas(id) VALUES(public.test_id(7190)),(public.test_id(7191));
INSERT INTO public.escola_users(id,escola_id,user_id,tenant_type) VALUES
 (public.test_id(7201),public.test_id(7190),public.test_id(7101),'k12'),
 (public.test_id(7202),public.test_id(7190),public.test_id(7102),'k12'),
 (public.test_id(7203),public.test_id(7191),public.test_id(7103),'k12');
INSERT INTO klasse_identity.membership_state(membership_id,state) VALUES
 (public.test_id(7201),'active'),(public.test_id(7202),'active'),(public.test_id(7203),'active');
INSERT INTO klasse_identity.delegations(membership_id,role_code,valid_until)
 VALUES(public.test_id(7201),'secretary',now()+interval '2 hours'),(public.test_id(7201),'teacher',now()+interval '2 hours');
INSERT INTO klasse_identity.domain_transition(school_id,domain,mode) VALUES(public.test_id(7190),'enrollment','shadow');
SELECT set_config('test.uid',public.test_id(7101)::text,true),set_config('test.sid',public.test_id(7111)::text,true),set_config('test.rotation','false',true);
SET LOCAL ROLE authenticated;
DO $$ DECLARE expires text:=to_char((now()+interval '1 hour') AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"');
 a jsonb; b jsonb; payload jsonb; denied jsonb;
BEGIN
 payload:=jsonb_build_array(jsonb_build_object('role','secretary','operation_id',public.test_id(7301),'valid_until',expires),
   jsonb_build_object('role','teacher','operation_id',public.test_id(7302),'valid_until',expires));
 denied:=jsonb_build_array(payload->0,jsonb_build_object('role','finance','operation_id',public.test_id(7303),'valid_until',expires));
 BEGIN
  PERFORM public.klasse_identity_assign_batch(public.test_id(7190),public.test_id(7102),'reviewed allocation',denied);
  RAISE EXCEPTION 'unauthorized grant committed';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  PERFORM public.klasse_identity_assign_batch(public.test_id(7190),public.test_id(7101),'reviewed allocation',payload);
  RAISE EXCEPTION 'self assignment';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  PERFORM public.klasse_identity_assign_batch(public.test_id(7190),public.test_id(7103),'reviewed allocation',payload);
  RAISE EXCEPTION 'foreign target';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  PERFORM public.klasse_identity_assign_batch(public.test_id(7190),public.test_id(7102),'reviewed allocation',jsonb_build_array(payload->0,payload->0));
  RAISE EXCEPTION 'duplicate role accepted';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN
  PERFORM public.klasse_identity_assign_batch(public.test_id(7190),public.test_id(7102),'reviewed allocation',jsonb_build_array((payload->0)||'{"actor_id":"forged"}'::jsonb));
  RAISE EXCEPTION 'unknown key accepted';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 a:=public.klasse_identity_assign_batch(public.test_id(7190),public.test_id(7102),'reviewed allocation',payload);
 b:=public.klasse_identity_assign_batch(public.test_id(7190),public.test_id(7102),'reviewed allocation',payload);
 PERFORM public.test_assert(a=b AND a->>'authoritative'='false' AND jsonb_array_length(a->'grants')=2,'atomic/idempotent candidate grants');
 BEGIN
  PERFORM public.klasse_identity_assign_batch(public.test_id(7190),public.test_id(7102),'changed reason',payload);
  RAISE EXCEPTION 'changed retry accepted';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
END $$;
RESET ROLE;
SELECT public.test_assert((SELECT count(*)=2 FROM klasse_identity.assignments WHERE membership_id=public.test_id(7202)),'two grants only');
SELECT public.test_assert((SELECT count(*)=2 FROM klasse_identity.authority_events WHERE membership_id=public.test_id(7202)),'two audited grants only');
SELECT public.test_assert(NOT EXISTS(SELECT 1 FROM klasse_identity.assignments WHERE operation_id=public.test_id(7303)),'denied batch rolled back');
SELECT public.test_assert(NOT has_function_privilege('anon','public.klasse_identity_assign_batch(uuid,uuid,text,jsonb)','EXECUTE')
 AND NOT has_function_privilege('service_role','public.klasse_identity_assign_batch(uuid,uuid,text,jsonb)','EXECUTE'),'only authenticated wrapper');
SELECT set_config('test.uid',public.test_id(7102)::text,true),set_config('test.sid',public.test_id(7112)::text,true);
SET LOCAL ROLE authenticated;
SELECT public.test_assert(public.klasse_identity_preview(public.test_id(7190),'enrollments.create')->>'candidate_allowed'='true','shadow grant');
SELECT public.test_assert(public.klasse_identity_preview(public.test_id(7190),'enrollments.create')->>'authoritative'='false','no cutover');
RESET ROLE;
ROLLBACK;
SELECT 'PASS atomic multi-role grants, retry, rollback, delegation, tenant and ACL' AS result;
