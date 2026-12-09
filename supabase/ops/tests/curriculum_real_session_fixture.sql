-- Only for local disposable GoTrue/PostgREST. Use signed session claims and
-- auth.sessions, not a test-supplied request GUC for live-session decisions.
CREATE OR REPLACE FUNCTION public.klasse_auth_session_live()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=''
AS $$ SELECT EXISTS(SELECT 1 FROM auth.sessions s WHERE s.user_id=auth.uid()
 AND s.id=(auth.jwt()->>'session_id')::uuid) $$;
-- Allow only fixture-owned synthetic memberships to resolve their tenant.
-- Institutional membership / cohort resolvers remain fixture doubles.
NOTIFY pgrst,'reload schema';
