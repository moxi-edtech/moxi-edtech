\set ON_ERROR_STOP on
-- Same disposable PostgreSQL fixture, using verified production column names.
ALTER TABLE public.turmas ADD COLUMN session_id uuid, ADD COLUMN ano_letivo_id uuid, ADD COLUMN status_validacao text;
CREATE TABLE public.periodos_letivos(id uuid PRIMARY KEY,escola_id uuid,ano_letivo_id uuid,tipo text,numero smallint,data_inicio date,data_fim date,offering_id uuid);
CREATE TABLE public.school_education_offerings(id uuid PRIMARY KEY,escola_id uuid,course_id uuid,status text,calendar_profile_id uuid);
CREATE TABLE public.calendario_templates(id uuid PRIMARY KEY,ano_base integer,is_oficial boolean,estado text);
CREATE TABLE public.turma_disciplinas(id uuid PRIMARY KEY,escola_id uuid,turma_id uuid);
CREATE TABLE public.calendario_avaliacoes(id uuid PRIMARY KEY,escola_id uuid,ano_letivo_id uuid,periodo_letivo_id uuid,turma_id uuid,turma_disciplina_id uuid,data date,inicio time,fim time,tipo text,estado text,published_at timestamptz);
CREATE TABLE public.pautas_oficiais(id uuid PRIMARY KEY,escola_id uuid,turma_id uuid,periodo_letivo_id uuid,tipo text,status text,pdf_path text,hash text,generated_at timestamptz);
CREATE TABLE public.reapreciacao_pedidos(id uuid PRIMARY KEY,escola_id uuid,ano_letivo_id uuid,turma_id uuid,matricula_id uuid,aluno_id uuid,turma_disciplina_id uuid,estado text,decidido_em timestamptz,decidido_por uuid,resultado_publicado_em timestamptz);
CREATE TABLE public.horario_versoes(id uuid PRIMARY KEY,escola_id uuid,turma_id uuid,status text,publicado_em timestamptz);
CREATE TABLE public.quadro_horarios(id uuid PRIMARY KEY,escola_id uuid,turma_id uuid,versao_id uuid);
CREATE TABLE public.calendario_eventos(id uuid PRIMARY KEY,escola_id uuid,ano_letivo_id uuid,offering_id uuid,tipo text,source_template_id uuid,data_inicio date,data_fim date);
CREATE TABLE public.notices(id uuid PRIMARY KEY,escola_id uuid,publico_alvo text,criado_em timestamptz);
CREATE SCHEMA IF NOT EXISTS internal;
CREATE FUNCTION internal.klasse_grade_publication(uuid,uuid,integer) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS(SELECT 1 FROM public.matriculas m JOIN public.pautas_oficiais p ON p.escola_id=m.escola_id AND p.turma_id=m.turma_id JOIN public.periodos_letivos pl ON pl.escola_id=p.escola_id AND pl.id=p.periodo_letivo_id AND pl.ano_letivo_id=m.session_id
 WHERE m.escola_id=$1 AND m.id=$2 AND p.status='SUCCESS' AND nullif(btrim(p.pdf_path),'') IS NOT NULL AND (($3=0 AND p.tipo='anual') OR ($3 BETWEEN 1 AND 3 AND p.tipo='trimestral' AND pl.numero=$3)));
$$;
\ir audience_automations.sql
-- Candidates disabled until real-schema parity; fixture enables only its own DB.
UPDATE klasse_connect_private.sms_event_catalog SET implemented=true WHERE key IN ('exam.scheduled','results.published','review.decision','schedule.changed','calendar.changed','announcement.published');
SET ROLE authenticated;
DO $$
DECLARE k text;
BEGIN
 FOREACH k IN ARRAY ARRAY['exam.scheduled','results.published','review.decision','schedule.changed','calendar.changed','announcement.published'] LOOP
 PERFORM public.klasse_sms_automation_settings('10000000-0000-4000-8000-000000000001',k,true);
 END LOOP;
END $$;
RESET ROLE;
UPDATE public.turmas SET session_id='c0000000-0000-4000-8000-000000000001',ano_letivo_id='c0000000-0000-4000-8000-000000000001',status_validacao='ativo' WHERE id='c0000000-0000-4000-8000-000000000006';
INSERT INTO public.periodos_letivos VALUES ('d0000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','c0000000-0000-4000-8000-000000000001','TRIMESTRE',1,current_date-30,current_date+30,NULL);
INSERT INTO public.turma_disciplinas VALUES ('d0000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001','c0000000-0000-4000-8000-000000000006');
INSERT INTO public.calendario_templates VALUES ('d0000000-0000-4000-8000-000000000003',2026,true,'PUBLICADO');
INSERT INTO public.school_education_offerings VALUES ('d0000000-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000001','c0000000-0000-4000-8000-000000000005','active','d0000000-0000-4000-8000-000000000003');
-- Two students in the exact class and one student without its academic scope.
INSERT INTO public.alunos(id,escola_id,telefone_responsavel)
SELECT ('40000000-0000-4000-8000-0000000000'||i)::uuid,'10000000-0000-4000-8000-000000000001','9270000'||i FROM generate_series(13,15) i;
INSERT INTO public.matriculas(id,escola_id,aluno_id,status,ativo,ano_letivo,turma_id,session_id)
SELECT ('50000000-0000-4000-8000-0000000000'||i)::uuid,'10000000-0000-4000-8000-000000000001',('40000000-0000-4000-8000-0000000000'||i)::uuid,'ativo',true,2026,
 CASE WHEN i=15 THEN NULL ELSE 'c0000000-0000-4000-8000-000000000006'::uuid END,'c0000000-0000-4000-8000-000000000001'
 FROM generate_series(13,15) i;
-- Remove unrelated fixture-only signals created by enrollment trigger; preserve actual test assertions below.
UPDATE klasse_connect_private.sms_source_signals SET processed_at=clock_timestamp() WHERE processed_at IS NULL;
INSERT INTO public.calendario_avaliacoes VALUES ('d0000000-0000-4000-8000-000000000005','10000000-0000-4000-8000-000000000001','c0000000-0000-4000-8000-000000000001','d0000000-0000-4000-8000-000000000001','c0000000-0000-4000-8000-000000000006','d0000000-0000-4000-8000-000000000002',current_date+1,'10:00','11:00','Teste','rascunho',NULL);
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM klasse_connect_private.sms_audience_batches WHERE event_key='exam.scheduled') THEN RAISE EXCEPTION 'draft exam broadcast'; END IF;
END $$;
UPDATE public.calendario_avaliacoes SET estado='publicado',published_at=clock_timestamp() WHERE id='d0000000-0000-4000-8000-000000000005';
SET ROLE service_role;
SELECT klasse_connect_private.discover_sms_audiences('10000000-0000-4000-8000-000000000001');
SELECT klasse_connect_private.discover_sms_audiences('10000000-0000-4000-8000-000000000001');
RESET ROLE;
DO $$
DECLARE s uuid:='10000000-0000-4000-8000-000000000001'; j uuid;
BEGIN
 IF (SELECT count(*) FROM klasse_connect_private.sms_outbox WHERE automation_event='exam.scheduled')<>2 THEN RAISE EXCEPTION 'exam audience or deduplication'; END IF;
 SELECT id INTO j FROM klasse_connect_private.sms_outbox WHERE automation_event='exam.scheduled' LIMIT 1;
 IF NOT klasse_connect_private.automation_still_valid(s,j) THEN RAISE EXCEPTION 'published exam START invalid'; END IF;
 PERFORM pg_temp.assert_candidate_start('exam.scheduled');
 IF klasse_connect_private.automation_still_valid('10000000-0000-4000-8000-000000000002',j) THEN RAISE EXCEPTION 'exam tenant leak'; END IF;
 UPDATE public.calendario_avaliacoes SET estado='cancelado' WHERE id='d0000000-0000-4000-8000-000000000005';
 IF klasse_connect_private.automation_still_valid(s,j) THEN RAISE EXCEPTION 'canceled exam START accepted'; END IF;
END $$;
-- Separate simulated day-budget for the remaining source contracts; no real sends.
UPDATE klasse_connect_private.sms_outbox SET origin_day=origin_day-1 WHERE origin_kind='automation';
INSERT INTO public.pautas_oficiais VALUES ('d0000000-0000-4000-8000-000000000006','10000000-0000-4000-8000-000000000001','c0000000-0000-4000-8000-000000000006','d0000000-0000-4000-8000-000000000001','trimestral','SUCCESS','fixture.pdf','hash',clock_timestamp());
SET ROLE service_role;
SELECT klasse_connect_private.discover_sms_audiences('10000000-0000-4000-8000-000000000001');
RESET ROLE;
DO $$ BEGIN
 IF (SELECT count(*) FROM klasse_connect_private.sms_outbox WHERE automation_event='results.published')<>2 THEN RAISE EXCEPTION 'result audience'; END IF;
 PERFORM pg_temp.assert_candidate_start('results.published');
END $$;
UPDATE klasse_connect_private.sms_outbox SET origin_day=origin_day-1 WHERE origin_kind='automation';
INSERT INTO public.reapreciacao_pedidos VALUES ('d0000000-0000-4000-8000-000000000007','10000000-0000-4000-8000-000000000001','c0000000-0000-4000-8000-000000000001','c0000000-0000-4000-8000-000000000006','50000000-0000-4000-8000-000000000013','40000000-0000-4000-8000-000000000013','d0000000-0000-4000-8000-000000000002','pendente',NULL,NULL,now());
UPDATE public.reapreciacao_pedidos SET estado='deferido',decidido_em=now(),decidido_por='20000000-0000-4000-8000-000000000001' WHERE id='d0000000-0000-4000-8000-000000000007';
SET ROLE service_role;
SELECT klasse_connect_private.discover_sms_audiences('10000000-0000-4000-8000-000000000001');
RESET ROLE;
DO $$ BEGIN
 IF (SELECT count(*) FROM klasse_connect_private.sms_outbox WHERE automation_event='review.decision')<>1
 OR NOT EXISTS(SELECT 1 FROM klasse_connect_private.sms_outbox WHERE automation_event='review.decision' AND origin_aluno='40000000-0000-4000-8000-000000000013')
 THEN RAISE EXCEPTION 'review recipient scope'; END IF;
 PERFORM pg_temp.assert_candidate_start('review.decision');
END $$;
UPDATE klasse_connect_private.sms_outbox SET origin_day=origin_day-1 WHERE origin_kind='automation';
INSERT INTO public.horario_versoes VALUES ('d0000000-0000-4000-8000-000000000008','10000000-0000-4000-8000-000000000001','c0000000-0000-4000-8000-000000000006','draft',NULL);
INSERT INTO public.quadro_horarios VALUES (gen_random_uuid(),'10000000-0000-4000-8000-000000000001','c0000000-0000-4000-8000-000000000006','d0000000-0000-4000-8000-000000000008');
UPDATE public.horario_versoes SET status='publicada',publicado_em=now() WHERE id='d0000000-0000-4000-8000-000000000008';
SET ROLE service_role;
SELECT klasse_connect_private.discover_sms_audiences('10000000-0000-4000-8000-000000000001');
RESET ROLE;
DO $$ BEGIN
 IF (SELECT count(*) FROM klasse_connect_private.sms_outbox WHERE automation_event='schedule.changed')<>2 THEN RAISE EXCEPTION 'schedule audience'; END IF;
 PERFORM pg_temp.assert_candidate_start('schedule.changed');
END $$;
UPDATE klasse_connect_private.sms_outbox SET origin_day=origin_day-1 WHERE origin_kind='automation';
INSERT INTO public.calendario_eventos VALUES ('d0000000-0000-4000-8000-000000000009','10000000-0000-4000-8000-000000000001','c0000000-0000-4000-8000-000000000001','d0000000-0000-4000-8000-000000000004','EVENTO_GERAL',NULL,current_date+1,current_date+2);
SET ROLE service_role;
SELECT klasse_connect_private.discover_sms_audiences('10000000-0000-4000-8000-000000000001');
RESET ROLE;
DO $$ BEGIN
 IF (SELECT count(*) FROM klasse_connect_private.sms_outbox WHERE automation_event='calendar.changed')<>2 THEN RAISE EXCEPTION 'calendar audience'; END IF;
 PERFORM pg_temp.assert_candidate_start('calendar.changed');
END $$;
UPDATE klasse_connect_private.sms_outbox SET origin_day=origin_day-1 WHERE origin_kind='automation';
INSERT INTO public.notices VALUES ('d0000000-0000-4000-8000-000000000010','10000000-0000-4000-8000-000000000001','professores',now());
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM klasse_connect_private.sms_audience_batches WHERE event_key='announcement.published') THEN RAISE EXCEPTION 'teacher notice sent to guardian'; END IF;
END $$;
INSERT INTO public.notices VALUES ('d0000000-0000-4000-8000-000000000011','10000000-0000-4000-8000-000000000001','responsaveis',now());
SET ROLE service_role;
SELECT klasse_connect_private.discover_sms_audiences('10000000-0000-4000-8000-000000000001');
RESET ROLE;
DO $$ BEGIN
 IF (SELECT count(*) FROM klasse_connect_private.sms_outbox WHERE automation_event='announcement.published')<>2 THEN RAISE EXCEPTION 'notice audience'; END IF;
 PERFORM pg_temp.assert_candidate_start('announcement.published');
 IF has_function_privilege('authenticated','klasse_connect_private.discover_sms_audiences(uuid)','EXECUTE') OR has_table_privilege('authenticated','klasse_connect_private.sms_audience_targets','SELECT') THEN RAISE EXCEPTION 'audience exposure'; END IF;
END $$;

-- A failed audience batch INSERT preserves its exact publication, not a scan.
BEGIN;
CREATE FUNCTION pg_temp.fail_audience_batch() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'fixture batch failure' USING ERRCODE='40001'; END $$;
CREATE TRIGGER fixture_audience_batch BEFORE INSERT ON klasse_connect_private.sms_audience_batches FOR EACH ROW EXECUTE FUNCTION pg_temp.fail_audience_batch();
INSERT INTO public.notices VALUES
 ('d0000000-0000-4000-8000-000000000091','10000000-0000-4000-8000-000000000001','responsaveis',now()),
 ('d0000000-0000-4000-8000-000000000092','10000000-0000-4000-8000-000000000001','responsaveis',now());
DELETE FROM public.notices WHERE id='d0000000-0000-4000-8000-000000000092';
DROP TRIGGER fixture_audience_batch ON klasse_connect_private.sms_audience_batches;
DO $$
DECLARE s uuid:='10000000-0000-4000-8000-000000000001'; r record;
BEGIN
 SELECT * INTO r FROM klasse_connect_private.sms_capture_recovery WHERE escola_id=s AND entity_id='d0000000-0000-4000-8000-000000000091';
 IF r.source_id IS NULL OR EXISTS(SELECT 1 FROM klasse_connect_private.sms_capture_recovery WHERE entity_id='d0000000-0000-4000-8000-000000000092') THEN RAISE EXCEPTION 'audience capture or cancellation lost'; END IF;
 PERFORM klasse_connect_private.recover_sms_captures(s);
 PERFORM klasse_connect_private.recover_sms_captures(s);
 IF (SELECT count(*) FROM klasse_connect_private.sms_audience_batches b WHERE b.id=r.source_id AND b.captured_at=r.captured_at AND b.source_version=r.source_version AND b.session_id=r.session_id)<>1
 OR EXISTS(SELECT 1 FROM klasse_connect_private.sms_capture_recovery WHERE source_id=r.source_id)
 OR EXISTS(SELECT 1 FROM klasse_connect_private.sms_audience_batches WHERE entity_id='d0000000-0000-4000-8000-000000000092')
 THEN RAISE EXCEPTION 'audience recovery incorrect'; END IF;
END $$;
ROLLBACK;
