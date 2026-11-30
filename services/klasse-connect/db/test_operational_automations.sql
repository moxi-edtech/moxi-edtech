\set ON_ERROR_STOP on
-- Synthetic source contracts. Full-schema replay is a separate release gate.
CREATE TABLE public.pagamentos(id uuid PRIMARY KEY,escola_id uuid NOT NULL,aluno_id uuid,mensalidade_id uuid,valor_pago numeric,status text NOT NULL,created_at timestamptz DEFAULT now(),settled_at timestamptz,updated_at timestamptz);
CREATE TABLE public.documentos_emitidos(id uuid PRIMARY KEY,escola_id uuid NOT NULL,aluno_id uuid NOT NULL,mensalidade_id uuid,tipo text NOT NULL,dados_snapshot jsonb NOT NULL DEFAULT '{}',created_at timestamptz DEFAULT now(),revoked_at timestamptz);
CREATE TABLE public.frequencias(id uuid NOT NULL,escola_id uuid NOT NULL,matricula_id uuid NOT NULL,data date NOT NULL,status text NOT NULL,PRIMARY KEY(id,data)) PARTITION BY RANGE(data);
CREATE TABLE public.frequencias_fixture PARTITION OF public.frequencias DEFAULT;
CREATE TABLE public.aluno_falta_justificacoes(escola_id uuid,matricula_id uuid,frequencia_id uuid,data_falta date,status text);
\ir operational_automations.sql
-- Four distinct guardians, no prior SMS on this date.
INSERT INTO public.alunos(id,escola_id,telefone_responsavel)
SELECT ('40000000-0000-4000-8000-00000000000'||i)::uuid,'10000000-0000-4000-8000-000000000001','92300000'||i
FROM generate_series(2,5) i;
INSERT INTO public.matriculas(id,escola_id,aluno_id,status,ativo,ano_letivo)
SELECT ('50000000-0000-4000-8000-00000000000'||i)::uuid,'10000000-0000-4000-8000-000000000001',('40000000-0000-4000-8000-00000000000'||i)::uuid,'ativo',true,2026
FROM generate_series(2,5) i;
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','20000000-0000-4000-8000-000000000001',false);
DO $$
DECLARE k text;
BEGIN
 FOREACH k IN ARRAY ARRAY['payment.confirmed','receipt.available','attendance.absence','attendance.limit'] LOOP
  PERFORM public.klasse_sms_automation_settings('10000000-0000-4000-8000-000000000001',k,true);
 END LOOP;
END $$;
RESET ROLE;
SET ROLE service_role;
DO $$
DECLARE i integer;
BEGIN
 FOR i IN 2..5 LOOP
  IF NOT public.klasse_sms_record_consent('10000000-0000-4000-8000-000000000001',('40000000-0000-4000-8000-00000000000'||i)::uuid,gen_random_uuid(),now()+interval '10 days',false) THEN RAISE EXCEPTION 'consent fixture'; END IF;
 END LOOP;
END $$;
RESET ROLE;
-- Capture only a canonical settlement, not a pending or repeated write.
INSERT INTO public.pagamentos(id,escola_id,aluno_id,valor_pago,status) VALUES
 ('70000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000002',100,'pending');
UPDATE public.pagamentos SET status='settled',settled_at=clock_timestamp() WHERE id='70000000-0000-4000-8000-000000000002';
UPDATE public.pagamentos SET status='settled' WHERE id='70000000-0000-4000-8000-000000000002';
-- Payment for receipt guardian is settled while payment preference disabled.
SET ROLE authenticated;
SELECT public.klasse_sms_automation_settings('10000000-0000-4000-8000-000000000001','payment.confirmed',false);
RESET ROLE;
INSERT INTO public.pagamentos(id,escola_id,aluno_id,valor_pago,status,settled_at) VALUES
 ('70000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000003',100,'settled',clock_timestamp());
INSERT INTO public.documentos_emitidos(id,escola_id,aluno_id,tipo,dados_snapshot) VALUES
 ('80000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000003','recibo','{"pagamento_id":"70000000-0000-4000-8000-000000000003"}');
SET ROLE authenticated;
SELECT public.klasse_sms_automation_settings('10000000-0000-4000-8000-000000000001','payment.confirmed',true);
RESET ROLE;
-- Backdated attendance is not captured, but contributes to the preventive count.
INSERT INTO public.frequencias VALUES
 ('90000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','50000000-0000-4000-8000-000000000005',(now() AT TIME ZONE 'Africa/Luanda')::date-2,'falta'),
 ('90000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001','50000000-0000-4000-8000-000000000005',(now() AT TIME ZONE 'Africa/Luanda')::date-1,'falta');
INSERT INTO public.frequencias VALUES
 ('90000000-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000001','50000000-0000-4000-8000-000000000004',(now() AT TIME ZONE 'Africa/Luanda')::date,'falta'),
 ('90000000-0000-4000-8000-000000000005','10000000-0000-4000-8000-000000000001','50000000-0000-4000-8000-000000000005',(now() AT TIME ZONE 'Africa/Luanda')::date,'falta');
-- Prefer threshold over ordinary absence when both were captured in a batch.
DO $$
DECLARE s uuid:='10000000-0000-4000-8000-000000000001';
BEGIN
 IF (SELECT count(*) FROM klasse_connect_private.sms_source_signals WHERE event_key='payment.confirmed')<>1 THEN RAISE EXCEPTION 'settlement capture/dedupe'; END IF;
 IF EXISTS(SELECT 1 FROM klasse_connect_private.sms_source_signals WHERE source_id='90000000-0000-4000-8000-000000000001') THEN RAISE EXCEPTION 'historical capture'; END IF;
 IF EXISTS(SELECT 1 FROM klasse_connect_private.operational_sms_source('10000000-0000-4000-8000-000000000002','payment.confirmed','70000000-0000-4000-8000-000000000002')) THEN RAISE EXCEPTION 'cross tenant adapter'; END IF;
 IF EXISTS(SELECT 1 FROM klasse_connect_private.operational_sms_source(s,'attendance.limit','50000000-0000-4000-8000-000000000004')) THEN RAISE EXCEPTION 'false threshold'; END IF;
 IF NOT EXISTS(SELECT 1 FROM klasse_connect_private.operational_sms_source(s,'attendance.limit','50000000-0000-4000-8000-000000000005')) THEN RAISE EXCEPTION 'true threshold missing'; END IF;
END $$;
SET ROLE service_role;
SELECT klasse_connect_private.drain_sms_signals('10000000-0000-4000-8000-000000000001');
SELECT klasse_connect_private.drain_sms_signals('10000000-0000-4000-8000-000000000001');
RESET ROLE;
DO $$
DECLARE s uuid:='10000000-0000-4000-8000-000000000001'; p uuid; r uuid; f uuid; l uuid;
BEGIN
 SELECT id INTO p FROM klasse_connect_private.sms_outbox WHERE automation_event='payment.confirmed';
 SELECT id INTO r FROM klasse_connect_private.sms_outbox WHERE automation_event='receipt.available';
 SELECT id INTO f FROM klasse_connect_private.sms_outbox WHERE automation_event='attendance.absence';
 SELECT id INTO l FROM klasse_connect_private.sms_outbox WHERE automation_event='attendance.limit';
 IF p IS NULL OR r IS NULL OR f IS NULL OR l IS NULL THEN RAISE EXCEPTION 'four adapters not queued'; END IF;
 IF (SELECT count(*) FROM klasse_connect_private.sms_outbox WHERE automation_event IN ('payment.confirmed','receipt.available','attendance.absence','attendance.limit'))<>4 THEN RAISE EXCEPTION 'duplicate queue'; END IF;
 IF NOT EXISTS(SELECT 1 FROM klasse_connect_private.sms_source_signals WHERE escola_id=s AND event_key='attendance.absence' AND source_id='90000000-0000-4000-8000-000000000005' AND outcome='suppressed') THEN RAISE EXCEPTION 'threshold did not suppress matching absence'; END IF;
 IF NOT EXISTS(SELECT 1 FROM klasse_connect_private.sms_outbox WHERE escola_id=s AND automation_event='attendance.absence' AND automation_source='90000000-0000-4000-8000-000000000004') THEN RAISE EXCEPTION 'unrelated absence suppressed'; END IF;
 IF NOT klasse_connect_private.automation_still_valid(s,p) OR NOT klasse_connect_private.automation_still_valid(s,r) OR NOT klasse_connect_private.automation_still_valid(s,f) OR NOT klasse_connect_private.automation_still_valid(s,l) THEN RAISE EXCEPTION 'valid source rejected'; END IF;
 UPDATE public.pagamentos SET status='voided' WHERE id='70000000-0000-4000-8000-000000000002';
 UPDATE public.documentos_emitidos SET revoked_at=now() WHERE id='80000000-0000-4000-8000-000000000003';
 UPDATE public.frequencias SET status='presente' WHERE id='90000000-0000-4000-8000-000000000004';
 INSERT INTO public.aluno_falta_justificacoes VALUES(s,'50000000-0000-4000-8000-000000000005','90000000-0000-4000-8000-000000000001',(now() AT TIME ZONE 'Africa/Luanda')::date-2,'approved');
 IF klasse_connect_private.automation_still_valid(s,p) OR klasse_connect_private.automation_still_valid(s,r) OR klasse_connect_private.automation_still_valid(s,f) OR klasse_connect_private.automation_still_valid(s,l) THEN RAISE EXCEPTION 'stale source allowed'; END IF;
 IF has_function_privilege('authenticated','klasse_connect_private.capture_sms_signal(uuid,text,uuid)','EXECUTE') OR has_function_privilege('authenticated','klasse_connect_private.drain_sms_signals(uuid)','EXECUTE') THEN RAISE EXCEPTION 'source bypass'; END IF;
END $$;

-- Enrollment: capture only official activation; validate current source before start.
INSERT INTO public.alunos(id,escola_id,telefone_responsavel)
VALUES('40000000-0000-4000-8000-000000000006','10000000-0000-4000-8000-000000000001','923000006');
SET ROLE authenticated;
SELECT public.klasse_sms_automation_settings('10000000-0000-4000-8000-000000000001','enrollment.confirmed',true);
RESET ROLE;
SET ROLE service_role;
SELECT public.klasse_sms_record_consent('10000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000006',gen_random_uuid(),now()+interval '10 days',false);
RESET ROLE;
INSERT INTO public.matriculas(id,escola_id,aluno_id,status,ativo,ano_letivo)
VALUES('50000000-0000-4000-8000-000000000006','10000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000006','pendente',false,2026);
DO $$
BEGIN
 IF EXISTS(SELECT 1 FROM klasse_connect_private.sms_source_signals WHERE event_key='enrollment.confirmed') THEN RAISE EXCEPTION 'reservation captured'; END IF;
END $$;
UPDATE public.matriculas SET status='ativo' WHERE id='50000000-0000-4000-8000-000000000006';
DO $$
BEGIN
 IF EXISTS(SELECT 1 FROM klasse_connect_private.sms_source_signals WHERE event_key='enrollment.confirmed') THEN RAISE EXCEPTION 'inactive enrollment captured'; END IF;
END $$;
UPDATE public.matriculas SET ativo=true WHERE id='50000000-0000-4000-8000-000000000006';
UPDATE public.matriculas SET status='ativo',ativo=true WHERE id='50000000-0000-4000-8000-000000000006';
DO $$
DECLARE s uuid:='10000000-0000-4000-8000-000000000001'; m uuid:='50000000-0000-4000-8000-000000000006';
BEGIN
 IF (SELECT count(*) FROM klasse_connect_private.sms_source_signals WHERE event_key='enrollment.confirmed')<>1 THEN RAISE EXCEPTION 'enrollment capture/dedupe'; END IF;
 IF NOT EXISTS(SELECT 1 FROM klasse_connect_private.automation_source(s,'enrollment.confirmed',m)) THEN RAISE EXCEPTION 'valid enrollment missing'; END IF;
 IF EXISTS(SELECT 1 FROM klasse_connect_private.automation_source('10000000-0000-4000-8000-000000000002','enrollment.confirmed',m)) THEN RAISE EXCEPTION 'cross tenant enrollment'; END IF;
 IF has_function_privilege('authenticated','klasse_connect_private.capture_enrollment_sms()','EXECUTE') THEN RAISE EXCEPTION 'enrollment bypass'; END IF;
END $$;
SET ROLE service_role;
SELECT klasse_connect_private.drain_sms_signals('10000000-0000-4000-8000-000000000001');
SELECT klasse_connect_private.drain_sms_signals('10000000-0000-4000-8000-000000000001');
RESET ROLE;
DO $$
DECLARE s uuid:='10000000-0000-4000-8000-000000000001'; q uuid;
BEGIN
 SELECT id INTO q FROM klasse_connect_private.sms_outbox WHERE automation_event='enrollment.confirmed';
 IF q IS NULL OR (SELECT count(*) FROM klasse_connect_private.sms_outbox WHERE automation_event='enrollment.confirmed')<>1 OR NOT klasse_connect_private.automation_still_valid(s,q) THEN RAISE EXCEPTION 'enrollment queue invalid'; END IF;
 UPDATE public.matriculas SET status='cancelada',ativo=false WHERE id='50000000-0000-4000-8000-000000000006';
 IF klasse_connect_private.automation_still_valid(s,q) THEN RAISE EXCEPTION 'cancelled enrollment allowed'; END IF;
END $$;

\ir test_candidate_consent.sql

\ir test_admission_automations.sql

\ir test_secretary_automations.sql

\ir test_scholarship_automations.sql

\ir test_renewal_automations.sql

\ir test_audience_automations.sql

\ir test_teacher_automations.sql

\ir test_signal_retry.sql

\ir test_observability.sql

\ir test_manual_communications.sql
