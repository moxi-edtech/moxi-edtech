-- Run on an EMPTY disposable PostgreSQL 17 database, never production.
\set ON_ERROR_STOP on
CREATE ROLE authenticated;
CREATE ROLE anon;
CREATE SCHEMA auth;
CREATE SCHEMA klasse_private;
CREATE SCHEMA internal;
GRANT USAGE ON SCHEMA klasse_private TO authenticated;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
CREATE FUNCTION public.user_has_role_in_school(uuid,text[]) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT auth.uid()='00000000-0000-0000-0000-000000000001' AND $1='00000000-0000-0000-0000-000000000010' $$;
CREATE FUNCTION internal.archived_identity_fence(uuid) RETURNS void LANGUAGE sql AS $$ SELECT pg_advisory_xact_lock(hashtextextended($1::text,0)) $$;
CREATE TABLE public.escolas(id uuid PRIMARY KEY,plano_atual text);
CREATE TABLE public.app_plan_limits(plan text PRIMARY KEY,max_alunos int);
CREATE TABLE public.anos_letivos(escola_id uuid,ano int,id uuid DEFAULT gen_random_uuid());
CREATE TABLE public.alunos(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,import_id uuid,deleted_at timestamptz,nome text,data_nascimento date,numero_processo_legado text,bi_numero text);
CREATE TABLE public.matriculas(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,import_id uuid,aluno_id uuid,turma_id uuid,ano_letivo int,status text,ativo boolean);
CREATE TABLE public.cursos(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,codigo text,course_code text,nome text,status_aprovacao text,import_id uuid,UNIQUE(escola_id,codigo));
CREATE TABLE public.turmas(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,nome text,ano_letivo int,ano_letivo_id uuid NOT NULL,session_id uuid,turno text,curso_id uuid,turma_codigo text,turma_code text,classe_num int,letra text,status_validacao text,status_fecho text DEFAULT 'ABERTO',import_id uuid,capacidade_maxima int,classe_id uuid,UNIQUE(escola_id,ano_letivo,turma_codigo));

CREATE TABLE public.import_migrations(id uuid PRIMARY KEY,escola_id uuid NOT NULL,created_by uuid,crm_source_upload_id uuid,status text NOT NULL,processed_at timestamptz,total_rows int,column_map jsonb,imported_rows int,error_rows int,file_name text);
CREATE TABLE public.import_errors(id bigint GENERATED ALWAYS AS IDENTITY,import_id uuid REFERENCES public.import_migrations(id),message text);
CREATE TABLE public.staging_alunos(id bigint GENERATED ALWAYS AS IDENTITY,import_id uuid REFERENCES public.import_migrations(id),escola_id uuid,row_number int,nome text,data_nascimento date,telefone text,bi text,bi_numero text,nif text,email text,encarregado_nome text,encarregado_telefone text,encarregado_email text,sexo text,numero_processo text,curso_codigo text,classe_numero int,turno_codigo text,turma_letra text,turma_codigo text,ano_letivo int,numero_matricula text,raw_data jsonb, CHECK (nome IS DISTINCT FROM 'REJECT_FIXTURE'));
ALTER TABLE public.staging_alunos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.import_migrations ENABLE ROW LEVEL SECURITY;
CREATE POLICY staging_alunos_staff_write ON public.staging_alunos FOR INSERT TO authenticated WITH CHECK(true);
GRANT INSERT,UPDATE,DELETE ON public.staging_alunos TO authenticated;
GRANT UPDATE ON public.import_migrations TO authenticated;
-- Stub only the canonical importer: this fixture validates the new transaction boundary, not legacy academic logic.
CREATE FUNCTION public.importar_alunos_v4(uuid,uuid,text,date) RETURNS TABLE(ok boolean,imported integer,turmas_created integer,matriculas_pendentes integer,errors integer)
LANGUAGE sql AS $$ SELECT true, count(*)::int,0,0,0 FROM public.staging_alunos WHERE import_id=$1 AND escola_id=$2 $$;
CREATE FUNCTION public.importar_alunos(uuid,uuid,integer) RETURNS json LANGUAGE sql AS $$ SELECT '{}'::json $$;
CREATE FUNCTION public.importar_alunos_v2(uuid,integer,uuid,jsonb) RETURNS jsonb LANGUAGE sql AS $$ SELECT '{}'::jsonb $$;
INSERT INTO public.escolas VALUES('00000000-0000-0000-0000-000000000010','fixture');
INSERT INTO public.app_plan_limits VALUES('fixture',100);
INSERT INTO public.anos_letivos(escola_id,ano) VALUES('00000000-0000-0000-0000-000000000010',2026);
INSERT INTO public.import_migrations(id,escola_id,status) VALUES
('00000000-0000-0000-0000-000000000020','00000000-0000-0000-0000-000000000010','uploaded'),
('00000000-0000-0000-0000-000000000021','00000000-0000-0000-0000-000000000011','uploaded');
\ir ../../migration_candidates/student_staging_transaction.sql
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
DO $$
DECLARE i constant uuid:='00000000-0000-0000-0000-000000000020'; s constant uuid:='00000000-0000-0000-0000-000000000010'; rev uuid; next_rev uuid; payload jsonb:='[{"row_number":5,"nome":"Fixture A","ano_letivo":2026,"raw_data":{}}]'; result record;
BEGIN
 rev:=(public.replace_student_staging(i,s,NULL,2026,'{}',payload)->>'revision')::uuid;
 INSERT INTO public.import_errors(import_id,message) VALUES(i,'fixture prior error');
 -- The constraint fails AFTER both DELETEs. The old rows, errors and ledger must be restored.
 BEGIN
  PERFORM public.replace_student_staging(i,s,rev,2026,'{}','[{"row_number":6,"nome":"REJECT_FIXTURE","ano_letivo":2026,"raw_data":{}}]');
  RAISE EXCEPTION 'expected check violation';
 EXCEPTION WHEN check_violation THEN NULL; END;
 IF (SELECT count(*) FROM public.staging_alunos WHERE import_id=i AND nome='Fixture A')<>1 OR
    (SELECT count(*) FROM public.import_errors WHERE import_id=i)<>1 OR
    (SELECT staging_revision FROM public.import_migrations WHERE id=i) IS DISTINCT FROM rev
 THEN RAISE EXCEPTION 'rollback lost prior staging'; END IF;
 next_rev:=(public.replace_student_staging(i,s,rev,2026,'{}',payload)->>'revision')::uuid;
 BEGIN PERFORM public.replace_student_staging(i,s,rev,2026,'{}',payload); RAISE EXCEPTION 'stale replace accepted'; EXCEPTION WHEN serialization_failure THEN NULL; END;
 BEGIN PERFORM public.execute_student_staging(i,s,rev,'onboarding',NULL); RAISE EXCEPTION 'stale execute accepted'; EXCEPTION WHEN serialization_failure THEN NULL; END;
 BEGIN PERFORM public.replace_student_staging('00000000-0000-0000-0000-000000000021',s,NULL,2026,'{}',payload); RAISE EXCEPTION 'foreign import accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 SELECT * INTO STRICT result FROM public.execute_student_staging(i,s,next_rev,'onboarding',NULL);
 IF NOT result.ok OR (SELECT status FROM public.import_migrations WHERE id=i)<>'imported' THEN RAISE EXCEPTION 'ledger not committed'; END IF;
 BEGIN PERFORM public.replace_student_staging(i,s,next_rev,2026,'{}',payload); RAISE EXCEPTION 'processed staging replaced'; EXCEPTION WHEN serialization_failure THEN NULL; END;
 IF has_table_privilege('authenticated','public.staging_alunos','INSERT') OR has_column_privilege('authenticated','public.import_migrations','status','UPDATE') OR has_function_privilege('authenticated','public.importar_alunos_v4(uuid,uuid,text,date)','EXECUTE') THEN RAISE EXCEPTION 'direct writer remains'; END IF;
END $$;
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',false);
DO $$ BEGIN
 BEGIN PERFORM public.replace_student_staging('00000000-0000-0000-0000-000000000020','00000000-0000-0000-0000-000000000010',NULL,2026,'{}','[]'); RAISE EXCEPTION 'unauthorized role'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
-- Two-session test (required before promotion): prepare a new ledger; session A
-- begins, replaces and keeps transaction open; session B replaces/executes with
-- stale revision and must wait for A then fail 40001. Repeat with A executing
-- and B replacing; B must fail after A commits, and prior staging remains.

-- Backfill uses every row, is idempotent and never rewrites an existing draft.
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
INSERT INTO public.import_migrations(id,escola_id,status) VALUES('00000000-0000-0000-0000-000000000040','00000000-0000-0000-0000-000000000010','uploaded');
DO $$
DECLARE i constant uuid:='00000000-0000-0000-0000-000000000040'; s constant uuid:='00000000-0000-0000-0000-000000000010'; rev uuid; p jsonb; result jsonb;
BEGIN
 SELECT jsonb_agg(jsonb_build_object('row_number',n+2,'nome','Fixture '||n,'ano_letivo',2026,'raw_data','{}'::jsonb,'turma_codigo',CASE WHEN n=1001 THEN 'ESG-8-M-B' ELSE 'ESG-7-M-A' END)) INTO p FROM generate_series(1,1001) n;
 rev:=(public.replace_student_staging(i,s,NULL,2026,'{}',p)->>'revision')::uuid;
 result:=public.backfill_student_structure(i,s,rev,false);
 IF jsonb_array_length(result->'preview'->'turmas')<>2 THEN RAISE EXCEPTION 'truncated backfill'; END IF;
 BEGIN PERFORM public.backfill_student_structure(i,s,gen_random_uuid(),true); RAISE EXCEPTION 'stale backfill accepted'; EXCEPTION WHEN serialization_failure THEN NULL; END;
 result:=public.backfill_student_structure(i,s,rev,true);
 IF (result->'created'->>'turmas')::int<>2 OR (result->'created'->>'cursos')::int<>1 THEN RAISE EXCEPTION 'backfill incomplete'; END IF;
 UPDATE public.turmas SET nome='Preserved name' WHERE escola_id=s AND turma_codigo='ESG-7-M-A';
 result:=public.backfill_student_structure(i,s,rev,true);
 IF (result->'created'->>'turmas')::int<>0 OR NOT EXISTS(SELECT 1 FROM public.turmas WHERE escola_id=s AND nome='Preserved name') THEN RAISE EXCEPTION 'backfill overwrote existing turma'; END IF;
 BEGIN PERFORM public.replace_student_staging(i,s,rev,2026,'{}',p); RAISE EXCEPTION 'revalidation after structure creation accepted'; EXCEPTION WHEN serialization_failure THEN NULL; END;
 BEGIN PERFORM public.discard_student_import(i,s); RAISE EXCEPTION 'discard after structure creation accepted'; EXCEPTION WHEN serialization_failure THEN NULL; END;
 BEGIN PERFORM public.matricular_em_massa_por_turma(i,s,(SELECT id FROM public.turmas WHERE escola_id=s AND turma_codigo='ESG-7-M-A')); RAISE EXCEPTION 'unprocessed source enrolled'; EXCEPTION WHEN serialization_failure THEN NULL; END;
END $$;
