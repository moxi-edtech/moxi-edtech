-- Synthetic fixture, never production: the private proofs bucket with its tenant-wide policies.
CREATE SCHEMA storage;
CREATE TABLE storage.objects(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),bucket_id text,name text);
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
CREATE FUNCTION storage.foldername(name text) RETURNS text[] LANGUAGE sql IMMUTABLE AS $$ SELECT (string_to_array(name,'/'))[1:array_length(string_to_array(name,'/'),1)-1] $$;
CREATE FUNCTION public.check_super_admin_role() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE POLICY proofs_all ON storage.objects FOR ALL TO authenticated USING(bucket_id='billing-proofs') WITH CHECK(bucket_id='billing-proofs');
CREATE TABLE IF NOT EXISTS public.alunos(id uuid PRIMARY KEY,escola_id uuid);
CREATE FUNCTION public.current_tenant_escola_id() RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$ SELECT escola_id FROM public.escola_users WHERE user_id=auth.uid() LIMIT 1 $$;
CREATE FUNCTION public.user_has_role_in_school(p_escola_id uuid,p_roles text[]) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$ SELECT EXISTS(SELECT 1 FROM public.escola_users WHERE escola_id=p_escola_id AND user_id=auth.uid() AND papel=ANY(p_roles)) $$;
CREATE FUNCTION public.portal_user_can_access_aluno(p_aluno uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
-- Same policy as migration 20280110000000.
CREATE POLICY billing_proof_student_read_scope ON storage.objects AS RESTRICTIVE FOR SELECT TO authenticated
USING (bucket_id<>'billing-proofs' OR public.check_super_admin_role() OR (
 (storage.foldername(name))[1]=public.current_tenant_escola_id()::text AND (
 public.user_has_role_in_school(public.current_tenant_escola_id(),ARRAY['secretaria','financeiro','secretaria_financeiro','admin_financeiro','admin_escola','admin','staff_admin']) OR
 CASE WHEN (storage.foldername(name))[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
 THEN public.portal_user_can_access_aluno(((storage.foldername(name))[2])::uuid) AND EXISTS (
 SELECT 1 FROM public.alunos a WHERE a.id=((storage.foldername(name))[2])::uuid AND a.escola_id=public.current_tenant_escola_id())
 ELSE false END
 )));
GRANT USAGE ON SCHEMA storage TO authenticated;
GRANT SELECT,INSERT,UPDATE,DELETE ON storage.objects TO authenticated;
GRANT EXECUTE ON FUNCTION public.check_super_admin_role() TO authenticated;
