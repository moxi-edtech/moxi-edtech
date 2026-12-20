-- Requires coordinated deployment with the Auth/UI changes.
-- No production activation until all release gates are satisfied.
begin;

create function public.klasse_password_rotation_allows_access()
returns boolean
language sql stable security invoker set search_path = pg_catalog
as $$
  select not coalesce((state->>'required')::boolean, true)
     and not coalesce((state->>'session_stale')::boolean, true)
  from (select public.klasse_password_rotation_status() as state) s
$$;
revoke all on function public.klasse_password_rotation_allows_access() from public, anon, authenticated;
grant execute on function public.klasse_password_rotation_allows_access() to authenticated;

-- Add a restrictive AND condition without replacing existing permissive
-- tenant/role policies. Use an uncorrelated SELECT for initPlan caching
-- once per statement rather than scanning the authority once per row.
do $$
declare r record;
begin
  for r in
    select n.nspname, c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where c.relkind in ('r','p') and c.relrowsecurity
      and (n.nspname = 'public' or (n.nspname = 'storage' and c.relname in ('objects','buckets')))
    order by n.nspname, c.relname
  loop
    execute format('create policy klasse_password_rotation_guard on %I.%I as restrictive for all to authenticated using ((select public.klasse_password_rotation_allows_access())) with check ((select public.klasse_password_rotation_allows_access()))', r.nspname, r.relname);
  end loop;
end
$$;

-- PostgREST covers RPCs and views as well as direct table calls. Do not silently
-- overwrite an independently configured pre-request hook.
do $$
begin
  if exists (
    select 1 from pg_db_role_setting s cross join lateral unnest(s.setconfig) as x
    where x like 'pgrst.db_pre_request=%' and x <> 'pgrst.db_pre_request=public.klasse_password_rotation_pre_request'
  ) then
    raise exception 'EXISTING_POSTGREST_PRE_REQUEST_HOOK_REQUIRES_COMPOSITION';
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticator') then
    alter role authenticator set pgrst.db_pre_request = 'public.klasse_password_rotation_pre_request';
  end if;
end
$$;

-- Realtime Postgres Changes bypasses row RLS for DELETE payloads.
-- Disable that publication operation; INSERT/UPDATE retain live RLS checks.
-- Validate UI invalidation/polling and already-connected subscriptions
-- against the real Realtime service before activating in production.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime set (publish = 'insert,update');
  end if;
end
$$;

-- Broadcast/Presence authorization, when in use, is checked on join/token refresh.
-- Keep the restrictive policy too; cached channel permissions still need a
-- disconnection strategy or removal of sensitive broadcast payloads.
do $$
begin
  if exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname='realtime' and c.relname='messages' and c.relrowsecurity) then
    create policy klasse_password_rotation_guard on realtime.messages as restrictive
      for all to authenticated using ((select public.klasse_password_rotation_allows_access()))
      with check ((select public.klasse_password_rotation_allows_access()));
  end if;
end
$$;

notify pgrst, 'reload config';
notify pgrst, 'reload schema';
commit;
