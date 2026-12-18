-- Synthetic data only. Roll back all test grants and data.
BEGIN;
INSERT INTO auth.users(id) VALUES(public.test_id(8101)),(public.test_id(8102)),(public.test_id(8103));
INSERT INTO auth.sessions(id,user_id) VALUES(public.test_id(8111),public.test_id(8101)),(public.test_id(8112),public.test_id(8102)),(public.test_id(8113),public.test_id(8103));
INSERT INTO public.profiles(user_id) VALUES(public.test_id(8101)),(public.test_id(8102)),(public.test_id(8103));
INSERT INTO public.escolas(id) VALUES(public.test_id(8200)),(public.test_id(8300));
INSERT INTO public.escola_users(id,escola_id,user_id) VALUES
 (public.test_id(8201),public.test_id(8200),public.test_id(8101)),
 (public.test_id(8202),public.test_id(8200),public.test_id(8102)),
 (public.test_id(8203),public.test_id(8200),public.test_id(8103));
INSERT INTO klasse_identity.membership_state(membership_id,state) VALUES
 (public.test_id(8201),'active'),(public.test_id(8202),'active'),(public.test_id(8203),'active');
INSERT INTO klasse_identity.domain_transition VALUES
 (public.test_id(8200),'academic','shadow'),(public.test_id(8200),'enrollment','shadow'),(public.test_id(8200),'finance','shadow');
INSERT INTO public.escola_polos(id,escola_id,codigo,nome) VALUES
 (public.test_id(8210),public.test_id(8200),'AA','Polo A'),
 (public.test_id(8220),public.test_id(8200),'BB','Polo B'),
 (public.test_id(8310),public.test_id(8300),'CC','Polo C');
INSERT INTO public.escola_user_polos VALUES
 (public.test_id(8200),public.test_id(8102),public.test_id(8210)),
 (public.test_id(8200),public.test_id(8102),public.test_id(8220)),
 (public.test_id(8200),public.test_id(8103),public.test_id(8210));
INSERT INTO klasse_identity.assignments(membership_id,role_code,scope_kind,created_by,operation_id,school_id,geographic_scope,polo_id) VALUES
 (public.test_id(8201),'director_general','school',public.test_id(8101),public.test_id(8401),public.test_id(8200),'organization',NULL),
 (public.test_id(8203),'teacher','teaching',public.test_id(8101),public.test_id(8404),public.test_id(8200),'polo',public.test_id(8210));
INSERT INTO klasse_identity.assignments(membership_id,role_code,scope_kind,created_by,operation_id) VALUES
 (public.test_id(8203),'secretary','school',public.test_id(8101),public.test_id(8405));
INSERT INTO public.professores VALUES(public.test_id(8500),public.test_id(8200),public.test_id(8103));
INSERT INTO public.anos_letivos VALUES(public.test_id(8501),public.test_id(8200),true,NULL);
INSERT INTO public.turmas(id,escola_id,diretor_turma_id,ano_letivo_id,curso_id,classe_id,session_id,ano_letivo) VALUES
 (public.test_id(8502),public.test_id(8200),public.test_id(8500),public.test_id(8501),public.test_id(8503),public.test_id(8504),public.test_id(8501),2026),
 (public.test_id(8505),public.test_id(8200),NULL,public.test_id(8501),public.test_id(8503),public.test_id(8504),public.test_id(8501),2026);
INSERT INTO public.escola_turma_polos VALUES
 (public.test_id(8200),public.test_id(8502),2026,public.test_id(8210)),
 (public.test_id(8200),public.test_id(8505),2026,public.test_id(8220));
INSERT INTO public.curso_curriculos VALUES(public.test_id(8506),public.test_id(8200),'published',public.test_id(8501));
INSERT INTO public.curso_matriz VALUES(public.test_id(8507),public.test_id(8200),public.test_id(8506),true,public.test_id(8503),public.test_id(8504),public.test_id(8508));
INSERT INTO public.turma_disciplinas VALUES(public.test_id(8509),public.test_id(8200),public.test_id(8502),public.test_id(8500),public.test_id(8507));

-- Delegations are platform bootstrap only, as in the base candidate. Actor
-- 8101 has organization secretary authority; actor 8102 only polo A finance.
INSERT INTO public.escola_user_polos VALUES (public.test_id(8200),public.test_id(8103),public.test_id(8220));
INSERT INTO klasse_identity.delegations(membership_id,role_code,valid_until,school_id,geographic_scope,polo_id) VALUES
 (public.test_id(8201),'secretary',now()+interval '2 hours',public.test_id(8200),'organization',NULL),
 (public.test_id(8201),'finance',now()+interval '2 hours',public.test_id(8200),'organization',NULL),
 (public.test_id(8201),'teacher',now()+interval '2 hours',public.test_id(8200),'organization',NULL),
 (public.test_id(8202),'finance',now()+interval '1 hour',public.test_id(8200),'polo',public.test_id(8210)),
 (public.test_id(8202),'teacher',now()+interval '1 hour',public.test_id(8200),'polo',public.test_id(8210));
INSERT INTO klasse_identity.delegations(membership_id,role_code,valid_until) VALUES
 (public.test_id(8201),'secretary',now()+interval '2 hours');
SELECT set_config('test.uid',public.test_id(8101)::text,false),set_config('test.sid',public.test_id(8111)::text,false);
SET ROLE authenticated;
DO $$ DECLARE a uuid; b uuid; until_at timestamptz:=now()+interval '30 minutes'; BEGIN
 a:=public.klasse_identity_change_scoped(public.test_id(8200),public.test_id(8102),'assign','secretary',NULL,public.test_id(8601),'grant secretary A',until_at,'polo',public.test_id(8210));
 b:=public.klasse_identity_change_scoped(public.test_id(8200),public.test_id(8102),'assign','secretary',NULL,public.test_id(8602),'grant secretary B',until_at,'polo',public.test_id(8220));
 PERFORM public.test_assert(a IS NOT NULL AND b IS NOT NULL AND a<>b,'same role two scopes');
 PERFORM public.test_assert(a=public.klasse_identity_change_scoped(public.test_id(8200),public.test_id(8102),'assign','secretary',NULL,public.test_id(8601),'grant secretary A',until_at,'polo',public.test_id(8210)),'exact retry');
 BEGIN
  PERFORM public.klasse_identity_change_scoped(public.test_id(8200),public.test_id(8102),'assign','secretary',NULL,public.test_id(8601),'grant secretary A',until_at,'polo',public.test_id(8220));
  RAISE EXCEPTION 'changed scope accepted'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN
  PERFORM public.klasse_identity_change(public.test_id(8200),public.test_id(8102),'revoke','secretary',a,public.test_id(8603),'legacy revoke scoped');
  RAISE EXCEPTION 'legacy revoked scoped assignment'; EXCEPTION WHEN raise_exception THEN
   IF SQLERRM<>'IDENTITY_ASSIGNMENT_NOT_FOUND' THEN RAISE; END IF;
 END;
 PERFORM public.test_assert(a=public.klasse_identity_change_scoped(public.test_id(8200),public.test_id(8102),'revoke','secretary',a,public.test_id(8604),'revoke only A',NULL,'polo',public.test_id(8210)),'revoke exact A');
 BEGIN
  PERFORM public.klasse_identity_change_scoped(public.test_id(8200),public.test_id(8102),'assign','secretary',NULL,public.test_id(8605),'foreign polo denied',until_at,'polo',public.test_id(8310));
  RAISE EXCEPTION 'foreign polo accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  PERFORM public.klasse_identity_change_scoped(public.test_id(8200),public.test_id(8102),'assign','secretary',NULL,public.test_id(8605),'organization secretary denied',until_at,'organization',NULL);
  RAISE EXCEPTION 'organization secretary accepted'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
END $$;
RESET ROLE;
-- Legacy callers retain their original signature and non-geographic semantics.
SET ROLE authenticated;
DO $$ DECLARE a uuid; until_at timestamptz:=now()+interval '30 minutes'; BEGIN
 a:=public.klasse_identity_change(public.test_id(8200),public.test_id(8102),'assign','secretary',NULL,public.test_id(8620),'legacy assign exact',until_at);
 PERFORM public.test_assert(a IS NOT NULL,'legacy assign through canonical writer');
 PERFORM public.test_assert(a=public.klasse_identity_change(public.test_id(8200),public.test_id(8102),'revoke','secretary',a,public.test_id(8621),'legacy revoke exact'),'legacy revoke through canonical writer');
END $$;
RESET ROLE;
SELECT public.test_assert((SELECT count(*)=3 FROM klasse_identity.authority_events WHERE operation_id IN(public.test_id(8601),public.test_id(8602),public.test_id(8604))),'audit exactly three');
SELECT public.test_assert((SELECT revoked_at IS NULL FROM klasse_identity.assignments WHERE operation_id=public.test_id(8602)),'B remains');
INSERT INTO klasse_identity.assignments(membership_id,role_code,scope_kind,created_by,operation_id,school_id,geographic_scope,polo_id,valid_from,valid_until)
VALUES(public.test_id(8202),'secretary','school',public.test_id(8101),public.test_id(8622),public.test_id(8200),'polo',public.test_id(8210),now()-interval '2 hours',now()-interval '1 hour');
SET ROLE authenticated;
SELECT public.klasse_identity_change_scoped(public.test_id(8200),public.test_id(8102),'assign','secretary',NULL,public.test_id(8623),'renew only expired A',now()+interval '30 minutes','polo',public.test_id(8210));
RESET ROLE;
SELECT public.test_assert((SELECT superseded_at IS NOT NULL FROM klasse_identity.assignments WHERE operation_id=public.test_id(8622)),'expired A superseded');
SELECT public.test_assert((SELECT superseded_at IS NULL AND revoked_at IS NULL FROM klasse_identity.assignments WHERE operation_id=public.test_id(8602)),'renewal does not touch B');
SELECT set_config('test.uid',public.test_id(8102)::text,false),set_config('test.sid',public.test_id(8112)::text,false);
SET ROLE authenticated;
DO $$ DECLARE a uuid; until_at timestamptz:=now()+interval '30 minutes'; BEGIN
 a:=public.klasse_identity_change_scoped(public.test_id(8200),public.test_id(8103),'assign','finance',NULL,public.test_id(8610),'grant finance in A',until_at,'polo',public.test_id(8210));
 PERFORM public.test_assert(a IS NOT NULL,'polo delegation works');
 BEGIN
  PERFORM public.klasse_identity_change_scoped(public.test_id(8200),public.test_id(8103),'assign','finance',NULL,public.test_id(8611),'cross polo denied',until_at,'polo',public.test_id(8220));
  RAISE EXCEPTION 'cross polo grant accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  PERFORM public.klasse_identity_change_scoped(public.test_id(8200),public.test_id(8103),'assign','teacher',NULL,public.test_id(8611),'longer than delegation',now()+interval '3 hours','polo',public.test_id(8210));
  RAISE EXCEPTION 'grant beyond delegation accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  PERFORM public.klasse_identity_change(public.test_id(8200),public.test_id(8103),'assign','finance',NULL,public.test_id(8611),'legacy wildcard denied',until_at);
  RAISE EXCEPTION 'polo delegation became schoolwide'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  PERFORM public.klasse_identity_change_scoped(public.test_id(8200),public.test_id(8102),'assign','finance',NULL,public.test_id(8611),'self grant denied',until_at,'polo',public.test_id(8210));
  RAISE EXCEPTION 'self grant accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  PERFORM public.klasse_identity_lifecycle(public.test_id(8200),public.test_id(8103),'suspend',public.test_id(8611),'local suspension denied');
  RAISE EXCEPTION 'local delegate suspended whole member'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
SELECT public.test_assert((SELECT state='active' FROM klasse_identity.membership_state WHERE membership_id=public.test_id(8203)),'local lifecycle rollback');
SELECT public.test_assert(NOT EXISTS(SELECT 1 FROM klasse_identity.authority_events WHERE operation_id=public.test_id(8611)),'denied attempts no audit grant');
SELECT public.test_assert(NOT has_table_privilege('authenticated','klasse_identity.assignments','INSERT'),'no direct DML');
SELECT public.test_assert(NOT has_column_privilege('klasse_identity_executor','klasse_identity.assignments','polo_id','UPDATE'),'geography immutable');
SELECT public.test_assert(NOT has_table_privilege('klasse_identity_executor','klasse_identity.delegations','INSERT'),'no redelegation');
SELECT public.test_assert(NOT has_function_privilege('authenticated','klasse_identity.change_authority_scoped(uuid,uuid,text,text,uuid,uuid,text,timestamptz,text,uuid)','EXECUTE'),'private writer denied');
SELECT public.test_assert(NOT has_function_privilege('anon','public.klasse_identity_change_scoped(uuid,uuid,text,text,uuid,uuid,text,timestamptz,text,uuid)','EXECUTE'),'anon denied');
UPDATE klasse_identity.delegations SET revoked_at=clock_timestamp() WHERE membership_id=public.test_id(8202) AND role_code='finance';
SET ROLE authenticated;
DO $$ DECLARE a uuid; BEGIN
 BEGIN
  PERFORM public.klasse_identity_change_scoped(public.test_id(8200),public.test_id(8103),'assign','finance',NULL,public.test_id(8612),'revoked delegate denied',now()+interval '20 minutes','polo',public.test_id(8210));
  RAISE EXCEPTION 'revoked delegate accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
-- Organization delegate with explicit authority over every affected role can
-- suspend a member; no local grants survive.
SELECT set_config('test.uid',public.test_id(8101)::text,false),set_config('test.sid',public.test_id(8111)::text,false);
SET ROLE authenticated;
SELECT public.klasse_identity_lifecycle(public.test_id(8200),public.test_id(8103),'suspend',public.test_id(8613),'organization suspension');
RESET ROLE;
SELECT public.test_assert((SELECT state='suspended' FROM klasse_identity.membership_state WHERE membership_id=public.test_id(8203)),'organization lifecycle');
SELECT public.test_assert(NOT EXISTS(SELECT 1 FROM klasse_identity.assignments WHERE membership_id=public.test_id(8203) AND revoked_at IS NULL AND superseded_at IS NULL),'all scoped grants revoked');
SET ROLE authenticated;
SELECT public.klasse_identity_lifecycle(public.test_id(8200),public.test_id(8103),'reactivate',public.test_id(8614),'organization reactivation');
RESET ROLE;
SELECT public.test_assert((SELECT state='active' AND legacy_blocked FROM klasse_identity.membership_state WHERE membership_id=public.test_id(8203)),'reactivation preserves legacy fence');
SELECT public.test_assert(NOT EXISTS(SELECT 1 FROM klasse_identity.assignments WHERE membership_id=public.test_id(8203) AND revoked_at IS NULL AND superseded_at IS NULL),'reactivation restores no grants');
ROLLBACK;
SELECT 'PASS scoped canonical writer, exact delegation, lifecycle and ACL' AS result;
