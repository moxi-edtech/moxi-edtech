CREATE FUNCTION public.test_id(n integer) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT ('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid $$;
CREATE FUNCTION public.test_assert(ok boolean,label text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'FAIL: %',label; END IF; END $$;
INSERT INTO klasse_identity.membership_state SELECT id,'active',now() FROM public.escola_users;
INSERT INTO klasse_identity.domain_transition SELECT id,d,'shadow' FROM public.escolas CROSS JOIN unnest(ARRAY['academic','finance','enrollment']) d;
INSERT INTO klasse_identity.assignments(membership_id,role_code,scope_kind,created_by,operation_id) VALUES
 (public.test_id(101),'director_general','school',public.test_id(1),public.test_id(301)),
 (public.test_id(102),'teacher','teaching',public.test_id(1),public.test_id(302)),
 (public.test_id(202),'director_general','school',public.test_id(1),public.test_id(303));
INSERT INTO public.professores VALUES(public.test_id(400),public.test_id(100),public.test_id(2));
INSERT INTO public.anos_letivos VALUES(public.test_id(600),public.test_id(100),true,NULL);
INSERT INTO public.turmas VALUES(public.test_id(500),public.test_id(100),public.test_id(400),public.test_id(600),public.test_id(700),public.test_id(800),public.test_id(600));
INSERT INTO public.curso_curriculos VALUES(public.test_id(900),public.test_id(100),'published',public.test_id(600));
INSERT INTO public.curso_matriz VALUES(public.test_id(901),public.test_id(100),public.test_id(900),true,public.test_id(700),public.test_id(800),public.test_id(950));
INSERT INTO public.turma_disciplinas VALUES(public.test_id(902),public.test_id(100),public.test_id(500),public.test_id(400),public.test_id(901));
SELECT set_config('test.uid',public.test_id(1)::text,false),set_config('test.sid',public.test_id(10)::text,false);
SET ROLE authenticated;
SELECT public.test_assert((public.klasse_identity_preview(public.test_id(100),'academic.summary')->>'candidate_allowed')::boolean,'school grant');
SELECT public.test_assert(NOT (public.klasse_identity_preview(public.test_id(100),'academic.summary')->>'authoritative')::boolean,'shadow cannot authorize');
SELECT public.test_assert(NOT (public.klasse_identity_preview(public.test_id(200),'academic.summary')->>'candidate_allowed')::boolean,'other tenant denied');
SELECT public.test_assert(NOT (public.klasse_identity_preview(public.test_id(100),'unknown.read')->>'candidate_allowed')::boolean,'unknown denied');
SELECT public.test_assert(jsonb_array_length(public.klasse_identity_preview_batch(public.test_id(100),ARRAY['academic.summary','finance.read']))=2,'bounded batch');
SELECT public.test_assert((public.klasse_identity_preview_batch(public.test_id(100),ARRAY['academic.summary','finance.read','academic.summary'])->0) = public.klasse_identity_preview(public.test_id(100),'academic.summary'),'batch parity');
SELECT public.test_assert(public.klasse_identity_preview(public.test_id(200),'academic.summary')->>'mode'='legacy','no foreign rollout disclosure');
DO $$ BEGIN
 BEGIN
  PERFORM public.klasse_identity_preview_batch(public.test_id(100),array_fill('academic.summary'::text,ARRAY[51]));
  RAISE EXCEPTION 'batch not bounded';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN
  PERFORM public.klasse_identity_change(public.test_id(100),public.test_id(2),'assign','director_pedagogical',NULL,public.test_id(1000),'approved assignment',now()+interval '1 hour');
  RAISE EXCEPTION 'capability incorrectly delegated';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  INSERT INTO klasse_identity.delegations(membership_id,role_code,valid_until) VALUES(public.test_id(101),'director_general',now()+interval '1 year');
  RAISE EXCEPTION 'self delegation allowed';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
INSERT INTO klasse_identity.delegations(membership_id,role_code,valid_until) VALUES(public.test_id(101),'director_pedagogical',now()+interval '2 hour'),(public.test_id(101),'teacher',now()+interval '2 hour');
SET ROLE authenticated;
DO $$ DECLARE until_at timestamptz:=now()+interval '1 hour'; a uuid; BEGIN
 a:=public.klasse_identity_change(public.test_id(100),public.test_id(2),'assign','director_pedagogical',NULL,public.test_id(1001),'approved assignment',until_at);
 PERFORM public.test_assert(a=public.klasse_identity_change(public.test_id(100),public.test_id(2),'assign','director_pedagogical',NULL,public.test_id(1001),'approved assignment',until_at),'idempotent grant');
 BEGIN
  PERFORM public.klasse_identity_change(public.test_id(100),public.test_id(2),'assign','director_pedagogical',NULL,public.test_id(1013),'duplicate active grant',until_at);
  RAISE EXCEPTION 'duplicate active grant allowed';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN
  PERFORM public.klasse_identity_change(public.test_id(100),public.test_id(1),'assign','director_pedagogical',NULL,public.test_id(1002),'self assignment',until_at);
  RAISE EXCEPTION 'self elevation allowed';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  PERFORM public.klasse_identity_change(public.test_id(100),public.test_id(2),'assign','teacher',NULL,public.test_id(1003),'exceeds delegation',now()+interval '3 hour');
  RAISE EXCEPTION 'delegation lifetime exceeded';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
SELECT set_config('test.uid',public.test_id(2)::text,false),set_config('test.sid',public.test_id(20)::text,false);
SET ROLE authenticated;
SELECT public.test_assert((public.klasse_identity_preview(public.test_id(100),'curriculum.manage')->>'candidate_allowed')::boolean,'multiple roles union');
SELECT public.test_assert(NOT (public.klasse_identity_preview(public.test_id(100),'finance.read')->>'candidate_allowed')::boolean,'academic cannot read finance');
RESET ROLE;
SELECT set_config('test.uid',public.test_id(1)::text,false),set_config('test.sid',public.test_id(10)::text,false);
SET ROLE authenticated;
DO $$ DECLARE a uuid; BEGIN
 -- Resolve ID as the platform only outside this block; caller cannot read tables.
 BEGIN
  PERFORM public.klasse_identity_change(public.test_id(100),public.test_id(2),'assign','teacher',NULL,public.test_id(1001),'changed payload',now()+interval '1 hour');
  RAISE EXCEPTION 'idempotency collision allowed';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
END $$;
RESET ROLE;
SELECT set_config('test.assignment',(SELECT id::text FROM klasse_identity.assignments WHERE operation_id=public.test_id(1001)),false);
SET ROLE authenticated;
SELECT public.klasse_identity_change(public.test_id(100),public.test_id(2),'revoke','director_pedagogical',current_setting('test.assignment')::uuid,public.test_id(1004),'revoke authority');
SELECT public.klasse_identity_change(public.test_id(100),public.test_id(2),'revoke','director_pedagogical',current_setting('test.assignment')::uuid,public.test_id(1004),'revoke authority');
RESET ROLE;
SELECT set_config('test.uid',public.test_id(2)::text,false),set_config('test.sid',public.test_id(20)::text,false);
SET ROLE authenticated;
SELECT public.test_assert(NOT (public.klasse_identity_preview(public.test_id(100),'curriculum.manage')->>'candidate_allowed')::boolean,'revocation immediate with same session');
SELECT public.test_assert((public.klasse_identity_preview(public.test_id(100),'grades.read',public.test_id(500),public.test_id(902))->>'candidate_allowed')::boolean,'teaching scope');
SELECT public.test_assert(NOT (public.klasse_identity_preview(public.test_id(100),'grades.read')->>'candidate_allowed')::boolean,'teaching needs resource');
RESET ROLE;
INSERT INTO public.curso_matriz VALUES(public.test_id(903),public.test_id(100),public.test_id(900),true,public.test_id(700),public.test_id(800),public.test_id(950));
INSERT INTO public.turma_disciplinas VALUES(public.test_id(904),public.test_id(100),public.test_id(500),NULL,public.test_id(903));
SET ROLE authenticated;
SELECT public.test_assert(NOT (public.klasse_identity_preview(public.test_id(100),'grades.read',public.test_id(500),public.test_id(902))->>'candidate_allowed')::boolean,'ambiguous offering denies even when competing teacher differs');
RESET ROLE;
DELETE FROM public.turma_disciplinas WHERE id=public.test_id(904);
DELETE FROM public.curso_matriz WHERE id=public.test_id(903);
UPDATE public.turmas SET session_id=public.test_id(601) WHERE id=public.test_id(500);
SET ROLE authenticated;
SELECT public.test_assert(NOT (public.klasse_identity_preview(public.test_id(100),'grades.read',public.test_id(500),public.test_id(902))->>'candidate_allowed')::boolean,'mismatched session denies');
RESET ROLE;
UPDATE public.turmas SET session_id=ano_letivo_id WHERE id=public.test_id(500);
INSERT INTO public.professores VALUES(public.test_id(401),public.test_id(100),public.test_id(2));
SET ROLE authenticated;
SELECT public.test_assert(NOT (public.klasse_identity_preview(public.test_id(100),'grades.read',public.test_id(500),public.test_id(902))->>'candidate_allowed')::boolean,'duplicate professor denies');
RESET ROLE;
DELETE FROM public.professores WHERE id=public.test_id(401);
SET ROLE authenticated;
SELECT public.test_assert((public.klasse_identity_preview(public.test_id(100),'grades.read',public.test_id(500),public.test_id(902))->>'candidate_allowed')::boolean,'canonical scope restored');

SELECT public.test_assert(NOT (public.klasse_identity_preview(public.test_id(200),'grades.read',public.test_id(500),public.test_id(902))->>'candidate_allowed')::boolean,'resource tenant mismatch');
RESET ROLE;
UPDATE public.turma_disciplinas SET professor_id=NULL;
SET ROLE authenticated;
SELECT public.test_assert(NOT (public.klasse_identity_preview(public.test_id(100),'grades.read',public.test_id(500),public.test_id(902))->>'candidate_allowed')::boolean,'academic removal immediate');
RESET ROLE;
INSERT INTO klasse_identity.assignments(membership_id,role_code,scope_kind,created_by,operation_id) VALUES(public.test_id(102),'class_director','class_direction',public.test_id(1),public.test_id(304));
SET ROLE authenticated;
SELECT public.test_assert((public.klasse_identity_preview(public.test_id(100),'grades.read',public.test_id(500),NULL)->>'candidate_allowed')::boolean,'class director relation');
RESET ROLE;
UPDATE public.anos_letivos SET arquivado_em=clock_timestamp() WHERE id=public.test_id(600);
SET ROLE authenticated;
SELECT public.test_assert(NOT (public.klasse_identity_preview(public.test_id(100),'grades.read',public.test_id(500),NULL)->>'candidate_allowed')::boolean,'archived class direction denied');
RESET ROLE;
UPDATE public.anos_letivos SET arquivado_em=NULL WHERE id=public.test_id(600);
SET ROLE authenticated;

SELECT set_config('test.rotation','true',false);
SELECT public.test_assert(NOT (public.klasse_identity_preview(public.test_id(100),'grades.read',public.test_id(500),NULL)->>'candidate_allowed')::boolean,'password rotation blocks');
SELECT set_config('test.rotation','false',false);
RESET ROLE;
INSERT INTO klasse_identity.delegations(membership_id,role_code,valid_until) VALUES(public.test_id(101),'class_director',now()+interval '2 hour'),(public.test_id(102),'director_pedagogical',now()+interval '2 hour');
SELECT set_config('test.uid',public.test_id(1)::text,false),set_config('test.sid',public.test_id(10)::text,false);
SET ROLE authenticated;
SELECT public.klasse_identity_change(public.test_id(100),public.test_id(2),'suspend',NULL,NULL,public.test_id(1005),'suspend membership');
SELECT public.klasse_identity_change(public.test_id(100),public.test_id(2),'suspend',NULL,NULL,public.test_id(1005),'suspend membership');
RESET ROLE;
SELECT set_config('test.uid',public.test_id(2)::text,false),set_config('test.sid',public.test_id(20)::text,false);
SET ROLE authenticated;
SELECT public.test_assert(NOT (public.klasse_identity_preview(public.test_id(100),'grades.read',public.test_id(500),NULL)->>'candidate_allowed')::boolean,'local suspension');
SELECT public.test_assert((public.klasse_identity_preview(public.test_id(200),'academic.summary')->>'candidate_allowed')::boolean,'other membership survives suspension');
RESET ROLE;
DELETE FROM auth.sessions WHERE id=public.test_id(20);
SET ROLE authenticated;
SELECT public.test_assert(NOT (public.klasse_identity_preview(public.test_id(200),'academic.summary')->>'candidate_allowed')::boolean,'old session revoked');
RESET ROLE;
SELECT public.test_assert(NOT has_function_privilege('anon','public.klasse_identity_preview(uuid,text,uuid,uuid)','EXECUTE'),'anon denied');
SELECT public.test_assert(NOT has_table_privilege('authenticated','klasse_identity.assignments','SELECT,INSERT,UPDATE,DELETE'),'direct assignments denied');
SELECT public.test_assert(NOT has_table_privilege('authenticated','klasse_identity.authority_events','INSERT,UPDATE,DELETE'),'audit immutable to caller');
SELECT public.test_assert(NOT has_function_privilege('authenticated','klasse_identity.decide_batch(uuid,text[],uuid,uuid)','EXECUTE'),'private evaluator denied to API');
SELECT public.test_assert(NOT has_function_privilege('authenticated','klasse_identity.change_authority(uuid,uuid,text,text,uuid,uuid,text,timestamptz)','EXECUTE'),'private writer denied to API');
SELECT public.test_assert(has_function_privilege('authenticated','public.klasse_identity_change(uuid,uuid,text,text,uuid,uuid,text,timestamptz)','EXECUTE'),'public writer wrapper allowed');
SELECT public.test_assert(has_function_privilege('authenticated','public.klasse_identity_lifecycle(uuid,uuid,text,uuid,text)','EXECUTE'),'public lifecycle wrapper allowed');
-- Granting to the owner before ALTER OWNER is a no-op; the installer must hold
-- an explicit ACL entry after the executor becomes the writer's owner.
SELECT public.test_assert(
 EXISTS(SELECT 1 FROM pg_proc p, aclexplode(coalesce(p.proacl,'{}'::aclitem[])) a
   WHERE p.oid='klasse_identity.change_authority(uuid,uuid,text,text,uuid,uuid,text,timestamptz)'::regprocedure
     AND a.grantee=current_user::regrole AND a.privilege_type='EXECUTE'),
 'installer has explicit writer EXECUTE');
SELECT public.test_assert((SELECT count(*)=3 FROM klasse_identity.authority_events),'atomic idempotent audit');
SELECT public.test_assert((SELECT revoked_at IS NOT NULL FROM klasse_identity.delegations WHERE membership_id=public.test_id(102) AND role_code='director_pedagogical'),'suspension revokes delegated powers');
SELECT public.test_assert((SELECT NOT rolcanlogin AND NOT rolbypassrls AND NOT rolsuper FROM pg_roles WHERE rolname='klasse_identity_executor'),'restricted executor');
SELECT public.test_assert(NOT pg_has_role('authenticated','klasse_identity_executor','MEMBER') AND NOT pg_has_role('service_role','klasse_identity_executor','MEMBER'),'executor not assumable');
SELECT public.test_assert(NOT has_table_privilege('klasse_identity_executor','public.escola_users','INSERT,UPDATE,DELETE') AND NOT has_table_privilege('klasse_identity_executor','klasse_identity.roles','INSERT,UPDATE,DELETE'),'executor cannot write membership or catalog');
SELECT public.test_assert(NOT has_table_privilege('klasse_identity_executor','klasse_identity.delegations','INSERT,DELETE') AND NOT has_table_privilege('klasse_identity_executor','klasse_identity.authority_events','UPDATE,DELETE'),'executor cannot delegate or rewrite history');
SELECT public.test_assert((SELECT pg_get_userbyid(proowner)='klasse_identity_executor' FROM pg_proc WHERE oid='klasse_identity.change_authority(uuid,uuid,text,text,uuid,uuid,text,timestamptz)'::regprocedure),'writer has limited owner');
-- Synthetic platform-only reactivation: no restoration of old authority.
UPDATE klasse_identity.membership_state SET state='active' WHERE membership_id=public.test_id(102);
INSERT INTO auth.sessions VALUES(public.test_id(21),public.test_id(2));
SELECT set_config('test.sid',public.test_id(21)::text,false);
SET ROLE authenticated;
SELECT public.test_assert(NOT (public.klasse_identity_preview(public.test_id(100),'grades.read',public.test_id(500),NULL)->>'candidate_allowed')::boolean,'reactivation cannot resurrect old grants');
DO $$ BEGIN
 BEGIN
  PERFORM public.klasse_identity_change(public.test_id(100),public.test_id(1),'assign','director_pedagogical',NULL,public.test_id(1006),'stale delegation',now()+interval '10 minutes');
  RAISE EXCEPTION 'stale delegation restored';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
INSERT INTO klasse_identity.assignments(membership_id,role_code,scope_kind,valid_from,valid_until,created_by,operation_id)
 VALUES(public.test_id(102),'director_pedagogical','school',now()-interval '2 hours',now()-interval '1 hour',public.test_id(1),public.test_id(305));
SELECT set_config('test.uid',public.test_id(1)::text,false),set_config('test.sid',public.test_id(10)::text,false);
SET ROLE authenticated;
SELECT public.klasse_identity_change(public.test_id(100),public.test_id(2),'assign','director_pedagogical',NULL,public.test_id(1007),'renew expired grant',now()+interval '10 minutes');
RESET ROLE;
SELECT public.test_assert((SELECT superseded_at IS NOT NULL AND revoked_at IS NULL FROM klasse_identity.assignments WHERE operation_id=public.test_id(305)),'expired history retained');
SELECT public.test_assert((SELECT replaced_assignment_id=(SELECT id FROM klasse_identity.assignments WHERE operation_id=public.test_id(305)) FROM klasse_identity.authority_events WHERE operation_id=public.test_id(1007)),'renewal audit linked');
SET ROLE klasse_identity_executor;
DO $$ BEGIN
 BEGIN
  UPDATE klasse_identity.membership_state SET state='suspended',changed_at=clock_timestamp()
   WHERE membership_id=public.test_id(102);
  RAISE EXCEPTION 'executor suspended membership without revoking authority';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  INSERT INTO klasse_identity.assignments(membership_id,role_code,scope_kind,valid_until,created_by,operation_id)
   VALUES(public.test_id(102),'finance','school',now()+interval '10 minutes',public.test_id(1),public.test_id(1010));
  RAISE EXCEPTION 'executor accepted role without delegation';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  INSERT INTO klasse_identity.assignments(membership_id,role_code,scope_kind,valid_until,created_by,operation_id)
   VALUES(public.test_id(202),'teacher','teaching',now()+interval '10 minutes',public.test_id(1),public.test_id(1011));
  RAISE EXCEPTION 'executor accepted foreign tenant';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  INSERT INTO klasse_identity.assignments(membership_id,role_code,scope_kind,valid_until,created_by,operation_id)
   VALUES(public.test_id(101),'teacher','teaching',now()+interval '10 minutes',public.test_id(1),public.test_id(1012));
  RAISE EXCEPTION 'executor accepted self assignment';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
SELECT public.test_assert(NOT EXISTS(SELECT 1 FROM klasse_identity.role_capabilities WHERE role_code='finance' AND capability='payments.validate'),'approval not seeded before segregation');
-- Even after all authority has been revoked, RLS independently requires
-- delegation for every role affected by the transition. Roll back the setup.
BEGIN;
INSERT INTO klasse_identity.assignments(membership_id,role_code,scope_kind,valid_until,created_by,operation_id)
 VALUES(public.test_id(102),'finance','school',clock_timestamp()+interval '1 hour',public.test_id(1),public.test_id(1013));
DO $$ DECLARE changed timestamptz:=clock_timestamp(); BEGIN
 UPDATE klasse_identity.assignments SET revoked_at=changed
  WHERE membership_id=public.test_id(102) AND revoked_at IS NULL AND superseded_at IS NULL;
 UPDATE klasse_identity.delegations SET revoked_at=changed
  WHERE membership_id=public.test_id(102) AND revoked_at IS NULL;
 EXECUTE 'SET LOCAL ROLE klasse_identity_executor';
 BEGIN
  UPDATE klasse_identity.membership_state SET state='closed',changed_at=changed
   WHERE membership_id=public.test_id(102);
  RAISE EXCEPTION 'executor closed membership without all required delegations';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 EXECUTE 'RESET ROLE';
END $$;
ROLLBACK;
SELECT 'PASS identity core: global catalogs, multi-role, live scopes, delegation, tenants, revocation and grants';
