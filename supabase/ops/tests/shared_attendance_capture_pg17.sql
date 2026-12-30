\set ON_ERROR_STOP on
\ir professor_attendance_atomic_fixture.sql
ALTER TABLE public.turmas ADD COLUMN nome text NOT NULL DEFAULT 'Turma de teste';
CREATE TABLE internal.shared_lesson_groups(id uuid PRIMARY KEY,school_id uuid,year_id uuid,subject_id uuid,professor_id uuid,room_id uuid,anchor_turma_id uuid,valid_from timestamptz,valid_until timestamptz);
CREATE TABLE internal.shared_lesson_members(group_id uuid,turma_id uuid,school_id uuid,year_id uuid,subject_id uuid,matrix_id uuid,is_anchor boolean,joined_at timestamptz,left_at timestamptz,left_applied_at timestamptz);
CREATE TABLE internal.shared_lesson_group_slots(group_id uuid,turma_id uuid,slot_id uuid,occurrence_no integer);
CREATE TABLE public.horario_versoes(id uuid,escola_id uuid,turma_id uuid,status text,publicado_em timestamptz);
CREATE TABLE public.quadro_horarios(versao_id uuid,escola_id uuid,turma_id uuid,slot_id uuid,disciplina_id uuid,professor_id uuid,sala_id uuid,aula_conjunta_turma_id uuid);
CREATE TABLE public.horario_slots(id uuid,escola_id uuid,inicio time,fim time,dia_semana integer,is_intervalo boolean,retired_at timestamptz);
\ir ../candidates/shared_attendance_occurrence_identity_v1.sql
\ir ../candidates/shared_attendance_capture_v1.sql
CREATE FUNCTION public.test_occ_day() RETURNS date LANGUAGE sql STABLE AS $$SELECT (now() AT TIME ZONE 'Africa/Luanda')::date$$;
UPDATE public.anos_letivos SET data_inicio=test_occ_day()-30,data_fim=test_occ_day()+30;
INSERT INTO public.turmas SELECT fid(n),escola_id,session_id,ano_letivo_id,curso_id,classe_id,status_fecho,status_validacao,ano_letivo,nome FROM public.turmas,generate_series(51,52) n WHERE id=fid(5);
INSERT INTO public.turma_disciplinas SELECT fid(n+10),fid(1),fid(n),fid(3),fid(9),now() FROM generate_series(51,52) n;
INSERT INTO internal.shared_lesson_groups VALUES(fid(99),fid(1),fid(4),fid(10),fid(3),NULL,fid(5),now()-interval '2 days',NULL);
INSERT INTO internal.shared_lesson_members
 SELECT fid(99),fid(t),fid(1),fid(4),fid(10),fid(9),t=5,now()-interval '1 day',NULL,NULL
 FROM (VALUES(5),(51),(52)) x(t);
INSERT INTO internal.shared_lesson_group_slots
 SELECT fid(99),fid(t),fid(n*1000+t),n FROM (VALUES(5),(51),(52)) x(t),generate_series(1,3) n;
INSERT INTO public.horario_slots(id,escola_id,inicio,fim,dia_semana,is_intervalo) SELECT slot_id,fid(1),make_time(0,0,0)+(occurrence_no-1)*interval '1 second',make_time(0,1,0)+(occurrence_no-1)*interval '1 second',extract(isodow FROM test_occ_day()),false FROM internal.shared_lesson_group_slots;
INSERT INTO public.horario_versoes SELECT fid(300+t),fid(1),fid(t),'publicada',now()-interval '1 day' FROM (VALUES(5),(51),(52)) x(t);
INSERT INTO public.quadro_horarios SELECT hv.id,fid(1),m.turma_id,m.slot_id,fid(10),fid(3),NULL,CASE WHEN m.turma_id=fid(5) THEN NULL ELSE fid(5) END
 FROM public.horario_versoes hv JOIN internal.shared_lesson_group_slots m USING(turma_id);
-- A due but unapplied separation must not remove this pupil group from
-- the original board or from a newly captured register.
UPDATE internal.shared_lesson_members SET left_at=(test_occ_day()::timestamp AT TIME ZONE 'Africa/Luanda')-interval '5 seconds'
WHERE turma_id=fid(52);
SET ROLE authenticated;
SET test.uid='10000000-0000-4000-8000-000000000002';
SET test.school='10000000-0000-4000-8000-000000000001';
SET test.role='professor';
SET test.live='yes';
SET test.polo='yes';
SELECT assert_true((SELECT count(*)=9 FROM public.shared_attendance_agenda_refs_v1(fid(4))),'three occurrences of three actual members');
SELECT set_config('test.saved_one', shared_attendance_capture_v1(fid(99),test_occ_day(),1)::text,false);
SELECT set_config('test.saved_two', shared_attendance_capture_v1(fid(99),test_occ_day(),2)::text,false);
SELECT assert_true(current_setting('test.saved_one')::jsonb->>'occurrenceId'<>current_setting('test.saved_two')::jsonb->>'occurrenceId','separate same-day occurrences');
SELECT assert_true(jsonb_array_length(current_setting('test.saved_one')::jsonb->'members')=3,'three members, including the pending separation');
RESET ROLE;
UPDATE public.horario_versoes SET publicado_em=now() WHERE turma_id=fid(52);
UPDATE internal.shared_lesson_members SET left_at=now(),left_applied_at=now() WHERE turma_id=fid(52);
SET ROLE authenticated;
SELECT assert_true(shared_attendance_capture_v1(fid(99),test_occ_day(),1)=current_setting('test.saved_one')::jsonb,'saved occurrence survives reassignment');
SELECT assert_true(shared_attendance_capture_v1(fid(99),test_occ_day(),2)=current_setting('test.saved_two')::jsonb,'saved second occurrence immutable');
SELECT assert_true(jsonb_array_length(public.shared_attendance_recover_list_v1(test_occ_day())->'occurrences')=2,'find two saved occurrences after recurrence changes');
SELECT assert_true(jsonb_array_length(public.shared_attendance_recover_list_v1(test_occ_day()-1)->'occurrences')=0,'does not fabricate previous-day rows');
SELECT assert_true(public.shared_attendance_recover_v1((current_setting('test.saved_one')::jsonb->>'occurrenceId')::uuid)=current_setting('test.saved_one')::jsonb,'explicit identity recovery');
SELECT public.reject($q$SELECT public.shared_attendance_recover_v1(fid(990))$q$,'PT404');
RESET ROLE;
UPDATE public.horario_versoes SET publicado_em=now() WHERE turma_id=fid(51);
SET ROLE authenticated;
SELECT public.reject($q$SELECT shared_attendance_capture_v1(fid(99),test_occ_day(),3)$q$,'PT409');
SELECT public.reject($q$SELECT shared_attendance_capture_v1(fid(99),test_occ_day()-1,3)$q$,'PT409');
SET test.uid='10000000-0000-4000-8000-000000000012';
SELECT public.reject($q$SELECT shared_attendance_capture_v1(fid(99),test_occ_day(),1)$q$,'42501');
SELECT assert_true(jsonb_array_length(public.shared_attendance_recover_list_v1(test_occ_day())->'occurrences')=0,'unrelated teacher cannot discover occurrences');
SELECT public.reject($q$SELECT public.shared_attendance_recover_v1((current_setting('test.saved_one')::jsonb->>'occurrenceId')::uuid)$q$,'42501');
RESET ROLE;
