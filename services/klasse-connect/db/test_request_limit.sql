\set ON_ERROR_STOP on
BEGIN;
INSERT INTO klasse_connect_private.gateways(escola_id,label,pairing_expires_at,token_hash,paired_at)
 VALUES('10000000-0000-4000-8000-000000000001','rate A',now(),repeat('1',64),now()),
 ('10000000-0000-4000-8000-000000000002','rate B',now(),repeat('2',64),now());
SET LOCAL ROLE service_role;
DO $$
DECLARE i int; ip text:=repeat('a',64);
BEGIN
 FOR i IN 1..30 LOOP
  IF public.klasse_connect_request_limit(ip,repeat('1',64),'claim') IS DISTINCT FROM 'allowed' THEN RAISE EXCEPTION 'premature rate limit'; END IF;
 END LOOP;
 IF public.klasse_connect_request_limit(ip,repeat('1',64),'start') IS DISTINCT FROM 'limited' THEN RAISE EXCEPTION 'shared work budget bypass'; END IF;
 IF public.klasse_connect_request_limit(ip,repeat('1',64),'ack') IS DISTINCT FROM 'allowed' THEN RAISE EXCEPTION 'ACK starved'; END IF;
 IF public.klasse_connect_request_limit(ip,repeat('2',64),'claim') IS DISTINCT FROM 'allowed' THEN RAISE EXCEPTION 'cross device rate limit'; END IF;
 IF public.klasse_connect_request_limit(ip,repeat('3',64),'claim') IS DISTINCT FROM 'unauthorized' THEN RAISE EXCEPTION 'unknown credential'; END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF (SELECT count(*) FROM public.public_rate_limits WHERE scope='klasse_connect_device_work')<>2
 OR has_function_privilege('authenticated','public.klasse_connect_request_limit(text,text,text,text)','EXECUTE')
 THEN RAISE EXCEPTION 'unknown token row or privilege leak'; END IF;
END $$;
ROLLBACK;
