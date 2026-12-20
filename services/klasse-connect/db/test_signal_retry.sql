\set ON_ERROR_STOP on
-- Disposable test: fail one enqueue transaction before physical START.
SET ROLE authenticated;
SELECT public.klasse_sms_automation_settings('10000000-0000-4000-8000-000000000001','payment.confirmed',true);
RESET ROLE;
INSERT INTO public.alunos(id,escola_id,telefone_responsavel) VALUES('40000000-0000-4000-8000-000000000099','10000000-0000-4000-8000-000000000001','929000001');
CREATE FUNCTION pg_temp.fail_sms_enqueue() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.destination='+244929000001' AND current_setting('test.connect_retry',true)='on' THEN
  RAISE EXCEPTION 'synthetic enqueue fault' USING ERRCODE='40001';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER fixture_retry BEFORE INSERT ON klasse_connect_private.sms_outbox FOR EACH ROW EXECUTE FUNCTION pg_temp.fail_sms_enqueue();
INSERT INTO public.pagamentos(id,escola_id,aluno_id,valor_pago,status) VALUES('70000000-0000-4000-8000-000000000099','10000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000099',100,'settled');
SELECT set_config('test.connect_retry','on',false);
SET ROLE service_role;
SELECT klasse_connect_private.drain_sms_signals('10000000-0000-4000-8000-000000000001');
RESET ROLE;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM klasse_connect_private.sms_source_signals WHERE source_id='70000000-0000-4000-8000-000000000099' AND attempts=1 AND last_sqlstate='40001' AND next_attempt_at>clock_timestamp() AND processed_at IS NULL)
 THEN RAISE EXCEPTION 'signal retry missing'; END IF;
 IF EXISTS(SELECT 1 FROM klasse_connect_private.sms_outbox WHERE automation_source='70000000-0000-4000-8000-000000000099') THEN RAISE EXCEPTION 'partial enqueue'; END IF;
END $$;
SELECT set_config('test.connect_retry','off',false);
UPDATE klasse_connect_private.sms_source_signals SET next_attempt_at=clock_timestamp()-interval '1 second' WHERE source_id='70000000-0000-4000-8000-000000000099';
SET ROLE service_role;
SELECT klasse_connect_private.drain_sms_signals('10000000-0000-4000-8000-000000000001');
SELECT klasse_connect_private.drain_sms_signals('10000000-0000-4000-8000-000000000001');
RESET ROLE;
DO $$ BEGIN
 IF (SELECT count(*) FROM klasse_connect_private.sms_outbox WHERE automation_source='70000000-0000-4000-8000-000000000099')<>1 THEN RAISE EXCEPTION 'retry duplication or loss'; END IF;
 IF NOT EXISTS(SELECT 1 FROM klasse_connect_private.sms_source_signals WHERE source_id='70000000-0000-4000-8000-000000000099' AND attempts=1 AND last_sqlstate IS NULL AND outcome='queued' AND processed_at IS NOT NULL) THEN RAISE EXCEPTION 'retry terminal state'; END IF;
END $$;
DROP TRIGGER fixture_retry ON klasse_connect_private.sms_outbox;
