-- Disposable PostgreSQL test only: extend the existing grade fixture to
-- match the production NOT NULL contract and protected idempotency ledger.
ALTER TABLE public.notas ALTER COLUMN valor SET NOT NULL;
ALTER TABLE public.turmas ADD COLUMN ano_letivo_id uuid;
UPDATE public.turmas SET ano_letivo_id=session_id;
CREATE TABLE public.curso_curriculos(id uuid PRIMARY KEY,escola_id uuid,ano_letivo_id uuid,status text);
INSERT INTO public.curso_curriculos VALUES ('00000000-0000-4000-8000-000000000091','00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000010','published');
ALTER TABLE public.curso_matriz ADD COLUMN curso_curriculo_id uuid;
UPDATE public.curso_matriz SET curso_curriculo_id='00000000-0000-4000-8000-000000000091';
CREATE TABLE public.idempotency_keys(escola_id uuid NOT NULL,scope text NOT NULL,key text NOT NULL,result jsonb,PRIMARY KEY(escola_id,scope,key));
ALTER TABLE public.idempotency_keys ENABLE ROW LEVEL SECURITY;
CREATE POLICY fixture_tenant ON public.idempotency_keys FOR ALL TO authenticated USING(escola_id=public.current_tenant_escola_id()) WITH CHECK(escola_id=public.current_tenant_escola_id());
GRANT SELECT,INSERT,UPDATE ON public.idempotency_keys TO authenticated;
-- Simulates the live-session predicate only; real JWT/revocation still needs homologation.
CREATE FUNCTION public.klasse_auth_session_live() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT coalesce(current_setting('fixture.session_live',true),'false')='true' $$;
