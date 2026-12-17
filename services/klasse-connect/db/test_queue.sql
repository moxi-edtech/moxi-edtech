\set ON_ERROR_STOP on
-- Run after test_gateway.sql in the same disposable database.
\ir queue.sql
INSERT INTO klasse_connect_private.gateways(id,escola_id,label,pairing_expires_at,token_hash,paired_at,last_seen_at,modem_state) VALUES
('30000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','A',now(),repeat('c',64),now(),now(),'ready_for_test'),
('30000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001','B',now(),repeat('d',64),now(),now(),'ready_for_test'),
('30000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000002','C',now(),repeat('e',64),now(),now(),'ready_for_test');
UPDATE klasse_connect_private.gateways SET modem_fingerprint=repeat('f',64) WHERE token_hash IN (repeat('c',64),repeat('d',64));
UPDATE klasse_connect_private.gateways SET modem_fingerprint=repeat('9',64) WHERE token_hash=repeat('e',64);
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','20000000-0000-4000-8000-000000000001',false);
SELECT public.klasse_connect_manage('10000000-0000-4000-8000-000000000001','bind_modem',repeat('f',64));
RESET ROLE;
INSERT INTO klasse_connect_private.school_modem(escola_id,fingerprint) VALUES ('10000000-0000-4000-8000-000000000002',repeat('9',64));
SET ROLE service_role;
DO $$
DECLARE a uuid; b uuid; k uuid:=gen_random_uuid(); exp timestamptz:=now()+interval '1 day'; x jsonb; lease uuid; other_lease uuid;
BEGIN
 a:=public.klasse_sms_enqueue('10000000-0000-4000-8000-000000000001',k,'+244923000001','Teste',exp);
 b:=public.klasse_sms_enqueue('10000000-0000-4000-8000-000000000001',k,'+244923000001','Teste',exp);
 IF a<>b THEN RAISE EXCEPTION 'duplicate enqueue'; END IF;
 BEGIN
  PERFORM public.klasse_sms_enqueue('10000000-0000-4000-8000-000000000001',k,'+244923000001','Other',exp);
  RAISE EXCEPTION 'payload mutation allowed';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 x:=public.klasse_sms_worker(repeat('e',64),'claim');
 IF x->'job' IS DISTINCT FROM 'null'::jsonb THEN RAISE EXCEPTION 'cross school claim'; END IF;
 x:=public.klasse_sms_worker(repeat('c',64),'claim');
 lease:=(x->'job'->>'lease')::uuid;
 IF lease IS NULL OR (x->'job') ? 'body' THEN RAISE EXCEPTION 'lease invalid'; END IF;
 x:=public.klasse_sms_worker(repeat('d',64),'claim');
 IF x->'job' IS DISTINCT FROM 'null'::jsonb THEN RAISE EXCEPTION 'double lease'; END IF;
 PERFORM public.klasse_connect_heartbeat(repeat('c',64),'absent');
 x:=public.klasse_sms_worker(repeat('d',64),'claim');
 other_lease:=(x->'job'->>'lease')::uuid;
 IF other_lease IS NULL OR other_lease=lease THEN RAISE EXCEPTION 'lease recovery failed'; END IF;
 IF (public.klasse_sms_worker(repeat('c',64),'start',a,lease)->>'ok')::boolean THEN RAISE EXCEPTION 'stale lease started'; END IF;
 x:=public.klasse_sms_worker(repeat('d',64),'start',a,other_lease);
 IF x->'job'->>'body' IS DISTINCT FROM 'Teste' THEN RAISE EXCEPTION 'start failed'; END IF;
 IF (public.klasse_sms_worker(repeat('d',64),'start',a,other_lease)->>'ok')::boolean THEN RAISE EXCEPTION 'start replay'; END IF;
 UPDATE klasse_connect_private.sms_outbox SET started_at=now()-interval '6 minutes' WHERE id=a;
 IF public.klasse_sms_worker(repeat('c',64),'claim')->'job' IS DISTINCT FROM 'null'::jsonb THEN RAISE EXCEPTION 'in-flight reassigned'; END IF;
 IF public.klasse_sms_worker(repeat('d',64),'claim')->'reconcile'->>'id' IS DISTINCT FROM a::text THEN RAISE EXCEPTION 'reconcile absent'; END IF;
 IF (public.klasse_sms_worker(repeat('e',64),'ack',a,other_lease,'accepted',42)->>'ok')::boolean THEN RAISE EXCEPTION 'foreign ack'; END IF;
 IF NOT (public.klasse_sms_worker(repeat('d',64),'ack',a,other_lease,'accepted',42)->>'ok')::boolean THEN RAISE EXCEPTION 'ack failed'; END IF;
 IF NOT (public.klasse_sms_worker(repeat('d',64),'ack',a,other_lease,'accepted',42)->>'ok')::boolean THEN RAISE EXCEPTION 'ack replay failed'; END IF;
 IF (public.klasse_sms_worker(repeat('d',64),'ack',a,other_lease,'uncertain')->>'ok')::boolean THEN RAISE EXCEPTION 'terminal mutation'; END IF;
END $$;
RESET ROLE;
UPDATE klasse_connect_private.gateways SET modem_state='ready_for_test',modem_fingerprint=repeat('f',64),last_seen_at=now() WHERE token_hash IN (repeat('c',64),repeat('d',64));
UPDATE klasse_connect_private.school_modem SET active_gateway=NULL;
DO $$ BEGIN
 IF has_table_privilege('authenticated','klasse_connect_private.sms_outbox','SELECT') OR
 has_function_privilege('authenticated','public.klasse_sms_worker(text,text,uuid,uuid,text,integer)','EXECUTE') OR
 has_function_privilege('anon','public.klasse_sms_enqueue(uuid,uuid,text,text,timestamptz)','EXECUTE')
 THEN RAISE EXCEPTION 'queue privilege leak'; END IF;
END $$;

SET ROLE service_role;
DO $$
DECLARE jid uuid; l uuid; x jsonb;
BEGIN
 jid:=public.klasse_sms_enqueue('10000000-0000-4000-8000-000000000001',gen_random_uuid(),'+244923000001','Diag',now()+interval '1 day');
 x:=public.klasse_sms_worker(repeat('c',64),'claim');
 l:=(x->'job'->>'lease')::uuid;
 IF x->'job'->>'id' IS DISTINCT FROM jid::text THEN RAISE EXCEPTION 'diagnostic lease'; END IF;
 PERFORM public.klasse_sms_worker(repeat('c',64),'start',jid,l);
 IF public.klasse_sms_ack_diagnosed(repeat('e',64),jid,l,'uncertain',NULL,'submit_rejected','CMS:500')->>'ok'='true' THEN RAISE EXCEPTION 'foreign evidence'; END IF;
 IF public.klasse_sms_ack_diagnosed(repeat('c',64),jid,l,'not_sent',NULL,'submit_rejected','CMS:500')->>'ok'='true' THEN RAISE EXCEPTION 'invalid evidence state'; END IF;
 IF public.klasse_sms_ack_diagnosed(repeat('c',64),jid,l,'uncertain',NULL,'submit_rejected','CMS:500')->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'diagnostic ack'; END IF;
 PERFORM public.klasse_sms_ack_diagnosed(repeat('c',64),jid,l,'uncertain',NULL,'submit_rejected','CMS:300');
 IF NOT EXISTS(SELECT 1 FROM klasse_connect_private.sms_outbox o WHERE o.id=jid AND o.diagnostic_reason='submit_rejected' AND o.modem_code='CMS:500' AND o.state='uncertain') THEN RAISE EXCEPTION 'evidence lost or mutated'; END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF has_function_privilege('authenticated','public.klasse_sms_ack_diagnosed(text,uuid,uuid,text,integer,text,text)','EXECUTE') THEN RAISE EXCEPTION 'diagnostic ack exposed'; END IF;
END $$;

-- Structural fencing/late ACK regression. Roll back fixture changes so later tests are unaffected.
BEGIN;
UPDATE klasse_connect_private.gateways SET modem_state='ready_for_test',modem_fingerprint=repeat('f',64),last_seen_at=clock_timestamp()
 WHERE token_hash IN (repeat('c',64),repeat('d',64));
UPDATE klasse_connect_private.school_modem SET active_gateway=NULL WHERE escola_id='10000000-0000-4000-8000-000000000001';
SET LOCAL ROLE service_role;
DO $$
DECLARE s uuid:='10000000-0000-4000-8000-000000000001'; jid uuid; next_id uuid; l uuid; next_l uuid; e bigint; x jsonb;
BEGIN
 jid:=public.klasse_sms_enqueue(s,gen_random_uuid(),'+244923000001','Fencing',clock_timestamp()+interval '1 day');
 x:=public.klasse_sms_worker(repeat('c',64),'claim');
 l:=(x->'job'->>'lease')::uuid;
 SELECT epoch INTO e FROM klasse_connect_private.school_modem WHERE escola_id=s;
 IF e<=0 OR NOT EXISTS(SELECT 1 FROM klasse_connect_private.sms_outbox WHERE id=jid AND lease_epoch=e) THEN RAISE EXCEPTION 'epoch not bound'; END IF;
 IF public.klasse_sms_worker(repeat('c',64),'start',jid,l)->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'start failed'; END IF;
 PERFORM public.klasse_connect_heartbeat(repeat('c',64),'absent');
 x:=public.klasse_sms_worker(repeat('d',64),'claim');
 IF x->'job' IS DISTINCT FROM 'null'::jsonb OR NOT EXISTS(SELECT 1 FROM klasse_connect_private.school_modem WHERE escola_id=s AND epoch=e AND active_gateway='30000000-0000-4000-8000-000000000001') THEN RAISE EXCEPTION 'premature transfer'; END IF;
 UPDATE klasse_connect_private.sms_outbox SET started_at=clock_timestamp()-interval '6 minutes' WHERE id=jid;
 next_id:=public.klasse_sms_enqueue(s,gen_random_uuid(),'+244923000002','Next',clock_timestamp()+interval '1 day');
 x:=public.klasse_sms_worker(repeat('d',64),'claim');
 next_l:=(x->'job'->>'lease')::uuid;
 IF x->'job'->>'id' IS DISTINCT FROM next_id::text OR next_l IS NULL OR NOT EXISTS(SELECT 1 FROM klasse_connect_private.school_modem WHERE escola_id=s AND epoch=e+1) THEN RAISE EXCEPTION 'transfer failed'; END IF;
 IF public.klasse_sms_worker(repeat('c',64),'start',jid,l)->>'ok'='true' THEN RAISE EXCEPTION 'old epoch start'; END IF;
 IF public.klasse_sms_worker(repeat('d',64),'ack',jid,l,'accepted',42)->>'ok'='true' THEN RAISE EXCEPTION 'foreign late ack'; END IF;
 IF public.klasse_sms_worker(repeat('c',64),'claim')->'reconcile'->>'id' IS DISTINCT FROM jid::text THEN RAISE EXCEPTION 'late evidence unavailable'; END IF;
 IF public.klasse_sms_ack_diagnosed(repeat('c',64),jid,l,'uncertain',NULL,'submit_rejected','CMS:500')->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'uncertain ack'; END IF;
 IF public.klasse_sms_ack_diagnosed(repeat('c',64),jid,l,'uncertain',NULL,'submit_rejected','CMS:300')->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'late replay'; END IF;
 IF NOT EXISTS(SELECT 1 FROM klasse_connect_private.sms_outbox WHERE id=jid AND diagnostic_reason='submit_rejected' AND modem_code='CMS:500') THEN RAISE EXCEPTION 'late diagnostic lost or overwritten'; END IF;
 IF public.klasse_sms_worker(repeat('c',64),'claim') ? 'reconcile' THEN RAISE EXCEPTION 'reconciliation loop'; END IF;
 IF public.klasse_sms_worker(repeat('c',64),'ack',jid,l,'accepted',42)->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'late acceptance lost'; END IF;
 IF NOT EXISTS(SELECT 1 FROM klasse_connect_private.sms_outbox WHERE id=jid AND state='accepted' AND reference=42 AND lease_epoch=e) THEN RAISE EXCEPTION 'late state'; END IF;
 IF NOT EXISTS(SELECT 1 FROM klasse_connect_private.sms_outbox WHERE id=next_id AND state='leased' AND lease_id=next_l AND lease_epoch=e+1) THEN RAISE EXCEPTION 'late ACK changed new authority'; END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM klasse_connect_private.sms_transitions WHERE previous_state='uncertain' AND state='accepted') THEN RAISE EXCEPTION 'late transition not audited'; END IF;
 IF NOT EXISTS(SELECT 1 FROM klasse_connect_private.sms_transitions WHERE previous_state='uncertain' AND state='uncertain' AND reason='submit_rejected' AND modem_code='CMS:500') THEN RAISE EXCEPTION 'late diagnostic history missing'; END IF;
 IF has_table_privilege('authenticated','klasse_connect_private.sms_transitions','SELECT') OR has_table_privilege('service_role','klasse_connect_private.sms_transitions','UPDATE') THEN RAISE EXCEPTION 'transition privilege leak'; END IF;
END $$;
ROLLBACK;

-- Priority belongs to unreserved work only. Existing lease must not be displaced.
BEGIN;
UPDATE klasse_connect_private.gateways SET modem_state='ready_for_test',modem_fingerprint=repeat('f',64),last_seen_at=clock_timestamp()
 WHERE token_hash IN (repeat('c',64),repeat('d',64));
UPDATE klasse_connect_private.school_modem SET active_gateway=NULL WHERE escola_id='10000000-0000-4000-8000-000000000001';
SET LOCAL ROLE service_role;
DO $$
DECLARE s uuid:='10000000-0000-4000-8000-000000000001'; low uuid; high uuid; later uuid; x jsonb; l uuid;
BEGIN
 low:=public.klasse_sms_enqueue(s,gen_random_uuid(),'+244923000001','Normal',clock_timestamp()+interval '1 day');
 high:=public.klasse_sms_enqueue(s,gen_random_uuid(),'+244923000002','Urgent',clock_timestamp()+interval '1 day');
 -- The priority assignment trigger is installed by automations.sql; this base
 -- queue fixture tests selection before that module exists.
 UPDATE klasse_connect_private.sms_outbox SET dispatch_priority=0 WHERE id=high;
 x:=public.klasse_sms_worker(repeat('c',64),'claim');
 l:=(x->'job'->>'lease')::uuid;
 IF x->'job'->>'id' IS DISTINCT FROM high::text THEN RAISE EXCEPTION 'priority ignored'; END IF;
 later:=public.klasse_sms_enqueue(s,gen_random_uuid(),'+244923000003','Another urgent',clock_timestamp()+interval '1 day');
 UPDATE klasse_connect_private.sms_outbox SET dispatch_priority=0 WHERE id=later;
 x:=public.klasse_sms_worker(repeat('c',64),'claim');
 IF x->'job'->>'id' IS DISTINCT FROM high::text OR x->'job'->>'lease' IS DISTINCT FROM l::text THEN RAISE EXCEPTION 'reserved job preempted'; END IF;
END $$;
RESET ROLE;
ROLLBACK;
