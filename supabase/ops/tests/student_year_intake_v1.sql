-- Run on disposable PG17 only. Minimal schema fixture exercises the actual candidate.
\set ON_ERROR_STOP on
CREATE SCHEMA auth;
CREATE SCHEMA internal;
CREATE SCHEMA klasse_private;
GRANT USAGE ON SCHEMA auth,internal,klasse_private TO authenticated;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
CREATE FUNCTION public.user_has_role_in_school(uuid,text[]) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT auth.uid()='00000000-0000-0000-0000-000000000001'::uuid AND $1='00000000-0000-0000-0000-000000000010'::uuid $$;
CREATE TABLE public.escolas(id uuid PRIMARY KEY);
CREATE TABLE public.alunos(id uuid PRIMARY KEY,escola_id uuid NOT NULL,deleted_at timestamptz);
CREATE TABLE public.anos_letivos(id uuid PRIMARY KEY,escola_id uuid NOT NULL,ano int NOT NULL,UNIQUE(escola_id,ano));
CREATE TABLE public.candidaturas(id uuid PRIMARY KEY,escola_id uuid NOT NULL,aluno_id uuid,ano_letivo int);
CREATE TABLE public.import_migrations(id uuid PRIMARY KEY,escola_id uuid NOT NULL);
INSERT INTO public.escolas VALUES('00000000-0000-0000-0000-000000000010'),('00000000-0000-0000-0000-000000000011');
INSERT INTO public.alunos VALUES('00000000-0000-0000-0000-000000000020','00000000-0000-0000-0000-000000000010',NULL);
INSERT INTO public.anos_letivos VALUES('00000000-0000-0000-0000-000000000030','00000000-0000-0000-0000-000000000010',2026),('00000000-0000-0000-0000-000000000031','00000000-0000-0000-0000-000000000010',2027),('00000000-0000-0000-0000-000000000032','00000000-0000-0000-0000-000000000011',2026);
INSERT INTO public.import_migrations VALUES('00000000-0000-0000-0000-000000000040','00000000-0000-0000-0000-000000000010');
\ir ../../migration_candidates/student_year_intake_v1.sql
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
DO $$
DECLARE s uuid:='00000000-0000-0000-0000-000000000010'; a uuid:='00000000-0000-0000-0000-000000000020'; i uuid:='00000000-0000-0000-0000-000000000040';
BEGIN
 PERFORM internal.student_year_intake_capture(s,a,2026,'importacao',i,'{"situacao_classe":"Repete","dependencias_declaradas":"Def. 1 disciplina"}');
 PERFORM internal.student_year_intake_capture(s,a,2026,'importacao',i,'{"situacao_classe":"1ª Vez"}');
 IF (SELECT declaration->>'situacao_classe' FROM klasse_private.student_year_intake WHERE escola_id=s AND aluno_id=a AND ano_letivo=2026) IS DISTINCT FROM 'Repete' THEN RAISE EXCEPTION 'OVERWRITE'; END IF;
 PERFORM internal.student_year_intake_capture(s,a,2027,'importacao',i,'{"situacao_classe":"1ª Vez"}');
 BEGIN PERFORM internal.student_year_intake_capture('00000000-0000-0000-0000-000000000011',a,2026,'importacao',i,'{"situacao_classe":"Repete"}'); RAISE EXCEPTION 'FOREIGN_TENANT_ACCEPTED'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM internal.student_intake_context_merge('{}','{"status":"ativo"}'); RAISE EXCEPTION 'UNKNOWN_FIELD'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 IF internal.student_intake_context_merge('{"situacao_classe":"Repete"}','{"situacao_classe":null}')<>'{}' THEN RAISE EXCEPTION 'NULL_CLEAR'; END IF;
END $$;
SET ROLE authenticated;
DO $$
DECLARE s uuid:='00000000-0000-0000-0000-000000000010'; a uuid:='00000000-0000-0000-0000-000000000020'; y uuid:='00000000-0000-0000-0000-000000000030'; r jsonb;
BEGIN
 r:=public.student_year_intake_get(s,a,y);
 IF r#>>'{declaration,situacao_classe}' IS DISTINCT FROM 'Repete' THEN RAISE EXCEPTION 'READ_WRONG_YEAR'; END IF;
 BEGIN PERFORM public.student_year_intake_get(s,a,'00000000-0000-0000-0000-000000000032'); RAISE EXCEPTION 'FOREIGN_YEAR_ACCEPTED'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM internal.student_year_intake_capture(s,a,2026,'importacao','00000000-0000-0000-0000-000000000040','{"situacao_classe":"Repete"}'); RAISE EXCEPTION 'DIRECT_CAPTURE_ACCEPTED'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM 1 FROM klasse_private.student_year_intake; RAISE EXCEPTION 'DIRECT_TABLE_READ_ACCEPTED'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
SELECT 'YEAR_INTAKE_FIXTURE_PASSED' AS result;
