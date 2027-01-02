\set ON_ERROR_STOP on
-- After the published Connect SQL, its provisioning fixture and the external transport candidate.
BEGIN;
CREATE FUNCTION pg_temp.ok(p boolean,p_name text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN
 IF p IS DISTINCT FROM true THEN RAISE EXCEPTION 'FAILED: %',p_name; END IF; RAISE NOTICE 'ok: %',p_name; END $$;
CREATE FUNCTION pg_temp.fails(p_sql text,p_state text,p_name text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN
 BEGIN EXECUTE p_sql; EXCEPTION WHEN OTHERS THEN PERFORM pg_temp.ok(SQLSTATE=p_state,p_name||' ('||SQLSTATE||')'); RETURN; END;
 RAISE EXCEPTION 'FAILED: % was accepted',p_name; END $$;
GRANT USAGE ON SCHEMA klasse_connect_private TO service_role;
SELECT '10000000-0000-4000-8000-000000000001' AS a,'10000000-0000-4000-8000-000000000002' AS b,
 '20000000-0000-4000-8000-000000000001' AS root,'20000000-0000-4000-8000-000000000002' AS admin,
 '{"provider":"twilio","account":"AC0001","sender":"KLASSE","sealed":"v1.AAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB"}' AS conn \gset
CREATE TEMP TABLE v(k text PRIMARY KEY,j jsonb); GRANT ALL ON v TO service_role,authenticated;
CREATE FUNCTION pg_temp.keep(p_k text,p_j jsonb) RETURNS void LANGUAGE sql AS $$ INSERT INTO v VALUES(p_k,p_j) ON CONFLICT(k) DO UPDATE SET j=excluded.j $$;
CREATE FUNCTION pg_temp.get(p_k text) RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT j FROM v WHERE k=p_k $$;

SELECT pg_temp.ok(NOT has_function_privilege('authenticated','public.klasse_sms_transport(uuid,uuid,text,integer,jsonb)','EXECUTE')
 AND NOT has_function_privilege('anon','public.klasse_sms_provider_worker(text,uuid,uuid,uuid,jsonb)','EXECUTE')
 AND NOT has_function_privilege('authenticated','public.klasse_sms_provider_worker(text,uuid,uuid,uuid,jsonb)','EXECUTE')
 AND NOT has_table_privilege('authenticated','klasse_connect_private.sms_school_transport','SELECT')
 AND NOT has_table_privilege('service_role','klasse_connect_private.sms_school_transport','SELECT,INSERT,UPDATE,DELETE')
 AND NOT has_table_privilege('service_role','klasse_connect_private.sms_transport_audit','INSERT,UPDATE,DELETE'),'credentials, route and evidence are closed');

SET LOCAL ROLE service_role;
SELECT pg_temp.ok(public.klasse_sms_transport(:'root',:'a')->>'transport'='connect' AND public.klasse_sms_transport(:'root',:'a')->'external'='null','modem by default, nothing configured');
SELECT pg_temp.fails(format('SELECT public.klasse_sms_transport(%L,%L)',:'admin',:'a'),'42501','school admin cannot manage the route');
SELECT pg_temp.fails(format('SELECT public.klasse_sms_transport(%L,%L,''select'',0,''{"transport":"external"}'')',:'root',:'a'),'22023','external needs a verified connection');
SELECT pg_temp.keep('t',public.klasse_sms_transport(:'root',:'a','configure',0,:'conn'));
SELECT pg_temp.ok(pg_temp.get('t')->>'transport'='connect' AND pg_temp.get('t')->>'revision'='1' AND pg_temp.get('t')::text NOT LIKE '%v1.AAAA%','configuring does not activate and never returns the secret');
SELECT pg_temp.fails(format('SELECT public.klasse_sms_transport(%L,%L,''configure'',0,%L)',:'root',:'a',:'conn'),'PT409','stale screen');
SELECT pg_temp.keep('t',public.klasse_sms_transport(:'root',:'a','select',1,'{"transport":"external"}'));
SELECT pg_temp.ok(pg_temp.get('t')->>'transport'='external' AND pg_temp.get('t')->>'modem_bound'='false','external route without inventing a modem');
SELECT pg_temp.ok(public.klasse_sms_transport(:'root',:'b')->>'transport'='connect','other school unchanged');
RESET ROLE;
SELECT id AS gw FROM klasse_connect_private.gateways WHERE escola_id=:'a' AND kind='provider' \gset
SELECT pg_temp.ok((SELECT modem_fingerprint IS NULL AND modem_state='unverified' FROM klasse_connect_private.gateways WHERE id=:'gw'),'provider never pretends to be a modem');

-- School administrator: controlled test through the existing Central, blocked until enabled.
SET LOCAL ROLE authenticated; SELECT set_config('request.jwt.claim.sub',:'admin',true) \g /dev/null
SELECT pg_temp.fails(format('SELECT public.klasse_connect_central(%L,''test'',gen_random_uuid(),''+244923000001'',true)',:'a'),'42501','test needs activation');
SELECT pg_temp.ok(jsonb_array_length(public.klasse_connect_central(:'a','list')->'items')=0 AND public.klasse_connect_central(:'a','list')->>'provider_ready'='true','school sees the route, not a fake computer');
SELECT pg_temp.fails(format('SELECT public.klasse_connect_manage(%L,''revoke'',NULL,%L)',:'a',:'gw'),'22023','provider is not revocable as a computer');
RESET ROLE; SET LOCAL ROLE service_role;
SELECT public.klasse_connect_school_provisioning(:'a',:'root','{"test":false,"manual":false,"finance":false,"automation":false}','{"test":true,"manual":false,"finance":false,"automation":false}') \g /dev/null
RESET ROLE; SET LOCAL ROLE authenticated;
SELECT pg_temp.keep('test',public.klasse_connect_central(:'a','test','30000000-0000-4000-8000-000000000001','+244923000001',true));
SELECT pg_temp.ok(public.klasse_connect_central(:'a','test','30000000-0000-4000-8000-000000000001','+244923000001',true)=pg_temp.get('test'),'repeating the same request creates nothing');
SELECT pg_temp.fails(format('SELECT public.klasse_connect_central(%L,''test'',gen_random_uuid(),''+244923000001'',true)',:'a'),'22023','existing test limit still applies');
SELECT pg_temp.fails(format('SELECT public.klasse_connect_central(%L,''test'',gen_random_uuid(),''+244923000001'',false)',:'a'),'22023','existing consent still applies');
RESET ROLE; SET LOCAL ROLE service_role;

SELECT pg_temp.ok(public.klasse_sms_provider_worker('due')->'gateways'->0->>'gateway'=:'gw' AND jsonb_array_length(public.klasse_sms_provider_worker('due')->'gateways')=1,'only the external school is due');
SELECT pg_temp.keep('c',public.klasse_sms_provider_worker('claim',:'gw')->'job');
SELECT pg_temp.ok(public.klasse_sms_provider_worker('claim',:'gw')->'job'=pg_temp.get('c'),'a second executor sees the same reservation');
SELECT pg_temp.keep('s',public.klasse_sms_provider_worker('start',:'gw',(pg_temp.get('c')->>'id')::uuid,(pg_temp.get('c')->>'lease')::uuid));
SELECT pg_temp.ok(pg_temp.get('s')->'job'->>'destination'='+244923000001' AND pg_temp.get('s')->'connection'->>'account'='AC0001','START releases the message once with its own connection');
SELECT pg_temp.ok(public.klasse_sms_provider_worker('start',:'gw',(pg_temp.get('c')->>'id')::uuid,(pg_temp.get('c')->>'lease')::uuid)->>'ok'='false','second START refused');
SELECT pg_temp.ok(public.klasse_sms_provider_worker('claim',:'gw')->'job'='null','nothing else leaves while one message is unanswered');
SELECT pg_temp.fails(format('SELECT public.klasse_sms_transport(%L,%L,''select'',2,''{"transport":"connect"}'')',:'root',:'a'),'55006','route cannot change during a send');
RESET ROLE;
UPDATE klasse_connect_private.sms_outbox SET started_at=now()-interval '6 minutes' WHERE id=(pg_temp.get('test')->>'id')::uuid;
SET LOCAL ROLE service_role;
SELECT pg_temp.ok(public.klasse_sms_provider_worker('claim',:'gw')->'reconcile'->>'id'=pg_temp.get('test')->>'id','lost answer asks for reconciliation, not for a send');
-- The school returns to the modem; the old message stays with the provider and is never queued again.
SELECT pg_temp.keep('t',public.klasse_sms_transport(:'root',:'a','select',2,'{"transport":"connect"}'));
RESET ROLE;
SELECT pg_temp.ok((SELECT state='uncertain' AND failure_reason='orphaned_sending' FROM klasse_connect_private.sms_outbox WHERE id=(pg_temp.get('test')->>'id')::uuid),'uncertain stays uncertain across routes');
SET LOCAL ROLE service_role;
SELECT pg_temp.ok(public.klasse_sms_provider_worker('claim',:'gw')->'reconcile'->>'id'=pg_temp.get('test')->>'id','late evidence still accepted from the original route');
SELECT pg_temp.ok(public.klasse_sms_provider_worker('inspect',:'gw',(pg_temp.get('c')->>'id')::uuid,(pg_temp.get('c')->>'lease')::uuid)->'connection'->>'account'='AC0001','lookup uses the account that sent');
SELECT pg_temp.ok(public.klasse_sms_provider_worker('ack',:'gw',(pg_temp.get('c')->>'id')::uuid,(pg_temp.get('c')->>'lease')::uuid,'{"result":"accepted"}')->>'ok'='false','accepted needs the provider message');
SELECT pg_temp.ok(public.klasse_sms_provider_worker('ack',:'gw',(pg_temp.get('c')->>'id')::uuid,(pg_temp.get('c')->>'lease')::uuid,'{"result":"accepted","message":"SM_000001"}')->>'ok'='true','reconciled with evidence');
SELECT pg_temp.ok(public.klasse_sms_provider_worker('ack',:'gw',(pg_temp.get('c')->>'id')::uuid,(pg_temp.get('c')->>'lease')::uuid,'{"result":"accepted","message":"SM_000001"}')->>'ok'='true','repeated confirmation is harmless');
SELECT pg_temp.ok(public.klasse_sms_provider_worker('ack',:'gw',(pg_temp.get('c')->>'id')::uuid,(pg_temp.get('c')->>'lease')::uuid,'{"result":"not_sent"}')->>'ok'='false','confirmation cannot be rewritten');
SELECT pg_temp.ok(public.klasse_sms_provider_worker('claim',:'gw')->'job'='null','external gateway is silent while the modem is the route');
RESET ROLE;

-- Delivery and cost evidence.
UPDATE klasse_connect_private.sms_provider_dispatches SET next_check_at=now();
SET LOCAL ROLE service_role;
SELECT pg_temp.ok(public.klasse_sms_provider_worker('deliveries')->'items'->0->>'message'='SM_000001','delivery check due');
SELECT public.klasse_sms_provider_worker('delivery',NULL,(pg_temp.get('c')->>'id')::uuid,NULL,'{"state":"delivered","cost":"0.0750","currency":"USD"}') \g /dev/null
SELECT public.klasse_sms_provider_worker('delivery',NULL,(pg_temp.get('c')->>'id')::uuid,NULL,'{"state":"failed","cost":"9","currency":"USD"}') \g /dev/null
SELECT pg_temp.ok((public.klasse_sms_transport(:'root',:'a')->'usage'->>'delivered')='1' AND (public.klasse_sms_transport(:'root',:'a')->'usage'->'costs'->0->>'total')::numeric=0.075,'real cost kept once');
RESET ROLE; SET LOCAL ROLE authenticated;
SELECT pg_temp.ok(public.klasse_connect_central(:'a','list')->'queue'->0->>'delivery'='delivered','school sees the delivery');
RESET ROLE;

-- Refused credentials: route stops, queue waits, a new key resumes.
SET LOCAL ROLE service_role;
SELECT public.klasse_sms_transport(:'root',:'a','select',3,'{"transport":"external"}') \g /dev/null
SELECT public.klasse_sms_enqueue(:'a',gen_random_uuid(),'+244923000002','Um',now()+interval '1 hour'),public.klasse_sms_enqueue(:'a',gen_random_uuid(),'+244923000003','Dois',now()+interval '1 hour') \g /dev/null
SELECT pg_temp.keep('c',public.klasse_sms_provider_worker('claim',:'gw')->'job');
SELECT public.klasse_sms_provider_worker('start',:'gw',(pg_temp.get('c')->>'id')::uuid,(pg_temp.get('c')->>'lease')::uuid) \g /dev/null
SELECT public.klasse_sms_provider_worker('ack',:'gw',(pg_temp.get('c')->>'id')::uuid,(pg_temp.get('c')->>'lease')::uuid,'{"result":"not_sent","refused":true}') \g /dev/null
SELECT pg_temp.ok(public.klasse_sms_provider_worker('claim',:'gw')->'job'='null' AND jsonb_array_length(public.klasse_sms_provider_worker('due')->'gateways')=0,'refused connection stops the route');
SELECT pg_temp.ok((public.klasse_sms_transport(:'root',:'a')->'external'->>'refused')='true','refusal is shown');
SELECT public.klasse_sms_transport(:'root',:'a','configure',4,:'conn') \g /dev/null
SELECT pg_temp.keep('c',public.klasse_sms_provider_worker('claim',:'gw')->'job');
SELECT pg_temp.ok(pg_temp.get('c')->>'id' IS NOT NULL,'a new key resumes the waiting queue');
SELECT public.klasse_sms_transport(:'root',:'a','configure',5,replace(:'conn','AC0001','AC0002')::jsonb) \g /dev/null
SELECT pg_temp.ok(public.klasse_sms_provider_worker('start',:'gw',(pg_temp.get('c')->>'id')::uuid,(pg_temp.get('c')->>'lease')::uuid)->>'ok'='false','reservation made with the previous account cannot start');
-- Deactivation between reservation and START.
RESET ROLE;
UPDATE klasse_connect_private.sms_outbox SET is_test=true,test_requested_by=:'admin' WHERE escola_id=:'a' AND state IN ('queued','leased');
SET LOCAL ROLE service_role;
SELECT pg_temp.keep('c',public.klasse_sms_provider_worker('claim',:'gw')->'job');
SELECT public.klasse_connect_school_provisioning(:'a',:'root','{"test":true,"manual":false,"finance":false,"automation":false}','{"test":false,"manual":false,"finance":false,"automation":false}') \g /dev/null
SELECT pg_temp.ok(public.klasse_sms_provider_worker('start',:'gw',(pg_temp.get('c')->>'id')::uuid,(pg_temp.get('c')->>'lease')::uuid)->>'ok'='false','deactivation wins over a reservation');
RESET ROLE;

-- A school that began with a provider can still pair its first modem, and the modem waits for its turn.
SET LOCAL ROLE authenticated;
SELECT pg_temp.keep('p',public.klasse_connect_manage(:'a','issue_setup','Fixture'));
RESET ROLE; SET LOCAL ROLE service_role;
SELECT pg_temp.ok(public.klasse_connect_pair_setup(encode(sha256(convert_to(pg_temp.get('p')->>'pairing_code','UTF8')),'hex'),repeat('a',64),repeat('f',64)),'first modem pairs after an external start');
SELECT public.klasse_connect_heartbeat(repeat('a',64),'ready_for_test',repeat('f',64)) \g /dev/null
SELECT public.klasse_sms_enqueue(:'a',gen_random_uuid(),'+244923000004','Tres',now()+interval '1 hour') \g /dev/null
SELECT pg_temp.ok(public.klasse_sms_worker(repeat('a',64),'claim')->'job'='null','modem does not take messages of the external route');
SELECT public.klasse_sms_transport(:'root',:'a','select',(public.klasse_sms_transport(:'root',:'a')->>'revision')::integer,'{"transport":"connect"}') \g /dev/null
SELECT pg_temp.keep('c',public.klasse_sms_worker(repeat('a',64),'claim')->'job');
SELECT pg_temp.ok(pg_temp.get('c')->>'id' IS NOT NULL AND public.klasse_sms_provider_worker('claim',:'gw')->'job'='null','after the change only the modem sends');
SELECT pg_temp.ok(public.klasse_sms_worker(repeat('a',64),'start',(pg_temp.get('c')->>'id')::uuid,(pg_temp.get('c')->>'lease')::uuid)->>'ok'='true'
 AND public.klasse_sms_worker(repeat('a',64),'ack',(pg_temp.get('c')->>'id')::uuid,(pg_temp.get('c')->>'lease')::uuid,'accepted',7)->>'ok'='true','modem contract unchanged');
RESET ROLE;
SELECT pg_temp.ok((SELECT count(*) FROM klasse_connect_private.sms_transport_audit WHERE escola_id=:'a' AND actor_id IS NOT NULL)>=6
 AND NOT EXISTS(SELECT 1 FROM klasse_connect_private.sms_transport_audit WHERE previous::text||current::text LIKE '%v1.%'),'every change is audited without the secret');
ROLLBACK;
