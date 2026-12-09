CREATE FUNCTION public.test_id(n integer) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT ('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid $$;
CREATE FUNCTION public.test_assert(ok boolean,label text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'FAIL: %',label; END IF; END $$;
INSERT INTO klasse_identity.membership_state SELECT id,'active',now() FROM public.escola_users;
INSERT INTO klasse_identity.domain_transition SELECT id,d,'shadow' FROM public.escolas CROSS JOIN unnest(ARRAY['academic','finance','enrollment']) d;
INSERT INTO klasse_identity.assignments(membership_id,role_code,scope_kind,created_by,operation_id) VALUES
 (public.test_id(101),'director_general','school',public.test_id(1),public.test_id(301)),
 (public.test_id(102),'teacher','teaching',public.test_id(1),public.test_id(302)),
 (public.test_id(202),'director_general','school',public.test_id(1),public.test_id(303));
INSERT INTO public.professores VALUES(public.test_id(400),public.test_id(100),public.test_id(2));
INSERT INTO public.turmas VALUES(public.test_id(500),public.test_id(100),public.test_id(400),public.test_id(600),public.test_id(700),public.test_id(800));
INSERT INTO public.curso_curriculos VALUES(public.test_id(900),public.test_id(100),'published',public.test_id(600));
INSERT INTO public.curso_matriz VALUES(public.test_id(901),public.test_id(100),public.test_id(900),true,public.test_id(700),public.test_id(800));
INSERT INTO public.turma_disciplinas VALUES(public.test_id(902),public.test_id(100),public.test_id(500),public.test_id(400),public.test_id(901));
SELECT set_config('test.uid',public.test_id(1)::text,false),set_config('test.sid',public.test_id(10)::text,false);
SET ROLE authenticated;
SELECT public.test_assert((public.klasse_identity_preview(public.test_id(100),'academic.summary')->>'candidate_allowed')::boolean,'school grant');
SELECT public.test_assert(NOT (public.klasse_identity_preview(public.test_id(100),'academic.summary')->>'authoritative')::boolean,'shadow cannot authorize');
SELECT public.test_assert(NOT (public.klasse_identity_preview(public.test_id(200),'academic.summary')->>'candidate_allowed')::boolean,'other tenant denied');
SELECT public.test_assert(NOT (public.klasse_identity_preview(public.test_id(100),'unknown.read')->>'candidate_allowed')::boolean,'unknown denied');
SELECT public.test_assert(jsonb_array_length(public.klasse_identity_preview_batch(public.test_id(100),ARRAY['academic.summary','finance.read']))=2,'bounded batch');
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
  INSERT INTO klasse_identity.delegations VALUES(public.test_id(101),'director_general',now()+interval '1 year');
  RAISE EXCEPTION 'self delegation allowed';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
INSERT INTO klasse_identity.delegations VALUES(public.test_id(101),'director_pedagogical',now()+interval '2 hour'),(public.test_id(101),'teacher',now()+interval '2 hour');
SET ROLE authenticated;
DO $$ DECLARE until_at timestamptz:=now()+interval '1 hour'; a uuid; BEGIN
 a:=public.klasse_identity_change(public.test_id(100),public.test_id(2),'assign','director_pedagogical',NULL,public.test_id(1001),'approved assignment',until_at);
 PERFORM public.test_assert(a=public.klasse_identity_change(public.test_id(100),public.test_id(2),'assign','director_pedagogical',NULL,public.test_id(1001),'approved assignment',until_at),'idempotent grant');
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
SELECT public.test_assert(NOT (public.klasse_identity_preview(public.test_id(200),'grades.read',public.test_id(500),public.test_id(902))->>'candidate_allowed')::boolean,'resource tenant mismatch');
RESET ROLE;
UPDATE public.turma_disciplinas SET professor_id=NULL;
SET ROLE authenticated;
SELECT public.test_assert(NOT (public.klasse_identity_preview(public.test_id(100),'grades.read',public.test_id(500),public.test_id(902))->>'candidate_allowed')::boolean,'academic removal immediate');
RESET ROLE;
INSERT INTO klasse_identity.assignments(membership_id,role_code,scope_kind,created_by,operation_id) VALUES(public.test_id(102),'class_director','class_direction',public.test_id(1),public.test_id(304));
SET ROLE authenticated;
SELECT public.test_assert((public.klasse_identity_preview(public.test_id(100),'grades.read',public.test_id(500),NULL)->>'candidate_allowed')::boolean,'class director relation');
SELECT set_config('test.rotation','true',false);
SELECT public.test_assert(NOT (public.klasse_identity_preview(public.test_id(100),'grades.read',public.test_id(500),NULL)->>'candidate_allowed')::boolean,'password rotation blocks');
SELECT set_config('test.rotation','false',false);
RESET ROLE;
INSERT INTO klasse_identity.delegations VALUES(public.test_id(101),'class_director',now()+interval '2 hour');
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
SELECT public.test_assert((SELECT count(*)=3 FROM klasse_identity.authority_events),'atomic idempotent audit');
SELECT 'PASS identity core: global catalogs, multi-role, live scopes, delegation, tenants, revocation and grants';
