-- Run after the existing disposable setup-resolution PG17 fixture and tests.
-- The actual assignment, proposal, timetable-lock, authority and polo
-- function definitions are used, with synthetic Auth/tenant prerequisites.
ALTER TABLE public.escolas ADD COLUMN tenant_type text NOT NULL DEFAULT 'k12';
ALTER TABLE public.escola_users ADD COLUMN tenant_type text NOT NULL DEFAULT 'k12';
CREATE UNIQUE INDEX fixture_membership_pair ON public.escola_users(escola_id,user_id);
CREATE SCHEMA klasse_presence_private;
CREATE TABLE klasse_presence_private.school_staff_suspensions(school_id uuid,user_id uuid);
CREATE TABLE klasse_presence_private.institutional_staff_rollout(school_id uuid PRIMARY KEY,enabled boolean NOT NULL DEFAULT false,pedagogical_exams_enabled boolean NOT NULL DEFAULT false,pedagogical_grades_enabled boolean NOT NULL DEFAULT false,pedagogical_reopening_enabled boolean NOT NULL DEFAULT false);
CREATE FUNCTION public.klasse_password_rotation_status() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT jsonb_build_object('required',coalesce(current_setting('fixture.rotation',true),'')='true','session_stale',false) $$;
GRANT USAGE ON SCHEMA klasse_private TO authenticated;
DO $$ DECLARE rel text; BEGIN
 FOREACH rel IN ARRAY ARRAY['turma_disciplinas','turma_disciplinas_professores','teachers','teacher_skills','professor_disponibilidade'] LOOP
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',rel);
  EXECUTE format('GRANT SELECT,INSERT,UPDATE,DELETE ON public.%I TO authenticated',rel);
  EXECUTE format('CREATE POLICY fixture_tenant_assignment ON public.%I FOR ALL TO authenticated USING(escola_id=public.current_tenant_escola_id()) WITH CHECK(escola_id=public.current_tenant_escola_id())',rel);
 END LOOP;
END $$;
