CREATE TABLE public.events(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid NOT NULL REFERENCES public.escolas(id),titulo text NOT NULL,descricao text,inicio_at timestamptz NOT NULL,fim_at timestamptz,publico_alvo text NOT NULL DEFAULT 'todos');
ALTER TABLE public.events ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.events USING(escola_id=public.current_tenant_escola_id()) WITH CHECK(escola_id=public.current_tenant_escola_id());
CREATE POLICY klasse_live_session_guard ON public.events AS RESTRICTIVE FOR ALL TO authenticated USING(public.klasse_auth_session_live()) WITH CHECK(public.klasse_auth_session_live());
GRANT SELECT,INSERT,UPDATE,DELETE ON public.events TO authenticated;
