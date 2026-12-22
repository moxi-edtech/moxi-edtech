-- Run in a disposable PG17 database from the repository root.
\set ON_ERROR_STOP on
DO $roles$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon; END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated; END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role; END IF;
END
$roles$;
CREATE SCHEMA auth; CREATE SCHEMA internal; CREATE SCHEMA klasse_private;
GRANT USAGE ON SCHEMA klasse_private TO authenticated;
CREATE FUNCTION public.fid(i integer) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT ('00000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid $$;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('fixture.actor',true),'')::uuid $$;
CREATE FUNCTION public.klasse_auth_session_live() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT current_setting('fixture.live',true)='yes' $$;
CREATE FUNCTION public.current_tenant_escola_id() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT public.fid(1) $$;
CREATE FUNCTION public.portal_user_can_access_aluno(uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT $1=auth.uid() $$;
CREATE FUNCTION internal.matricula_curricular_eligible_v1(uuid,uuid,uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT current_setting('fixture.eligible',true)='yes' $$;
CREATE TABLE public.matriculas(id uuid,aluno_id uuid,escola_id uuid,turma_id uuid,session_id uuid);
CREATE TABLE public.turmas(id uuid,escola_id uuid,ano_letivo_id uuid,session_id uuid);
CREATE TABLE public.horario_versoes(id uuid,escola_id uuid,turma_id uuid,status text);
CREATE TABLE public.quadro_horarios(escola_id uuid,turma_id uuid,versao_id uuid,slot_id uuid,disciplina_id uuid,professor_id uuid,sala_id uuid,aula_conjunta_turma_id uuid);
CREATE TABLE public.horario_slots(id uuid,escola_id uuid,retired_at timestamptz,is_intervalo boolean);
CREATE TABLE public.turma_disciplinas(id uuid,escola_id uuid,turma_id uuid,curso_matriz_id uuid);
CREATE TABLE internal.shared_lesson_groups(id uuid,school_id uuid,year_id uuid,subject_id uuid,valid_until timestamptz,professor_id uuid,room_id uuid,anchor_turma_id uuid);
CREATE TABLE internal.shared_lesson_members(group_id uuid,school_id uuid,year_id uuid,subject_id uuid,turma_id uuid,left_applied_at timestamptz,is_anchor boolean,matrix_id uuid);
CREATE TABLE internal.shared_lesson_group_slots(group_id uuid,turma_id uuid,slot_id uuid);

INSERT INTO public.matriculas SELECT fid(10+i),fid(20+i),fid(1),fid(30+i),fid(2) FROM generate_series(1,4) g(i);
INSERT INTO public.turmas SELECT fid(30+i),fid(1),fid(2),fid(2) FROM generate_series(1,4) g(i);
INSERT INTO public.horario_versoes SELECT fid(40+i),fid(1),fid(30+i),'publicada' FROM generate_series(1,4) g(i);
INSERT INTO public.horario_versoes VALUES(fid(49),fid(1),fid(31),'arquivada');
INSERT INTO public.horario_slots SELECT fid(50+i),fid(1),NULL,false FROM generate_series(1,5) g(i);
INSERT INTO public.turma_disciplinas SELECT fid(60+i),fid(1),fid(30+i),fid(70+i) FROM generate_series(1,4) g(i);
INSERT INTO internal.shared_lesson_groups VALUES(fid(3),fid(1),fid(2),fid(4),NULL,fid(5),NULL,fid(31));
INSERT INTO internal.shared_lesson_members SELECT fid(3),fid(1),fid(2),fid(4),fid(30+i),NULL,i=1,fid(70+i) FROM generate_series(1,3) g(i);
INSERT INTO internal.shared_lesson_group_slots SELECT fid(3),fid(30+i),fid(50+i) FROM generate_series(1,3) g(i);
INSERT INTO public.quadro_horarios SELECT fid(1),fid(30+i),fid(40+i),fid(50+i),fid(4),fid(5),NULL,
 CASE WHEN i=1 THEN NULL ELSE fid(31) END FROM generate_series(1,3) g(i);
-- An unrelated lesson and a matching-looking archived version must remain unmarked.
INSERT INTO public.quadro_horarios VALUES(fid(1),fid(31),fid(41),fid(55),fid(4),fid(5),fid(6),NULL),
 (fid(1),fid(31),fid(49),fid(51),fid(4),fid(5),fid(6),NULL);

\i supabase/ops/candidates/student_shared_lesson_slots_v1.sql
DO $$
BEGIN
 IF has_function_privilege('anon','public.student_shared_lesson_slots_v1(uuid,uuid,uuid,uuid)','EXECUTE')
 OR has_function_privilege('service_role','public.student_shared_lesson_slots_v1(uuid,uuid,uuid,uuid)','EXECUTE')
 OR has_table_privilege('authenticated','internal.shared_lesson_members','SELECT')
 THEN RAISE EXCEPTION 'Student projection widened its ACL'; END IF;
END $$;
SET ROLE authenticated;
SET fixture.live='yes';
SET fixture.eligible='yes';
DO $$
DECLARE i integer; actual uuid[];
BEGIN
 FOR i IN 1..3 LOOP
   PERFORM set_config('fixture.actor',fid(20+i)::text,false);
   SELECT array_agg(slot_id) INTO actual FROM public.student_shared_lesson_slots_v1(fid(1),fid(10+i),fid(2),fid(40+i));
   IF actual IS DISTINCT FROM ARRAY[fid(50+i)] THEN RAISE EXCEPTION 'Wrong slot for member %: %',i,actual; END IF;
 END LOOP;
 PERFORM set_config('fixture.actor',fid(21)::text,false);
 IF EXISTS (SELECT 1 FROM public.student_shared_lesson_slots_v1(fid(1),fid(12),fid(2),fid(42)))
 OR EXISTS (SELECT 1 FROM public.student_shared_lesson_slots_v1(fid(1),fid(11),fid(2),fid(42)))
 OR EXISTS (SELECT 1 FROM public.student_shared_lesson_slots_v1(fid(1),fid(11),fid(2),fid(49)))
 OR EXISTS (SELECT 1 FROM public.student_shared_lesson_slots_v1(fid(1),fid(11),fid(80),fid(41)))
 THEN RAISE EXCEPTION 'Other enrollment, version, or year exposed'; END IF;
 PERFORM set_config('fixture.eligible','no',false);
 IF EXISTS (SELECT 1 FROM public.student_shared_lesson_slots_v1(fid(1),fid(11),fid(2),fid(41))) THEN
   RAISE EXCEPTION 'Ineligible subject exposed';
 END IF;
 PERFORM set_config('fixture.eligible','yes',false);
 PERFORM set_config('fixture.live','no',false);
 IF EXISTS (SELECT 1 FROM public.student_shared_lesson_slots_v1(fid(1),fid(11),fid(2),fid(41))) THEN
   RAISE EXCEPTION 'Revoked session exposed';
 END IF;
END $$;
RESET ROLE;
UPDATE internal.shared_lesson_members SET left_applied_at=now() WHERE turma_id=fid(33);
SET ROLE authenticated;
SET fixture.live='yes';
DO $$
BEGIN
 PERFORM set_config('fixture.actor',fid(23)::text,false);
 IF EXISTS (SELECT 1 FROM public.student_shared_lesson_slots_v1(fid(1),fid(13),fid(2),fid(43))) THEN
   RAISE EXCEPTION 'Separated class still labelled';
 END IF;
END $$;
RESET ROLE;
SELECT 'PASS student shared lesson projection: anchor, two members, scope, version, eligibility, separation and ACL';
