\set ON_ERROR_STOP on
-- Standalone, disposable PostgreSQL fixture. Never run on an existing project.
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN BYPASSRLS;
CREATE SCHEMA auth;
CREATE TABLE auth.users(id uuid PRIMARY KEY);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
GRANT USAGE ON SCHEMA auth TO authenticated,service_role;
CREATE TABLE public.escolas(id uuid PRIMARY KEY);
CREATE TABLE public.profiles(user_id uuid,deleted_at timestamptz,role text,created_at timestamptz DEFAULT now());
CREATE TABLE public.escola_users(escola_id uuid,user_id uuid,tenant_type text,papel text,role text);
INSERT INTO public.escolas VALUES ('10000000-0000-4000-8000-000000000001'),('10000000-0000-4000-8000-000000000002');
INSERT INTO auth.users VALUES ('20000000-0000-4000-8000-000000000001'),('20000000-0000-4000-8000-000000000002');
INSERT INTO public.profiles(user_id,role) VALUES ('20000000-0000-4000-8000-000000000001','super_admin'),('20000000-0000-4000-8000-000000000002','admin');
INSERT INTO public.escola_users VALUES ('10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000002','k12','admin',NULL);
\ir gateway.sql
\ir queue.sql
\ir central.sql
-- Remaining flags mirror the full integration schema; the full replay tests the actual schema.
ALTER TABLE klasse_connect_private.school_modem
 ADD COLUMN manual_sms_enabled boolean NOT NULL DEFAULT false,
 ADD COLUMN finance_sms_enabled boolean NOT NULL DEFAULT false,
 ADD COLUMN automation_enabled boolean NOT NULL DEFAULT false;
\ir school_provisioning.sql
BEGIN;
DO $fixture_1$ BEGIN
 IF has_function_privilege('authenticated','public.klasse_connect_school_provisioning(uuid,uuid,jsonb,jsonb)','EXECUTE')
 OR has_function_privilege('anon','public.klasse_connect_school_provisioning(uuid,uuid,jsonb,jsonb)','EXECUTE')
 OR has_table_privilege('authenticated','klasse_connect_private.school_provisioning_pending','SELECT,INSERT,UPDATE,DELETE')
 OR has_table_privilege('service_role','klasse_connect_private.school_provisioning_audit','INSERT,UPDATE,DELETE')
 THEN RAISE EXCEPTION 'provisioning privileges exposed'; END IF;
END $fixture_1$;
SET LOCAL ROLE service_role;
DO $fixture_2$
DECLARE s uuid:='10000000-0000-4000-8000-000000000001'; b uuid:='10000000-0000-4000-8000-000000000002';
 a uuid:='20000000-0000-4000-8000-000000000001'; school_admin uuid:='20000000-0000-4000-8000-000000000002';
 off_flags jsonb:='{"test":false,"manual":false,"finance":false,"automation":false}';
 on_flags jsonb:='{"test":true,"manual":true,"finance":true,"automation":true}'; r jsonb;
BEGIN
 r:=public.klasse_connect_school_provisioning(s,a);
 IF r->'flags' IS DISTINCT FROM off_flags OR r->>'modem_bound' IS DISTINCT FROM 'false' THEN RAISE EXCEPTION 'unsafe default'; END IF;
 BEGIN
  PERFORM public.klasse_connect_school_provisioning(s,school_admin,off_flags,on_flags);
  RAISE EXCEPTION 'school admin provisioned';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  PERFORM public.klasse_connect_school_provisioning(s,a,off_flags,'{"test":null}'::jsonb);
  RAISE EXCEPTION 'invalid flags accepted';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 r:=public.klasse_connect_school_provisioning(s,a,off_flags,on_flags);
 IF r->'flags' IS DISTINCT FROM on_flags OR r->>'modem_bound' IS DISTINCT FROM 'false' THEN RAISE EXCEPTION 'preauthorization failed'; END IF;
 IF (public.klasse_connect_school_provisioning(b,a)->'flags') IS DISTINCT FROM off_flags THEN RAISE EXCEPTION 'other tenant changed'; END IF;
 BEGIN
  PERFORM public.klasse_connect_school_provisioning(s,a,off_flags,off_flags);
  RAISE EXCEPTION 'stale write accepted';
 EXCEPTION WHEN serialization_failure THEN NULL; END;
 PERFORM public.klasse_connect_school_provisioning(s,a,on_flags,on_flags);
 IF public.klasse_connect_school_provisioning(gen_random_uuid(),a) IS NOT NULL THEN RAISE EXCEPTION 'unknown school returned'; END IF;
END $fixture_2$;
RESET ROLE;
DO $fixture_3$ BEGIN
 IF EXISTS(SELECT 1 FROM klasse_connect_private.school_modem) THEN RAISE EXCEPTION 'fake modem created'; END IF;
 IF (SELECT count(*) FROM klasse_connect_private.school_provisioning_audit)<>1 THEN RAISE EXCEPTION 'audit or no-op invalid'; END IF;
END $fixture_3$;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','20000000-0000-4000-8000-000000000002',true);
SELECT set_config('test.setup',public.klasse_connect_manage('10000000-0000-4000-8000-000000000001','issue_setup','Secretaria')::text,true);
RESET ROLE;
SET LOCAL ROLE service_role;
DO $fixture_4$
DECLARE h text:=encode(sha256(convert_to(current_setting('test.setup')::jsonb->>'pairing_code','UTF8')),'hex');
BEGIN
 IF public.klasse_connect_pair_setup(h,repeat('a',64),repeat('f',64)) IS DISTINCT FROM true THEN RAISE EXCEPTION 'setup failed'; END IF;
 IF public.klasse_connect_pair_setup(h,repeat('b',64),repeat('f',64)) THEN RAISE EXCEPTION 'setup replay'; END IF;
END $fixture_4$;
RESET ROLE;
DO $fixture_5$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM klasse_connect_private.school_modem WHERE escola_id='10000000-0000-4000-8000-000000000001' AND fingerprint=repeat('f',64) AND pilot_test_enabled AND manual_sms_enabled AND finance_sms_enabled AND automation_enabled) THEN RAISE EXCEPTION 'authorization not transferred'; END IF;
 IF EXISTS(SELECT 1 FROM klasse_connect_private.school_provisioning_pending) THEN RAISE EXCEPTION 'pending not consumed'; END IF;
 IF (SELECT count(*) FROM klasse_connect_private.school_provisioning_audit)<>2 THEN RAISE EXCEPTION 'association audit missing'; END IF;
END $fixture_5$;
SET LOCAL ROLE service_role;
SELECT public.klasse_connect_heartbeat(repeat('a',64),'ready_for_test',repeat('f',64));
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('test.job',public.klasse_connect_central('10000000-0000-4000-8000-000000000001','test',gen_random_uuid(),'+244923000001',true)->>'id',true);
RESET ROLE;
SET LOCAL ROLE service_role;
SELECT set_config('test.claim',public.klasse_sms_worker(repeat('a',64),'claim')::text,true);
DO $fixture_6$ BEGIN
 IF current_setting('test.claim')::jsonb->'job'->>'id' IS DISTINCT FROM current_setting('test.job') THEN RAISE EXCEPTION 'test not leased'; END IF;
END $fixture_6$;
SET LOCAL ROLE service_role;
DO $fixture_7$
DECLARE s uuid:='10000000-0000-4000-8000-000000000001'; a uuid:='20000000-0000-4000-8000-000000000001';
 off_flags jsonb:='{"test":false,"manual":false,"finance":false,"automation":false}';
 on_flags jsonb:='{"test":true,"manual":true,"finance":true,"automation":true}'; r jsonb;
BEGIN
 r:=public.klasse_connect_school_provisioning(s,a,on_flags,off_flags);
 IF r->'flags' IS DISTINCT FROM off_flags OR r->>'modem_bound' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'disable failed'; END IF;
END $fixture_7$;
DO $fixture_8$
DECLARE r jsonb;
BEGIN
 r:=public.klasse_sms_worker(repeat('a',64),'start',current_setting('test.job')::uuid,(current_setting('test.claim')::jsonb->'job'->>'lease')::uuid);
 IF r->>'ok' IS DISTINCT FROM 'false' OR r ? 'job' THEN RAISE EXCEPTION 'disabled test START released payload'; END IF;
END $fixture_8$;
RESET ROLE;
DO $fixture_9$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM klasse_connect_private.sms_outbox WHERE id=current_setting('test.job')::uuid AND state='not_sent' AND failure_reason='business_invalidated') THEN RAISE EXCEPTION 'disabled test not terminal'; END IF;
 IF NOT EXISTS(SELECT 1 FROM klasse_connect_private.sms_transitions WHERE job_id=current_setting('test.job')::uuid AND state='not_sent' AND reason='business_invalidated') THEN RAISE EXCEPTION 'missing terminal audit'; END IF;
 IF EXISTS(SELECT 1 FROM klasse_connect_private.school_modem WHERE pilot_test_enabled OR manual_sms_enabled OR finance_sms_enabled OR automation_enabled) THEN RAISE EXCEPTION 'disable not effective'; END IF;
 IF (SELECT count(*) FROM klasse_connect_private.school_provisioning_audit)<>3 THEN RAISE EXCEPTION 'disable audit missing'; END IF;
END $fixture_9$;
ROLLBACK;
