BEGIN;
-- Independent fixture state; previous tests may have revoked sessions.
UPDATE public.profiles SET role='professor';
INSERT INTO auth.sessions(id,user_id) VALUES(public.test_id(31),public.test_id(1)),(public.test_id(32),public.test_id(2));
UPDATE klasse_identity.membership_state SET state='active',session_valid_after='-infinity' WHERE membership_id IN(public.test_id(101),public.test_id(102),public.test_id(202));
INSERT INTO klasse_identity.domain_transition VALUES(public.test_id(100),'identity_admin','read_only');
INSERT INTO klasse_identity.assignments(membership_id,role_code,scope_kind,created_by,operation_id)
VALUES(public.test_id(102),'finance','school',public.test_id(1),public.test_id(7100)),
(public.test_id(101),'director_pedagogical','school',public.test_id(1),public.test_id(7101));
SELECT set_config('test.uid',public.test_id(1)::text,false),set_config('test.sid',public.test_id(31)::text,false);
SET LOCAL ROLE authenticated;
SELECT public.test_assert(jsonb_array_length(public.klasse_identity_admin_directory(public.test_id(100),'operacoes')->'members')=2,'director directory');
SELECT public.test_assert(public.klasse_identity_admin_access(public.test_id(100),'operacoes'),'exact admin read access');
SELECT public.test_assert(public.klasse_identity_admin_portals(public.test_id(100))=ARRAY['operacoes','admin'],'multiple directorships produce both authorized entries');
SELECT public.test_assert(cardinality(public.klasse_identity_admin_portals(public.test_id(200)))=0,'no foreign portal navigation');
SELECT public.test_assert(NOT public.klasse_identity_admin_access(public.test_id(200),'operacoes'),'closed opt-in');
SELECT set_config('test.rotation','true',false);
SELECT public.test_assert(NOT public.klasse_identity_admin_access(public.test_id(100),'operacoes'),'password pending denies read');
SELECT set_config('test.rotation','false',false);

SELECT public.test_assert(public.klasse_identity_admin_directory(public.test_id(100),'admin')->>'scope'='academic','academic read scope');
SELECT public.test_assert(NOT (public.klasse_identity_admin_directory(public.test_id(100),'admin',NULL,public.test_id(102))::text LIKE '%Financeiro%'),'academic cannot see finance grant');
SELECT public.test_assert(jsonb_array_length(public.klasse_identity_admin_directory(public.test_id(100),'operacoes',NULL,public.test_id(202))->'members')=0,'foreign target absent');
SELECT public.test_assert(jsonb_array_length(public.klasse_identity_admin_directory(public.test_id(100),'operacoes',public.test_id(101))->'members')=1,'keyset cursor');
SELECT public.test_assert(jsonb_array_length(public.klasse_identity_admin_directory(public.test_id(100),'operacoes',NULL,NULL,'no-match')->'members')=0,'name filter');
DO $$ BEGIN
 BEGIN PERFORM public.klasse_identity_admin_directory(public.test_id(200),'operacoes'); RAISE EXCEPTION 'cross tenant read'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.klasse_identity_admin_overview(); RAISE EXCEPTION 'school selector exposed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.klasse_identity_admin_profile_context(public.test_id(2)); RAISE EXCEPTION 'non-global profile read'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.klasse_identity_admin_update_profile(public.test_id(2),'Forbidden',NULL,'Funcionário de teste',NULL); RAISE EXCEPTION 'non-global profile write'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.klasse_identity_admin_directory(public.test_id(100),'superadmin'); RAISE EXCEPTION 'portal forged'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
-- A live member with both roles must still be denied during the platform pilot.
UPDATE klasse_identity.domain_transition SET mode='platform_read_only'
 WHERE school_id=public.test_id(100) AND domain='identity_admin';
SET LOCAL ROLE authenticated;
SELECT public.test_assert(cardinality(public.klasse_identity_admin_portals(public.test_id(100)))=0,'pilot: no school portals');
SELECT public.test_assert(NOT public.klasse_identity_admin_access(public.test_id(100),'operacoes'),'pilot: director general access denied');
SELECT public.test_assert(NOT public.klasse_identity_admin_access(public.test_id(100),'admin'),'pilot: pedagogical access denied');
DO $$ BEGIN
 BEGIN PERFORM public.klasse_identity_admin_directory(public.test_id(100),'operacoes'); RAISE EXCEPTION 'pilot director general read'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.klasse_identity_admin_directory(public.test_id(100),'admin'); RAISE EXCEPTION 'pilot pedagogical read'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.klasse_identity_admin_directory(public.test_id(100),'superadmin'); RAISE EXCEPTION 'pilot forged platform read'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
-- Later explicit delegation rollout preserves the existing school-read contract.
UPDATE klasse_identity.domain_transition SET mode='read_only'
 WHERE school_id=public.test_id(100) AND domain='identity_admin';
UPDATE klasse_identity.assignments SET revoked_at=clock_timestamp() WHERE membership_id=public.test_id(101) AND role_code='director_pedagogical';
SET LOCAL ROLE authenticated;
SELECT public.test_assert(NOT public.klasse_identity_admin_access(public.test_id(100),'admin'),'revoked admin role denies');
SELECT public.test_assert(public.klasse_identity_admin_access(public.test_id(100),'operacoes'),'other directorship remains');
RESET ROLE;
UPDATE public.profiles SET role='super_admin' WHERE user_id=public.test_id(1);
UPDATE klasse_identity.domain_transition SET mode='platform_read_only'
 WHERE school_id=public.test_id(100) AND domain='identity_admin';
SET LOCAL ROLE authenticated;
SELECT public.test_assert(public.klasse_identity_admin_access(public.test_id(100),'superadmin'),'pilot: live platform access');
SELECT public.test_assert(NOT public.klasse_identity_admin_access(public.test_id(100),'operacoes'),'pilot: no school-context fallback even for platform actor');
SELECT public.test_assert(EXISTS(SELECT 1 FROM jsonb_array_elements(public.klasse_identity_admin_profile_context(public.test_id(2))->'memberships') m WHERE m->>'school_id'=public.test_id(100)::text AND m->>'authority_read'='true'),'pilot: profile exposes opted-in authority');
SELECT public.test_assert((public.klasse_identity_admin_overview()->>'schools')::int=1,'platform school selector opt-in');
SELECT public.test_assert(public.klasse_identity_admin_directory(public.test_id(100),'superadmin')->>'authoritative'='false','not effective decision');
SELECT public.test_assert((public.klasse_identity_admin_overview()->>'active_identities')::int=2,'global aggregate counts distinct managed identities');
SELECT public.test_assert(jsonb_array_length(public.klasse_identity_admin_user_grants(ARRAY[public.test_id(2)])->'memberships')=1,'enrichment ignores school without opt-in');
SELECT public.test_assert(NOT has_function_privilege('authenticated','klasse_identity.scope_matches_subject(uuid,text,uuid,uuid,uuid)','EXECUTE'),'arbitrary subject matcher not callable');
SELECT public.test_assert(public.klasse_identity_admin_managed_user(public.test_id(2)),'managed target protected from legacy write');
SELECT public.test_assert(jsonb_array_length(public.klasse_identity_admin_profile_context(public.test_id(2))->'memberships')=2,'profile sees both K12 links, even without opt-in');
SELECT public.test_assert((public.klasse_identity_admin_update_profile(public.test_id(2),'Novo nome','923000001','Funcionário de teste',NULL)->>'nome')='Novo nome','global actor may edit personal profile of managed user');
DO $$ BEGIN
 BEGIN PERFORM public.klasse_identity_admin_update_profile(public.test_id(2),'Stale','923000002','Funcionário de teste',NULL); RAISE EXCEPTION 'stale write accepted'; EXCEPTION WHEN serialization_failure THEN NULL; END;
END $$;
RESET ROLE;
SELECT public.test_assert((SELECT count(*)=2 FROM public.escola_users WHERE user_id=public.test_id(2)),'profile update keeps both links');
SELECT public.test_assert((SELECT role='professor' AND telefone='923000001' FROM public.profiles WHERE user_id=public.test_id(2)),'profile update keeps role');
UPDATE public.profiles SET telefone='923000099' WHERE user_id=public.test_id(1);
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 BEGIN PERFORM public.klasse_identity_admin_update_profile(public.test_id(2),'Novo nome','923000099','Novo nome','923000001'); RAISE EXCEPTION 'duplicate phone accepted'; EXCEPTION WHEN unique_violation THEN NULL; END;
END $$;
RESET ROLE;
INSERT INTO public.escolas(id,tenant_type) VALUES(public.test_id(9999),'formacao');
INSERT INTO public.escola_users(id,escola_id,user_id,tenant_type,papel) VALUES(public.test_id(9998),public.test_id(9999),public.test_id(2),'formacao','formador');
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 BEGIN PERFORM public.klasse_identity_admin_update_profile(public.test_id(2),'Mixed',NULL,'Novo nome','923000001'); RAISE EXCEPTION 'mixed formation profile write'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
DELETE FROM public.escola_users WHERE id=public.test_id(9998);
DELETE FROM public.escolas WHERE id=public.test_id(9999);

INSERT INTO public.audit_logs(entity,action,before,after) VALUES('profiles','UPDATE',jsonb_build_object('user_id',public.test_id(2),'secret','not exposed'),jsonb_build_object('user_id',public.test_id(2),'secret','not exposed'));
SET LOCAL ROLE authenticated;
SELECT public.test_assert(jsonb_array_length(public.klasse_identity_admin_profile_history(public.test_id(2))->'events')=1,'existing audit history');
SELECT public.test_assert(NOT(public.klasse_identity_admin_profile_history(public.test_id(2))::text LIKE '%not exposed%'),'audit snapshots not exposed');

RESET ROLE;
INSERT INTO klasse_identity.domain_transition VALUES(public.test_id(200),'identity_admin','read_only');
INSERT INTO auth.users SELECT public.test_id(n) FROM generate_series(8001,8030) n;
INSERT INTO public.profiles(user_id,nome) SELECT public.test_id(n),'Funcionário '||n FROM generate_series(8001,8030) n;
INSERT INTO public.escola_users(id,escola_id,user_id,tenant_type,papel) SELECT public.test_id(n+100),public.test_id(100),public.test_id(n),'k12','professor' FROM generate_series(8001,8030) n;
INSERT INTO klasse_identity.membership_state(membership_id,state) SELECT public.test_id(n+100),'active' FROM generate_series(8001,8030) n;
INSERT INTO klasse_identity.assignments(membership_id,role_code,scope_kind,created_by,operation_id)
 SELECT public.test_id(n+100),'teacher','teaching',public.test_id(1),public.test_id(n+200) FROM generate_series(8001,8030) n;
INSERT INTO klasse_identity.assignments(membership_id,role_code,scope_kind,created_by,operation_id)
 VALUES(public.test_id(102),'class_director','class_direction',public.test_id(1),public.test_id(7300));
SET LOCAL ROLE authenticated;
SELECT public.test_assert(jsonb_array_length(public.klasse_identity_admin_directory(public.test_id(100),'superadmin')->'members')=26,'directory bounded by page plus sentinel');
SELECT public.test_assert((public.klasse_identity_admin_overview()->>'active_identities')::int=32,'real overview beyond one page; second membership does not double-count person');
SELECT public.test_assert(jsonb_array_length(public.klasse_identity_admin_user_grants(ARRAY[public.test_id(2)])->'memberships')=2,'two real memberships for one existing user');
SELECT public.test_assert(public.klasse_identity_admin_directory(public.test_id(100),'superadmin',NULL,public.test_id(102))::text LIKE '%10.ª A%','profile names real class-direction scope');
RESET ROLE;
UPDATE public.turmas SET diretor_turma_id=NULL WHERE id=public.test_id(500);
SET LOCAL ROLE authenticated;
SELECT public.test_assert(NOT(public.klasse_identity_admin_directory(public.test_id(100),'superadmin',NULL,public.test_id(102))::text LIKE '%10.ª A%'),'removed class scope not copied into IAM');

RESET ROLE;
DELETE FROM auth.sessions WHERE id=public.test_id(31);
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 BEGIN PERFORM public.klasse_identity_admin_directory(public.test_id(100),'superadmin'); RAISE EXCEPTION 'stale session read'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.klasse_identity_admin_update_profile(public.test_id(2),'Stale',NULL,'Novo nome','923000001'); RAISE EXCEPTION 'stale session write'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
SELECT public.test_assert(NOT has_function_privilege('anon','public.klasse_identity_admin_directory(uuid,text,uuid,uuid,text)','EXECUTE'),'anon denied');
SELECT public.test_assert(NOT has_function_privilege('service_role','public.klasse_identity_admin_overview()','EXECUTE'),'service denied');
ROLLBACK;
SELECT 'PASS Identity Admin read: separate opt-in, scopes, pagination, foreign target, stale session and global boundary';
