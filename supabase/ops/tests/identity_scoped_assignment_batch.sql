-- Synthetic identities, same canonical geography and delegation fixtures.
BEGIN;
INSERT INTO auth.users(id) VALUES(public.test_id(9101)),(public.test_id(9102));
INSERT INTO auth.sessions(id,user_id) VALUES(public.test_id(9111),public.test_id(9101)),(public.test_id(9112),public.test_id(9102));
INSERT INTO public.profiles(user_id) VALUES(public.test_id(9101)),(public.test_id(9102));
INSERT INTO public.escolas(id) VALUES(public.test_id(9200)),(public.test_id(9300));
INSERT INTO public.escola_users(id,escola_id,user_id) VALUES
 (public.test_id(9201),public.test_id(9200),public.test_id(9101)),
 (public.test_id(9202),public.test_id(9200),public.test_id(9102));
INSERT INTO klasse_identity.membership_state(membership_id,state) VALUES
 (public.test_id(9201),'active'),(public.test_id(9202),'active');
INSERT INTO public.escola_polos(id,escola_id,codigo,nome) VALUES
 (public.test_id(9210),public.test_id(9200),'AA','Polo A'),
 (public.test_id(9220),public.test_id(9200),'BB','Polo B'),
 (public.test_id(9310),public.test_id(9300),'CC','Polo C');
INSERT INTO public.escola_user_polos VALUES
 (public.test_id(9200),public.test_id(9102),public.test_id(9210)),
 (public.test_id(9200),public.test_id(9102),public.test_id(9220));
INSERT INTO klasse_identity.delegations(membership_id,role_code,valid_until,school_id,geographic_scope,polo_id) VALUES
 (public.test_id(9201),'teacher',now()+interval '2 hours',public.test_id(9200),'organization',NULL),
 (public.test_id(9201),'secretary',now()+interval '2 hours',public.test_id(9200),'organization',NULL);
SELECT set_config('test.uid',public.test_id(9101)::text,false),set_config('test.sid',public.test_id(9111)::text,false),set_config('test.rotation','false',false);
SET ROLE authenticated;
DO $$ DECLARE g jsonb; b jsonb; r jsonb; expiry text:=to_char((now()+interval '30 minutes') AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'); BEGIN
 g:=jsonb_build_object('role','teacher','operation_id',public.test_id(9401),'valid_until',expiry,'geographic_scope','polo','polo_id',public.test_id(9210));
 b:=jsonb_build_array(g,g||jsonb_build_object('role','secretary','operation_id',public.test_id(9402)),
     g||jsonb_build_object('operation_id',public.test_id(9403),'polo_id',public.test_id(9220)));
 r:=public.klasse_identity_assign_scoped_batch(public.test_id(9200),public.test_id(9102),'composite staff',b);
 PERFORM public.test_assert(jsonb_array_length(r->'grants')=3 AND r->>'authoritative'='false','three classified grants');
 PERFORM public.test_assert(r=public.klasse_identity_assign_scoped_batch(public.test_id(9200),public.test_id(9102),'composite staff',b),'exact retry');
 PERFORM public.test_assert(r->'grants'->2->>'polo_id'=public.test_id(9220)::text,'exact scope returned');
 BEGIN
  PERFORM public.klasse_identity_assign_scoped_batch(public.test_id(9200),public.test_id(9102),'duplicate scope',jsonb_build_array(g,g||jsonb_build_object('operation_id',public.test_id(9410))));
  RAISE EXCEPTION 'duplicate scope accepted'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN
  PERFORM public.klasse_identity_assign_scoped_batch(public.test_id(9200),public.test_id(9102),'missing polo',jsonb_build_array(g-'polo_id'));
  RAISE EXCEPTION 'missing polo accepted'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN
  PERFORM public.klasse_identity_assign_scoped_batch(public.test_id(9200),public.test_id(9102),'legacy fallback',jsonb_build_array(g||jsonb_build_object('geographic_scope','unclassified','polo_id',NULL)));
  RAISE EXCEPTION 'legacy fallback accepted'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN
  PERFORM public.klasse_identity_assign_scoped_batch(public.test_id(9200),public.test_id(9102),'atomic failure',jsonb_build_array(
    g||jsonb_build_object('role','secretary','operation_id',public.test_id(9411),'polo_id',public.test_id(9220)),
    g||jsonb_build_object('role','finance','operation_id',public.test_id(9412))));
  RAISE EXCEPTION 'unauthorized batch accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  PERFORM public.klasse_identity_assign_scoped_batch(public.test_id(9200),public.test_id(9102),'foreign polo',jsonb_build_array(g||jsonb_build_object('operation_id',public.test_id(9413),'polo_id',public.test_id(9310))));
  RAISE EXCEPTION 'foreign polo accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
SELECT public.test_assert((SELECT count(*)=3 FROM klasse_identity.assignments WHERE membership_id=public.test_id(9202)),'no partial assignment');
SELECT public.test_assert((SELECT count(*)=3 FROM klasse_identity.authority_events WHERE membership_id=public.test_id(9202)),'no partial audit or duplicate events');
SELECT public.test_assert(NOT has_function_privilege('anon','public.klasse_identity_assign_scoped_batch(uuid,uuid,text,jsonb)','EXECUTE'),'no anonymous invocation');
SELECT public.test_assert(NOT has_function_privilege('service_role','public.klasse_identity_assign_scoped_batch(uuid,uuid,text,jsonb)','EXECUTE'),'no privileged API bypass');
ROLLBACK;
SELECT 'PASS classified batch: compound roles, multiple polos, rollback, retry and ACL' AS result;
