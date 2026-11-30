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
