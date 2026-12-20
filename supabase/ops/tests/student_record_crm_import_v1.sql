-- Disposable PG17 only. Real CRM registration RPC + real candidate v4 writer,
-- with minimal synthetic tables and a reduced identity/role fixture.
\set ON_ERROR_STOP on
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE SCHEMA auth;
CREATE SCHEMA internal;
CREATE SCHEMA klasse_private;
GRANT USAGE ON SCHEMA auth,klasse_private TO authenticated;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
CREATE FUNCTION public.user_has_role_in_school(uuid,text[]) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT auth.uid()='00000000-0000-0000-0000-000000000001'::uuid AND $1='00000000-0000-0000-0000-000000000010'::uuid $$;
CREATE FUNCTION public.current_tenant_escola_id() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT '00000000-0000-0000-0000-000000000010'::uuid $$;
CREATE FUNCTION public.can_manage_historico_transitado(uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT public.user_has_role_in_school($1,ARRAY['secretaria']) $$;
CREATE FUNCTION public.is_staff_escola(uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT public.user_has_role_in_school($1,ARRAY['secretaria']) $$;
CREATE FUNCTION klasse_private.crm_admin() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT auth.uid()='00000000-0000-0000-0000-000000000001'::uuid $$;
CREATE FUNCTION internal.archived_identity_fence(uuid) RETURNS void LANGUAGE sql AS $$ SELECT pg_advisory_xact_lock(hashtextextended($1::text,0)) $$;
CREATE TABLE public.escolas(id uuid PRIMARY KEY,plano_atual text);
CREATE TABLE public.app_plan_limits(plan text PRIMARY KEY,max_alunos int);
CREATE TABLE public.anos_letivos(id uuid PRIMARY KEY,escola_id uuid,ano int,ativo boolean DEFAULT true);
CREATE TABLE public.alunos(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,import_id uuid,deleted_at timestamptz,nome text,nome_completo text,data_nascimento date,numero_processo_legado text,bi_numero text,nif text,sexo text,telefone text,encarregado_nome text,encarregado_telefone text,encarregado_email text,naturalidade text,provincia text,pai_nome text,mae_nome text,encarregado_relacao text,email text,campos_extras jsonb,status text,updated_at timestamptz);
CREATE TABLE public.profiles(user_id uuid PRIMARY KEY,deleted_at timestamptz,role text,escola_id uuid);
CREATE TABLE public.escola_users(escola_id uuid,user_id uuid,papel text);
CREATE TABLE auth.users(id uuid PRIMARY KEY,banned_until timestamptz);
CREATE TABLE auth.sessions(id uuid PRIMARY KEY,user_id uuid,not_after timestamptz);
CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb,'{}'::jsonb) $$;
CREATE FUNCTION public.raa_has_exact_school_role(p_escola_id uuid,p_roles text[]) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT auth.uid() IS NOT NULL AND EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=p_escola_id AND eu.user_id=auth.uid() AND eu.papel=ANY(p_roles))
$$;
INSERT INTO public.profiles VALUES('00000000-0000-0000-0000-000000000001',NULL,'secretaria','00000000-0000-0000-0000-000000000010');
INSERT INTO public.escola_users VALUES('00000000-0000-0000-0000-000000000010','00000000-0000-0000-0000-000000000001','secretaria');
INSERT INTO auth.users VALUES('00000000-0000-0000-0000-000000000001',NULL);
INSERT INTO auth.sessions VALUES('00000000-0000-0000-0000-000000000099','00000000-0000-0000-0000-000000000001',NULL);
SELECT set_config('request.jwt.claims','{"session_id":"00000000-0000-0000-0000-000000000099","app_metadata":{"role":"super_admin"}}',false);
CREATE TABLE public.candidaturas(id uuid PRIMARY KEY,escola_id uuid,aluno_id uuid,ano_letivo int,status text,matricula_id uuid,dados_candidato jsonb);
CREATE TABLE public.matriculas(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,import_id uuid,aluno_id uuid,turma_id uuid,ano_letivo int,status text,ativo boolean,session_id uuid,data_matricula date,numero_matricula text,data_inicio_financeiro date,UNIQUE(escola_id,aluno_id,ano_letivo));
CREATE TABLE public.cursos(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,codigo text,course_code text,nome text,status_aprovacao text,import_id uuid);
CREATE TABLE public.classes(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,curso_id uuid,numero int,nome text);
CREATE TABLE public.turmas(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,nome text,ano_letivo int,ano_letivo_id uuid,session_id uuid,turno text,curso_id uuid,turma_codigo text,turma_code text,classe_num int,letra text,status_validacao text,import_id uuid,classe_id uuid,UNIQUE(escola_id,ano_letivo,turma_codigo));
CREATE TABLE public.curso_curriculos(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,curso_id uuid,ano_letivo_id uuid,status text);
CREATE TABLE public.dependencias_academicas_transicao(id uuid PRIMARY KEY,escola_id uuid,aluno_id uuid,matricula_destino_id uuid,status text);
CREATE TABLE public.onboarding_requests(id uuid PRIMARY KEY,escola_id uuid,ano_letivo text,status text);
CREATE TABLE public.onboarding_uploads(id uuid PRIMARY KEY,onboarding_id uuid,original_name text,intake_category text,status text);
CREATE TABLE public.import_migrations(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid NOT NULL,created_by uuid,status text NOT NULL,processed_at timestamptz,total_rows int DEFAULT 0,column_map jsonb,imported_rows int DEFAULT 0,error_rows int DEFAULT 0,file_name text,file_hash text);
CREATE TABLE public.import_errors(id bigint GENERATED ALWAYS AS IDENTITY,import_id uuid,message text,raw_value text);
CREATE TABLE public.staging_alunos(id bigint GENERATED ALWAYS AS IDENTITY,import_id uuid,escola_id uuid,row_number int,nome text,data_nascimento date,telefone text,bi text,bi_numero text,nif text,email text,encarregado_nome text,encarregado_telefone text,encarregado_email text,sexo text,numero_processo text,curso_codigo text,classe_numero int,turno_codigo text,turma_letra text,turma_codigo text,ano_letivo int,numero_matricula text,raw_data jsonb);
ALTER TABLE public.candidaturas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.staging_alunos ENABLE ROW LEVEL SECURITY;
-- Deliberately reduced resolver, not evidence for the production identity engine.
CREATE FUNCTION internal.resolve_student_identity(p_school uuid,p_name text,p_birth date,p_bi text,p_unused uuid,p_hint uuid) RETURNS uuid LANGUAGE sql AS $$
 SELECT a.id FROM public.alunos a WHERE a.escola_id=p_school AND a.deleted_at IS NULL AND a.nome=p_name AND a.data_nascimento=p_birth AND a.bi_numero=p_bi LIMIT 1
$$;
INSERT INTO public.escolas VALUES('00000000-0000-0000-0000-000000000010','fixture');
INSERT INTO public.app_plan_limits VALUES('fixture',1000);
INSERT INTO public.anos_letivos VALUES('00000000-0000-0000-0000-000000000030','00000000-0000-0000-0000-000000000010',2026,true);
INSERT INTO public.onboarding_requests VALUES('00000000-0000-0000-0000-000000000040','00000000-0000-0000-0000-000000000010','2026','aberto');
INSERT INTO public.onboarding_uploads VALUES
('00000000-0000-0000-0000-000000000050','00000000-0000-0000-0000-000000000040','synthetic.xlsx','alunos','aprovado'),
('00000000-0000-0000-0000-000000000051','00000000-0000-0000-0000-000000000040','synthetic-invalid.xlsx','alunos','aprovado');
-- Full metadata candidate also defines admission/edit writers outside the
-- reduced fixture. Disable definition checking ONLY for these unused bodies;
-- the invoked helpers and importer compile and run normally at execution.
SET check_function_bodies=off;
\ir ../../migration_candidates/student_year_intake_v1.sql
\ir ../../migration_candidates/student_record_metadata_v1.sql
SET check_function_bodies=on;
\ir ../../migration_candidates/student_record_import_v1.sql
\ir ../../migrations/20280114000000_crm_student_intake_canonical_import.sql
REVOKE EXECUTE ON FUNCTION public.importar_alunos_v4(uuid,uuid,text,date) FROM PUBLIC,anon,authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
-- Actual registration path uses onboarding mode, never creates enrollment/billing.
SET ROLE authenticated;
DO $$
DECLARE u uuid:='00000000-0000-0000-0000-000000000050'; r jsonb;
 p jsonb:='[{"nome":"Synthetic A","data_nascimento":"2010-01-01","sexo":"F","numero_processo":"001","bi_numero":"TEST1","turma_codigo":"ESG-10-M-A","row_number":6,"raw_data":{"naturalidade":"Benguela","student_record_v1":{"documento_data_emissao":"2024-01-01","encarregado_profissao":"Docente"},"intake_context_v1":{"situacao_classe":"Repete"}}}]';
BEGIN
 r:=public.crm_import_student_registrations(u,repeat('a',64),'{"ano_letivo":"2026"}',p);
 IF r->>'imported' IS DISTINCT FROM '1' OR r->>'alreadyImported' IS DISTINCT FROM 'false' THEN RAISE EXCEPTION 'CRM_REGISTRATION_FAILED'; END IF;
 r:=public.crm_import_student_registrations(u,repeat('a',64),'{"ano_letivo":"2026"}',p);
 IF r->>'alreadyImported' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'RETRY_FAILED'; END IF;
 BEGIN
  PERFORM public.crm_import_student_registrations(u,repeat('b',64),'{"ano_letivo":"2026"}',p);
  RAISE EXCEPTION 'ALTERED_RETRY_ACCEPTED';
 EXCEPTION WHEN serialization_failure THEN NULL; END;
 BEGIN
  PERFORM public.crm_import_student_registrations('00000000-0000-0000-0000-000000000051',repeat('c',64),'{"ano_letivo":"2026"}',
   p||'[{"nome":"Synthetic B","data_nascimento":"2011-01-01","sexo":"M","numero_processo":"002","bi_numero":"TEST2","turma_codigo":"ESG-10-M-A","row_number":7,"raw_data":{"student_record_v1":{"documento_data_emissao":"2025-02-29"}}}]'::jsonb);
  RAISE EXCEPTION 'INVALID_BATCH_ACCEPTED';
 EXCEPTION WHEN check_violation THEN NULL; END;
END $$;
RESET ROLE;
DO $$ DECLARE a uuid; s uuid:='00000000-0000-0000-0000-000000000010'; r jsonb; BEGIN
 IF (SELECT count(*) FROM public.alunos)<>1 OR (SELECT count(*) FROM public.import_migrations)<>1 OR (SELECT count(*) FROM public.staging_alunos)<>1 OR EXISTS(SELECT 1 FROM public.matriculas)
 THEN RAISE EXCEPTION 'CRM_ATOMICITY_FAILED'; END IF;
 SELECT id INTO a FROM public.alunos WHERE numero_processo_legado='001';
 IF NOT EXISTS(SELECT 1 FROM public.alunos WHERE id=a AND naturalidade='Benguela' AND campos_extras#>>'{student_record_v1,encarregado_profissao}'='Docente') THEN RAISE EXCEPTION 'METADATA_LOST'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.staging_alunos WHERE resolved_aluno_id=a) THEN RAISE EXCEPTION 'SOURCE_LINK_LOST'; END IF;
 r:=public.student_year_intake_get(s,a,NULL);
 IF r#>>'{declaration,situacao_classe}' IS DISTINCT FROM 'Repete' OR r#>>'{student_record,encarregado_profissao}' IS DISTINCT FROM 'Docente' THEN RAISE EXCEPTION 'PROJECTION_LOST'; END IF;
END $$;
SELECT 'STUDENT_RECORD_CRM_IMPORT_FIXTURE_PASSED';
