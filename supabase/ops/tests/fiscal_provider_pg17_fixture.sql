-- Disposable PostgreSQL fixture; never execute on a hosted database.
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN BYPASSRLS;
CREATE TABLE public.fiscal_empresas (id uuid PRIMARY KEY);
INSERT INTO public.fiscal_empresas VALUES
 ('00000000-0000-4000-8000-000000000001'),
 ('00000000-0000-4000-8000-000000000002');
-- Minimal model of Supabase auth and the canonical Super Admin check (same body as main).
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
CREATE TABLE public.profiles (user_id uuid NOT NULL, role text NOT NULL, deleted_at timestamptz,
                              created_at timestamptz NOT NULL DEFAULT now());
CREATE FUNCTION public.is_super_admin() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM public.profiles p WHERE p.user_id=auth.uid() AND p.role='super_admin' AND p.deleted_at IS NULL)
$$;
INSERT INTO public.profiles(user_id, role, deleted_at) VALUES
 ('00000000-0000-4000-8000-0000000000a1', 'super_admin', NULL),
 ('00000000-0000-4000-8000-0000000000a2', 'super_admin', NULL),
 ('00000000-0000-4000-8000-0000000000b1', 'secretaria', NULL),
 ('00000000-0000-4000-8000-0000000000a9', 'super_admin', '2026-01-01');
-- Model permissive Supabase default privileges to verify explicit revocation.
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role;
