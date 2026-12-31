-- Disposable PG17 only; after provider foundation and checkout tests.
\ir ../candidates/fiscal_provider_admin_sandbox.sql
INSERT INTO public.fiscal_empresas VALUES ('80000000-0000-4000-8000-000000000001'),('80000000-0000-4000-8000-000000000002');
INSERT INTO public.fiscal_escola_bindings(escola_id,empresa_id) VALUES
 ('81000000-0000-4000-8000-000000000001','80000000-0000-4000-8000-000000000001'),
 ('81000000-0000-4000-8000-000000000002','80000000-0000-4000-8000-000000000002');
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-4000-8000-0000000000b1',false);
DO $$ BEGIN
 BEGIN PERFORM public.fiscal_provider_admin_read_sandbox('81000000-0000-4000-8000-000000000001'); RAISE EXCEPTION 'school read allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.fiscal_provider_admin_command_sandbox('81000000-0000-4000-8000-000000000001',gen_random_uuid(),'create','mock',NULL,NULL,'Test school denied'); RAISE EXCEPTION 'school write allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT set_config('request.jwt.claim.sub','00000000-0000-4000-8000-0000000000a9',false);
DO $$ BEGIN
 BEGIN PERFORM public.fiscal_provider_admin_read_sandbox('81000000-0000-4000-8000-000000000001'); RAISE EXCEPTION 'revoked admin allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT set_config('request.jwt.claim.sub','00000000-0000-4000-8000-0000000000a1',false);
DO $$
DECLARE s uuid:='81000000-0000-4000-8000-000000000001'; s2 uuid:='81000000-0000-4000-8000-000000000002';
 k uuid:=gen_random_uuid(); c uuid; d uuid; p uuid; r jsonb; r2 jsonb;
BEGIN
 r:=public.fiscal_provider_admin_command_sandbox(s,k,'create','mock',NULL,NULL,'Create local mock');
 r2:=public.fiscal_provider_admin_command_sandbox(s,k,'create','mock',NULL,NULL,'Create local mock');
 IF r IS DISTINCT FROM r2 THEN RAISE EXCEPTION 'replay changed'; END IF;
 c:=(r->>'connection_id')::uuid;
 BEGIN PERFORM public.fiscal_provider_admin_command_sandbox(s,gen_random_uuid(),'create','inexistente',NULL,NULL,'Unknown provider'); RAISE EXCEPTION 'unknown provider accepted'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN PERFORM public.fiscal_provider_admin_command_sandbox(s,k,'create','vero',NULL,NULL,'Create local mock'); RAISE EXCEPTION 'replay changed provider'; EXCEPTION WHEN unique_violation THEN NULL; END;
 BEGIN PERFORM public.fiscal_provider_admin_command_sandbox(s,gen_random_uuid(),'activate',NULL,c,NULL,'Activate untested'); RAISE EXCEPTION 'untested activated'; EXCEPTION WHEN check_violation THEN NULL; END;
 PERFORM public.fiscal_provider_admin_command_sandbox(s,gen_random_uuid(),'test',NULL,c,NULL,'Test local mock');
 PERFORM public.fiscal_provider_admin_command_sandbox(s,gen_random_uuid(),'activate',NULL,c,NULL,'Activate local mock');
 d:=(public.fiscal_provider_admin_command_sandbox(s,gen_random_uuid(),'create','mock',NULL,c,'Prepare replacement')->>'connection_id')::uuid;
 PERFORM public.fiscal_provider_admin_command_sandbox(s,gen_random_uuid(),'test',NULL,d,c,'Test replacement');
 p:=(public.fiscal_provider_admin_command_sandbox(s,gen_random_uuid(),'create','ulemo',NULL,c,'Create partner draft')->>'connection_id')::uuid;
 BEGIN PERFORM public.fiscal_provider_admin_command_sandbox(s,gen_random_uuid(),'test',NULL,p,c,'Test partner draft'); RAISE EXCEPTION 'fake partner test'; EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN PERFORM public.fiscal_provider_admin_command_sandbox(s2,gen_random_uuid(),'test',NULL,c,NULL,'Cross school attempt'); RAISE EXCEPTION 'cross school accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.fiscal_provider_admin_command_sandbox(s,gen_random_uuid(),'activate',NULL,d,NULL,'Stale snapshot'); RAISE EXCEPTION 'stale accepted'; EXCEPTION WHEN serialization_failure THEN NULL; END;
 IF (public.fiscal_provider_admin_read_sandbox(s2)->'connections') <> '[]'::jsonb THEN RAISE EXCEPTION 'other school changed'; END IF;
END $$;
RESET ROLE;
DO $$
DECLARE e uuid:='80000000-0000-4000-8000-000000000001'; c uuid;
BEGIN
 SELECT id INTO c FROM public.fiscal_provider_connections WHERE empresa_id=e AND status='active';
 BEGIN INSERT INTO public.fiscal_escola_bindings(escola_id,empresa_id) VALUES('81000000-0000-4000-8000-000000000003',e); RAISE EXCEPTION 'active school scope expanded'; EXCEPTION WHEN check_violation THEN NULL; END;
 PERFORM public.fiscal_provider_enqueue_sandbox(e,c,'payment',gen_random_uuid(),'FR','admin-pending','{}'::jsonb);
END $$;
SET ROLE authenticated;
DO $$
DECLARE s uuid:='81000000-0000-4000-8000-000000000001'; r jsonb; c uuid; d uuid;
BEGIN
 r:=public.fiscal_provider_admin_read_sandbox(s);
 SELECT (x->>'id')::uuid INTO c FROM jsonb_array_elements(r->'connections') x WHERE x->>'status'='active';
 SELECT (x->>'id')::uuid INTO d FROM jsonb_array_elements(r->'connections') x WHERE x->>'status'='disabled' AND x->>'provider_code'='mock';
 BEGIN PERFORM public.fiscal_provider_admin_command_sandbox(s,gen_random_uuid(),'disable',NULL,c,c,'Disable with pending'); RAISE EXCEPTION 'stranded pending'; EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN PERFORM public.fiscal_provider_admin_command_sandbox(s,gen_random_uuid(),'activate',NULL,d,c,'Switch with pending'); RAISE EXCEPTION 'redirected pending'; EXCEPTION WHEN check_violation THEN NULL; END;
END $$;
RESET ROLE;
-- Independent school: two real transactions contend on same admin request.
\getenv dbhost PGHOST
\getenv dbport PGPORT
\getenv dbuser PGUSER
\getenv dbpass PGPASSWORD
SELECT set_config('fixture.admin_conn',format('host=%s port=%s dbname=%s user=%s password=%s',:'dbhost',:'dbport',current_database(),:'dbuser',:'dbpass'),false);
DO $$
DECLARE q text:='SELECT public.fiscal_provider_admin_command_sandbox(''81000000-0000-4000-8000-000000000002'',''82000000-0000-4000-8000-000000000001'',''create'',''mock'',NULL,NULL,''Concurrent create mock'')'; 
 p int; deadline timestamptz; a jsonb; b jsonb;
BEGIN
 PERFORM dblink_connect('admin_a',current_setting('fixture.admin_conn'));
 PERFORM dblink_connect('admin_b',current_setting('fixture.admin_conn'));
 PERFORM dblink_exec('admin_a','SET ROLE authenticated');
 PERFORM dblink_exec('admin_b','SET ROLE authenticated');
 PERFORM dblink_exec('admin_a','SET request.jwt.claim.sub = ''00000000-0000-4000-8000-0000000000a1''');
 PERFORM dblink_exec('admin_b','SET request.jwt.claim.sub = ''00000000-0000-4000-8000-0000000000a1''');
 PERFORM dblink_exec('admin_b','SET statement_timeout = ''15s''');
 SELECT pid INTO p FROM dblink('admin_b','SELECT pg_backend_pid()') AS x(pid int);
 PERFORM dblink_exec('admin_a','BEGIN');
 SELECT v INTO a FROM dblink('admin_a',q) AS x(v jsonb);
 IF dblink_send_query('admin_b',q)<>1 THEN RAISE EXCEPTION 'race dispatch'; END IF;
 deadline:=clock_timestamp()+interval '5 seconds';
 LOOP EXIT WHEN cardinality(pg_blocking_pids(p))>0; IF clock_timestamp()>deadline THEN RAISE EXCEPTION 'race did not block'; END IF; PERFORM pg_sleep(.025); END LOOP;
 PERFORM dblink_exec('admin_a','COMMIT');
 SELECT v INTO b FROM dblink_get_result('admin_b') AS x(v jsonb);
 PERFORM dblink_disconnect('admin_a'); PERFORM dblink_disconnect('admin_b');
 IF a IS NULL OR a IS DISTINCT FROM b THEN RAISE EXCEPTION 'race replay differed'; END IF;
 IF (SELECT count(*) FROM public.fiscal_provider_connections WHERE empresa_id='80000000-0000-4000-8000-000000000002')<>1 THEN RAISE EXCEPTION 'duplicate connection'; END IF;
END $$;

SET ROLE authenticated;
DO $$
DECLARE s uuid:='81000000-0000-4000-8000-000000000002'; c uuid; d uuid; r jsonb;
BEGIN
 r:=public.fiscal_provider_admin_read_sandbox(s);
 c:=(r->'connections'->0->>'id')::uuid;
 PERFORM public.fiscal_provider_admin_command_sandbox(s,gen_random_uuid(),'test',NULL,c,NULL,'Test concurrent draft');
 PERFORM public.fiscal_provider_admin_command_sandbox(s,gen_random_uuid(),'activate',NULL,c,NULL,'Activate concurrent draft');
 d:=(public.fiscal_provider_admin_command_sandbox(s,gen_random_uuid(),'create','mock',NULL,c,'Prepare second mock')->>'connection_id')::uuid;
 PERFORM public.fiscal_provider_admin_command_sandbox(s,gen_random_uuid(),'test',NULL,d,c,'Test second mock');
 PERFORM public.fiscal_provider_admin_command_sandbox(s,gen_random_uuid(),'activate',NULL,d,c,'Switch clean mock');
 PERFORM public.fiscal_provider_admin_command_sandbox(s,gen_random_uuid(),'disable',NULL,d,d,'Disable clean mock');
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(public.fiscal_provider_admin_read_sandbox(s)->'connections') x WHERE x->>'status'='active') THEN RAISE EXCEPTION 'disable failed'; END IF;
END $$;
RESET ROLE;
INSERT INTO public.fiscal_escola_bindings(escola_id,empresa_id) VALUES ('81000000-0000-4000-8000-000000000004','80000000-0000-4000-8000-000000000002');
SET ROLE authenticated;
DO $$ BEGIN
 BEGIN PERFORM public.fiscal_provider_admin_command_sandbox('81000000-0000-4000-8000-000000000002',gen_random_uuid(),'create','mock',NULL,NULL,'Shared company test'); RAISE EXCEPTION 'shared company allowed'; EXCEPTION WHEN check_violation THEN NULL; END;
END $$;
RESET ROLE;
