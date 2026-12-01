\set ON_ERROR_STOP on
-- Run on a fully replayed, empty Supabase stack, never on production.
BEGIN;
DO $$
DECLARE n integer; k text; s uuid:=gen_random_uuid(); e uuid:=gen_random_uuid();
BEGIN
 IF EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace ns ON ns.oid=c.relnamespace WHERE ns.nspname='klasse_connect_private' AND c.relkind IN ('r','p') AND NOT c.relrowsecurity) THEN RAISE EXCEPTION 'Connect RLS missing'; END IF;
 IF EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace ns ON ns.oid=c.relnamespace WHERE ns.nspname='klasse_connect_private' AND c.relkind IN ('r','p') AND (has_table_privilege('authenticated',c.oid,'SELECT,INSERT,UPDATE,DELETE') OR has_table_privilege('anon',c.oid,'SELECT,INSERT,UPDATE,DELETE'))) THEN RAISE EXCEPTION 'Connect private table exposed'; END IF;
 IF (SELECT count(*) FROM klasse_connect_private.sms_event_catalog)<>20 OR (SELECT count(*) FROM klasse_connect_private.sms_event_catalog WHERE implemented)<>12 THEN RAISE EXCEPTION 'unexpected catalog activation'; END IF;
 IF EXISTS(SELECT 1 FROM klasse_connect_private.school_modem WHERE automation_enabled OR pilot_test_enabled OR finance_sms_enabled OR manual_sms_enabled) THEN RAISE EXCEPTION 'pilot active by default'; END IF;
 IF has_function_privilege('authenticated','public.klasse_sms_worker(text,text,uuid,uuid,text,integer)','EXECUTE') OR has_function_privilege('anon','public.klasse_rematricula_eligible(uuid,uuid)','EXECUTE') OR has_function_privilege('authenticated','klasse_connect_private.renewal_sms_eligible(uuid,uuid,uuid)','EXECUTE') OR has_function_privilege('authenticated','klasse_connect_private.renewal_sms_eligible(uuid,uuid,uuid,boolean)','EXECUTE') OR has_function_privilege('service_role','internal.klasse_raa_historical_origin_data(uuid,uuid)','EXECUTE') OR has_function_privilege('authenticated','internal.klasse_raa_historical_review_data(uuid,uuid)','EXECUTE') OR has_function_privilege('authenticated','public.klasse_sms_super_admin_summary()','EXECUTE') THEN RAISE EXCEPTION 'privileged RPC exposed'; END IF;
 IF has_function_privilege('anon','public.klasse_sms_manual(uuid,text,text,uuid,text,text,uuid,text)','EXECUTE') OR has_function_privilege('authenticated','klasse_connect_private.manual_sms_recipients(uuid,text,uuid,timestamptz)','EXECUTE') THEN RAISE EXCEPTION 'manual RPC exposed'; END IF;
 IF EXISTS(SELECT 1 FROM klasse_connect_private.manual_sms_recipients(s,'course',e,statement_timestamp())) THEN RAISE EXCEPTION 'unknown manual scope'; END IF;
 IF has_function_privilege('anon','public.klasse_connect_school_provisioning(uuid,uuid,jsonb,jsonb)','EXECUTE') OR has_function_privilege('authenticated','public.klasse_connect_school_provisioning(uuid,uuid,jsonb,jsonb)','EXECUTE') OR NOT has_function_privilege('service_role','public.klasse_connect_school_provisioning(uuid,uuid,jsonb,jsonb)','EXECUTE') THEN RAISE EXCEPTION 'provisioning RPC grants'; END IF;
 IF strpos(pg_get_functiondef('public.klasse_sms_worker(text,text,uuid,uuid,text,integer)'::regprocedure),'test_sms_actor_valid')=0 THEN RAISE EXCEPTION 'worker START provisioning guard missing'; END IF;
 -- Force actual-schema parsing/execution for every candidate source.
 FOREACH k IN ARRAY ARRAY['exam.scheduled','results.published','review.decision','schedule.changed','calendar.changed','announcement.published'] LOOP
  IF EXISTS(SELECT 1 FROM klasse_connect_private.sms_audience_source(s,k,e)) THEN RAISE EXCEPTION 'missing tenant resolved: %',k; END IF;
 END LOOP;
 IF EXISTS(SELECT 1 FROM klasse_connect_private.teacher_sms_recipient(s,e)) THEN RAISE EXCEPTION 'missing teacher resolved'; END IF;
 IF klasse_connect_private.renewal_sms_eligible(s,e,e) IS NOT NULL THEN RAISE EXCEPTION 'missing student resolved'; END IF;
 IF EXISTS(SELECT 1 FROM klasse_connect_private.sms_audience_recipient(s,e,e)) THEN RAISE EXCEPTION 'missing audience resolved'; END IF;
 IF EXISTS(SELECT 1 FROM klasse_connect_private.scholarship_sms_source(s,e)) THEN RAISE EXCEPTION 'missing scholarship resolved'; END IF;
 IF EXISTS(SELECT 1 FROM klasse_connect_private.admission_sms_recipient(s,'admission.documents',e)) THEN RAISE EXCEPTION 'missing candidature resolved'; END IF;
END $$;
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 IF public.klasse_rematricula_eligible(gen_random_uuid(),gen_random_uuid()) THEN RAISE EXCEPTION 'unknown actor/student allowed'; END IF;
END $$;
RESET ROLE;
SET LOCAL ROLE service_role;
DO $$ BEGIN
 IF NOT (public.klasse_sms_super_admin_summary() ? 'messages_24h') THEN RAISE EXCEPTION 'global metrics unavailable'; END IF;
END $$;
RESET ROLE;
ROLLBACK;
