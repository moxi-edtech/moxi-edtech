\set ON_ERROR_STOP on
ALTER TABLE public.matriculas ADD COLUMN bolsa_integral boolean NOT NULL DEFAULT false,
 ADD COLUMN bolsa_integral_inicio date,
 ADD COLUMN bolsa_parcial_percentagem numeric NOT NULL DEFAULT 0,
 ADD COLUMN bolsa_parcial_periodos jsonb NOT NULL DEFAULT '[]';
\ir scholarship_automations.sql
-- Isolate this source contract: enrollment is already tested above, and a
-- previous enrollment notice consumes the same recipient/day budget.
SET ROLE authenticated;
SELECT public.klasse_sms_automation_settings('10000000-0000-4000-8000-000000000001','enrollment.confirmed',false);
RESET ROLE;
INSERT INTO public.alunos(id,escola_id,telefone_responsavel) VALUES
 ('40000000-0000-4000-8000-000000000010','10000000-0000-4000-8000-000000000001','926000010'),
 ('40000000-0000-4000-8000-000000000011','10000000-0000-4000-8000-000000000001','926000011');
INSERT INTO public.matriculas(id,escola_id,aluno_id,status,ativo,ano_letivo) VALUES
 ('50000000-0000-4000-8000-000000000010','10000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000010','ativo',true,2026),
 ('50000000-0000-4000-8000-000000000011','10000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000011','ativo',true,2026);
SET ROLE authenticated;
SELECT public.klasse_sms_automation_settings('10000000-0000-4000-8000-000000000001','scholarship.changed',true);
RESET ROLE;
-- No individual opt-in required by school policy.
UPDATE public.matriculas SET bolsa_integral=true,bolsa_integral_inicio=current_date WHERE id='50000000-0000-4000-8000-000000000010';
UPDATE public.matriculas SET bolsa_parcial_percentagem=50,bolsa_parcial_periodos='[{"inicio":"2026-01-01","percentagem":50}]' WHERE id='50000000-0000-4000-8000-000000000011';
UPDATE public.matriculas SET bolsa_parcial_percentagem=50.00 WHERE id='50000000-0000-4000-8000-000000000011';
SET ROLE service_role;
SELECT klasse_connect_private.drain_sms_signals('10000000-0000-4000-8000-000000000001');
SELECT klasse_connect_private.drain_sms_signals('10000000-0000-4000-8000-000000000001');
RESET ROLE;
DO $$
DECLARE s uuid:='10000000-0000-4000-8000-000000000001'; a uuid; b uuid;
BEGIN
 SELECT id INTO a FROM klasse_connect_private.sms_outbox WHERE automation_event='scholarship.changed' AND origin_aluno='40000000-0000-4000-8000-000000000010';
 SELECT id INTO b FROM klasse_connect_private.sms_outbox WHERE automation_event='scholarship.changed' AND origin_aluno='40000000-0000-4000-8000-000000000011';
 IF a IS NULL OR b IS NULL THEN RAISE EXCEPTION 'scholarship queue missing (integral %, partial %)',a IS NOT NULL,b IS NOT NULL; END IF;
 IF NOT EXISTS(SELECT 1 FROM klasse_connect_private.scholarship_sms_source(s,(SELECT automation_source FROM klasse_connect_private.sms_outbox WHERE id=a))) THEN RAISE EXCEPTION 'scholarship integral source invalid'; END IF;
 IF NOT EXISTS(SELECT 1 FROM klasse_connect_private.scholarship_sms_source(s,(SELECT automation_source FROM klasse_connect_private.sms_outbox WHERE id=b))) THEN RAISE EXCEPTION 'scholarship partial source invalid'; END IF;
 IF klasse_connect_private.automation_still_valid(s,a) IS DISTINCT FROM true THEN RAISE EXCEPTION 'scholarship integral START invalid'; END IF;
 IF klasse_connect_private.automation_still_valid(s,b) IS DISTINCT FROM true THEN RAISE EXCEPTION 'scholarship partial START invalid'; END IF;
 IF (SELECT count(*) FROM klasse_connect_private.sms_outbox WHERE automation_event='scholarship.changed')<>2 THEN RAISE EXCEPTION 'duplicate scholarship'; END IF;
 IF klasse_connect_private.automation_still_valid('10000000-0000-4000-8000-000000000002',a) THEN RAISE EXCEPTION 'cross tenant scholarship'; END IF;
 UPDATE public.matriculas SET bolsa_integral=false,bolsa_integral_inicio=NULL WHERE id='50000000-0000-4000-8000-000000000010';
 UPDATE public.matriculas SET bolsa_parcial_percentagem=25,bolsa_parcial_periodos='[{"inicio":"2026-01-01","percentagem":25}]' WHERE id='50000000-0000-4000-8000-000000000011';
 IF klasse_connect_private.automation_still_valid(s,a) OR klasse_connect_private.automation_still_valid(s,b) THEN RAISE EXCEPTION 'stale scholarship'; END IF;
END $$;

-- Simulate next-day quota in fixture only; new business transitions are independently deduplicated.
UPDATE klasse_connect_private.sms_outbox SET origin_day=origin_day-1 WHERE automation_event='scholarship.changed';
SET ROLE service_role;
SELECT klasse_connect_private.drain_sms_signals('10000000-0000-4000-8000-000000000001');
RESET ROLE;
DO $$ BEGIN
 IF (SELECT count(*) FROM klasse_connect_private.sms_outbox WHERE automation_event='scholarship.changed')<>4 THEN RAISE EXCEPTION 'scholarship recurrence missing'; END IF;
 IF (SELECT count(*) FROM klasse_connect_private.sms_outbox o WHERE o.automation_event='scholarship.changed' AND klasse_connect_private.automation_still_valid(o.escola_id,o.id))<>2 THEN RAISE EXCEPTION 'obsolete scholarship revived'; END IF;
END $$;
