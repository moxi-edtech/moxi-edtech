-- Disposable PostgreSQL 17 concurrency fixture only, no production data.
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE service_role BYPASSRLS;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
 SELECT nullif(current_setting('fixture.actor',true),'')::uuid
$$;
GRANT USAGE ON SCHEMA auth TO authenticated,service_role;
CREATE FUNCTION public.klasse_auth_session_live() RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT coalesce(current_setting('fixture.live',true),'')='true'
$$;
CREATE FUNCTION public.current_tenant_escola_id() RETURNS uuid LANGUAGE sql STABLE AS $$
 SELECT nullif(current_setting('fixture.school',true),'')::uuid
$$;
CREATE FUNCTION public.user_has_role_in_school(uuid,text[]) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT $1=public.current_tenant_escola_id() AND coalesce(current_setting('fixture.role',true),'')=ANY($2)
$$;
CREATE TABLE public.turmas(id uuid PRIMARY KEY,escola_id uuid NOT NULL);
CREATE TABLE public.pautas_lote_jobs(
 id uuid PRIMARY KEY, escola_id uuid NOT NULL, tipo text NOT NULL, status text NOT NULL DEFAULT 'PROCESSING',
 cancel_requested_at timestamptz, error_message text, processed integer DEFAULT 0, success_count integer DEFAULT 0, failed_count integer DEFAULT 0
);
CREATE TABLE public.pautas_lote_itens(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),job_id uuid REFERENCES public.pautas_lote_jobs(id),
 turma_id uuid REFERENCES public.turmas(id),status text NOT NULL DEFAULT 'QUEUED',pdf_path text,
 checksum_sha256 text,artifact_expires_at timestamptz,error_message text,retry_count integer NOT NULL DEFAULT 0,UNIQUE(job_id,turma_id)
);
CREATE TABLE public.audit_logs(escola_id uuid,actor_id uuid,action text,entity text,entity_id text,portal text,details jsonb);
ALTER TABLE public.pautas_lote_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pautas_lote_itens ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_jobs ON public.pautas_lote_jobs TO authenticated USING(escola_id=public.current_tenant_escola_id());
CREATE POLICY tenant_items ON public.pautas_lote_itens TO authenticated USING(EXISTS(SELECT 1 FROM public.pautas_lote_jobs j WHERE j.id=job_id AND j.escola_id=public.current_tenant_escola_id()));
GRANT SELECT,UPDATE ON public.pautas_lote_jobs,public.pautas_lote_itens TO authenticated;
GRANT INSERT ON public.audit_logs TO authenticated;
GRANT ALL ON public.pautas_lote_jobs,public.pautas_lote_itens,public.audit_logs,public.turmas TO service_role;
CREATE FUNCTION public.increment_pautas_lote_job(p_job_id uuid,p_success boolean,p_failed boolean)
RETURNS void LANGUAGE sql AS $$
 UPDATE public.pautas_lote_jobs SET processed=processed+1,
 success_count=success_count+p_success::int,failed_count=failed_count+p_failed::int WHERE id=p_job_id
$$;
\ir ../../migrations/20280129063700_pautas_lote_cancel_fence.sql
