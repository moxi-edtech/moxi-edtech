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
-- Fault injection in a real source trigger, not a fabricated outbox row.
UPDATE klasse_connect_private.school_modem SET automation_enabled=true WHERE escola_id='10000000-0000-4000-8000-000000000001';
CREATE FUNCTION pg_temp.fail_capture_observation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.source_id='70000000-0000-4000-8000-000000000098' THEN RAISE EXCEPTION 'private fixture error' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER fixture_capture_observation BEFORE INSERT ON klasse_connect_private.sms_source_signals FOR EACH ROW EXECUTE FUNCTION pg_temp.fail_capture_observation();
INSERT INTO public.pagamentos(id,escola_id,aluno_id,valor_pago,status) VALUES('70000000-0000-4000-8000-000000000098','10000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000099',100,'settled');
DROP TRIGGER fixture_capture_observation ON klasse_connect_private.sms_source_signals;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.pagamentos WHERE id='70000000-0000-4000-8000-000000000098') THEN RAISE EXCEPTION 'business rolled back'; END IF;
 IF EXISTS(SELECT 1 FROM klasse_connect_private.sms_source_signals WHERE source_id='70000000-0000-4000-8000-000000000098') THEN RAISE EXCEPTION 'partial signal'; END IF;
 IF NOT EXISTS(SELECT 1 FROM klasse_connect_private.sms_prequeue_faults WHERE escola_id='10000000-0000-4000-8000-000000000001' AND operation='payment.confirmed' AND stage='capture' AND sqlstate='23514') THEN RAISE EXCEPTION 'prequeue blind spot'; END IF;
 IF has_table_privilege('authenticated','klasse_connect_private.sms_prequeue_faults','SELECT') OR has_function_privilege('authenticated','klasse_connect_private.record_sms_prequeue_fault(uuid,text,text,text)','EXECUTE') THEN RAISE EXCEPTION 'fault permissions'; END IF;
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
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(c->'incidents') x WHERE x->>'reason'='prequeue_fault' AND x->>'sqlstate'='23514') OR d::text LIKE '%23514%' OR c::text LIKE '%private fixture error%' THEN RAISE EXCEPTION 'capture diagnostic incorrect'; END IF;
 IF (c::text||d::text) ~ '(\+244|token_hash|destination|lease_id|"body")' THEN RAISE EXCEPTION 'diagnostics privacy'; END IF;
 IF public.klasse_sms_super_admin_diagnostics(gen_random_uuid()) IS NOT NULL THEN RAISE EXCEPTION 'unknown school returned'; END IF;
 BEGIN PERFORM public.klasse_sms_super_admin_diagnostics(NULL,NULL,100); RAISE EXCEPTION 'limit bypass'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
END $$;
RESET ROLE;

-- Real enqueue transitions must remain school-scoped and omit the physical payload.
SET ROLE service_role;
DO $$
DECLARE a uuid; b uuid; x jsonb; y jsonb;
BEGIN
 a:=public.klasse_sms_enqueue('10000000-0000-4000-8000-000000000001',gen_random_uuid(),'+244923000001','Private A',clock_timestamp()+interval '1 day');
 b:=public.klasse_sms_enqueue('10000000-0000-4000-8000-000000000002',gen_random_uuid(),'+244923000002','Private B',clock_timestamp()+interval '1 day');
 x:=public.klasse_sms_super_admin_diagnostics('10000000-0000-4000-8000-000000000001');
 y:=public.klasse_sms_super_admin_diagnostics('10000000-0000-4000-8000-000000000002');
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(x->'transitions') t WHERE t->>'job_id'=a::text AND t->>'state'='queued')
 OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(y->'transitions') t WHERE t->>'job_id'=b::text AND t->>'state'='queued')
 OR x::text LIKE '%'||b::text||'%' OR y::text LIKE '%'||a::text||'%'
 OR (x::text||y::text) ~ '(Private A|Private B|\+244|token_hash|destination|lease_id|"body")'
 THEN RAISE EXCEPTION 'transition projection or tenant leak'; END IF;
 IF jsonb_array_length(x->'transitions')>50 THEN RAISE EXCEPTION 'unbounded transition history'; END IF;
END $$;
RESET ROLE;
