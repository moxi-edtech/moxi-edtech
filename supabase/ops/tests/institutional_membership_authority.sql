\set ON_ERROR_STOP on
-- Disposable PG17; actual incremental staff/session migrations and candidates.
INSERT INTO public.escolas(id,nome,status,tenant_type) VALUES
 ('31000000-0000-4000-8000-000000000001','K12 A','ativa','k12'),
 ('31000000-0000-4000-8000-000000000002','K12 B','ativa','k12'),
 ('31000000-0000-4000-8000-000000000003','Other product','ativa','formacao'),
 ('31000000-0000-4000-8000-000000000004','Inactive','suspensa','k12');
INSERT INTO auth.users(id,email,raw_app_meta_data,raw_user_meta_data) VALUES
 ('32000000-0000-4000-8000-000000000001','boss@example.invalid','{}','{}'),
 ('32000000-0000-4000-8000-000000000002','director@example.invalid','{"school_staff_pending_actor_id":"32000000-0000-4000-8000-000000000001","school_staff_pending_school_id":"31000000-0000-4000-8000-000000000001","school_staff_pending_papel":"diretor_geral"}','{}'),
 ('32000000-0000-4000-8000-000000000003','legacy@example.invalid','{}','{}');
UPDATE public.profiles SET role='admin',escola_id='31000000-0000-4000-8000-000000000001',current_escola_id='31000000-0000-4000-8000-000000000001' WHERE user_id IN ('32000000-0000-4000-8000-000000000001','32000000-0000-4000-8000-000000000003');
INSERT INTO public.escola_users(user_id,escola_id,papel,role,tenant_type) VALUES
 ('32000000-0000-4000-8000-000000000001','31000000-0000-4000-8000-000000000001','admin_escola','staff','k12'),
 ('32000000-0000-4000-8000-000000000003','31000000-0000-4000-8000-000000000001','diretor','staff','k12');
DO $$ BEGIN
 IF klasse_presence_private.school_staff_authorized_v1('32000000-0000-4000-8000-000000000003','31000000-0000-4000-8000-000000000001','diretor_geral','create') THEN RAISE EXCEPTION 'legacy alias grants new role'; END IF;
 IF NOT klasse_presence_private.school_staff_authorized_v1('32000000-0000-4000-8000-000000000003','31000000-0000-4000-8000-000000000001','secretaria','create') THEN RAISE EXCEPTION 'legacy actor regressed'; END IF;
 BEGIN
  PERFORM public.complete_school_staff_provision_v1('32000000-0000-4000-8000-000000000001','31000000-0000-4000-8000-000000000001','32000000-0000-4000-8000-000000000002','diretor_geral','Director','director@example.invalid',NULL);
  RAISE EXCEPTION 'provisioned with closed rollout';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
INSERT INTO klasse_presence_private.institutional_staff_rollout(school_id,enabled) VALUES ('31000000-0000-4000-8000-000000000001',true);
SET ROLE service_role;
SELECT public.complete_school_staff_provision_v1('32000000-0000-4000-8000-000000000001','31000000-0000-4000-8000-000000000001','32000000-0000-4000-8000-000000000002','diretor_geral','Director','director@example.invalid',NULL);
RESET ROLE;
INSERT INTO auth.sessions(id,user_id) VALUES ('33000000-0000-4000-8000-000000000001','32000000-0000-4000-8000-000000000002');
SELECT set_config('request.jwt.claims','{"sub":"32000000-0000-4000-8000-000000000002","session_id":"33000000-0000-4000-8000-000000000001","role":"authenticated","app_metadata":{"role":"admin","escola_id":"31000000-0000-4000-8000-000000000002"}}',false);
INSERT INTO public.matriculas(escola_id,payload) VALUES('31000000-0000-4000-8000-000000000001','fixture');
INSERT INTO public.pagamentos(escola_id,payload) VALUES('31000000-0000-4000-8000-000000000001','fixture');
SET ROLE authenticated;
DO $$ DECLARE a jsonb; BEGIN
 a:=public.klasse_institutional_membership_authority('31000000-0000-4000-8000-000000000001');
 IF public.klasse_institutional_membership_authority('31000000-0000-4000-8000-000000000001',true,ARRAY['admin'])->>'role_allowed' IS DISTINCT FROM 'false' THEN RAISE EXCEPTION 'director inherits admin'; END IF;
 IF public.klasse_institutional_membership_authority('31000000-0000-4000-8000-000000000001',true,ARRAY['diretor_geral'])->>'role_allowed' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'exact role denied'; END IF;
 IF EXISTS(SELECT 1 FROM public.matriculas) OR EXISTS(SELECT 1 FROM public.pagamentos) THEN RAISE EXCEPTION 'director direct domain read'; END IF;
 BEGIN
  INSERT INTO public.matriculas(escola_id,payload) VALUES('31000000-0000-4000-8000-000000000001','forbidden');
  RAISE EXCEPTION 'director direct domain write';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 IF a->>'membership_role' IS DISTINCT FROM 'diretor_geral' OR a->>'portal' IS DISTINCT FROM 'operacoes' OR a->'capabilities' ? 'curriculum.manage' OR NOT (a->'capabilities' ? 'academic.summary') OR a->'approved_route_templates' IS DISTINCT FROM '[]'::jsonb THEN RAISE EXCEPTION 'general director boundary'; END IF;
 IF public.klasse_institutional_membership_authority('31000000-0000-4000-8000-000000000002') IS NOT NULL OR public.klasse_institutional_membership_authority('31000000-0000-4000-8000-000000000003') IS NOT NULL THEN RAISE EXCEPTION 'tenant boundary'; END IF;
END $$;
RESET ROLE;
UPDATE klasse_presence_private.institutional_staff_rollout SET enabled=false;
SET ROLE authenticated;
DO $$ BEGIN IF public.klasse_institutional_membership_authority('31000000-0000-4000-8000-000000000001') IS NOT NULL THEN RAISE EXCEPTION 'closed rollout still projects authority'; END IF; END $$;
RESET ROLE;
UPDATE klasse_presence_private.institutional_staff_rollout SET enabled=true;
SET ROLE service_role;
SELECT public.school_staff_lifecycle_v1('32000000-0000-4000-8000-000000000001','31000000-0000-4000-8000-000000000001','director@example.invalid','update','diretor_pedagogico');
RESET ROLE;
SET ROLE authenticated;
DO $$ BEGIN IF public.klasse_institutional_membership_authority('31000000-0000-4000-8000-000000000001') IS NOT NULL THEN RAISE EXCEPTION 'revoked session'; END IF; END $$;
RESET ROLE;
INSERT INTO auth.sessions(id,user_id) VALUES ('33000000-0000-4000-8000-000000000002','32000000-0000-4000-8000-000000000002');
SELECT set_config('request.jwt.claims','{"sub":"32000000-0000-4000-8000-000000000002","session_id":"33000000-0000-4000-8000-000000000002","role":"authenticated"}',false);
SET ROLE authenticated;
DO $$ DECLARE a jsonb; BEGIN
 a:=public.klasse_institutional_membership_authority('31000000-0000-4000-8000-000000000001');
 IF a->>'membership_role' IS DISTINCT FROM 'diretor_pedagogico' OR a->>'portal' IS DISTINCT FROM 'admin' OR NOT (a->'capabilities' ? 'academic.summary') OR a->'capabilities' ? 'curriculum.manage' OR a->'capabilities' ? 'finance.summary' THEN RAISE EXCEPTION 'pedagogical boundary'; END IF;
END $$;
RESET ROLE;
INSERT INTO klasse_auth_security.password_rotations(user_id,generation) VALUES ('32000000-0000-4000-8000-000000000002',gen_random_uuid());
SET ROLE authenticated;
DO $$ BEGIN IF public.klasse_institutional_membership_authority('31000000-0000-4000-8000-000000000001') IS NOT NULL THEN RAISE EXCEPTION 'pending password'; END IF; END $$;
RESET ROLE;
DO $$ BEGIN
 IF has_function_privilege('anon','public.klasse_institutional_membership_authority(uuid,boolean,text[])','EXECUTE')
 OR has_function_privilege('service_role','public.klasse_institutional_membership_authority(uuid,boolean,text[])','EXECUTE')
 OR has_function_privilege('authenticated','public.complete_school_staff_provision_v1(uuid,uuid,uuid,text,text,text,text)','EXECUTE')
 OR NOT has_function_privilege('authenticated','public.klasse_institutional_membership_authority(uuid,boolean,text[])','EXECUTE')
 THEN RAISE EXCEPTION 'RPC ACL'; END IF;
END $$;
-- A stale profile or a legacy title cannot become institutional authority.
INSERT INTO auth.sessions(id,user_id) VALUES ('33000000-0000-4000-8000-000000000003','32000000-0000-4000-8000-000000000003');
UPDATE public.profiles SET current_escola_id='31000000-0000-4000-8000-000000000002' WHERE user_id='32000000-0000-4000-8000-000000000003';
SELECT set_config('request.jwt.claims','{"sub":"32000000-0000-4000-8000-000000000003","session_id":"33000000-0000-4000-8000-000000000003","role":"authenticated","user_metadata":{"role":"diretor_geral"}}',false);
SET ROLE authenticated;
DO $$ BEGIN
 IF public.klasse_institutional_membership_authority('31000000-0000-4000-8000-000000000001') IS NOT NULL OR public.klasse_institutional_membership_authority('31000000-0000-4000-8000-000000000002') IS NOT NULL THEN RAISE EXCEPTION 'legacy/profile hint elevates institutional authority'; END IF;
 BEGIN
  UPDATE public.escola_users SET papel='diretor_geral' WHERE user_id='32000000-0000-4000-8000-000000000003';
  IF FOUND THEN RAISE EXCEPTION 'self promotion'; END IF;
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
-- Closing rollout still permits removing an already assigned authority.
UPDATE klasse_presence_private.institutional_staff_rollout SET enabled=false;
SET ROLE service_role;
SELECT public.school_staff_lifecycle_v1('32000000-0000-4000-8000-000000000001','31000000-0000-4000-8000-000000000001','director@example.invalid','deactivate',NULL);
RESET ROLE;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.escola_users WHERE user_id='32000000-0000-4000-8000-000000000002') THEN RAISE EXCEPTION 'deactivation retained membership'; END IF;
END $$;
-- Real deployed role inheritance and verified global separation.
UPDATE public.escola_users SET papel='admin_financeiro' WHERE user_id='32000000-0000-4000-8000-000000000003';
SET ROLE authenticated;
DO $$ DECLARE a jsonb; BEGIN
 a:=public.klasse_institutional_membership_authority('31000000-0000-4000-8000-000000000001',true,ARRAY['admin']);
 IF a->>'role_allowed' IS DISTINCT FROM 'true' OR a->>'membership_role' IS DISTINCT FROM 'admin_financeiro' OR a->>'profile_role' IS NOT NULL THEN RAISE EXCEPTION 'deployed inheritance divergence'; END IF;
 IF public.klasse_institutional_membership_authority('31000000-0000-4000-8000-000000000001',true,ARRAY['professor'])->>'role_allowed' IS DISTINCT FROM 'false' THEN RAISE EXCEPTION 'unexpected inheritance'; END IF;
END $$;
RESET ROLE;
UPDATE public.profiles SET role='super_admin' WHERE user_id='32000000-0000-4000-8000-000000000003';
SET ROLE authenticated;
DO $$ DECLARE a jsonb; BEGIN
 a:=public.klasse_institutional_membership_authority('31000000-0000-4000-8000-000000000002',true,ARRAY['admin']);
 IF a->>'global_actor' IS DISTINCT FROM 'true' OR a->>'profile_role' IS DISTINCT FROM 'super_admin' THEN RAISE EXCEPTION 'verified global actor denied'; END IF;
 IF public.klasse_institutional_membership_authority('31000000-0000-4000-8000-000000000003',true,ARRAY['admin']) IS NOT NULL THEN RAISE EXCEPTION 'global actor escaped K12 boundary'; END IF;
END $$;
RESET ROLE;
SELECT 'PASS incremental institutional membership, rollout, role distinction, tenant, revoked session, password and grants' AS result;
