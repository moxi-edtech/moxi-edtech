\set ON_ERROR_STOP on
-- Disposable fixture only. Never run against an existing project.
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN BYPASSRLS;
CREATE SCHEMA auth;
CREATE TABLE auth.users(id uuid PRIMARY KEY);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
GRANT USAGE ON SCHEMA auth TO authenticated,service_role;
CREATE TABLE public.escolas(id uuid PRIMARY KEY);
CREATE TABLE public.profiles(user_id uuid,deleted_at timestamptz);
CREATE TABLE public.escola_users(escola_id uuid,user_id uuid,tenant_type text,papel text,role text);
INSERT INTO public.escolas VALUES ('10000000-0000-4000-8000-000000000001'),('10000000-0000-4000-8000-000000000002');
INSERT INTO auth.users VALUES ('20000000-0000-4000-8000-000000000001'),('20000000-0000-4000-8000-000000000002');
INSERT INTO public.profiles SELECT id,NULL FROM auth.users;
INSERT INTO public.escola_users VALUES
('10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','k12','admin',NULL),
('10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000002','k12','professor',NULL);
\ir gateway.sql
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','20000000-0000-4000-8000-000000000001',false);
SELECT set_config('test.issued',public.klasse_connect_manage('10000000-0000-4000-8000-000000000001','issue','Secretaria')::text,false);
DO $$
BEGIN
  IF has_table_privilege(current_user,'klasse_connect_private.gateways','SELECT') OR
     has_function_privilege(current_user,'public.klasse_connect_pair(text,text)','EXECUTE') OR
     has_function_privilege(current_user,'public.klasse_connect_heartbeat(text,text,text)','EXECUTE')
  THEN RAISE EXCEPTION 'unexpected authenticated privilege'; END IF;
  BEGIN
    PERFORM public.klasse_connect_manage('10000000-0000-4000-8000-000000000002','list');
    RAISE EXCEPTION 'cross tenant allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT set_config('request.jwt.claim.sub','20000000-0000-4000-8000-000000000002',false);
DO $$ BEGIN
  BEGIN
    PERFORM public.klasse_connect_manage('10000000-0000-4000-8000-000000000001','issue','Teacher');
    RAISE EXCEPTION 'teacher allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
DO $$ BEGIN
  IF has_function_privilege('anon','public.klasse_connect_manage(uuid,text,text,uuid)','EXECUTE') OR
     has_function_privilege('anon','public.klasse_connect_pair(text,text)','EXECUTE') OR
     has_function_privilege('anon','public.klasse_connect_heartbeat(text,text,text)','EXECUTE')
  THEN RAISE EXCEPTION 'anon exposed'; END IF;
END $$;
SET ROLE service_role;
DO $$
DECLARE h text:=encode(sha256(convert_to(current_setting('test.issued')::jsonb->>'pairing_code','UTF8')),'hex');
BEGIN
  IF NOT public.klasse_connect_pair(h,repeat('a',64)) THEN RAISE EXCEPTION 'pair failed'; END IF;
  IF public.klasse_connect_pair(h,repeat('b',64)) THEN RAISE EXCEPTION 'pair replay'; END IF;
  IF public.klasse_connect_heartbeat(repeat('b',64),'ready_for_test') THEN RAISE EXCEPTION 'invalid token accepted'; END IF;
  IF public.klasse_connect_heartbeat(repeat('a',64),'invalid') THEN RAISE EXCEPTION 'invalid state accepted'; END IF;
  IF NOT public.klasse_connect_heartbeat(repeat('a',64),'ready_for_test',repeat('f',64)) THEN RAISE EXCEPTION 'heartbeat failed'; END IF;
END $$;
RESET ROLE;
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','20000000-0000-4000-8000-000000000001',false);
DO $$
DECLARE j jsonb:=public.klasse_connect_manage('10000000-0000-4000-8000-000000000001','list');
BEGIN
  IF j->'items'->0->>'connection_state' IS DISTINCT FROM 'online' OR
     j->'items'->0->>'modem_state' IS DISTINCT FROM 'ready_for_test' OR
     (j->'items'->0) ?| ARRAY['token_hash','pairing_hash','pairing_code']
  THEN RAISE EXCEPTION 'invalid presence projection'; END IF;
END $$;
RESET ROLE;
UPDATE klasse_connect_private.gateways SET last_seen_at=now()-interval '4 minutes';
SET ROLE authenticated;
DO $$
DECLARE j jsonb:=public.klasse_connect_manage('10000000-0000-4000-8000-000000000001','list');
BEGIN
  IF j->'items'->0->>'connection_state' IS DISTINCT FROM 'offline' THEN RAISE EXCEPTION 'expiry failed'; END IF;
END $$;
SELECT public.klasse_connect_manage('10000000-0000-4000-8000-000000000001','revoke',NULL,(current_setting('test.issued')::jsonb->>'gateway_id')::uuid);
RESET ROLE;
SET ROLE service_role;
DO $$ BEGIN
  IF public.klasse_connect_heartbeat(repeat('a',64),'ready_for_test') THEN RAISE EXCEPTION 'revoked token accepted'; END IF;
END $$;
RESET ROLE;

-- The new install path is isolated from the existing gateway fixture.
BEGIN;
INSERT INTO public.escola_users VALUES('10000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000001','k12','admin',NULL);
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','20000000-0000-4000-8000-000000000001',true);
SELECT set_config('test.setup1',public.klasse_connect_manage('10000000-0000-4000-8000-000000000001','issue_setup','Setup 1')::text,true);
SELECT set_config('test.setup2',public.klasse_connect_manage('10000000-0000-4000-8000-000000000001','issue_setup','Setup 2')::text,true);
SELECT set_config('test.setup3',public.klasse_connect_manage('10000000-0000-4000-8000-000000000002','issue_setup','Other school')::text,true);
SELECT set_config('test.legacy',public.klasse_connect_manage('10000000-0000-4000-8000-000000000002','issue','Legacy')::text,true);
DO $$ BEGIN
 IF has_function_privilege('authenticated','public.klasse_connect_pair_setup(text,text,text)','EXECUTE') OR has_function_privilege('anon','public.klasse_connect_pair_setup(text,text,text)','EXECUTE') THEN RAISE EXCEPTION 'setup ACL'; END IF;
END $$;
RESET ROLE;
SET LOCAL ROLE service_role;
DO $$
DECLARE h1 text:=encode(sha256(convert_to(current_setting('test.setup1')::jsonb->>'pairing_code','UTF8')),'hex');
 h2 text:=encode(sha256(convert_to(current_setting('test.setup2')::jsonb->>'pairing_code','UTF8')),'hex');
 h3 text:=encode(sha256(convert_to(current_setting('test.setup3')::jsonb->>'pairing_code','UTF8')),'hex');
 hl text:=encode(sha256(convert_to(current_setting('test.legacy')::jsonb->>'pairing_code','UTF8')),'hex');
BEGIN
 IF public.klasse_connect_pair(h1,repeat('1',64)) THEN RAISE EXCEPTION 'setup code downgraded'; END IF;
 IF public.klasse_connect_pair_setup(hl,repeat('1',64),repeat('d',64)) THEN RAISE EXCEPTION 'legacy code allowed bind'; END IF;
 IF NOT public.klasse_connect_pair_setup(h1,repeat('1',64),repeat('d',64)) THEN RAISE EXCEPTION 'first setup failed'; END IF;
 IF public.klasse_connect_pair_setup(h1,repeat('2',64),repeat('d',64)) THEN RAISE EXCEPTION 'setup replay'; END IF;
 IF public.klasse_connect_pair_setup(h2,repeat('2',64),repeat('e',64)) THEN RAISE EXCEPTION 'modem replaced'; END IF;
 IF NOT public.klasse_connect_pair_setup(h2,repeat('2',64),repeat('d',64)) THEN RAISE EXCEPTION 'second computer rejected'; END IF;
 IF public.klasse_connect_pair_setup(h3,repeat('3',64),repeat('d',64)) THEN RAISE EXCEPTION 'cross school modem'; END IF;
 IF EXISTS(SELECT 1 FROM klasse_connect_private.school_modem WHERE escola_id='10000000-0000-4000-8000-000000000002') THEN RAISE EXCEPTION 'failed setup left modem'; END IF;
END $$;
RESET ROLE;
UPDATE public.escola_users SET papel='professor' WHERE escola_id='10000000-0000-4000-8000-000000000002' AND user_id='20000000-0000-4000-8000-000000000001';
SET LOCAL ROLE service_role;
DO $$ BEGIN
 IF public.klasse_connect_pair_setup(encode(sha256(convert_to(current_setting('test.setup3')::jsonb->>'pairing_code','UTF8')),'hex'),repeat('3',64),repeat('e',64)) THEN RAISE EXCEPTION 'revoked issuer authorized'; END IF;
END $$;
RESET ROLE;
ROLLBACK;

-- Forward migration, actual production SQL; fixture changes roll back.
\ir ../../../supabase/migrations/20280101000100_klasse_connect_admin_financeiro_access.sql
BEGIN;
INSERT INTO auth.users VALUES ('20000000-0000-4000-8000-000000000099');
INSERT INTO public.profiles VALUES ('20000000-0000-4000-8000-000000000099',NULL);
INSERT INTO public.escola_users VALUES ('10000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000099','k12','admin_financeiro',NULL);
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','20000000-0000-4000-8000-000000000099',true);
DO $test$
DECLARE j jsonb;
BEGIN
 j:=public.klasse_connect_manage('10000000-0000-4000-8000-000000000002','list');
 IF j IS NULL OR NOT (j ? 'items') THEN RAISE EXCEPTION 'finance admin list unavailable'; END IF;
 BEGIN
  PERFORM public.klasse_connect_manage('10000000-0000-4000-8000-000000000001','issue_setup','Forbidden');
  RAISE EXCEPTION 'cross tenant setup allowed';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 j:=public.klasse_connect_manage('10000000-0000-4000-8000-000000000002','issue_setup','Finance PC');
 PERFORM set_config('test.finance_setup',j::text,true);
 j:=public.klasse_connect_manage('10000000-0000-4000-8000-000000000002','issue_setup','Revoked issuer');
 PERFORM set_config('test.finance_revoked',j::text,true);
END $test$;
RESET ROLE;
SET LOCAL ROLE service_role;
DO $test$
BEGIN
 IF NOT public.klasse_connect_pair_setup(encode(sha256(convert_to(current_setting('test.finance_setup')::jsonb->>'pairing_code','UTF8')),'hex'),repeat('7',64),repeat('8',64)) THEN RAISE EXCEPTION 'finance setup denied'; END IF;
END $test$;
RESET ROLE;
UPDATE public.escola_users SET papel='financeiro' WHERE user_id='20000000-0000-4000-8000-000000000099';
SET LOCAL ROLE authenticated;
DO $test$
BEGIN
 BEGIN
  PERFORM public.klasse_connect_manage('10000000-0000-4000-8000-000000000002','list');
  RAISE EXCEPTION 'ordinary finance granted modem management';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $test$;
RESET ROLE;
SET LOCAL ROLE service_role;
DO $test$
BEGIN
 IF public.klasse_connect_pair_setup(encode(sha256(convert_to(current_setting('test.finance_revoked')::jsonb->>'pairing_code','UTF8')),'hex'),repeat('9',64),repeat('8',64)) THEN RAISE EXCEPTION 'demoted finance issuer accepted'; END IF;
END $test$;
RESET ROLE;
ROLLBACK;
