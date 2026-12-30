\set ON_ERROR_STOP on
-- Installed predecessor is the real checked-in canonical lead writer, not a stub.
\ir ../candidates/crm_commercial_email_events_v1.sql
BEGIN;
DO $$BEGIN
 IF EXISTS(SELECT 1 FROM public.crm_email_notifications WHERE marketing_lead_id IS NOT NULL) THEN RAISE EXCEPTION 'unexpected backfill'; END IF;
 IF has_table_privilege('authenticated','public.crm_email_notifications','SELECT')
 OR has_function_privilege('authenticated','klasse_private.crm_capture_landing_email_v1(uuid)','EXECUTE')
 OR has_function_privilege('service_role','klasse_private.crm_capture_landing_email_v1(uuid)','EXECUTE')
 OR has_function_privilege('anon','public.crm_commercial_email_history_v1(uuid)','EXECUTE')
 OR has_function_privilege('authenticated','public.klasse_landing_commercial_lead_v1(uuid,text,text,text,text,text,integer,integer,jsonb,text,jsonb)','EXECUTE')
 THEN RAISE EXCEPTION 'unexpected grants'; END IF;
END$$;
SET LOCAL ROLE service_role;
SELECT public.klasse_landing_commercial_lead_v1('80000000-0000-4000-8000-000000000001','demonstracao','QA Contacto','QA Escola','900000001','qa1@example.invalid',500,0,'{}',NULL,'{}') AS a \gset
RESET ROLE;
DO $$BEGIN
 IF EXISTS(SELECT 1 FROM public.crm_email_notifications WHERE marketing_lead_id IS NOT NULL) THEN RAISE EXCEPTION 'gate disabled but queued'; END IF;
END$$;
UPDATE klasse_private.crm_commercial_email_gate_v1 SET enabled=true WHERE singleton;
SET LOCAL ROLE service_role;
SELECT public.klasse_landing_commercial_lead_v1('80000000-0000-4000-8000-000000000002','demonstracao','QA Contacto','QA Escola','900000002','qa2@example.invalid',500,0,'{}',NULL,'{}') AS b \gset
SELECT public.klasse_landing_commercial_lead_v1('80000000-0000-4000-8000-000000000002','demonstracao','QA Contacto','QA Escola','900000002','qa2@example.invalid',500,0,'{}',NULL,'{}') AS retry \gset
SELECT public.klasse_landing_commercial_lead_v1('80000000-0000-4000-8000-000000000002','demonstracao','QA Contacto','QA Escola','900000002','different@example.invalid',500,0,'{}',NULL,'{}') AS conflict \gset
RESET ROLE;
DO $$DECLARE m uuid; l uuid; BEGIN
 SELECT id,crm_lead_id INTO m,l FROM public.marketing_leads WHERE submission_id='80000000-0000-4000-8000-000000000002';
 IF m IS NULL OR l IS NULL THEN RAISE EXCEPTION 'missing canonical lead'; END IF;
 IF (SELECT count(*) FROM public.crm_email_notifications WHERE marketing_lead_id IS NOT NULL)<>2
 OR (SELECT count(*) FROM public.crm_email_notifications WHERE marketing_lead_id=m AND onboarding_id IS NULL AND kinds=ARRAY['lead_received'])<>2
 THEN RAISE EXCEPTION 'new request or retry not exactly two notifications'; END IF;
 IF (SELECT recipient_hash FROM public.crm_email_notifications WHERE marketing_lead_id=m AND recipient_side='school')
  IS DISTINCT FROM encode(extensions.digest(convert_to('qa2@example.invalid','UTF8'),'sha256'),'hex')
 THEN RAISE EXCEPTION 'recipient not pinned'; END IF;
 IF EXISTS(SELECT 1 FROM public.crm_email_notifications e WHERE marketing_lead_id IS NOT NULL AND to_jsonb(e)::text LIKE '%example.invalid%')
 THEN RAISE EXCEPTION 'raw address leak'; END IF;
 -- Directly creating manual or imported leads must never send.
 INSERT INTO public.crm_leads(nome_escola,email) VALUES('QA manual','manual@example.invalid');
 INSERT INTO public.marketing_leads(submission_id,crm_lead_id,email,origem,metadata_json,converted_at)
 VALUES(gen_random_uuid(),l,'qa2@example.invalid','demonstracao','{"crm_link_source":"landing_commercial"}',now());
 IF (SELECT count(*) FROM public.crm_email_notifications WHERE marketing_lead_id IS NOT NULL)<>2 THEN RAISE EXCEPTION 'direct insert triggered send'; END IF;
END$$;
SET LOCAL ROLE authenticated;
SELECT set_config('fixture.admin','false',true);
DO $$BEGIN
 BEGIN PERFORM public.crm_commercial_email_history_v1(gen_random_uuid()); RAISE EXCEPTION 'non-admin history'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END$$;
RESET ROLE;
SELECT crm_lead_id AS qa_lead FROM public.marketing_leads WHERE submission_id='80000000-0000-4000-8000-000000000002' \gset
SET LOCAL ROLE authenticated;
SELECT set_config('fixture.admin','true',true);
SELECT public.crm_commercial_email_history_v1(:'qa_lead') AS history \gset
RESET ROLE;
SELECT (jsonb_array_length(:'history'::jsonb)=2 AND :'history' NOT LIKE '%recipient_hash%' AND :'history' NOT LIKE '%locked_by%') AS history_secure \gset
\if :history_secure
\else
\quit 1
\endif
ROLLBACK;
DO $$BEGIN
 IF EXISTS(SELECT 1 FROM public.crm_email_notifications WHERE marketing_lead_id IS NOT NULL)
 OR EXISTS(SELECT 1 FROM klasse_private.crm_commercial_email_gate_v1 WHERE enabled)
 THEN RAISE EXCEPTION 'test did not restore'; END IF;
END$$;
SELECT 'CRM commercial email event contract passed' AS result;
