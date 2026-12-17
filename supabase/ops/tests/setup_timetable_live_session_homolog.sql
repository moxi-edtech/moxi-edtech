-- Run on homologation only, with the two synthetic schools and the four incremental migrations installed.
-- All fixture mutations are rolled back. Never run on production.
BEGIN;
DO $fixture$
DECLARE a uuid; b uuid; u uuid; s uuid:=gen_random_uuid(); y integer;
BEGIN
 SELECT id INTO STRICT a FROM public.escolas WHERE nome='KLASSE Homologação Alfa';
 SELECT id INTO STRICT b FROM public.escolas WHERE nome='KLASSE Homologação Beta';
 SELECT user_id INTO STRICT u FROM public.escola_users WHERE escola_id=a AND papel='admin_escola';
 SELECT ano INTO STRICT y FROM public.anos_letivos WHERE escola_id=a AND ativo;
 INSERT INTO auth.sessions(id,user_id,created_at,updated_at,not_after) VALUES(s,u,now(),now(),now()+interval '10 minutes');
 PERFORM set_config('test.a',a::text,true);
 PERFORM set_config('test.b',b::text,true);
 PERFORM set_config('test.u',u::text,true);
 PERFORM set_config('test.s',s::text,true);
 PERFORM set_config('test.y',y::text,true);
 PERFORM set_config('test.claims',jsonb_build_object('sub',u,'role','authenticated','session_id',s,'escola_id',a)::text,true);
 IF has_function_privilege('authenticated','public.horario_assert_writer(uuid)','EXECUTE') OR has_function_privilege('service_role','public.horario_assert_writer(uuid)','EXECUTE') OR has_function_privilege('anon','public.get_setup_state(uuid,integer)','EXECUTE') OR has_function_privilege('service_role','public.get_setup_state(uuid,integer)','EXECUTE') THEN RAISE EXCEPTION 'ACL regression'; END IF;
END $fixture$;
SELECT set_config('request.jwt.claims',current_setting('test.claims'),true),set_config('request.jwt.claim.sub',current_setting('test.u'),true);
SET LOCAL ROLE authenticated;
DO $live$
DECLARE a uuid:=current_setting('test.a')::uuid; b uuid:=current_setting('test.b')::uuid; y integer:=current_setting('test.y')::int; j jsonb;
BEGIN
 IF NOT public.klasse_auth_session_live() THEN RAISE EXCEPTION 'live session fixture invalid'; END IF;
 j:=public.get_school_setup_overview(a,y);
 IF j->>'ok' IS DISTINCT FROM 'true' OR j->'setup_state' IS DISTINCT FROM public.get_setup_state(a,y) OR j->'operational_readiness' IS DISTINCT FROM public.get_school_operational_readiness(a,y) THEN RAISE EXCEPTION 'live admin state parity failed'; END IF;
 IF public.prepare_base_horarios(a)->>'ok' IS DISTINCT FROM 'true' OR public.apply_base_horarios_bulk(a,'{"turmas":[]}')->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'live admin timetable failed'; END IF;
 BEGIN PERFORM public.prepare_base_horarios(b); RAISE EXCEPTION 'cross tenant prepare accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.apply_base_horarios_bulk(b,'{"turmas":[]}'); RAISE EXCEPTION 'cross tenant apply accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.get_setup_state(b,y); RAISE EXCEPTION 'cross tenant state accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $live$;
RESET ROLE;
-- A global administrator with a live session retains the existing global writer and overview permissions.
SELECT set_config('request.jwt.claims','{}',true),set_config('request.jwt.claim.sub','',true);
UPDATE public.profiles SET role='super_admin' WHERE user_id=current_setting('test.u')::uuid;
SELECT set_config('request.jwt.claims',current_setting('test.claims'),true),set_config('request.jwt.claim.sub',current_setting('test.u'),true);
SET LOCAL ROLE authenticated;
DO $sa$
DECLARE b uuid:=current_setting('test.b')::uuid;
BEGIN
 IF public.get_school_setup_overview(b,NULL)->>'ok' IS DISTINCT FROM 'true' OR public.prepare_base_horarios(b)->>'ok' IS DISTINCT FROM 'true' OR public.apply_base_horarios_bulk(b,'{"turmas":[]}')->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'live super admin denied'; END IF;
END $sa$;
RESET ROLE;
SELECT set_config('request.jwt.claims','{}',true),set_config('request.jwt.claim.sub','',true);
DELETE FROM auth.sessions WHERE id=current_setting('test.s')::uuid;
SELECT set_config('request.jwt.claims',current_setting('test.claims'),true),set_config('request.jwt.claim.sub',current_setting('test.u'),true);
SET LOCAL ROLE authenticated;
DO $revoked$
DECLARE a uuid:=current_setting('test.a')::uuid; y integer:=current_setting('test.y')::int;
BEGIN
 IF public.klasse_auth_session_live() THEN RAISE EXCEPTION 'revoked fixture still live'; END IF;
 BEGIN PERFORM public.get_school_operational_readiness(a,y); RAISE EXCEPTION 'revoked readiness accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.get_school_setup_overview(a,y); RAISE EXCEPTION 'revoked overview accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.get_setup_state(a,y); RAISE EXCEPTION 'revoked state accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.prepare_base_horarios(a); RAISE EXCEPTION 'revoked prepare accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.apply_base_horarios_bulk(a,'{"turmas":[]}'); RAISE EXCEPTION 'revoked apply accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('request.jwt.claims',jsonb_set(current_setting('test.claims')::jsonb,'{role}','"service_role"')::text,true);
 BEGIN PERFORM public.prepare_base_horarios(a); RAISE EXCEPTION 'forged worker role accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.apply_base_horarios_bulk(a,'{"turmas":[]}'); RAISE EXCEPTION 'forged worker write accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $revoked$;
RESET ROLE;
SELECT set_config('request.jwt.claims','{}',true),set_config('request.jwt.claim.sub','',true);
SET LOCAL ROLE service_role;
DO $worker$
DECLARE a uuid:=current_setting('test.a')::uuid;
BEGIN
 IF public.prepare_base_horarios(a)->>'ok' IS DISTINCT FROM 'true' OR public.apply_base_horarios_bulk(a,'{"turmas":[]}')->>'ok' IS DISTINCT FROM 'true' OR public.get_school_setup_overview(a,NULL)->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'trusted worker denied'; END IF;
END $worker$;
RESET ROLE;
ROLLBACK;
SELECT 'PASS: live admin, SA, worker; revoked and forged sessions denied; ACL and tenant isolation' AS result;
