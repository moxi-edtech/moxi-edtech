\set ON_ERROR_STOP on
-- Executed after the hardening branch's real disposable session contract.
-- Extend its minimal schema to exercise the actual tenant and membership helpers.
CREATE SCHEMA klasse_private;
GRANT USAGE ON SCHEMA klasse_private,internal TO authenticated;
ALTER TABLE public.escolas ADD COLUMN tenant_type text NOT NULL DEFAULT 'k12';
ALTER TABLE public.escola_users ADD COLUMN id uuid NOT NULL DEFAULT gen_random_uuid();
ALTER TABLE auth.users ADD COLUMN email_confirmed_at timestamptz;
CREATE TABLE public.alunos(id uuid PRIMARY KEY,escola_id uuid,profile_id uuid,usuario_auth_id uuid);
CREATE TABLE public.aluno_encarregados(aluno_id uuid,encarregado_id uuid);
CREATE TABLE public.encarregados(id uuid PRIMARY KEY,email text);
ALTER TABLE public.escola_users ENABLE ROW LEVEL SECURITY;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.escola_users TO authenticated;
CREATE POLICY fixture_legacy_membership_all ON public.escola_users FOR ALL TO authenticated USING (true) WITH CHECK (true);
\i :hardening_helpers
\i :candidate

INSERT INTO public.escolas(id,status,tenant_type) VALUES
 ('31000000-0000-4000-8000-000000000001','ativa','k12'),
 ('31000000-0000-4000-8000-000000000002','ativa','k12'),
 ('31000000-0000-4000-8000-000000000003','ativa','formacao'),
 ('31000000-0000-4000-8000-000000000004','suspensa','k12');
INSERT INTO auth.users(id,email,raw_app_meta_data,raw_user_meta_data) VALUES
 ('32000000-0000-4000-8000-000000000001','authority-a@example.invalid','{}','{"role":"super_admin"}'),
 ('32000000-0000-4000-8000-000000000002','authority-b@example.invalid','{}','{}'),
 ('32000000-0000-4000-8000-000000000003','authority-c@example.invalid','{}','{}');
INSERT INTO public.escola_users(user_id,escola_id,papel,role,tenant_type) VALUES
 ('32000000-0000-4000-8000-000000000001','31000000-0000-4000-8000-000000000001','secretaria','staff','k12'),
 ('32000000-0000-4000-8000-000000000001','31000000-0000-4000-8000-000000000002','financeiro','staff','k12'),
 ('32000000-0000-4000-8000-000000000001','31000000-0000-4000-8000-000000000003','admin','staff','formacao'),
 ('32000000-0000-4000-8000-000000000001','31000000-0000-4000-8000-000000000004','admin','staff','k12'),
 ('32000000-0000-4000-8000-000000000002','31000000-0000-4000-8000-000000000001','professor','staff','k12');
-- A profile hint is not an authority source.
UPDATE public.profiles SET current_escola_id='31000000-0000-4000-8000-000000000004' WHERE user_id='32000000-0000-4000-8000-000000000001';
INSERT INTO auth.sessions VALUES ('33000000-0000-4000-8000-000000000001','32000000-0000-4000-8000-000000000001',clock_timestamp()+interval '1 millisecond');
SELECT set_config('request.jwt.claim.sub','32000000-0000-4000-8000-000000000001',false);
SELECT set_config('request.jwt.claims',jsonb_build_object('session_id','33000000-0000-4000-8000-000000000001','role','super_admin','app_metadata',raw_app_meta_data,'user_metadata',jsonb_build_object('role','admin'))::text,false) FROM auth.users WHERE id='32000000-0000-4000-8000-000000000001';
SET ROLE authenticated;
DO $$
DECLARE a jsonb; b jsonb;
BEGIN
 a:=public.klasse_institutional_membership_authority('31000000-0000-4000-8000-000000000001');
 b:=public.klasse_institutional_membership_authority('31000000-0000-4000-8000-000000000002');
 IF a->>'membership_role' IS DISTINCT FROM 'secretaria' OR a->>'user_id' IS DISTINCT FROM '32000000-0000-4000-8000-000000000001'
 OR a->>'school_id' IS DISTINCT FROM '31000000-0000-4000-8000-000000000001'
 OR a->'capabilities' ? 'finance.summary' OR a->'approved_route_templates' IS DISTINCT FROM '[]'::jsonb
 OR b->>'membership_role' IS DISTINCT FROM 'financeiro' OR NOT (b->'capabilities' ? 'finance.summary')
 THEN RAISE EXCEPTION 'wrong authority or scope'; END IF;
 IF public.klasse_institutional_membership_authority('31000000-0000-4000-8000-000000000003') IS NOT NULL
 OR public.klasse_institutional_membership_authority('31000000-0000-4000-8000-000000000004') IS NOT NULL
 OR public.klasse_institutional_membership_authority('31000000-0000-4000-8000-000000000099') IS NOT NULL
 OR public.klasse_institutional_membership_authority(NULL) IS NOT NULL THEN RAISE EXCEPTION 'tenant boundary'; END IF;
 UPDATE public.escola_users SET papel='admin' WHERE user_id='32000000-0000-4000-8000-000000000001' AND escola_id='31000000-0000-4000-8000-000000000001';
 IF FOUND THEN RAISE EXCEPTION 'self elevation through membership write'; END IF;
END $$;
RESET ROLE;
-- A live revocation is effective even if membership still exists.
INSERT INTO internal.klasse_k12_revoked_memberships(escola_id,user_id,papel) VALUES
 ('31000000-0000-4000-8000-000000000002','32000000-0000-4000-8000-000000000001','financeiro');
SET ROLE authenticated;
DO $$ BEGIN IF public.klasse_institutional_membership_authority('31000000-0000-4000-8000-000000000002') IS NOT NULL THEN RAISE EXCEPTION 'revoked membership'; END IF; END $$;
RESET ROLE;
-- Role edit triggers the existing hardening generation. Old session denied.
UPDATE public.escola_users SET papel='financeiro' WHERE user_id='32000000-0000-4000-8000-000000000001' AND escola_id='31000000-0000-4000-8000-000000000001';
SET ROLE authenticated;
DO $$ BEGIN IF public.klasse_institutional_membership_authority('31000000-0000-4000-8000-000000000001') IS NOT NULL THEN RAISE EXCEPTION 'stale session allowed'; END IF; END $$;
RESET ROLE;
INSERT INTO auth.sessions VALUES ('33000000-0000-4000-8000-000000000002','32000000-0000-4000-8000-000000000001',clock_timestamp()+interval '1 millisecond');
SELECT set_config('request.jwt.claims',jsonb_build_object('session_id','33000000-0000-4000-8000-000000000002','app_metadata',raw_app_meta_data)::text,false) FROM auth.users WHERE id='32000000-0000-4000-8000-000000000001';
SET ROLE authenticated;
DO $$ BEGIN IF public.klasse_institutional_membership_authority('31000000-0000-4000-8000-000000000001')->>'membership_role' IS DISTINCT FROM 'financeiro' THEN RAISE EXCEPTION 'new session not resolved'; END IF; END $$;
RESET ROLE;
INSERT INTO klasse_auth_security.password_rotations(user_id,generation) VALUES ('32000000-0000-4000-8000-000000000001',gen_random_uuid());
SET ROLE authenticated;
DO $$ BEGIN IF public.klasse_institutional_membership_authority('31000000-0000-4000-8000-000000000001') IS NOT NULL THEN RAISE EXCEPTION 'pending password'; END IF; END $$;
RESET ROLE;
INSERT INTO auth.sessions VALUES ('33000000-0000-4000-8000-000000000003','32000000-0000-4000-8000-000000000002',clock_timestamp()+interval '1 millisecond');
SELECT set_config('request.jwt.claim.sub','32000000-0000-4000-8000-000000000002',false);
SELECT set_config('request.jwt.claims',jsonb_build_object('session_id','33000000-0000-4000-8000-000000000003','app_metadata',raw_app_meta_data)::text,false) FROM auth.users WHERE id='32000000-0000-4000-8000-000000000002';
SET ROLE authenticated;
DO $$ BEGIN IF public.klasse_institutional_membership_authority('31000000-0000-4000-8000-000000000001') IS NOT NULL OR public.klasse_institutional_membership_authority('31000000-0000-4000-8000-000000000002') IS NOT NULL THEN RAISE EXCEPTION 'teacher or cross-tenant authority'; END IF; END $$;
RESET ROLE;
-- User C has a valid session and a stale profile school hint, but no membership there.
UPDATE public.profiles SET current_escola_id='31000000-0000-4000-8000-000000000002' WHERE user_id='32000000-0000-4000-8000-000000000003';
INSERT INTO public.escola_users(user_id,escola_id,papel,role,tenant_type) VALUES
 ('32000000-0000-4000-8000-000000000003','31000000-0000-4000-8000-000000000001','admin_escola','staff','k12');
INSERT INTO auth.sessions VALUES ('33000000-0000-4000-8000-000000000004','32000000-0000-4000-8000-000000000003',clock_timestamp()+interval '1 millisecond');
SELECT set_config('request.jwt.claim.sub','32000000-0000-4000-8000-000000000003',false);
SELECT set_config('request.jwt.claims',jsonb_build_object('session_id','33000000-0000-4000-8000-000000000004','app_metadata',raw_app_meta_data)::text,false) FROM auth.users WHERE id='32000000-0000-4000-8000-000000000003';
SET ROLE authenticated;
DO $$ BEGIN
 IF public.klasse_institutional_membership_authority('31000000-0000-4000-8000-000000000001')->>'membership_role' IS DISTINCT FROM 'admin_escola'
 OR public.klasse_institutional_membership_authority('31000000-0000-4000-8000-000000000002') IS NOT NULL THEN RAISE EXCEPTION 'admin or profile fallback incorrect'; END IF;
END $$;
RESET ROLE;
UPDATE public.profiles SET deleted_at=clock_timestamp() WHERE user_id='32000000-0000-4000-8000-000000000003';
SET ROLE authenticated;
DO $$ BEGIN IF public.klasse_institutional_membership_authority('31000000-0000-4000-8000-000000000001') IS NOT NULL THEN RAISE EXCEPTION 'archived profile allowed'; END IF; END $$;
RESET ROLE;
DO $$ BEGIN
 IF has_function_privilege('anon','public.klasse_institutional_membership_authority(uuid)','EXECUTE')
 OR has_function_privilege('service_role','public.klasse_institutional_membership_authority(uuid)','EXECUTE')
 OR has_function_privilege('anon','klasse_private.institutional_membership_authority(uuid)','EXECUTE')
 OR NOT has_function_privilege('authenticated','public.klasse_institutional_membership_authority(uuid)','EXECUTE')
 THEN RAISE EXCEPTION 'RPC grants wrong'; END IF;
END $$;
SELECT 'PASS institutional membership authority: live role, 2 tenants, no self elevation, revocation, password and grants' AS result;
