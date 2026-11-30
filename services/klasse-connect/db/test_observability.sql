\set ON_ERROR_STOP on
ALTER TABLE public.escolas ADD COLUMN nome text;
UPDATE public.escolas SET nome=CASE WHEN id='10000000-0000-4000-8000-000000000001' THEN 'Escola A' ELSE 'Escola B' END;
\ir observability.sql
INSERT INTO klasse_connect_private.school_modem(escola_id,fingerprint) VALUES('10000000-0000-4000-8000-000000000002',repeat('9',64)) ON CONFLICT(escola_id) DO NOTHING;
INSERT INTO klasse_connect_private.sms_source_signals(escola_id,event_key,source_id,captured_at,processed_at,attempts,outcome,last_sqlstate)
VALUES ('10000000-0000-4000-8000-000000000001','payment.confirmed',gen_random_uuid(),now(),now(),5,'failed','40001'),
('10000000-0000-4000-8000-000000000002','receipt.available',gen_random_uuid(),now(),now(),5,'failed','57014');
DO $$ BEGIN
 IF has_function_privilege('authenticated','public.klasse_sms_super_admin_diagnostics(uuid,uuid,integer)','EXECUTE') OR has_function_privilege('anon','public.klasse_sms_super_admin_diagnostics(uuid,uuid,integer)','EXECUTE') THEN RAISE EXCEPTION 'diagnostics exposed'; END IF;
END $$;
SET ROLE service_role;
DO $$
DECLARE a jsonb;b jsonb;c jsonb;d jsonb;
BEGIN
 a:=public.klasse_sms_super_admin_diagnostics(NULL,NULL,1);
 IF jsonb_array_length(a->'schools')<>1 OR a->>'next_cursor' IS NULL THEN RAISE EXCEPTION 'pagination missing'; END IF;
 b:=public.klasse_sms_super_admin_diagnostics(NULL,(a->>'next_cursor')::uuid,1);
 IF jsonb_array_length(b->'schools')<>1 OR b->>'next_cursor' IS NOT NULL THEN RAISE EXCEPTION 'pagination end'; END IF;
 c:=public.klasse_sms_super_admin_diagnostics('10000000-0000-4000-8000-000000000001');
 d:=public.klasse_sms_super_admin_diagnostics('10000000-0000-4000-8000-000000000002');
 IF c->'school'->>'school_name'<>'Escola A' OR d->'school'->>'school_name'<>'Escola B' THEN RAISE EXCEPTION 'school name missing'; END IF;
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(c->'incidents') x WHERE x->>'operation'='payment.confirmed' AND x->>'sqlstate'='40001' AND x->>'stage'='enqueue') OR c::text LIKE '%57014%' OR d::text LIKE '%40001%' THEN RAISE EXCEPTION 'fault tenant attribution'; END IF;
 IF (c::text||d::text) ~ '(\+244|token_hash|destination|lease_id|"body")' THEN RAISE EXCEPTION 'diagnostics privacy'; END IF;
 IF public.klasse_sms_super_admin_diagnostics(gen_random_uuid()) IS NOT NULL THEN RAISE EXCEPTION 'unknown school returned'; END IF;
 BEGIN PERFORM public.klasse_sms_super_admin_diagnostics(NULL,NULL,100); RAISE EXCEPTION 'limit bypass'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
END $$;
RESET ROLE;
