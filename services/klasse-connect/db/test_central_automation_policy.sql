\set ON_ERROR_STOP on
-- Runs only after all historical fixture checks on the disposable PG17 job.
-- Legacy tests exercise the previous migration's contract; this tests its successor.
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS role text;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS created_at timestamptz DEFAULT now();
INSERT INTO auth.users(id) VALUES ('23000000-0000-4000-8000-000000000001');
INSERT INTO public.profiles(user_id,role,deleted_at) VALUES ('23000000-0000-4000-8000-000000000001','super_admin',NULL);
INSERT INTO public.escolas(id) VALUES ('13000000-0000-4000-8000-000000000001'),('13000000-0000-4000-8000-000000000002');
INSERT INTO public.escola_users(escola_id,user_id,tenant_type,papel,role)
VALUES ('13000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','k12','admin',NULL);
-- Verify that the incremental migration does not change flags or old explicit choices.
CREATE TEMP TABLE old_policy AS SELECT escola_id,event_key,enabled FROM klasse_connect_private.sms_event_preferences;
CREATE TEMP TABLE old_flags AS SELECT escola_id,automation_enabled FROM klasse_connect_private.school_modem;
\ir ../../../supabase/migrations/20280102000000_klasse_connect_school_provisioning.sql
\ir ../../../supabase/migrations/20280104000000_klasse_connect_central_automation_policy.sql
BEGIN;
DO $acl$
BEGIN
 IF has_function_privilege('authenticated','public.klasse_connect_central_policy(uuid,uuid,text,text,jsonb,jsonb)','EXECUTE')
 OR has_function_privilege('anon','public.klasse_connect_central_policy(uuid,uuid,text,text,jsonb,jsonb)','EXECUTE')
 OR has_function_privilege('authenticated','public.klasse_sms_set_daily_limit(uuid,integer)','EXECUTE')
 OR has_function_privilege('authenticated','klasse_connect_private.set_automation_daily_limit(uuid,integer)','EXECUTE')
 OR has_table_privilege('service_role','klasse_connect_private.sms_event_defaults','INSERT,UPDATE,DELETE')
 OR has_table_privilege('authenticated','klasse_connect_private.sms_policy_audit','SELECT,INSERT,UPDATE,DELETE')
 THEN RAISE EXCEPTION 'policy ACL exposed'; END IF;
 IF EXISTS(SELECT 1 FROM old_policy p LEFT JOIN klasse_connect_private.sms_event_preferences q USING(escola_id,event_key) WHERE q.enabled IS DISTINCT FROM p.enabled OR q.inherited IS DISTINCT FROM false)
 OR EXISTS(SELECT 1 FROM old_flags p JOIN klasse_connect_private.school_modem m USING(escola_id) WHERE m.automation_enabled IS DISTINCT FROM p.automation_enabled)
 THEN RAISE EXCEPTION 'existing explicit choices or master flags changed'; END IF;
END $acl$;
SET LOCAL ROLE service_role;
DO $prebind$
DECLARE a uuid:='23000000-0000-4000-8000-000000000001'; s uuid:='13000000-0000-4000-8000-000000000001'; b uuid:='13000000-0000-4000-8000-000000000002'; j jsonb;
BEGIN
 BEGIN
  PERFORM public.klasse_connect_central_policy('20000000-0000-4000-8000-000000000001',s);
  RAISE EXCEPTION 'school actor allowed';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 j:=public.klasse_connect_central_policy(a,s);
 IF j->>'modem_bound' IS DISTINCT FROM 'false' THEN RAISE EXCEPTION 'fake modem'; END IF;
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(j->'events') e WHERE e->>'key'='tuition.due_3d' AND e->>'enabled'='true' AND e->'override'='null'::jsonb) THEN RAISE EXCEPTION 'global default not inherited'; END IF;
 PERFORM public.klasse_connect_central_policy(a,s,'event','tuition.overdue','{"enabled":null}','{"enabled":false}');
 BEGIN
  PERFORM public.klasse_connect_central_policy(a,s,'event','tuition.overdue','{"enabled":null}','{"enabled":true}');
  RAISE EXCEPTION 'stale write accepted';
 EXCEPTION WHEN serialization_failure THEN NULL; END;
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(public.klasse_connect_central_policy(a,b)->'events') e WHERE e->>'key'='tuition.overdue' AND e->>'enabled'='true') THEN RAISE EXCEPTION 'tenant leak'; END IF;
END $prebind$;
RESET ROLE;
INSERT INTO klasse_connect_private.school_modem(escola_id,fingerprint)
VALUES ('13000000-0000-4000-8000-000000000001',repeat('3',64)),('13000000-0000-4000-8000-000000000002',repeat('4',64));
DO $bound$
BEGIN
 IF EXISTS(SELECT 1 FROM klasse_connect_private.school_modem WHERE escola_id IN ('13000000-0000-4000-8000-000000000001','13000000-0000-4000-8000-000000000002') AND automation_enabled)
 OR NOT EXISTS(SELECT 1 FROM klasse_connect_private.sms_event_preferences WHERE escola_id='13000000-0000-4000-8000-000000000001' AND event_key='tuition.overdue' AND NOT enabled AND NOT inherited)
 OR NOT EXISTS(SELECT 1 FROM klasse_connect_private.sms_event_preferences WHERE escola_id='13000000-0000-4000-8000-000000000002' AND event_key='tuition.overdue' AND enabled AND inherited)
 THEN RAISE EXCEPTION 'binding failed or enabled master'; END IF;
END $bound$;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','20000000-0000-4000-8000-000000000001',true);
DO $old_client$
DECLARE s uuid:='13000000-0000-4000-8000-000000000001';
BEGIN
 PERFORM public.klasse_sms_automation_settings(s);
 BEGIN
  PERFORM public.klasse_sms_automation_settings(s,'tuition.overdue',true);
  RAISE EXCEPTION 'legacy public write succeeded';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  PERFORM klasse_connect_private.automation_settings(s,'tuition.overdue',true);
  RAISE EXCEPTION 'private write succeeded';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  PERFORM public.klasse_sms_set_daily_limit(s,5);
  RAISE EXCEPTION 'legacy limit write succeeded';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  PERFORM public.klasse_sms_automation_settings('13000000-0000-4000-8000-000000000002');
  RAISE EXCEPTION 'cross school read';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $old_client$;
RESET ROLE;
SET LOCAL ROLE service_role;
DO $changes$
DECLARE a uuid:='23000000-0000-4000-8000-000000000001'; s uuid:='13000000-0000-4000-8000-000000000001'; b uuid:='13000000-0000-4000-8000-000000000002';
BEGIN
 PERFORM public.klasse_connect_central_policy(a,b,'event','tuition.overdue','{"enabled":null}','{"enabled":true}');
 PERFORM public.klasse_connect_central_policy(a,NULL,'event','tuition.overdue','{"enabled":true}','{"enabled":false}');
 PERFORM public.klasse_connect_central_policy(a,b,'event','tuition.overdue','{"enabled":true}','{"enabled":null}');
 PERFORM public.klasse_connect_central_policy(a,NULL,'event','tuition.overdue','{"enabled":false}','{"enabled":true}');
 PERFORM public.klasse_connect_central_policy(a,s,'limit',NULL,'{"limit":null}','{"limit":125}');
 IF (public.klasse_connect_central_policy(a,s)->>'daily_limit')::int<>125 THEN RAISE EXCEPTION 'central budget failed'; END IF;
 PERFORM public.klasse_connect_central_policy(a,s,'limit',NULL,'{"limit":125}','{"limit":null}');
END $changes$;
RESET ROLE;
DO $final$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM klasse_connect_private.sms_event_preferences WHERE escola_id='13000000-0000-4000-8000-000000000001' AND event_key='tuition.overdue' AND NOT enabled AND NOT inherited)
 OR NOT EXISTS(SELECT 1 FROM klasse_connect_private.sms_event_preferences WHERE escola_id='13000000-0000-4000-8000-000000000002' AND event_key='tuition.overdue' AND enabled AND inherited)
 OR (SELECT count(*) FROM klasse_connect_private.sms_policy_audit)<>7
 THEN RAISE EXCEPTION 'inheritance, override or audit failed'; END IF;
END $final$;
ROLLBACK;
\echo 'PASS: central policy defaults, pre-binding exceptions, isolation, stale writes, legacy denial, audit, budget and unchanged master flags.'
