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
 (public.test_id(8202),'secretary','school',public.test_id(8101),public.test_id(8402),public.test_id(8200),'polo',public.test_id(8210)),
 (public.test_id(8202),'finance','school',public.test_id(8101),public.test_id(8403),public.test_id(8200),'polo',public.test_id(8220)),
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
-- Direct integrity checks, even the installer cannot attach an inconsistent scope.
DO $$ BEGIN
 BEGIN
 INSERT INTO klasse_identity.assignments(membership_id,role_code,scope_kind,created_by,operation_id,school_id,geographic_scope,polo_id)
 VALUES(public.test_id(8202),'secretary','school',public.test_id(8101),public.test_id(8410),public.test_id(8200),'polo',public.test_id(8310));
 RAISE EXCEPTION 'foreign polo accepted'; EXCEPTION WHEN foreign_key_violation THEN NULL; END;
 BEGIN
 INSERT INTO klasse_identity.assignments(membership_id,role_code,scope_kind,created_by,operation_id,school_id,geographic_scope,polo_id)
 VALUES(public.test_id(8202),'secretary','school',public.test_id(8101),public.test_id(8410),public.test_id(8300),'polo',public.test_id(8310));
 RAISE EXCEPTION 'foreign membership accepted'; EXCEPTION WHEN foreign_key_violation THEN NULL; END;
 BEGIN
 INSERT INTO klasse_identity.assignments(membership_id,role_code,scope_kind,created_by,operation_id,school_id,geographic_scope,polo_id)
 VALUES(public.test_id(8202),'secretary','school',public.test_id(8101),public.test_id(8410),public.test_id(8200),'organization',NULL);
 RAISE EXCEPTION 'secretary organization accepted'; EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN
 INSERT INTO klasse_identity.assignments(membership_id,role_code,scope_kind,created_by,operation_id,school_id,geographic_scope,polo_id)
 VALUES(public.test_id(8202),'secretary','school',public.test_id(8101),public.test_id(8410),public.test_id(8200),'polo',NULL);
 RAISE EXCEPTION 'null polo accepted'; EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN
 INSERT INTO klasse_identity.assignments(membership_id,role_code,scope_kind,created_by,operation_id,school_id,geographic_scope,polo_id)
 VALUES(public.test_id(8202),'secretary','school',public.test_id(8101),public.test_id(8410),public.test_id(8200),'polo',public.test_id(8210));
 RAISE EXCEPTION 'duplicate grant accepted'; EXCEPTION WHEN unique_violation THEN NULL; END;
END $$;
CREATE FUNCTION public.test_polo_allowed(p_school uuid,p_polo uuid,p_cap text,p_turma uuid DEFAULT NULL,p_td uuid DEFAULT NULL) RETURNS boolean LANGUAGE sql AS $$
 SELECT (public.klasse_identity_preview_polo_batch(p_school,p_polo,ARRAY[p_cap],p_turma,p_td)->0->>'candidate_allowed')::boolean
$$;
SELECT set_config('test.uid',public.test_id(8101)::text,false),set_config('test.sid',public.test_id(8111)::text,false);
SET ROLE authenticated;
SELECT public.test_assert(public.test_polo_allowed(public.test_id(8200),NULL,'academic.summary'),'explicit org director');
SELECT public.test_assert(public.test_polo_allowed(public.test_id(8200),public.test_id(8210),'academic.summary'),'director polo A');
SELECT public.test_assert(public.test_polo_allowed(public.test_id(8200),public.test_id(8220),'academic.summary'),'director polo B');
SELECT public.test_assert(NOT public.test_polo_allowed(public.test_id(8200),public.test_id(8310),'academic.summary'),'foreign polo director denied');
SELECT public.test_assert(NOT public.test_polo_allowed(public.test_id(8200),public.test_id(8210),'grades.read'),'director lacks capability');
SELECT public.test_assert(NOT (public.klasse_identity_preview(public.test_id(8200),'academic.summary')->>'candidate_allowed')::boolean,'legacy preview cannot consume scoped grant');
RESET ROLE;
SELECT set_config('test.uid',public.test_id(8102)::text,false),set_config('test.sid',public.test_id(8112)::text,false);
SET ROLE authenticated;
SELECT public.test_assert(public.test_polo_allowed(public.test_id(8200),public.test_id(8210),'enrollments.create'),'secretary in A');
SELECT public.test_assert(NOT public.test_polo_allowed(public.test_id(8200),public.test_id(8220),'enrollments.create'),'membership B is not secretary grant');
SELECT public.test_assert(public.test_polo_allowed(public.test_id(8200),public.test_id(8220),'finance.read'),'finance in B');
SELECT public.test_assert(NOT public.test_polo_allowed(public.test_id(8200),public.test_id(8210),'finance.read'),'no role union across polos');
SELECT public.test_assert(NOT public.test_polo_allowed(public.test_id(8200),NULL,'enrollments.create'),'null is not wildcard');
SELECT public.test_assert(NOT public.test_polo_allowed(public.test_id(8300),public.test_id(8310),'enrollments.create'),'tenant isolation');
SELECT public.test_assert(NOT public.test_polo_allowed(public.test_id(8200),public.test_id(8210),'enrollments.create',public.test_id(8505)),'resource polo spoof denied');
SELECT public.test_assert(public.test_polo_allowed(public.test_id(8200),public.test_id(8210),'enrollments.create',public.test_id(8502)),'canonical turma in A');
SELECT public.test_assert(NOT (public.klasse_identity_preview_polo_batch(public.test_id(8200),public.test_id(8210),ARRAY['enrollments.create'])->0->>'authoritative')::boolean,'shadow only');
SELECT public.test_assert(NOT has_table_privilege('authenticated','klasse_identity.assignments','INSERT'),'no public assignment DML');
SELECT public.test_assert(NOT has_column_privilege('klasse_identity_executor','klasse_identity.assignments','polo_id','INSERT'),'legacy executor cannot insert geographic grant');
SELECT public.test_assert(NOT has_column_privilege('klasse_identity_executor','klasse_identity.assignments','polo_id','UPDATE'),'legacy executor cannot change geographic grant');
SELECT public.test_assert(NOT has_function_privilege('anon','public.klasse_identity_preview_polo_batch(uuid,uuid,text[],uuid,uuid)','EXECUTE'),'anonymous preview denied');
SELECT public.test_assert(NOT has_function_privilege('authenticated','klasse_identity.decide_batch_context(uuid,text[],uuid,uuid,uuid,boolean)','EXECUTE'),'private evaluator denied');
RESET ROLE;
INSERT INTO klasse_identity.assignments(membership_id,role_code,scope_kind,created_by,operation_id,school_id,geographic_scope,polo_id)
VALUES(public.test_id(8202),'secretary','school',public.test_id(8101),public.test_id(8411),public.test_id(8200),'polo',public.test_id(8220));
SET ROLE authenticated;
SELECT public.test_assert(public.test_polo_allowed(public.test_id(8200),public.test_id(8220),'enrollments.create'),'same role may cover another explicit polo');
RESET ROLE;
-- Revoke one grant using the existing exact-ID writer and its schoolwide
-- delegation. A second grant in a different polo must survive.
INSERT INTO klasse_identity.delegations(membership_id,role_code,valid_until)
VALUES(public.test_id(8201),'secretary',clock_timestamp()+interval '1 hour');
SELECT set_config('test.assignment',(SELECT id::text FROM klasse_identity.assignments WHERE operation_id=public.test_id(8402)),false);
SELECT set_config('test.uid',public.test_id(8101)::text,false),set_config('test.sid',public.test_id(8111)::text,false);
SET ROLE authenticated;
SELECT public.klasse_identity_change(public.test_id(8200),public.test_id(8102),'revoke','secretary',current_setting('test.assignment')::uuid,public.test_id(8412),'revogar apenas polo A');
SELECT public.klasse_identity_change(public.test_id(8200),public.test_id(8102),'revoke','secretary',current_setting('test.assignment')::uuid,public.test_id(8412),'revogar apenas polo A');
RESET ROLE;
SELECT public.test_assert((SELECT count(*)=1 FROM klasse_identity.authority_events WHERE operation_id=public.test_id(8412)),'canonical audit idempotent');
SELECT set_config('test.uid',public.test_id(8102)::text,false),set_config('test.sid',public.test_id(8112)::text,false);
SET ROLE authenticated;
SELECT public.test_assert(NOT public.test_polo_allowed(public.test_id(8200),public.test_id(8210),'enrollments.create'),'revocation next statement same session');
SELECT public.test_assert(public.test_polo_allowed(public.test_id(8200),public.test_id(8220),'enrollments.create'),'other polo grant preserved');
RESET ROLE;
UPDATE public.escola_polos SET ativo=false WHERE id=public.test_id(8220);
SET ROLE authenticated;
SELECT public.test_assert(NOT public.test_polo_allowed(public.test_id(8200),public.test_id(8220),'finance.read'),'inactive polo denied');
RESET ROLE;
UPDATE public.escola_polos SET ativo=true WHERE id=public.test_id(8220);
DELETE FROM public.escola_user_polos WHERE user_id=public.test_id(8102) AND polo_id=public.test_id(8220);
SET ROLE authenticated;
SELECT public.test_assert(NOT public.test_polo_allowed(public.test_id(8200),public.test_id(8220),'finance.read'),'membership removal takes effect');
RESET ROLE;
SELECT set_config('test.uid',public.test_id(8103)::text,false),set_config('test.sid',public.test_id(8113)::text,false);
SET ROLE authenticated;
SELECT public.test_assert(public.test_polo_allowed(public.test_id(8200),public.test_id(8210),'grades.read',public.test_id(8502),public.test_id(8509)),'teacher ownership and polo intersect');
SELECT public.test_assert(NOT public.test_polo_allowed(public.test_id(8200),public.test_id(8210),'grades.read',public.test_id(8505),public.test_id(8509)),'mismatched turma and discipline');
SELECT public.test_assert(NOT public.test_polo_allowed(public.test_id(8200),public.test_id(8210),'grades.read'),'teacher still requires resource');
SELECT public.test_assert(NOT public.test_polo_allowed(public.test_id(8200),public.test_id(8220),'grades.read',public.test_id(8502),public.test_id(8509)),'teacher cannot relabel A as B');
SELECT public.test_assert(NOT public.test_polo_allowed(public.test_id(8200),public.test_id(8210),'enrollments.create'),'unclassified grant is not promoted');
RESET ROLE;
DELETE FROM public.escola_turma_polos WHERE turma_id=public.test_id(8502);
SET ROLE authenticated;
SELECT public.test_assert(NOT public.test_polo_allowed(public.test_id(8200),public.test_id(8210),'grades.read',NULL,public.test_id(8509)),'unmapped turma denied');
RESET ROLE;
ROLLBACK;
SELECT 'PASS identity polo: tenant FK, explicit organization, role per polo, canonical resources, revocation and shadow boundary' AS result;
