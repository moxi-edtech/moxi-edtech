-- Reuse GoTrue's session authority. A valid signature is not an active session.
-- No password-rotation activation is implied by this migration.
CREATE OR REPLACE FUNCTION public.klasse_auth_session_live()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS (
   SELECT 1 FROM auth.sessions s
   JOIN auth.users u ON u.id=s.user_id
   WHERE s.id=CASE WHEN auth.jwt()->>'session_id' ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
       THEN (auth.jwt()->>'session_id')::uuid ELSE NULL END
     AND s.user_id=auth.uid()
     AND u.deleted_at IS NULL
     AND (u.banned_until IS NULL OR u.banned_until<=now())
     AND (s.not_after IS NULL OR s.not_after>now())
 )
$$;
REVOKE ALL ON FUNCTION public.klasse_auth_session_live() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.klasse_auth_session_live() TO authenticated;

-- Extend the existing middleware authority; do not create a parallel status RPC.
DO $patch$
DECLARE src text; next_src text;
BEGIN
 SELECT pg_get_functiondef('public.klasse_password_rotation_status()'::regprocedure) INTO src;
 IF strpos(src,'public.klasse_auth_session_live()')>0 THEN RETURN; END IF;
 next_src:=replace(src,'''session_stale'', false, ''can_recover''','''session_stale'', NOT public.klasse_auth_session_live(), ''can_recover''');
 IF next_src=src THEN RAISE EXCEPTION 'SESSION_STATUS_BASELINE_DRIFT'; END IF;
 src:=next_src;
 next_src:=replace(src,'''session_stale'', last_completed_at is not null and not exists (','''session_stale'', NOT public.klasse_auth_session_live() OR (last_completed_at is not null and not exists (');
 IF next_src=src THEN RAISE EXCEPTION 'SESSION_STATUS_ROTATION_BASELINE_DRIFT'; END IF;
 src:=next_src;
 next_src:=replace(src,'and created_at > last_completed_at' || chr(10) || '  ));','and created_at > last_completed_at' || chr(10) || '  )));');
 IF next_src=src THEN RAISE EXCEPTION 'SESSION_STATUS_CLOSING_BASELINE_DRIFT'; END IF;
 EXECUTE next_src;
END $patch$;

-- Compose the single existing pre-request hook. Preserve the separate gate for
-- compulsory password rotation (only active when its data-plane migration is installed).
CREATE OR REPLACE FUNCTION public.klasse_password_rotation_pre_request()
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path='pg_catalog' AS $$
DECLARE state jsonb;
BEGIN
 IF current_user <> 'authenticated' THEN RETURN; END IF;
 IF current_setting('request.path',true)='/rpc/klasse_password_rotation_status' THEN RETURN; END IF;
 IF NOT public.klasse_auth_session_live() THEN RAISE EXCEPTION 'SESSION_REVOKED' USING ERRCODE='42501'; END IF;
 IF to_regprocedure('public.klasse_password_rotation_allows_access()') IS NOT NULL THEN
   state:=public.klasse_password_rotation_status();
   IF coalesce((state->>'required')::boolean,true) OR coalesce((state->>'session_stale')::boolean,true) THEN
     RAISE EXCEPTION 'PASSWORD_ROTATION_REQUIRED' USING ERRCODE='42501';
   END IF;
 END IF;
END $$;
REVOKE ALL ON FUNCTION public.klasse_password_rotation_pre_request() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.klasse_password_rotation_pre_request() TO anon,authenticated,service_role;
DO $hook$
BEGIN
 IF EXISTS(SELECT 1 FROM pg_db_role_setting s CROSS JOIN LATERAL unnest(s.setconfig) x
  WHERE x LIKE 'pgrst.db_pre_request=%' AND x<>'pgrst.db_pre_request=public.klasse_password_rotation_pre_request') THEN
   RAISE EXCEPTION 'EXISTING_POSTGREST_PRE_REQUEST_HOOK_REQUIRES_COMPOSITION';
 END IF;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticator') THEN
   ALTER ROLE authenticator SET pgrst.db_pre_request='public.klasse_password_rotation_pre_request';
 END IF;
END $hook$;

-- Restrictive policy is an AND condition; existing tenant policies remain intact.
-- Scalar subquery permits initPlan caching once per statement.
DO $policies$
DECLARE r record;
BEGIN
 FOR r IN SELECT n.nspname,c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE c.relkind IN ('r','p') AND c.relrowsecurity AND
  (n.nspname='public' OR (n.nspname='storage' AND c.relname IN ('objects','buckets')) OR (n.nspname='realtime' AND c.relname='messages'))
 ORDER BY n.nspname,c.relname LOOP
  IF NOT EXISTS(SELECT 1 FROM pg_policies p WHERE p.schemaname=r.nspname AND p.tablename=r.relname AND p.policyname='klasse_live_session_guard') THEN
   EXECUTE format('CREATE POLICY klasse_live_session_guard ON %I.%I AS RESTRICTIVE FOR ALL TO authenticated USING ((SELECT public.klasse_auth_session_live())) WITH CHECK ((SELECT public.klasse_auth_session_live()))',r.nspname,r.relname);
  END IF;
 END LOOP;
END $policies$;
-- Postgres Changes DELETE bypasses RLS. Stop DELETE/TRUNCATE publication;
-- this does not terminate existing Broadcast/Presence channels or signed URLs.
DO $realtime$
BEGIN
 IF EXISTS(SELECT 1 FROM pg_publication WHERE pubname='supabase_realtime') THEN
  ALTER PUBLICATION supabase_realtime SET (publish='insert,update');
 END IF;
END $realtime$;
NOTIFY pgrst,'reload config';
NOTIFY pgrst,'reload schema';
