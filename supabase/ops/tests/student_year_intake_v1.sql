-- Run only on disposable PG17; roles anon/authenticated already exist.
\set ON_ERROR_STOP on
CREATE SCHEMA auth;
CREATE SCHEMA internal;
CREATE SCHEMA klasse_private;
GRANT USAGE ON SCHEMA auth,internal,klasse_private TO authenticated;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
CREATE FUNCTION public.user_has_role_in_school(uuid,text[]) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT auth.uid()='00000000-0000-0000-0000-000000000001'::uuid AND $1='00000000-0000-0000-0000-000000000010'::uuid $$;
CREATE FUNCTION public.is_staff_escola(uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT public.user_has_role_in_school($1,ARRAY['secretaria']) $$;
CREATE TABLE public.alunos(id uuid PRIMARY KEY,escola_id uuid NOT NULL,deleted_at timestamptz);
CREATE TABLE public.anos_letivos(id uuid PRIMARY KEY,escola_id uuid NOT NULL,ano int NOT NULL,UNIQUE(escola_id,ano));
CREATE TABLE public.matriculas(id uuid PRIMARY KEY,escola_id uuid NOT NULL,aluno_id uuid,ano_letivo int);
CREATE TABLE public.candidaturas(id uuid PRIMARY KEY,escola_id uuid NOT NULL,aluno_id uuid,ano_letivo int,status text,matricula_id uuid,dados_candidato jsonb);
CREATE TABLE public.import_migrations(id uuid PRIMARY KEY,escola_id uuid NOT NULL,status text,processed_at timestamptz);
CREATE TABLE public.staging_alunos(id uuid PRIMARY KEY,escola_id uuid NOT NULL,import_id uuid,ano_letivo int,raw_data jsonb);
ALTER TABLE public.candidaturas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.staging_alunos ENABLE ROW LEVEL SECURITY;
-- Simulate broad existing permissive policies. New restrictive policy must win.
CREATE POLICY old_candidaturas ON public.candidaturas FOR ALL TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY old_staging ON public.staging_alunos FOR SELECT TO authenticated USING (true);
GRANT SELECT,INSERT,UPDATE ON public.candidaturas TO authenticated;
GRANT SELECT ON public.staging_alunos TO authenticated;
INSERT INTO public.alunos VALUES('00000000-0000-0000-0000-000000000020','00000000-0000-0000-0000-000000000010',NULL);
INSERT INTO public.anos_letivos VALUES('00000000-0000-0000-0000-000000000030','00000000-0000-0000-0000-000000000010',2026),('00000000-0000-0000-0000-000000000031','00000000-0000-0000-0000-000000000010',2027),('00000000-0000-0000-0000-000000000032','00000000-0000-0000-0000-000000000011',2026);
INSERT INTO public.import_migrations VALUES('00000000-0000-0000-0000-000000000040','00000000-0000-0000-0000-000000000010','imported',now()),('00000000-0000-0000-0000-000000000041','00000000-0000-0000-0000-000000000010','validado',NULL);
\ir ../../migration_candidates/student_year_intake_v1.sql
INSERT INTO public.staging_alunos VALUES
 ('00000000-0000-0000-0000-000000000050','00000000-0000-0000-0000-000000000010','00000000-0000-0000-0000-000000000040',2026,'{"intake_context_v1":{"situacao_classe":"Repete"}}','00000000-0000-0000-0000-000000000020'),
 ('00000000-0000-0000-0000-000000000051','00000000-0000-0000-0000-000000000010','00000000-0000-0000-0000-000000000041',2026,'{"intake_context_v1":{"situacao_classe":"Unprocessed"}}','00000000-0000-0000-0000-000000000020'),
 ('00000000-0000-0000-0000-000000000052','00000000-0000-0000-0000-000000000011','00000000-0000-0000-0000-000000000040',2026,'{"intake_context_v1":{"situacao_classe":"Foreign"}}','00000000-0000-0000-0000-000000000020');
INSERT INTO public.matriculas VALUES('00000000-0000-0000-0000-000000000060','00000000-0000-0000-0000-000000000010','00000000-0000-0000-0000-000000000020',2027);
INSERT INTO public.candidaturas VALUES
 ('00000000-0000-0000-0000-000000000070','00000000-0000-0000-0000-000000000010','00000000-0000-0000-0000-000000000020',2027,'matriculado','00000000-0000-0000-0000-000000000060','{"intake_context_v1":{"situacao_classe":"1ª Vez"}}'),
 ('00000000-0000-0000-0000-000000000071','00000000-0000-0000-0000-000000000010','00000000-0000-0000-0000-000000000020',2026,'rascunho',NULL,'{"intake_context_v1":{"situacao_classe":"Draft"}}'),
 ('00000000-0000-0000-0000-000000000072','00000000-0000-0000-0000-000000000010','00000000-0000-0000-0000-000000000020',2026,'rascunho',NULL,'{}');
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
SET ROLE authenticated;
DO $$
DECLARE s uuid:='00000000-0000-0000-0000-000000000010'; a uuid:='00000000-0000-0000-0000-000000000020'; r jsonb;
BEGIN
 r:=public.student_year_intake_get(s,a,'00000000-0000-0000-0000-000000000030');
 IF r#>>'{declaration,situacao_classe}' IS DISTINCT FROM 'Repete' OR r->>'source' IS DISTINCT FROM 'importacao' THEN RAISE EXCEPTION 'WRONG_IMPORT_SOURCE %',r; END IF;
 r:=public.student_year_intake_get(s,a,'00000000-0000-0000-0000-000000000031');
 IF r#>>'{declaration,situacao_classe}' IS DISTINCT FROM '1ª Vez' OR r->>'source' IS DISTINCT FROM 'admissao' THEN RAISE EXCEPTION 'WRONG_ADMISSION_SOURCE %',r; END IF;
 BEGIN PERFORM public.student_year_intake_get(s,a,'00000000-0000-0000-0000-000000000032'); RAISE EXCEPTION 'FOREIGN_YEAR_ACCEPTED'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN UPDATE public.staging_alunos SET resolved_aluno_id=a; RAISE EXCEPTION 'DIRECT_LINK_ACCEPTED'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM internal.student_intake_context_merge('{}','{"status":"ativo"}'); RAISE EXCEPTION 'UNKNOWN_FIELD'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 IF internal.student_intake_context_merge('{"situacao_classe":"Repete"}','{"situacao_classe":null}')<>'{}' THEN RAISE EXCEPTION 'NULL_CLEAR'; END IF;
END $$;
RESET ROLE;
INSERT INTO public.matriculas VALUES('00000000-0000-0000-0000-000000000061','00000000-0000-0000-0000-000000000010','00000000-0000-0000-0000-000000000020',2026);
INSERT INTO public.candidaturas VALUES('00000000-0000-0000-0000-000000000073','00000000-0000-0000-0000-000000000010','00000000-0000-0000-0000-000000000020',2026,'matriculado','00000000-0000-0000-0000-000000000061','{"intake_context_v1":{"situacao_classe":"1ª Vez"}}');
SET ROLE authenticated;
DO $$
DECLARE r jsonb;
BEGIN
 r:=public.student_year_intake_get('00000000-0000-0000-0000-000000000010','00000000-0000-0000-0000-000000000020','00000000-0000-0000-0000-000000000030');
 IF r->>'conflict' IS DISTINCT FROM 'true' OR r->'declaration' IS DISTINCT FROM '{}'::jsonb THEN RAISE EXCEPTION 'DIVERGENT_SOURCE_SILENTLY_SELECTED %',r; END IF;
END $$;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',false);
DO $$
BEGIN
 IF EXISTS(SELECT 1 FROM public.candidaturas WHERE dados_candidato?'intake_context_v1') OR EXISTS(SELECT 1 FROM public.staging_alunos) THEN RAISE EXCEPTION 'RESTRICTIVE_READ_FAILED'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.candidaturas WHERE id='00000000-0000-0000-0000-000000000072') THEN RAISE EXCEPTION 'LEGACY_ROW_HIDDEN'; END IF;
 BEGIN UPDATE public.candidaturas SET dados_candidato='{"intake_context_v1":{"situacao_classe":"Repete"}}' WHERE id='00000000-0000-0000-0000-000000000072'; RAISE EXCEPTION 'UNAUTHORIZED_WRITE_ACCEPTED'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.student_year_intake_get('00000000-0000-0000-0000-000000000010','00000000-0000-0000-0000-000000000020','00000000-0000-0000-0000-000000000030'); RAISE EXCEPTION 'UNAUTHORIZED_RPC_ACCEPTED'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
DO $$BEGIN
 IF to_regclass('klasse_private.student_year_intake') IS NOT NULL THEN RAISE EXCEPTION 'PARALLEL_TABLE_CREATED'; END IF;
END $$;
SELECT 'SOURCE_PROJECTION_FIXTURE_PASSED' AS result;
