-- Disposable PostgreSQL only. Never run against an operational database.
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN;
CREATE SCHEMA auth;
CREATE SCHEMA internal;
-- Actual fence definition from #525, isolated fixture only; not a second production fence.
CREATE TABLE internal.archived_student_identity_fence (
 escola_id uuid PRIMARY KEY, version bigint NOT NULL DEFAULT 0
);
ALTER TABLE internal.archived_student_identity_fence ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON internal.archived_student_identity_fence FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION internal.archived_identity_fence(p_school uuid) RETURNS void
LANGUAGE sql VOLATILE SET search_path='' AS $$
 INSERT INTO internal.archived_student_identity_fence AS f(escola_id,version)
 VALUES(p_school,1) ON CONFLICT(escola_id) DO UPDATE SET version=f.version+1
$$;
REVOKE ALL ON FUNCTION internal.archived_identity_fence(uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
CREATE TABLE public.escola_users(escola_id uuid,user_id uuid,papel text);
CREATE TABLE public.profiles(user_id uuid,role text,deleted_at timestamptz);
INSERT INTO public.profiles VALUES('20000000-0000-0000-0000-000000000002','super_admin',NULL);
CREATE TABLE public.candidaturas(id uuid PRIMARY KEY,escola_id uuid NOT NULL);
CREATE TABLE public.import_migrations(id uuid PRIMARY KEY,escola_id uuid NOT NULL);
CREATE FUNCTION public.user_has_role_in_school(p_escola_id uuid,p_roles text[]) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS(SELECT 1 FROM public.escola_users e WHERE e.escola_id=p_escola_id AND e.user_id=auth.uid() AND e.papel=ANY(p_roles))
$$;
CREATE TABLE public.alunos(
  id uuid PRIMARY KEY, escola_id uuid NOT NULL, nome text, nome_completo text, data_nascimento date,
  bi_numero text,numero_documento text,numero_processo text,numero_processo_legado text,
  deleted_at timestamptz,deleted_by uuid,deletion_reason text,status text DEFAULT 'ativo',
  profile_id uuid,usuario_auth_id uuid,acesso_liberado boolean DEFAULT false,telefone text
);
CREATE UNIQUE INDEX alunos_bi_key ON public.alunos(escola_id,bi_numero) WHERE bi_numero IS NOT NULL;
CREATE TABLE public.matriculas(id uuid PRIMARY KEY,escola_id uuid NOT NULL,aluno_id uuid REFERENCES public.alunos(id));
CREATE TABLE public.notas(id uuid PRIMARY KEY,escola_id uuid NOT NULL,matricula_id uuid REFERENCES public.matriculas(id),avaliacao_id uuid NOT NULL,valor numeric,is_isento boolean DEFAULT false);
CREATE TABLE public.pagamentos(id uuid PRIMARY KEY,escola_id uuid NOT NULL,aluno_id uuid);
CREATE TABLE public.documentos_emitidos(id uuid PRIMARY KEY,escola_id uuid NOT NULL,aluno_id uuid REFERENCES public.alunos(id));
GRANT USAGE ON SCHEMA public,auth TO authenticated;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.alunos,public.pagamentos TO authenticated;
ALTER TABLE public.alunos ENABLE ROW LEVEL SECURITY;
CREATE POLICY test_school ON public.alunos TO authenticated USING(escola_id='10000000-0000-0000-0000-000000000001') WITH CHECK(escola_id='10000000-0000-0000-0000-000000000001');
GRANT SELECT ON public.escola_users TO authenticated;
INSERT INTO public.escola_users VALUES('10000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001','secretaria');
-- Existing duplicate is retained during migration; one pair has history.
INSERT INTO public.alunos(id,escola_id,nome,data_nascimento,bi_numero,numero_documento,numero_processo) VALUES
('30000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','Ana Teste','2012-01-01','AB-123','AB-123','001'),
('30000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000001','Ana Teste','2012-01-01','AB123','AB123','002'),
('30000000-0000-0000-0000-000000000003','10000000-0000-0000-0000-000000000001','Bela Teste','2011-01-01','CD-456','CD-456','003'),
('30000000-0000-0000-0000-000000000004','10000000-0000-0000-0000-000000000001','Bela Teste','2011-01-01','CD456','CD456','004'),
('30000000-0000-0000-0000-000000000005','10000000-0000-0000-0000-000000000002','Ana Teste','2012-01-01','AB123','AB123','001');
INSERT INTO public.matriculas VALUES('40000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000003');
INSERT INTO public.matriculas VALUES('40000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000004');
INSERT INTO public.notas VALUES
('50000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','40000000-0000-0000-0000-000000000001','80000000-0000-0000-0000-000000000001',12,false),
('50000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000001','40000000-0000-0000-0000-000000000002','80000000-0000-0000-0000-000000000001',15,false);
