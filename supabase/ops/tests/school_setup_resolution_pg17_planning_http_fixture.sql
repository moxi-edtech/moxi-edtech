-- Only for disposable Supabase. The live-session authority checks real GoTrue
-- sessions; this tenant resolver uses the signed claim and fixture membership.
CREATE OR REPLACE FUNCTION public.current_tenant_escola_id()
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT eu.escola_id FROM public.escola_users eu
 WHERE eu.user_id=auth.uid() AND eu.escola_id=(auth.jwt()->'app_metadata'->>'escola_id')::uuid
 LIMIT 1
$$;
NOTIFY pgrst,'reload schema';
