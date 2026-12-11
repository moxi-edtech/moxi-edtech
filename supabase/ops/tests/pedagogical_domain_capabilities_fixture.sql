-- Superset of the existing deny-only fixtures. Real authority body, reduced
-- session/identity storage: no GoTrue, signed JWT or hosted data.
CREATE SCHEMA klasse_presence_private;
REVOKE ALL ON SCHEMA klasse_presence_private FROM PUBLIC;
CREATE TABLE public.escolas(id uuid PRIMARY KEY,tenant_type text,status text);
INSERT INTO public.escolas VALUES
 ('00000000-0000-4000-8000-000000000001','k12','ativa'),
 ('00000000-0000-4000-8000-000000000002','k12','ativa');
CREATE TABLE klasse_presence_private.school_staff_suspensions(school_id uuid,user_id uuid);
CREATE TABLE klasse_presence_private.institutional_staff_rollout(
 school_id uuid PRIMARY KEY,enabled boolean NOT NULL DEFAULT false,
 pedagogical_exams_enabled boolean NOT NULL DEFAULT false,
 pedagogical_grades_enabled boolean NOT NULL DEFAULT false,
 pedagogical_reopening_enabled boolean NOT NULL DEFAULT false,
 pedagogical_assignments_enabled boolean NOT NULL DEFAULT false,
 pedagogical_timetables_enabled boolean NOT NULL DEFAULT false,
 pedagogical_assignment_changes_enabled boolean NOT NULL DEFAULT false,
 pedagogical_timetable_sync_enabled boolean NOT NULL DEFAULT false,
 pedagogical_classes_enabled boolean NOT NULL DEFAULT false,
 pedagogical_timetable_editor_enabled boolean NOT NULL DEFAULT false);
ALTER TABLE klasse_presence_private.institutional_staff_rollout ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON klasse_presence_private.institutional_staff_rollout FROM PUBLIC,anon,authenticated,service_role;
-- Only existing gates are on, in synthetic fixtures; the approved candidate
-- neither creates these rows nor turns on a gate in a real school.
INSERT INTO klasse_presence_private.institutional_staff_rollout VALUES
 ('00000000-0000-4000-8000-000000000001',true,true,true,true,true,true,true,true,true,true),
 ('00000000-0000-4000-8000-000000000002',true,true,true,true,true,true,true,true,true,true);
CREATE TABLE auth.fixture_sessions(user_id uuid PRIMARY KEY,live boolean NOT NULL DEFAULT true,
 rotation_required boolean NOT NULL DEFAULT false,session_stale boolean NOT NULL DEFAULT false);
INSERT INTO auth.fixture_sessions(user_id) SELECT user_id FROM public.profiles;
CREATE FUNCTION public.klasse_auth_session_live() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT coalesce((SELECT s.live FROM auth.fixture_sessions s WHERE s.user_id=auth.uid()),false)
$$;
CREATE FUNCTION public.klasse_password_rotation_status() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT jsonb_build_object('required',s.rotation_required,'session_stale',s.session_stale)
 FROM auth.fixture_sessions s WHERE s.user_id=auth.uid()
$$;
CREATE FUNCTION public.klasse_institutional_membership_authority(p_school uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$ SELECT klasse_private.institutional_membership_authority(p_school) $$;
REVOKE ALL ON FUNCTION klasse_private.institutional_membership_authority(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_private.institutional_membership_authority(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.klasse_institutional_membership_authority(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_institutional_membership_authority(uuid) TO authenticated;
CREATE TABLE public.fixture_authority_function_meta AS
 SELECT proowner,proacl,prorettype,pg_get_function_identity_arguments(oid) AS args
 FROM pg_proc WHERE oid='klasse_private.institutional_membership_authority(uuid)'::regprocedure;
CREATE TABLE public.fixture_authority_snapshots(actor uuid,school uuid,payload jsonb);
DO $$ DECLARE p record; school uuid;
BEGIN
 FOR p IN SELECT user_id FROM public.profiles LOOP
  PERFORM set_config('test.uid',p.user_id::text,true);
  FOREACH school IN ARRAY ARRAY['00000000-0000-4000-8000-000000000001'::uuid,'00000000-0000-4000-8000-000000000002'::uuid] LOOP
   INSERT INTO public.fixture_authority_snapshots VALUES(p.user_id,school,public.klasse_institutional_membership_authority(school));
  END LOOP;
 END LOOP;
END $$;
