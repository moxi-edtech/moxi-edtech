\set ON_ERROR_STOP on
-- Disposable PostgreSQL 17 only; never connect to a hosted project.
DO $$ BEGIN
 IF current_database()<>'assist_domain_fixture' OR current_user<>'postgres'
   OR EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p'))
 THEN RAISE EXCEPTION 'Not an empty disposable assist fixture'; END IF;
END $$;
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE service_role;
CREATE SCHEMA auth;
CREATE SCHEMA internal;
CREATE SCHEMA klasse_private;
GRANT USAGE ON SCHEMA auth,klasse_private TO authenticated;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
CREATE FUNCTION public.current_tenant_escola_id() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('assist.school',true),'')::uuid $$;
CREATE FUNCTION public.klasse_auth_session_live() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT auth.uid()='10000000-0000-4000-8000-000000000001' AND current_setting('assist.live',true)='true' $$;
CREATE FUNCTION public.user_has_role_in_school(uuid,text[]) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT auth.uid()='10000000-0000-4000-8000-000000000001' AND $1='20000000-0000-4000-8000-000000000001' $$;
CREATE FUNCTION public.is_staff_escola(uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT public.user_has_role_in_school($1,ARRAY['admin']) $$;
CREATE FUNCTION klasse_private.pedagogical_domain_restricted(uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE FUNCTION internal.archived_identity_fence(uuid) RETURNS void LANGUAGE sql AS $$ SELECT pg_advisory_xact_lock(hashtextextended($1::text,0)) $$;
CREATE TABLE public.anos_letivos(id uuid PRIMARY KEY,escola_id uuid,ano integer,ativo boolean,data_inicio date,data_fim date);
CREATE TABLE public.cursos(id uuid PRIMARY KEY,escola_id uuid);
CREATE TABLE public.classes(id uuid PRIMARY KEY,escola_id uuid,curso_id uuid,ano_letivo_id uuid);
CREATE TABLE public.turmas(id uuid PRIMARY KEY,escola_id uuid,ano_letivo integer,ano_letivo_id uuid,session_id uuid,curso_id uuid,classe_id uuid,turma_codigo text,status_validacao text);
CREATE TABLE public.alunos(id uuid PRIMARY KEY,escola_id uuid,deleted_at timestamptz);
CREATE TABLE public.matriculas(id uuid PRIMARY KEY,escola_id uuid,aluno_id uuid,turma_id uuid,ano_letivo integer,session_id uuid,ativo boolean,status text,import_id uuid,UNIQUE(escola_id,aluno_id,ano_letivo));
CREATE TABLE public.financeiro_tabelas(id uuid PRIMARY KEY,escola_id uuid,ano_letivo integer,session_id uuid,curso_id uuid,classe_id uuid,
 valor_mensalidade numeric,valor_matricula numeric,valor_confirmacao numeric,dia_vencimento integer,multa_atraso_percentual numeric,
 propina_zero_confirmada boolean,updated_at timestamptz);
CREATE TABLE public.import_migrations(id uuid PRIMARY KEY,escola_id uuid,status text,crm_source_upload_id uuid,staging_revision uuid,
 processed_at timestamptz,total_rows integer,imported_rows integer,error_rows integer,file_name text);
CREATE TABLE public.staging_alunos(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,import_id uuid,escola_id uuid,resolved_aluno_id uuid,ano_letivo integer);
CREATE TABLE public.import_financeiro_pendencias(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,import_id uuid,
 aluno_id uuid,matricula_id uuid,turma_id uuid,motivo text,mensagem text,detalhes jsonb,resolvido boolean DEFAULT false,resolved_at timestamptz,resolved_by uuid);
ALTER TABLE public.import_migrations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.import_financeiro_pendencias ENABLE ROW LEVEL SECURITY;
GRANT SELECT,INSERT ON public.import_migrations TO authenticated;
GRANT UPDATE(file_name) ON public.import_migrations TO authenticated;
GRANT SELECT,INSERT,UPDATE,DELETE,TRUNCATE ON public.import_financeiro_pendencias TO authenticated;
CREATE POLICY ledger_read ON public.import_migrations FOR SELECT TO authenticated USING(public.is_staff_escola(escola_id));
CREATE POLICY ledger_write ON public.import_migrations FOR INSERT TO authenticated WITH CHECK(public.is_staff_escola(escola_id));
CREATE POLICY import_financeiro_pendencias_staff_read ON public.import_financeiro_pendencias FOR SELECT TO authenticated USING(public.is_staff_escola(escola_id));
\ir assist_domain_installed_sources.sql
-- Extracted from the first reviewed migration; CI asserts the exact candidate blob.
CREATE FUNCTION klasse_private.school_tuition_readiness_rows(p_escola_id uuid,p_ano_letivo integer)
RETURNS TABLE(offer_course uuid,offer_class uuid,id uuid,curso_id uuid,classe_id uuid,
 valor_mensalidade numeric,valor_matricula numeric,valor_confirmacao numeric,
 dia_vencimento integer,multa_atraso_percentual numeric,propina_zero_confirmada boolean,updated_at timestamptz,
 missing_amount boolean,missing_due boolean,reason text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path TO ''
AS $fn$
  WITH offers AS (
    SELECT DISTINCT t.curso_id, t.classe_id
    FROM public.turmas t
    WHERE t.escola_id=p_escola_id AND t.ano_letivo=p_ano_letivo
  ), resolved AS (
    SELECT o.curso_id AS offer_course, o.classe_id AS offer_class, f.*,
      (f.id IS NULL OR f.valor_mensalidade IS NULL OR f.valor_mensalidade < 0) AS missing_amount,
      (f.id IS NULL OR f.dia_vencimento IS NULL OR f.dia_vencimento NOT BETWEEN 1 AND 31) AS missing_due
    FROM offers o
    LEFT JOIN LATERAL public.financeiro_resolver_preco_v1(p_escola_id,p_ano_letivo,o.curso_id,o.classe_id) f ON true
  )
  SELECT r.offer_course,r.offer_class,r.id,r.curso_id,r.classe_id,
    r.valor_mensalidade,r.valor_matricula,r.valor_confirmacao,r.dia_vencimento,
    r.multa_atraso_percentual,r.propina_zero_confirmada,r.updated_at,r.missing_amount,r.missing_due,
    CASE WHEN r.missing_amount OR r.missing_due THEN 'preco'
      WHEN r.valor_mensalidade=0 AND NOT coalesce(r.propina_zero_confirmada,false) THEN 'gratuidade'
      ELSE NULL END
  FROM resolved r
$fn$;
REVOKE ALL ON FUNCTION klasse_private.school_tuition_readiness_rows(uuid,integer) FROM PUBLIC,anon,authenticated,service_role;
\ir ../../migrations/20280207000100_assist_domain_intelligence.sql
-- Minimal synthetic persisted batch for a genuine two-session lock test.
INSERT INTO public.anos_letivos VALUES('30000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001',2026,true,'2026-09-01','2027-08-31');
INSERT INTO public.cursos VALUES('40000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001');
INSERT INTO public.classes VALUES('50000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001');
INSERT INTO public.turmas VALUES('60000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001',2026,
 '30000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001','50000000-0000-4000-8000-000000000001','FIX-7-M-A','ativo');
INSERT INTO public.alunos VALUES('70000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001',NULL);
INSERT INTO public.matriculas VALUES('80000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','70000000-0000-4000-8000-000000000001','60000000-0000-4000-8000-000000000001',2026,'30000000-0000-4000-8000-000000000001',true,'ativo','a0000000-0000-4000-8000-000000000001');
INSERT INTO public.financeiro_tabelas VALUES('90000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001',2026,
 '30000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001',NULL,0,0,NULL,10,0,false,now());
INSERT INTO public.import_migrations(id,escola_id,status,staging_revision,processed_at,total_rows,imported_rows,error_rows,finance_report)
 VALUES('a0000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','imported','b0000000-0000-4000-8000-000000000001',now(),1,1,0,
 jsonb_build_object('revision','b0000000-0000-4000-8000-000000000001','version',gen_random_uuid(),'year',2026,'imported',1,'active',1,'pending',0));
INSERT INTO public.staging_alunos(import_id,escola_id,resolved_aluno_id,ano_letivo)
 VALUES('a0000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','70000000-0000-4000-8000-000000000001',2026);
