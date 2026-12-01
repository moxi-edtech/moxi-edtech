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

-- The original failed capture must be recoverable exactly once, preserving time.
DO $$
DECLARE s uuid:='10000000-0000-4000-8000-000000000001'; src uuid:='70000000-0000-4000-8000-000000000098'; captured timestamptz;
BEGIN
 SELECT captured_at INTO captured FROM klasse_connect_private.sms_capture_recovery WHERE escola_id=s AND event_key='payment.confirmed' AND source_id=src;
 IF captured IS NULL THEN RAISE EXCEPTION 'capture recovery missing'; END IF;
 PERFORM klasse_connect_private.recover_sms_captures(s);
 PERFORM klasse_connect_private.recover_sms_captures(s);
 IF (SELECT count(*) FROM klasse_connect_private.sms_source_signals WHERE escola_id=s AND source_id=src AND captured_at=captured)<>1
 OR EXISTS(SELECT 1 FROM klasse_connect_private.sms_capture_recovery WHERE escola_id=s AND source_id=src)
 THEN RAISE EXCEPTION 'capture recovery timestamp or dedupe'; END IF;
 IF has_table_privilege('authenticated','klasse_connect_private.sms_capture_recovery','SELECT') OR has_function_privilege('authenticated','klasse_connect_private.recover_sms_captures(uuid)','EXECUTE') THEN RAISE EXCEPTION 'recovery exposed'; END IF;
 IF klasse_connect_private.sms_signal_priority('attendance.limit')>=klasse_connect_private.sms_signal_priority('payment.confirmed')
 OR klasse_connect_private.sms_signal_priority('payment.confirmed')>=klasse_connect_private.sms_signal_priority('receipt.available')
 THEN RAISE EXCEPTION 'priority order'; END IF;
END $$;
-- Maintenance only deletes stale technical records, not job or source identity.
BEGIN;
INSERT INTO klasse_connect_private.sms_prequeue_faults(escola_id,operation,stage,sqlstate,occurred_at)
 VALUES('10000000-0000-4000-8000-000000000001','payment.confirmed','capture','23514',clock_timestamp()-interval '91 days');
INSERT INTO klasse_connect_private.sms_transitions(escola_id,job_id,state,occurred_at)
 VALUES('10000000-0000-4000-8000-000000000001',gen_random_uuid(),'accepted',clock_timestamp()-interval '91 days');
UPDATE klasse_connect_private.sms_transitions t SET occurred_at=clock_timestamp()-interval '91 days'
 WHERE EXISTS(SELECT 1 FROM klasse_connect_private.sms_outbox o WHERE o.id=t.job_id AND o.state='queued');
INSERT INTO public.public_rate_limits(scope,key,window_start,count,updated_at)
 VALUES('klasse_connect_ip_work','fixture-old',now()-interval '8 days',1,now()-interval '8 days'),('unrelated','fixture-old',now()-interval '8 days',1,now()-interval '8 days');
SET LOCAL ROLE service_role;
DO $$ DECLARE r jsonb:=public.klasse_connect_cleanup_telemetry();
BEGIN
 IF (r->>'faults')::int<1 OR (r->>'transitions')::int<1 OR (r->>'rate_limits')::int<>1 THEN RAISE EXCEPTION 'retention no-op'; END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.public_rate_limits WHERE scope='unrelated' AND key='fixture-old')
 OR EXISTS(SELECT 1 FROM public.public_rate_limits WHERE scope='klasse_connect_ip_work' AND key='fixture-old')
 OR NOT EXISTS(SELECT 1 FROM klasse_connect_private.sms_transitions t JOIN klasse_connect_private.sms_outbox o ON o.id=t.job_id WHERE o.state='queued' AND t.occurred_at<now()-interval '90 days')
 OR has_function_privilege('authenticated','public.klasse_connect_cleanup_telemetry()','EXECUTE')
 THEN RAISE EXCEPTION 'unsafe retention'; END IF;
END $$;
ROLLBACK;

-- Verify every already-bound automation inherits the shared policy, regardless
-- of producer, and ordinary/manual work cannot assign itself an urgent rank.
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM klasse_connect_private.sms_outbox o WHERE o.dispatch_priority IS DISTINCT FROM
 CASE WHEN o.origin_kind='automation' THEN klasse_connect_private.sms_signal_priority(o.automation_event) ELSE 5 END)
 THEN RAISE EXCEPTION 'dispatch priority drift'; END IF;
END $$;
BEGIN;
UPDATE klasse_connect_private.sms_outbox SET dispatch_priority=0 WHERE origin_kind IS NULL;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM klasse_connect_private.sms_outbox WHERE origin_kind IS NULL AND dispatch_priority<>5) THEN RAISE EXCEPTION 'manual priority override'; END IF;
END $$;
ROLLBACK;

-- Priority is dispatch order only, never a withheld quota.
BEGIN;
UPDATE klasse_connect_private.sms_outbox SET origin_day=origin_day-1 WHERE origin_kind='automation';
UPDATE klasse_connect_private.school_modem SET automation_daily_limit=5,automation_enabled=true WHERE escola_id='10000000-0000-4000-8000-000000000001';
SET LOCAL ROLE service_role;
DO $$ BEGIN
 BEGIN PERFORM public.klasse_sms_set_priority_reserve('10000000-0000-4000-8000-000000000001',40); RAISE EXCEPTION 'obsolete reserve accepted'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
END $$;
RESET ROLE;
DO $$
DECLARE s uuid:='10000000-0000-4000-8000-000000000001'; d date:=(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date;
BEGIN
 IF klasse_connect_private.sms_event_budget(s,d,'announcement.published')<>5 OR klasse_connect_private.sms_event_budget(s,d,'attendance.limit')<>5
 OR klasse_connect_private.sms_daily_budget(s,d)<>5 THEN RAISE EXCEPTION 'priority budget wrong'; END IF;
 IF has_function_privilege('authenticated','public.klasse_sms_set_priority_reserve(uuid,integer)','EXECUTE') THEN RAISE EXCEPTION 'reserve privilege leak'; END IF;
END $$;
ROLLBACK;

-- Automatic maintenance has a platform-only pause and atomic last-run result.
BEGIN;
SET LOCAL ROLE service_role;
DO $$ DECLARE r jsonb;
BEGIN
 IF NOT public.klasse_connect_set_retention(false) THEN RAISE EXCEPTION 'retention pause failed'; END IF;
 r:=public.klasse_connect_cleanup_telemetry();
 IF r->>'skipped' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'paused maintenance ran'; END IF;
 IF NOT public.klasse_connect_set_retention(true) THEN RAISE EXCEPTION 'retention resume failed'; END IF;
 r:=public.klasse_connect_cleanup_telemetry();
 IF NOT r ? 'transitions' THEN RAISE EXCEPTION 'retention resume no-op'; END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM klasse_connect_private.sms_retention_control WHERE singleton AND enabled AND last_run_at IS NOT NULL AND last_result ? 'rate_limits')
 OR has_function_privilege('authenticated','public.klasse_connect_set_retention(boolean)','EXECUTE')
 OR has_table_privilege('authenticated','klasse_connect_private.sms_retention_control','SELECT')
 THEN RAISE EXCEPTION 'retention state or ACL'; END IF;
END $$;
ROLLBACK;
