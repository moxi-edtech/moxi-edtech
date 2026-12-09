-- Disposable, incremental fixture. Auth schema is real local Supabase.
-- Models the inspected production contracts for these tables, not the full schema.
CREATE SCHEMA IF NOT EXISTS klasse_presence_private;
-- Match the existing private schema contract installed by internal CRM.
CREATE SCHEMA IF NOT EXISTS klasse_private;
REVOKE ALL ON SCHEMA klasse_private FROM PUBLIC;
GRANT USAGE ON SCHEMA klasse_private TO authenticated;
CREATE TYPE public.user_role AS ENUM ('super_admin','global_admin','admin','professor','aluno','secretaria','financeiro','encarregado','secretaria_financeiro','admin_financeiro','admin_escola','staff_admin','formacao_admin','formacao_secretaria','formacao_financeiro','formador','formando');
CREATE TABLE public.escolas(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),nome text NOT NULL,status text NOT NULL DEFAULT 'ativa',tenant_type text NOT NULL DEFAULT 'k12');
CREATE TABLE public.profiles(user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,nome text NOT NULL,email text,telefone text,role public.user_role NOT NULL DEFAULT 'aluno',global_role text,escola_id uuid REFERENCES public.escolas(id),current_escola_id uuid REFERENCES public.escolas(id),deleted_at timestamptz,numero_processo_login text,created_at timestamptz DEFAULT now());
CREATE TABLE public.escola_users(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid NOT NULL REFERENCES public.escolas(id),user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,papel text DEFAULT 'secretaria',role text DEFAULT 'staff',tenant_type text DEFAULT 'k12',created_at timestamptz DEFAULT now(),UNIQUE(escola_id,user_id));
ALTER TABLE public.escola_users ADD CONSTRAINT escola_users_papel_check CHECK (papel IN ('admin','staff_admin','financeiro','secretaria','aluno','professor','admin_escola','admin_financeiro','secretaria_financeiro','diretor','formacao_admin','formacao_secretaria','formacao_financeiro','formador','formando','admin_secretaria','admin_secretario'));
CREATE TABLE public.escola_administradores(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid NOT NULL REFERENCES public.escolas(id),user_id uuid NOT NULL REFERENCES auth.users(id),cargo text DEFAULT 'administrador_escolar',UNIQUE(escola_id,user_id));
CREATE TABLE public.escola_user_polos(user_id uuid,escola_id uuid);
CREATE TABLE public.fiscal_empresa_users(user_id uuid);
CREATE TABLE public.teachers(profile_id uuid,escola_id uuid);
CREATE TABLE public.alunos(profile_id uuid,escola_id uuid);
CREATE FUNCTION public.handle_new_user() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN INSERT INTO public.profiles(user_id,nome,email,role,escola_id,current_escola_id)
 VALUES(NEW.id,coalesce(NEW.raw_user_meta_data->>'nome','Synthetic'),NEW.email,'encarregado',
 nullif(NEW.raw_user_meta_data->>'escola_id','')::uuid,nullif(NEW.raw_user_meta_data->>'escola_id','')::uuid);
 RETURN NEW; END $$;
CREATE TRIGGER on_auth_user_created AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();
CREATE FUNCTION public.sync_user_role_to_auth() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN UPDATE auth.users SET raw_app_meta_data=coalesce(raw_app_meta_data,'{}'::jsonb)||jsonb_build_object('role',NEW.role) WHERE id=NEW.user_id; RETURN NEW; END $$;
CREATE TRIGGER on_profile_role_update AFTER INSERT OR UPDATE OF role ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.sync_user_role_to_auth();
CREATE FUNCTION public.is_super_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$ SELECT EXISTS(SELECT 1 FROM public.profiles p WHERE p.user_id=auth.uid() AND p.role='super_admin') $$;
CREATE FUNCTION public.is_global_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$ SELECT EXISTS(SELECT 1 FROM public.profiles p WHERE p.user_id=auth.uid() AND p.role='global_admin') $$;
CREATE FUNCTION public.check_super_admin_role() RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$ SELECT auth.jwt()->'app_metadata'->>'role' IN ('super_admin','global_admin') OR public.is_super_admin() OR public.is_global_admin() $$;
CREATE FUNCTION public.current_escola_id() RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$ SELECT (auth.jwt()->'raw_app_meta_data'->>'escola_id')::uuid $$;
CREATE FUNCTION public.current_tenant_escola_id() RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$ SELECT coalesce((auth.jwt()->'app_metadata'->>'escola_id')::uuid,(SELECT p.current_escola_id FROM public.profiles p WHERE p.user_id=auth.uid())) $$;
CREATE FUNCTION public.get_my_escola_id() RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$ SELECT escola_id FROM public.profiles WHERE user_id=auth.uid() $$;
-- Bootstrap dependency: replaced by the exact deployed SQL before validation.
CREATE FUNCTION public.user_has_role_in_school(p_escola_id uuid,p_roles text[]) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$ SELECT false $$;
ALTER TABLE public.escola_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.escola_administradores ENABLE ROW LEVEL SECURITY;
CREATE POLICY escola_users_select_v3 ON public.escola_users FOR SELECT USING(user_id=auth.uid() OR (escola_id=public.current_tenant_escola_id() AND public.user_has_role_in_school(escola_id,ARRAY['admin','admin_escola','secretaria','staff_admin'])) OR public.check_super_admin_role());
CREATE POLICY escola_users_insert ON public.escola_users FOR INSERT TO authenticated WITH CHECK(public.check_super_admin_role() OR escola_id=public.current_escola_id() OR public.user_has_role_in_school(escola_id,ARRAY['admin','admin_escola','staff_admin','secretaria']));
CREATE POLICY escola_users_update ON public.escola_users FOR UPDATE TO authenticated USING(public.check_super_admin_role() OR escola_id=public.current_escola_id() OR public.user_has_role_in_school(escola_id,ARRAY['admin','admin_escola','staff_admin','secretaria'])) WITH CHECK(public.check_super_admin_role() OR escola_id=public.current_escola_id() OR public.user_has_role_in_school(escola_id,ARRAY['admin','admin_escola','staff_admin','secretaria']));
CREATE POLICY escola_users_delete ON public.escola_users FOR DELETE TO authenticated USING(escola_id=public.current_escola_id());
CREATE POLICY profiles_select ON public.profiles FOR SELECT TO authenticated USING(user_id=auth.uid() OR (escola_id IS NOT NULL AND escola_id=public.get_my_escola_id()) OR public.is_super_admin());
CREATE POLICY profiles_update ON public.profiles FOR UPDATE TO authenticated USING(user_id=auth.uid() OR public.check_super_admin_role());
CREATE POLICY profiles_insert ON public.profiles FOR INSERT TO authenticated WITH CHECK(public.check_super_admin_role());
CREATE POLICY escola_admins_unificado_v3 ON public.escola_administradores FOR ALL TO authenticated USING(escola_id IN (SELECT p.escola_id FROM public.profiles p WHERE p.user_id=auth.uid()));
GRANT SELECT,INSERT,UPDATE,DELETE ON public.profiles,public.escola_users,public.escola_administradores TO authenticated,service_role;
GRANT SELECT ON public.escolas TO authenticated,service_role;

-- Student access contract fixture. No academic registration or historical replay.
ALTER TABLE public.escolas ADD COLUMN aluno_portal_enabled boolean NOT NULL DEFAULT true;
ALTER TABLE public.escolas ADD COLUMN login_sigla text NOT NULL DEFAULT 'TST';
ALTER TABLE public.profiles ADD COLUMN email_auth text;
ALTER TABLE public.alunos ADD COLUMN id uuid PRIMARY KEY DEFAULT gen_random_uuid(), ADD COLUMN usuario_auth_id uuid, ADD COLUMN nome text NOT NULL DEFAULT 'Synthetic', ADD COLUMN numero_processo text, ADD COLUMN deleted_at timestamptz, ADD COLUMN acesso_bloqueado boolean DEFAULT false, ADD COLUMN acesso_liberado boolean DEFAULT false, ADD COLUMN data_ativacao timestamptz, ADD COLUMN status text DEFAULT 'ativo';
CREATE TABLE public.professores(profile_id uuid);
CREATE SCHEMA IF NOT EXISTS internal;
CREATE TABLE internal.student_integrity_auth_requests(aluno_id uuid PRIMARY KEY,bound_at timestamptz);
-- The real fence delegates to archived_identity_fence; fixture models the
-- same transaction-level serialization, not the archived subsystem.
CREATE FUNCTION internal.student_identity_fence(p_escola_id uuid) RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF p_escola_id IS NULL THEN RAISE EXCEPTION 'IDENTITY_SCHOOL_REQUIRED' USING ERRCODE='22023'; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('fixture-student:'||p_escola_id::text,0));
END $$;
CREATE FUNCTION public.build_numero_login(p_escola_id uuid,p_numero_processo text) RETURNS text LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT upper(e.login_sigla)||regexp_replace(upper(trim(p_numero_processo)),'[^A-Z0-9]','','g') FROM public.escolas e WHERE e.id=p_escola_id
$$;

ALTER TABLE public.professores ADD COLUMN escola_id uuid REFERENCES public.escolas(id);
-- Existing dashboard projection shape; test actor/tenant boundary, not count algorithm.
CREATE VIEW public.vw_admin_dashboard_counts AS SELECT e.id escola_id, 0::integer alunos_ativos,0::integer turmas_total,(SELECT count(*)::integer FROM public.escola_users eu WHERE eu.escola_id=e.id AND eu.papel='professor') professores_total FROM public.escolas e;
DO $$
DECLARE rel text;
BEGIN
 FOREACH rel IN ARRAY ARRAY['matriculas','pagamentos','mensalidades','notas','turmas','curso_curriculos','curso_matriz','turma_disciplinas'] LOOP
  EXECUTE format('CREATE TABLE public.%I (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), escola_id uuid NOT NULL REFERENCES public.escolas(id), payload text)',rel);
 END LOOP;
 FOREACH rel IN ARRAY ARRAY['alunos','matriculas','professores','pagamentos','mensalidades','notas','turmas','curso_curriculos','curso_matriz','turma_disciplinas'] LOOP
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',rel);
  EXECUTE format('GRANT SELECT,INSERT,UPDATE,DELETE ON public.%I TO authenticated',rel);
  EXECUTE format('CREATE POLICY fixture_tenant_all ON public.%I FOR ALL TO authenticated USING (escola_id=public.current_tenant_escola_id()) WITH CHECK (escola_id=public.current_tenant_escola_id())',rel);
 END LOOP;
END $$;
