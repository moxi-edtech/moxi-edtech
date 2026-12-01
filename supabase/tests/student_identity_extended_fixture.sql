-- Extend the disposable core fixture only. This models SQL contracts, not actual GoTrue.
ALTER TABLE public.alunos ALTER COLUMN id SET DEFAULT gen_random_uuid();
ALTER TABLE public.alunos
 ADD COLUMN email text, ADD COLUMN sexo text, ADD COLUMN tipo_documento text,
 ADD COLUMN naturalidade text, ADD COLUMN provincia text, ADD COLUMN pai_nome text, ADD COLUMN mae_nome text,
 ADD COLUMN nif text, ADD COLUMN endereco text, ADD COLUMN encarregado_email text, ADD COLUMN encarregado_relacao text,
 ADD COLUMN responsavel text, ADD COLUMN telefone_responsavel text, ADD COLUMN responsavel_nome text,
 ADD COLUMN responsavel_contato text, ADD COLUMN encarregado_nome text, ADD COLUMN encarregado_telefone text,
 ADD COLUMN responsavel_financeiro_nome text, ADD COLUMN responsavel_financeiro_nif text,
 ADD COLUMN mesmo_que_encarregado boolean, ADD COLUMN documentos jsonb, ADD COLUMN campos_extras jsonb;
ALTER TABLE public.profiles ADD PRIMARY KEY(user_id);
ALTER TABLE public.profiles ADD COLUMN escola_id uuid, ADD COLUMN current_escola_id uuid, ADD COLUMN nome text,
 ADD COLUMN email text, ADD COLUMN telefone text, ADD COLUMN data_nascimento date, ADD COLUMN sexo text, ADD COLUMN bi_numero text,
 ADD COLUMN global_role text, ADD COLUMN onboarding_finalizado boolean DEFAULT false,
 ADD COLUMN naturalidade text, ADD COLUMN provincia text, ADD COLUMN nif text, ADD COLUMN encarregado_relacao text;
ALTER TABLE public.escola_users ADD COLUMN tenant_type text;
ALTER TABLE public.escola_users ADD UNIQUE(escola_id,user_id);
CREATE TABLE public.escolas(id uuid PRIMARY KEY,plano_atual text);
CREATE TABLE public.app_plan_limits(plan text PRIMARY KEY,max_alunos integer);
INSERT INTO public.escolas VALUES('10000000-0000-0000-0000-000000000001','essencial');
INSERT INTO public.app_plan_limits VALUES('essencial',600);
CREATE TABLE public.notifications(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,target_role text,tipo text,titulo text,mensagem text,link_acao text);
CREATE TABLE public.outbox_events(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,event_type text,dedupe_key text,idempotency_key text,payload jsonb,tenant_scope text);
CREATE TABLE auth.users(id uuid PRIMARY KEY,email text,raw_app_meta_data jsonb,deleted_at timestamptz);
CREATE FUNCTION public.corrigir_nome_aluno_balcao(p_aluno_id uuid,p_escola_id uuid,p_nome text,p_nome_anterior text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
 UPDATE public.alunos SET nome=p_nome WHERE id=p_aluno_id AND escola_id=p_escola_id;
 RETURN p_nome;
END $$;

-- Mirror the live Auth bootstrap and role synchronization, not a blank profiles table.
CREATE TABLE public.teachers(profile_id uuid);
CREATE FUNCTION public.test_auth_profile_bootstrap() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO public.profiles(user_id,nome,email,role,onboarding_finalizado,escola_id,current_escola_id)
 VALUES(NEW.id,'Novo Usuário',NEW.email,'encarregado',false,NULL,NULL);
 RETURN NEW;
END $$;
CREATE TRIGGER on_auth_user_created AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION public.test_auth_profile_bootstrap();
CREATE FUNCTION public.test_auth_role_sync() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 UPDATE auth.users SET raw_app_meta_data=coalesce(raw_app_meta_data,'{}'::jsonb)||jsonb_build_object('role',NEW.role) WHERE id=NEW.user_id;
 RETURN NEW;
END $$;
CREATE TRIGGER on_profile_role_update AFTER UPDATE OF role ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.test_auth_role_sync();
