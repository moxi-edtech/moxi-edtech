-- Reduced PG17 fixture for the deny-only increment; NOT production schema.
CREATE SCHEMA auth;
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN BYPASSRLS;
CREATE SCHEMA klasse_private;
REVOKE ALL ON SCHEMA klasse_private FROM PUBLIC;
GRANT USAGE ON SCHEMA auth,klasse_private TO authenticated;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.uid',true),'')::uuid $$;
CREATE FUNCTION public.current_tenant_escola_id() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.school',true),'')::uuid $$;
CREATE TABLE public.profiles(user_id uuid PRIMARY KEY,role text,deleted_at timestamptz,escola_id uuid,email_auth text);
CREATE TABLE public.escola_users(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid,escola_id uuid,tenant_type text,papel text,UNIQUE(user_id,escola_id));
CREATE TABLE public.escola_administradores(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid,escola_id uuid);
DO $$ DECLARE rel text;
BEGIN
 FOREACH rel IN ARRAY ARRAY['profiles','escola_users','escola_administradores'] LOOP
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',rel);
  EXECUTE format('GRANT SELECT,INSERT,UPDATE,DELETE ON public.%I TO authenticated',rel);
  EXECUTE format('CREATE POLICY legacy_tenant_all ON public.%I FOR ALL TO authenticated USING (escola_id=public.current_tenant_escola_id()) WITH CHECK (escola_id=public.current_tenant_escola_id())',rel);
 END LOOP;
END $$;
