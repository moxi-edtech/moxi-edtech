-- Restores the published Connect functions byte for byte. Refuses once a provider has been used:
-- its evidence would be lost. In that case return each school to its modem in the Central instead.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL search_path='';
LOCK TABLE klasse_connect_private.school_modem,klasse_connect_private.sms_outbox,klasse_connect_private.gateways IN ACCESS EXCLUSIVE MODE;
DO $guard$ BEGIN
 IF EXISTS(SELECT 1 FROM klasse_connect_private.sms_provider_dispatches) OR EXISTS(SELECT 1 FROM klasse_connect_private.sms_outbox o
   JOIN klasse_connect_private.gateways g ON g.id=o.gateway_id WHERE g.kind='provider')
  OR EXISTS(SELECT 1 FROM klasse_connect_private.school_modem WHERE transport='external' OR fingerprint IS NULL)
 THEN RAISE EXCEPTION 'SMS_TRANSPORT_IN_USE'; END IF;
END $guard$;
DROP FUNCTION public.klasse_sms_provider_worker(text,uuid,uuid,uuid,jsonb),klasse_connect_private.sms_provider_worker(text,uuid,uuid,uuid,jsonb),
 public.klasse_sms_transport(uuid,uuid,text,integer,jsonb),klasse_connect_private.sms_transport(uuid,uuid,text,integer,jsonb);
DO $restore$ DECLARE b record; BEGIN
 FOR b IN SELECT * FROM klasse_connect_private.sms_transport_baseline WHERE fn NOT LIKE 'constraint:%' LOOP EXECUTE b.definition; END LOOP;
 ALTER TABLE klasse_connect_private.sms_outbox DROP CONSTRAINT sms_outbox_accepted_evidence,DROP CONSTRAINT sms_outbox_failure_reason_v2,DROP COLUMN provider_message_id;
 EXECUTE format('ALTER TABLE klasse_connect_private.sms_outbox ADD CONSTRAINT %I CHECK((state=''accepted'')=(reference IS NOT NULL)),
  ADD CONSTRAINT %I CHECK(failure_reason IN (''business_invalidated'',''orphaned_sending'',''modem_not_sent'',''modem_uncertain''))',
  (SELECT definition FROM klasse_connect_private.sms_transport_baseline WHERE fn='constraint:accepted'),
  (SELECT definition FROM klasse_connect_private.sms_transport_baseline WHERE fn='constraint:reason'));
END $restore$;
DROP FUNCTION klasse_connect_private.sms_school_ready(uuid,timestamptz),klasse_connect_private.sms_gateway_ready(uuid,timestamptz);
DROP TABLE klasse_connect_private.sms_provider_dispatches,klasse_connect_private.sms_transport_audit,klasse_connect_private.sms_school_transport,klasse_connect_private.sms_transport_baseline;
DELETE FROM klasse_connect_private.gateways WHERE kind='provider';
DROP INDEX klasse_connect_private.gateways_one_provider_idx;
ALTER TABLE klasse_connect_private.gateways DROP CONSTRAINT gateways_provider_has_no_modem,DROP COLUMN kind;
ALTER TABLE klasse_connect_private.school_modem DROP COLUMN transport,ALTER COLUMN fingerprint SET NOT NULL;
COMMIT;
