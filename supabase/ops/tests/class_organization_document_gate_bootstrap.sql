\set ON_ERROR_STOP on
CREATE SCHEMA internal;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role; END IF;
END $$;
CREATE TABLE public.pautas_oficiais(escola_id uuid,turma_id uuid,status text,pdf_path text,generated_at timestamptz);
CREATE TABLE public.pautas_lote_jobs(id uuid PRIMARY KEY,escola_id uuid,created_by uuid,tipo text,periodo_letivo_id uuid,status text,cancel_requested_at timestamptz);
CREATE TABLE public.pautas_lote_itens(id uuid PRIMARY KEY,job_id uuid,turma_id uuid,status text,pdf_path text,checksum_sha256 text);
CREATE TABLE public.balcao_academic_operacoes(chave uuid,actor_id uuid,escola_id uuid,acao text,payload jsonb,resultado jsonb);
-- Isolated fixture only: auth.role reads the test's transaction-local JWT claim.
CREATE SCHEMA auth;
CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT current_setting('request.jwt.claim.role',true) $$;
