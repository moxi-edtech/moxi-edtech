-- Disposable cluster only; session settings simulate authenticated requests.
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE anon NOLOGIN;
CREATE ROLE service_role NOLOGIN;
CREATE SCHEMA auth;
CREATE SCHEMA klasse_private;
CREATE SCHEMA klasse_presence_private;
CREATE SCHEMA cc_security;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.actor',true),'')::uuid $$;
CREATE FUNCTION public.current_tenant_escola_id() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.school',true),'')::uuid $$;
CREATE TABLE auth.sessions(id uuid PRIMARY KEY,user_id uuid NOT NULL);
CREATE FUNCTION public.klasse_auth_session_live() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$ SELECT EXISTS(SELECT 1 FROM auth.sessions s WHERE s.user_id=auth.uid() AND s.id=nullif(current_setting('test.sid',true),'')::uuid) $$;
CREATE FUNCTION public.klasse_password_rotation_status() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT jsonb_build_object('required',current_setting('test.rotation',true) IS NOT DISTINCT FROM 'true','session_stale',false) $$;
CREATE FUNCTION public.check_super_admin_role() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE TABLE public.escolas(id uuid PRIMARY KEY,tenant_type text DEFAULT 'k12',status text DEFAULT 'ativa');
CREATE TABLE public.escola_users(escola_id uuid,user_id uuid,tenant_type text DEFAULT 'k12',papel text,role text,PRIMARY KEY(escola_id,user_id));
CREATE TABLE public.profiles(user_id uuid PRIMARY KEY,role text DEFAULT 'staff',deleted_at timestamptz);
CREATE TABLE klasse_presence_private.school_staff_suspensions(school_id uuid,user_id uuid);
CREATE TABLE klasse_presence_private.institutional_staff_rollout(school_id uuid PRIMARY KEY,enabled boolean);
CREATE TABLE public.anos_letivos(id uuid PRIMARY KEY,escola_id uuid,ano integer,ativo boolean,arquivado_em timestamptz);
CREATE TABLE public.cursos(id uuid PRIMARY KEY,escola_id uuid);
CREATE TABLE public.classes(id uuid PRIMARY KEY,escola_id uuid,curso_id uuid,ano_letivo_id uuid);
CREATE TABLE public.turmas(id uuid PRIMARY KEY,escola_id uuid,session_id uuid,ano_letivo_id uuid,ano_letivo integer);
CREATE TABLE public.escola_polos(escola_id uuid,id uuid,ativo boolean);
CREATE TABLE public.escola_user_polos(escola_id uuid,user_id uuid,polo_id uuid);
CREATE TABLE public.escola_turma_polos(escola_id uuid,turma_id uuid,ano_letivo integer,polo_id uuid);
CREATE TABLE cc_security.enforced_schools(escola_id uuid,enabled boolean);
CREATE TABLE public.audit_logs(escola_id uuid,actor_id uuid,action text,entity text,entity_id text,portal text,details jsonb);
GRANT USAGE ON SCHEMA auth,klasse_private TO authenticated;
INSERT INTO public.escolas(id) VALUES ('00000000-0000-4000-8000-000000000001'),('00000000-0000-4000-8000-000000000002');
INSERT INTO public.profiles(user_id) VALUES ('10000000-0000-4000-8000-000000000001'),('10000000-0000-4000-8000-000000000002'),('10000000-0000-4000-8000-000000000003');
INSERT INTO public.escola_users(escola_id,user_id,papel) VALUES
 ('00000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','diretor_pedagogico'),
 ('00000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002','diretor'),
 ('00000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000003','secretaria');
INSERT INTO auth.sessions VALUES
 ('11000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001'),
 ('11000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000002'),
 ('11000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000003');
INSERT INTO klasse_presence_private.institutional_staff_rollout VALUES ('00000000-0000-4000-8000-000000000001',true);
INSERT INTO public.anos_letivos VALUES
 ('20000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000001',2026,true,NULL),
 ('20000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000001',2027,false,NULL);
INSERT INTO public.cursos VALUES ('30000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000001'),('30000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000002');
INSERT INTO public.classes VALUES ('40000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001',NULL),('40000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000002','30000000-0000-4000-8000-000000000002',NULL);
INSERT INTO public.escola_polos VALUES ('00000000-0000-4000-8000-000000000001','50000000-0000-4000-8000-000000000001',true),('00000000-0000-4000-8000-000000000001','50000000-0000-4000-8000-000000000002',true);
INSERT INTO public.escola_user_polos VALUES ('00000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','50000000-0000-4000-8000-000000000001');
INSERT INTO cc_security.enforced_schools VALUES ('00000000-0000-4000-8000-000000000001',true);
INSERT INTO public.turmas VALUES ('60000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001',2026);
INSERT INTO public.escola_turma_polos VALUES ('00000000-0000-4000-8000-000000000001','60000000-0000-4000-8000-000000000001',2026,'50000000-0000-4000-8000-000000000001');
