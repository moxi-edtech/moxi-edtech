\set ON_ERROR_STOP on
\ir central.sql
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','20000000-0000-4000-8000-000000000001',false);
DO $$
BEGIN
 BEGIN
  PERFORM public.klasse_connect_central('10000000-0000-4000-8000-000000000002','list');
  RAISE EXCEPTION 'tenant leak';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  PERFORM public.klasse_connect_central('10000000-0000-4000-8000-000000000001','test',gen_random_uuid(),'+244923000001',true);
  RAISE EXCEPTION 'test not disabled';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
UPDATE klasse_connect_private.school_modem SET pilot_test_enabled=true WHERE escola_id='10000000-0000-4000-8000-000000000001';
SET ROLE authenticated;
DO $$
DECLARE k uuid:=gen_random_uuid(); a jsonb; b jsonb; j jsonb;
BEGIN
 a:=public.klasse_connect_central('10000000-0000-4000-8000-000000000001','test',k,'+244923000001',true);
 b:=public.klasse_connect_central('10000000-0000-4000-8000-000000000001','test',k,'+244923000001',true);
 IF a IS DISTINCT FROM b THEN RAISE EXCEPTION 'test replay'; END IF;
 BEGIN
  PERFORM public.klasse_connect_central('10000000-0000-4000-8000-000000000001','test',gen_random_uuid(),'+244923000001',true);
  RAISE EXCEPTION 'rate limit bypass';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 j:=public.klasse_connect_central('10000000-0000-4000-8000-000000000001','list');
 IF j::text LIKE '%+244923000001%' OR j::text LIKE '%KLASSE: teste%' OR j::text LIKE '%token_hash%' THEN RAISE EXCEPTION 'PII leak'; END IF;
END $$;
RESET ROLE;

DO $$ BEGIN
 IF has_function_privilege('authenticated','public.klasse_sms_super_admin_summary()','EXECUTE') OR has_function_privilege('anon','public.klasse_sms_super_admin_summary()','EXECUTE') THEN RAISE EXCEPTION 'global diagnostics exposed'; END IF;
END $$;
SET ROLE service_role;
DO $$
DECLARE j jsonb:=public.klasse_sms_super_admin_summary();
BEGIN
 IF (j->>'schools_bound')::integer<1 OR NOT (j ? 'messages_24h') OR NOT (j ? 'failures_24h') OR j::text LIKE '%+244%' OR j::text LIKE '%token_hash%' THEN RAISE EXCEPTION 'invalid global metrics'; END IF;
END $$;
RESET ROLE;
