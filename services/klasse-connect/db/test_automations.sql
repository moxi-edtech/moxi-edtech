\set ON_ERROR_STOP on
\ir automations.sql
-- Reuse synthetic student and school from test_integrations.
INSERT INTO public.mensalidades(id,escola_id,aluno_id,ano_letivo,status,data_vencimento,valor_previsto,valor_pago_total)
VALUES ('60000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001','2026','pendente',(now() AT TIME ZONE 'Africa/Luanda')::date+3,100,0);
-- Avoid collision with previous manual test's daily dedup, in disposable fixture only.
UPDATE klasse_connect_private.sms_outbox SET origin_day=origin_day-1 WHERE origin_kind='finance_charge';
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','20000000-0000-4000-8000-000000000001',false);
DO $$
DECLARE r jsonb;
BEGIN
 r:=public.klasse_sms_automation_settings('10000000-0000-4000-8000-000000000001');
 IF r->>'pilot_enabled' IS DISTINCT FROM 'false' OR EXISTS(SELECT 1 FROM jsonb_array_elements(r->'events') e WHERE (e->>'enabled')::boolean) THEN RAISE EXCEPTION 'default activation'; END IF;
 BEGIN
 PERFORM public.klasse_sms_automation_settings('10000000-0000-4000-8000-000000000002');
 RAISE EXCEPTION 'cross tenant settings';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
 PERFORM public.klasse_sms_automation_settings('10000000-0000-4000-8000-000000000001','payment.confirmed',true);
 RAISE EXCEPTION 'unsupported event enabled';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 PERFORM public.klasse_sms_automation_settings('10000000-0000-4000-8000-000000000001','tuition.due_3d',true);
END $$;
RESET ROLE;
SET ROLE service_role;
DO $$ BEGIN
 IF public.klasse_sms_automation_enqueue('10000000-0000-4000-8000-000000000001','tuition.due_3d',ARRAY['60000000-0000-4000-8000-000000000001'::uuid])->>'queued' IS DISTINCT FROM '0' THEN RAISE EXCEPTION 'master flag bypass'; END IF;
END $$;
RESET ROLE;
UPDATE klasse_connect_private.school_modem SET automation_enabled=true WHERE escola_id='10000000-0000-4000-8000-000000000001';
SET ROLE service_role;
DO $$
DECLARE s uuid:='10000000-0000-4000-8000-000000000001'; a uuid:='40000000-0000-4000-8000-000000000001'; src uuid:='60000000-0000-4000-8000-000000000001'; evidence uuid:=gen_random_uuid(); j uuid;
BEGIN
 IF public.klasse_sms_record_consent('10000000-0000-4000-8000-000000000002',a,NULL,NULL,true) THEN RAISE EXCEPTION 'cross tenant refusal'; END IF;
 IF public.klasse_sms_automation_enqueue(s,'tuition.overdue',ARRAY[src])->>'queued' IS DISTINCT FROM '0' THEN RAISE EXCEPTION 'wrong event'; END IF;
 IF public.klasse_sms_automation_enqueue(s,'tuition.due_3d',ARRAY[src,src])->>'queued' IS DISTINCT FROM '1' THEN RAISE EXCEPTION 'enqueue failed'; END IF;
 IF public.klasse_sms_automation_enqueue(s,'tuition.due_3d',ARRAY[src])->>'queued' IS DISTINCT FROM '0' THEN RAISE EXCEPTION 'duplicate'; END IF;
 SELECT id INTO j FROM klasse_connect_private.sms_outbox WHERE escola_id=s AND automation_source=src;
 IF NOT klasse_connect_private.automation_still_valid(s,j) THEN RAISE EXCEPTION 'valid school policy blocked'; END IF;
 IF NOT EXISTS(SELECT 1 FROM klasse_connect_private.sms_outbox WHERE id=j AND automation_basis='school_policy' AND automation_consent_evidence IS NULL) THEN RAISE EXCEPTION 'fake evidence'; END IF;
 IF NOT public.klasse_sms_record_consent(s,a,NULL,NULL,true) THEN RAISE EXCEPTION 'revocation failed'; END IF;
 IF klasse_connect_private.automation_still_valid(s,j) THEN RAISE EXCEPTION 'revoked consent allowed'; END IF;
 -- Revocation with no previous consent must remain effective. The existing candidate
 -- consent regression independently verifies evidence replay protections.
END $$;
RESET ROLE;
-- Exercise the actual worker START transition, not only its boolean helper.
DELETE FROM klasse_connect_private.sms_outbox WHERE origin_kind IS DISTINCT FROM 'automation';
UPDATE klasse_connect_private.school_modem SET active_gateway=NULL WHERE escola_id='10000000-0000-4000-8000-000000000001';
UPDATE klasse_connect_private.gateways SET last_seen_at=now(),modem_state='ready_for_test',modem_fingerprint=repeat('f',64) WHERE token_hash=repeat('c',64);
SET ROLE service_role;
DO $$
DECLARE x jsonb; jid uuid; lease uuid;
BEGIN
 x:=public.klasse_sms_worker(repeat('c',64),'claim');
 jid:=(x->'job'->>'id')::uuid; lease:=(x->'job'->>'lease')::uuid;
 IF jid IS NULL OR lease IS NULL THEN RAISE EXCEPTION 'automation lease missing'; END IF;
 x:=public.klasse_sms_worker(repeat('c',64),'start',jid,lease);
 IF x->>'ok' IS DISTINCT FROM 'false' OR x ? 'job' THEN RAISE EXCEPTION 'revoked consent leaked payload'; END IF;
 IF (SELECT state FROM klasse_connect_private.sms_outbox WHERE id=jid) IS DISTINCT FROM 'not_sent' THEN RAISE EXCEPTION 'revoked job not cancelled'; END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF has_function_privilege('authenticated','public.klasse_sms_automation_enqueue(uuid,text,uuid[])','EXECUTE') OR
 has_function_privilege('authenticated','public.klasse_sms_record_consent(uuid,uuid,uuid,timestamptz,boolean)','EXECUTE') OR
 has_table_privilege('authenticated','klasse_connect_private.sms_guardian_consent','SELECT')
 THEN RAISE EXCEPTION 'permission leak'; END IF;
END $$;

-- Optional school limit, tenant isolation and unlimited default.
SET ROLE authenticated;
DO $$
DECLARE s uuid:='10000000-0000-4000-8000-000000000001';
BEGIN
 PERFORM public.klasse_sms_set_daily_limit(s,3);
 IF (public.klasse_sms_automation_settings(s)->>'daily_limit')::integer<>3 THEN RAISE EXCEPTION 'daily limit not saved'; END IF;
 PERFORM public.klasse_sms_set_daily_limit(s,850);
 IF (public.klasse_sms_automation_settings(s)->>'daily_limit')::int<>850 THEN RAISE EXCEPTION 'artificial ceiling'; END IF;
 BEGIN PERFORM public.klasse_sms_set_daily_limit(s,0); RAISE EXCEPTION 'invalid limit accepted'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN PERFORM public.klasse_sms_set_daily_limit('10000000-0000-4000-8000-000000000002',3); RAISE EXCEPTION 'tenant bypass'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM public.klasse_sms_set_daily_limit(s,NULL);
 IF public.klasse_sms_automation_settings(s)->>'daily_limit' IS NOT NULL THEN RAISE EXCEPTION 'unlimited not restored'; END IF;
END $$;
RESET ROLE;

-- Distinct business event on the same day must not be blocked by the
-- earlier due-soon notification; exact-event replay is still suppressed.
BEGIN;
INSERT INTO public.mensalidades(id,escola_id,aluno_id,ano_letivo,status,data_vencimento,valor_previsto,valor_pago_total)
VALUES ('60000000-0000-4000-8000-000000000088','10000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001','2026','pendente',(now() AT TIME ZONE 'Africa/Luanda')::date-1,100,0);
SET LOCAL ROLE authenticated;
SELECT public.klasse_sms_automation_settings('10000000-0000-4000-8000-000000000001','tuition.overdue',true);
RESET ROLE;
SET LOCAL ROLE service_role;
DO $$
DECLARE s uuid:='10000000-0000-4000-8000-000000000001'; a uuid:='40000000-0000-4000-8000-000000000001'; src uuid:='60000000-0000-4000-8000-000000000088';
BEGIN
 IF NOT public.klasse_sms_record_consent(s,a,gen_random_uuid(),now()+interval '1 day',false) THEN RAISE EXCEPTION 'fixture consent'; END IF;
 IF public.klasse_sms_automation_enqueue(s,'tuition.overdue',ARRAY[src])->>'queued' IS DISTINCT FROM '1' THEN RAISE EXCEPTION 'unrelated event suppressed'; END IF;
 IF public.klasse_sms_automation_enqueue(s,'tuition.overdue',ARRAY[src])->>'queued' IS DISTINCT FROM '0' THEN RAISE EXCEPTION 'same event replayed'; END IF;
 IF (SELECT count(DISTINCT automation_event) FROM klasse_connect_private.sms_outbox WHERE escola_id=s AND origin_aluno=a AND origin_day=(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date AND origin_kind='automation')<>2 THEN RAISE EXCEPTION 'distinct events missing'; END IF;
END $$;
RESET ROLE;
ROLLBACK;
