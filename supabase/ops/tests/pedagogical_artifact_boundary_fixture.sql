-- Disposable fixture augmentation ONLY. Never a hosted migration.
ALTER TABLE public.profiles ADD COLUMN escola_id uuid,ADD COLUMN email text;
ALTER TABLE public.escola_users ADD COLUMN id uuid DEFAULT gen_random_uuid();
ALTER TABLE public.alunos ADD COLUMN status text DEFAULT 'ativo',ADD COLUMN created_at timestamptz DEFAULT now(),ADD COLUMN numero_bi text,ADD COLUMN responsavel_financeiro_nif text;
ALTER TABLE public.matriculas ADD COLUMN created_at timestamptz DEFAULT now();
CREATE TABLE public.teachers(id uuid PRIMARY KEY,escola_id uuid,profile_id uuid,nome_completo text,habilitacoes text,area_formacao text,turnos_disponiveis text[],carga_horaria_maxima integer,carga_lectiva_limite_minutos integer,carga_contratual_minutos integer,numero_bi text,telefone_principal text);
CREATE FUNCTION public.normalize_search_text(VARIADIC text[]) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT lower(array_to_string($1,' ')) $$;
-- Student projection is not exercised by this suite; fail closed by default.
CREATE FUNCTION cc_security.allowed_aluno(uuid,uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE OR REPLACE FUNCTION cc_security.is_enforced(uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT true $$;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.teachers ENABLE ROW LEVEL SECURITY;
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
CREATE POLICY fixture_profile_read ON public.profiles FOR SELECT TO authenticated USING(true);
CREATE POLICY fixture_teacher_read ON public.teachers FOR SELECT TO authenticated USING(true);
-- Deliberately permissive tenant policy tests restrictive write fences.
CREATE POLICY fixture_tenant_object ON storage.objects FOR ALL TO authenticated
 USING(split_part(name,'/',1)=public.current_tenant_escola_id()::text)
 WITH CHECK(split_part(name,'/',1)=public.current_tenant_escola_id()::text);
GRANT SELECT ON public.profiles,public.teachers,public.alunos,public.matriculas TO authenticated;
GRANT SELECT ON public.anos_letivos TO authenticated;
GRANT SELECT,INSERT,UPDATE,DELETE ON storage.objects TO authenticated;
GRANT USAGE ON SCHEMA storage TO authenticated;
