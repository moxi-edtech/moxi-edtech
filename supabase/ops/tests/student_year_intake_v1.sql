-- Run only on disposable PG17; roles anon/authenticated already exist.
\set ON_ERROR_STOP on
CREATE SCHEMA auth;
CREATE SCHEMA internal;
CREATE SCHEMA klasse_private;
GRANT USAGE ON SCHEMA auth,internal,klasse_private TO authenticated;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
CREATE FUNCTION public.user_has_role_in_school(uuid,text[]) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT auth.uid()='00000000-0000-0000-0000-000000000001'::uuid AND $1='00000000-0000-0000-0000-000000000010'::uuid $$;
CREATE FUNCTION public.current_tenant_escola_id() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT '00000000-0000-0000-0000-000000000010'::uuid $$;
CREATE FUNCTION public.can_manage_historico_transitado(uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT public.user_has_role_in_school($1,ARRAY['secretaria']) $$;
CREATE FUNCTION public.is_staff_escola(uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT public.user_has_role_in_school($1,ARRAY['secretaria']) $$;
CREATE TABLE public.profiles(user_id uuid PRIMARY KEY,deleted_at timestamptz,role text,escola_id uuid);
CREATE TABLE public.alunos(id uuid PRIMARY KEY,escola_id uuid NOT NULL,deleted_at timestamptz,nome text,numero_processo text,campos_extras jsonb);
CREATE TABLE public.anos_letivos(id uuid PRIMARY KEY,escola_id uuid NOT NULL,ano int NOT NULL,UNIQUE(escola_id,ano),ativo boolean DEFAULT false);
CREATE TABLE public.matriculas(id uuid PRIMARY KEY,escola_id uuid NOT NULL,aluno_id uuid,ano_letivo int);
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
CREATE TABLE public.candidaturas(id uuid PRIMARY KEY,escola_id uuid NOT NULL,aluno_id uuid,ano_letivo int,status text,matricula_id uuid,dados_candidato jsonb);
CREATE TABLE public.import_migrations(id uuid PRIMARY KEY,escola_id uuid NOT NULL,status text,processed_at timestamptz);
CREATE TABLE public.staging_alunos(id uuid PRIMARY KEY,escola_id uuid NOT NULL,import_id uuid,ano_letivo int,raw_data jsonb);
CREATE TABLE public.dependencias_academicas_transicao(id uuid PRIMARY KEY,escola_id uuid NOT NULL,aluno_id uuid NOT NULL,matricula_destino_id uuid,status text);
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
UPDATE public.alunos SET campos_extras='{"private_unrelated":"never return","student_record_v1":{"documento_data_emissao":"2020-01-01","encarregado_profissao":"Docente","extra_secret":"never return","documento_local_emissao":123}}';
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
 IF r->'student_record' IS DISTINCT FROM '{"documento_data_emissao":"2020-01-01","encarregado_profissao":"Docente"}'::jsonb OR r?'campos_extras' THEN RAISE EXCEPTION 'UNSAFE_RECORD_PROJECTION %',r; END IF;
 IF r#>>'{declaration,situacao_classe}' IS DISTINCT FROM 'Repete' OR r->>'source' IS DISTINCT FROM 'importacao' THEN RAISE EXCEPTION 'WRONG_IMPORT_SOURCE %',r; END IF;
 r:=public.student_year_intake_get(s,a,'00000000-0000-0000-0000-000000000031');
 IF r#>>'{declaration,situacao_classe}' IS DISTINCT FROM '1ª Vez' OR r->>'source' IS DISTINCT FROM 'admissao' THEN RAISE EXCEPTION 'WRONG_ADMISSION_SOURCE %',r; END IF;
 BEGIN PERFORM public.student_year_intake_get(s,a,'00000000-0000-0000-0000-000000000032'); RAISE EXCEPTION 'FOREIGN_YEAR_ACCEPTED'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 r:=public.student_year_intake_get(s,a,NULL);
 IF r->'ano_letivo' IS DISTINCT FROM 'null'::jsonb OR r#>>'{student_record,encarregado_profissao}' IS DISTINCT FROM 'Docente' OR r->'declaration' IS DISTINCT FROM '{}'::jsonb THEN RAISE EXCEPTION 'NO_YEAR_RECORD_PROJECTION %',r; END IF;
 BEGIN PERFORM public.student_year_intake_get('00000000-0000-0000-0000-000000000011',a,NULL); RAISE EXCEPTION 'FOREIGN_TENANT'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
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
-- RAA queue shares the exact same eligible source projection.
UPDATE public.anos_letivos SET ativo=true WHERE id='00000000-0000-0000-0000-000000000030';
UPDATE public.staging_alunos SET raw_data='{"intake_context_v1":{"dependencias_declaradas":"Def. 1 disciplina"}}'
 WHERE id='00000000-0000-0000-0000-000000000050';
UPDATE public.candidaturas SET dados_candidato='{"intake_context_v1":{"dependencias_declaradas":"Não há"}}'
 WHERE id='00000000-0000-0000-0000-000000000073';
UPDATE public.staging_alunos SET raw_data='{"intake_context_v1":{"dependencias_declaradas":"Def. 2 disciplinas"}}'
 WHERE id IN ('00000000-0000-0000-0000-000000000051','00000000-0000-0000-0000-000000000052');
INSERT INTO public.dependencias_academicas_transicao VALUES
 ('00000000-0000-0000-0000-000000000080','00000000-0000-0000-0000-000000000010','00000000-0000-0000-0000-000000000020','00000000-0000-0000-0000-000000000061','pendente'),
 ('00000000-0000-0000-0000-000000000081','00000000-0000-0000-0000-000000000010','00000000-0000-0000-0000-000000000020','00000000-0000-0000-0000-000000000060','pendente'),
 ('00000000-0000-0000-0000-000000000082','00000000-0000-0000-0000-000000000010','00000000-0000-0000-0000-000000000020','00000000-0000-0000-0000-000000000061','cancelada');
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
SET ROLE authenticated;
DO $$
DECLARE s uuid:='00000000-0000-0000-0000-000000000010'; a uuid:='00000000-0000-0000-0000-000000000020'; r jsonb;
BEGIN
 r:=public.raa_intake_dependencies(s,NULL,NULL,0);
 IF r->>'total' IS DISTINCT FROM '1' OR r->>'ano_letivo' IS DISTINCT FROM '2026'
 OR r#>>'{items,0,aluno_id}' IS DISTINCT FROM a::text
 OR r#>>'{items,0,conflict}' IS DISTINCT FROM 'true'
 OR r#>>'{items,0,official_count}' IS DISTINCT FROM '1'
 OR jsonb_array_length(r#>'{items,0,declarations}')<>2
 OR NOT (r#>'{items,0,declarations}' ? 'Def. 1 disciplina')
 OR NOT (r#>'{items,0,declarations}' ? 'Não há')
 THEN RAISE EXCEPTION 'WRONG_RAA_PROJECTION %',r; END IF;
 r:=public.raa_intake_dependencies(s,NULL,a,50);
 IF r->>'total' IS DISTINCT FROM '1' OR r->'items' IS DISTINCT FROM '[]'::jsonb THEN RAISE EXCEPTION 'PAGINATION_FAILED'; END IF;
 r:=public.raa_intake_dependencies(s,'00000000-0000-0000-0000-000000000031',NULL,0);
 IF r->>'total' IS DISTINCT FROM '0' THEN RAISE EXCEPTION 'CROSS_YEAR'; END IF;
 BEGIN PERFORM public.raa_intake_dependencies(s,'00000000-0000-0000-0000-000000000032',NULL,0); RAISE EXCEPTION 'FOREIGN_YEAR'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.raa_intake_dependencies('00000000-0000-0000-0000-000000000011',NULL,NULL,0); RAISE EXCEPTION 'FOREIGN_SCHOOL'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM internal.student_intake_sources(s,2026,a); RAISE EXCEPTION 'RAW_SOURCE_ACCESS'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
-- A declaration alone must not modify official dependences, enrollments or sources.
DO $$BEGIN
 IF (SELECT count(*) FROM public.dependencias_academicas_transicao)<>3 THEN RAISE EXCEPTION 'OFFICIAL_STATE_CHANGED'; END IF;
END $$;
UPDATE public.staging_alunos SET raw_data='{"intake_context_v1":{"dependencias_declaradas":"Não há"}}' WHERE id='00000000-0000-0000-0000-000000000050';
SET ROLE authenticated;
DO $$BEGIN
 IF (public.raa_intake_dependencies('00000000-0000-0000-0000-000000000010',NULL,NULL,0)->>'total') IS DISTINCT FROM '0' THEN RAISE EXCEPTION 'NEGATIVE_DECLARATION_SHOWN'; END IF;
END $$;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',false);
DO $$BEGIN
 BEGIN PERFORM public.raa_intake_dependencies('00000000-0000-0000-0000-000000000010',NULL,NULL,0); RAISE EXCEPTION 'UNAUTHORIZED_RAA_READ'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
SELECT 'RAA_INTAKE_PROJECTION_FIXTURE_PASSED' AS result;


-- The same signed claim is deliberately retained while membership/session is revoked.
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
UPDATE public.escola_users SET papel='financeiro';
SET ROLE authenticated;
DO $$BEGIN
 BEGIN PERFORM public.student_year_intake_get('00000000-0000-0000-0000-000000000010','00000000-0000-0000-0000-000000000020',NULL); RAISE EXCEPTION 'FINANCE_ONLY_OR_STALE_ADMIN_CLAIM_ACCEPTED'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
UPDATE public.escola_users SET papel='secretaria';
DELETE FROM auth.sessions;
SET ROLE authenticated;
DO $$BEGIN
 BEGIN PERFORM public.student_year_intake_get('00000000-0000-0000-0000-000000000010','00000000-0000-0000-0000-000000000020',NULL); RAISE EXCEPTION 'REVOKED_SESSION_ACCEPTED'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 IF EXISTS(SELECT 1 FROM public.candidaturas WHERE dados_candidato?'intake_context_v1') THEN RAISE EXCEPTION 'REVOKED_RAW_SOURCE_ACCESS'; END IF;
END $$;
RESET ROLE;
SELECT 'STUDENT_PRIVATE_LIVE_AUTH_FIXTURE_PASSED';
