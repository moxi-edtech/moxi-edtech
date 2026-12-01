\set ON_ERROR_STOP on
ALTER TABLE public.turma_disciplinas ADD COLUMN professor_id uuid,ADD COLUMN curso_matriz_id uuid;
CREATE TABLE public.curso_curriculos(id uuid PRIMARY KEY,escola_id uuid,ano_letivo_id uuid,status text);
CREATE TABLE public.curso_matriz(id uuid PRIMARY KEY,escola_id uuid,curso_id uuid,classe_id uuid,disciplina_id uuid,curso_curriculo_id uuid,ativo boolean);
CREATE TABLE public.professores(id uuid PRIMARY KEY,escola_id uuid,profile_id uuid);
CREATE TABLE public.teachers(id uuid PRIMARY KEY,escola_id uuid,profile_id uuid,telefone_principal text);
CREATE TABLE public.turma_disciplinas_professores(id uuid PRIMARY KEY,escola_id uuid,turma_id uuid,disciplina_id uuid,professor_id uuid);
\ir teacher_automations.sql
UPDATE klasse_connect_private.sms_event_catalog SET implemented=true WHERE key='teacher.assignment';
SET ROLE authenticated;
SELECT public.klasse_sms_automation_settings('10000000-0000-4000-8000-000000000001','teacher.assignment',true);
RESET ROLE;
INSERT INTO auth.users VALUES('20000000-0000-4000-8000-000000000003');
INSERT INTO public.profiles VALUES('20000000-0000-4000-8000-000000000003',NULL);
INSERT INTO public.escola_users VALUES('10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000003','k12','professor',NULL);
INSERT INTO public.professores VALUES
 ('e0000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000002'),
 ('e0000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000003');
INSERT INTO public.teachers VALUES
 ('e0000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000002','928000001'),
 ('e0000000-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000003','928000002');
INSERT INTO public.curso_curriculos VALUES('e0000000-0000-4000-8000-000000000005','10000000-0000-4000-8000-000000000001','c0000000-0000-4000-8000-000000000001','published');
INSERT INTO public.curso_matriz VALUES('e0000000-0000-4000-8000-000000000006','10000000-0000-4000-8000-000000000001','c0000000-0000-4000-8000-000000000005','c0000000-0000-4000-8000-000000000003','e0000000-0000-4000-8000-000000000007','e0000000-0000-4000-8000-000000000005',true);
BEGIN;
UPDATE public.turma_disciplinas SET curso_matriz_id='e0000000-0000-4000-8000-000000000006',professor_id='e0000000-0000-4000-8000-000000000001' WHERE id='d0000000-0000-4000-8000-000000000002';
INSERT INTO public.turma_disciplinas_professores VALUES('e0000000-0000-4000-8000-000000000008','10000000-0000-4000-8000-000000000001','c0000000-0000-4000-8000-000000000006','e0000000-0000-4000-8000-000000000007','e0000000-0000-4000-8000-000000000001');
COMMIT;
UPDATE public.turma_disciplinas SET professor_id=professor_id WHERE id='d0000000-0000-4000-8000-000000000002';
SET ROLE service_role;
SELECT klasse_connect_private.drain_sms_signals('10000000-0000-4000-8000-000000000001');
RESET ROLE;
DO $$
DECLARE s uuid:='10000000-0000-4000-8000-000000000001'; j uuid;
BEGIN
 SELECT id INTO j FROM klasse_connect_private.sms_outbox WHERE escola_id=s AND automation_event='teacher.assignment' AND origin_professor='e0000000-0000-4000-8000-000000000001' AND origin_aluno IS NULL AND origin_candidatura IS NULL;
 IF j IS NULL OR klasse_connect_private.automation_still_valid(s,j) IS DISTINCT FROM true THEN RAISE EXCEPTION 'teacher typed recipient invalid'; END IF;
 PERFORM pg_temp.assert_candidate_start('teacher.assignment');
 IF (SELECT count(*) FROM klasse_connect_private.sms_outbox WHERE automation_event='teacher.assignment')<>1 THEN RAISE EXCEPTION 'teacher duplicate'; END IF;
 IF klasse_connect_private.automation_still_valid('10000000-0000-4000-8000-000000000002',j) THEN RAISE EXCEPTION 'teacher tenant leak'; END IF;
 UPDATE public.turma_disciplinas_professores SET professor_id='e0000000-0000-4000-8000-000000000002' WHERE id='e0000000-0000-4000-8000-000000000008';
 IF klasse_connect_private.automation_still_valid(s,j) THEN RAISE EXCEPTION 'divergent assignment accepted'; END IF;
 UPDATE public.turma_disciplinas SET professor_id='e0000000-0000-4000-8000-000000000002' WHERE id='d0000000-0000-4000-8000-000000000002';
 IF klasse_connect_private.automation_still_valid(s,j) THEN RAISE EXCEPTION 'obsolete assignment accepted'; END IF;
END $$;
SET ROLE service_role;
SELECT klasse_connect_private.drain_sms_signals('10000000-0000-4000-8000-000000000001');
RESET ROLE;
DO $$
DECLARE s uuid:='10000000-0000-4000-8000-000000000001'; p uuid:='e0000000-0000-4000-8000-000000000002'; j uuid;
BEGIN
 SELECT id INTO j FROM klasse_connect_private.sms_outbox WHERE escola_id=s AND automation_event='teacher.assignment' AND origin_professor=p;
 IF j IS NULL OR klasse_connect_private.automation_still_valid(s,j) IS DISTINCT FROM true THEN RAISE EXCEPTION 'reassignment missing'; END IF;
 IF klasse_connect_private.record_teacher_sms_refusal('10000000-0000-4000-8000-000000000002',p) THEN RAISE EXCEPTION 'teacher cross tenant refusal'; END IF;
 IF NOT klasse_connect_private.record_teacher_sms_refusal(s,p) THEN RAISE EXCEPTION 'teacher refusal not recorded'; END IF;
 IF klasse_connect_private.automation_still_valid(s,j) THEN RAISE EXCEPTION 'teacher refusal failed'; END IF;
 IF has_function_privilege('authenticated','public.klasse_sms_record_teacher_refusal(uuid,uuid)','EXECUTE') OR has_function_privilege('authenticated','klasse_connect_private.teacher_sms_recipient(uuid,uuid)','EXECUTE') THEN RAISE EXCEPTION 'teacher recipient exposure'; END IF;
END $$;

BEGIN;
CREATE FUNCTION pg_temp.fail_teacher_assignment() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'fixture assignment failure' USING ERRCODE='40001'; END $$;
CREATE TRIGGER fixture_teacher_assignment BEFORE INSERT ON klasse_connect_private.sms_teacher_assignments FOR EACH ROW EXECUTE FUNCTION pg_temp.fail_teacher_assignment();
UPDATE public.turma_disciplinas SET professor_id='e0000000-0000-4000-8000-000000000001' WHERE id='d0000000-0000-4000-8000-000000000002';
DO $$
DECLARE first_id uuid;
BEGIN
 SELECT source_id INTO first_id FROM klasse_connect_private.sms_capture_recovery WHERE entity_id='d0000000-0000-4000-8000-000000000002' AND event_key='teacher.assignment';
 IF first_id IS NULL THEN RAISE EXCEPTION 'teacher recovery missing'; END IF;
 UPDATE public.turma_disciplinas SET professor_id='e0000000-0000-4000-8000-000000000002' WHERE id='d0000000-0000-4000-8000-000000000002';
 IF EXISTS(SELECT 1 FROM klasse_connect_private.sms_capture_recovery WHERE source_id=first_id) THEN RAISE EXCEPTION 'obsolete teacher recovery'; END IF;
END $$;
DROP TRIGGER fixture_teacher_assignment ON klasse_connect_private.sms_teacher_assignments;
DO $$
DECLARE s uuid:='10000000-0000-4000-8000-000000000001'; r record;
BEGIN
 SELECT * INTO r FROM klasse_connect_private.sms_capture_recovery WHERE escola_id=s AND entity_id='d0000000-0000-4000-8000-000000000002' AND event_key='teacher.assignment';
 IF r.source_id IS NULL THEN RAISE EXCEPTION 'new teacher recovery missing'; END IF;
 PERFORM klasse_connect_private.recover_sms_captures(s);
 PERFORM klasse_connect_private.recover_sms_captures(s);
 IF (SELECT count(*) FROM klasse_connect_private.sms_teacher_assignments t WHERE t.id=r.source_id AND t.professor_id=r.professor_id AND t.captured_at=r.captured_at)<>1
 OR (SELECT count(*) FROM klasse_connect_private.sms_source_signals x WHERE x.source_id=r.source_id AND x.captured_at=r.captured_at)<>1
 OR EXISTS(SELECT 1 FROM klasse_connect_private.sms_capture_recovery WHERE source_id=r.source_id)
 THEN RAISE EXCEPTION 'teacher recovery incorrect'; END IF;
 -- Existing opt-out still blocks restored assignment.
 IF EXISTS(SELECT 1 FROM klasse_connect_private.automation_dispatch_recipient(s,'teacher.assignment',r.source_id)) THEN RAISE EXCEPTION 'teacher refusal bypass after recovery'; END IF;
END $$;
ROLLBACK;
