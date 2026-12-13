BEGIN;
INSERT INTO auth.users(id) VALUES('10000000-0000-4000-8000-000000000009');
INSERT INTO public.profiles(user_id,role) VALUES('10000000-0000-4000-8000-000000000009','diretor_pedagogico');
INSERT INTO public.escola_users VALUES('00000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000009','k12','diretor_pedagogico');
INSERT INTO auth.sessions(id,user_id) VALUES('10000000-0000-4000-8000-000000000099','10000000-0000-4000-8000-000000000009');
INSERT INTO klasse_presence_private.institutional_staff_rollout(school_id,enabled) VALUES('00000000-0000-4000-8000-000000000001',true);
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000009',true),set_config('test.sid','10000000-0000-4000-8000-000000000099',true),set_config('test.school','00000000-0000-4000-8000-000000000001',true);
DO $test$
DECLARE r jsonb; a uuid:='00000000-0000-4000-8000-000000000001'; y uuid:='20000000-0000-4000-8000-000000000001';
BEGIN
 r:=public.klasse_pedagogical_occupancy_v1(a,y,1,1,NULL,NULL,NULL,NULL,NULL);
 IF (r->>'total')::int<>2 OR jsonb_array_length(r->'items')<>1 THEN RAISE EXCEPTION 'scope before paging'; END IF;
 IF r->'items'->0->>'id'='80000000-0000-4000-8000-000000000003' THEN RAISE EXCEPTION 'foreign polo'; END IF;
 r:=public.klasse_pedagogical_occupancy_v1(a,y,2,1,NULL,NULL,NULL,NULL,NULL);
 IF jsonb_array_length(r->'items')<>1 THEN RAISE EXCEPTION 'incomplete second page'; END IF;
 r:=public.klasse_pedagogical_occupancy_v1(a,y,1,25,NULL,NULL,'cheia',NULL,NULL);
 IF (r->>'total')::int<>0 OR jsonb_array_length(r->'classes')<>1 THEN RAISE EXCEPTION 'options lost on empty filter'; END IF;
 BEGIN PERFORM public.klasse_pedagogical_occupancy_v1(a,y,1,51); RAISE EXCEPTION 'limit'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN PERFORM public.klasse_pedagogical_occupancy_v1('00000000-0000-4000-8000-000000000002',y,1,25); RAISE EXCEPTION 'tenant'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $test$;
RESET ROLE;
DELETE FROM auth.sessions WHERE user_id='10000000-0000-4000-8000-000000000009';
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 BEGIN PERFORM public.klasse_pedagogical_occupancy_v1('00000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001',1,25); RAISE EXCEPTION 'revoked'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
ROLLBACK;
SELECT 'PASS occupancy: existing aggregate, polo filtering before pagination, stable options, tenant/year/limit and session revocation';
