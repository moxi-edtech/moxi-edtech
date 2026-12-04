-- Foundation only: do not enable portal/Data API enforcement until the
-- authenticated completion flow and compatibility tests are integrated.
begin;

create schema if not exists klasse_auth_security;
revoke all on schema klasse_auth_security from public, anon, authenticated;

create table klasse_auth_security.password_rotations (
  event_id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  generation uuid not null,
  required_at timestamptz not null default clock_timestamp(),
  completed_at timestamptz,
  unique (user_id, generation)
);

create index password_rotations_latest_idx
  on klasse_auth_security.password_rotations (user_id, event_id desc);

alter table klasse_auth_security.password_rotations enable row level security;
revoke all on klasse_auth_security.password_rotations from public, anon, authenticated;

-- The marker originates from privileged Auth writers. User metadata is
-- deliberately not consulted by the trigger, even when it contains a flag.
create function klasse_auth_security.record_password_rotation()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  marker text := new.raw_app_meta_data ->> 'password_rotation_id';
begin
  if marker is null then
    return new;
  end if;
  if tg_op = 'UPDATE' then
    if marker is not distinct from old.raw_app_meta_data ->> 'password_rotation_id' then
      return new;
    end if;
  end if;
  -- An old marker copied by an unrelated metadata writer is idempotent:
  -- it cannot replace or re-arm a previously recorded generation.
  insert into klasse_auth_security.password_rotations (user_id, generation)
  values (new.id, marker::uuid)
  on conflict (user_id, generation) do nothing;
  return new;
end;
$$;

revoke all on function klasse_auth_security.record_password_rotation() from public, anon, authenticated;

create trigger klasse_password_rotation_record
after insert or update of raw_app_meta_data on auth.users
for each row execute function klasse_auth_security.record_password_rotation();

-- Recover known pending accounts conservatively. A legacy false/absent flag
-- is not proof that a password was changed; reconciliation remains necessary.
insert into klasse_auth_security.password_rotations (user_id, generation)
select id,
       case when raw_app_meta_data ->> 'password_rotation_id' is not null
            then (raw_app_meta_data ->> 'password_rotation_id')::uuid
            else gen_random_uuid() end
from auth.users
where raw_app_meta_data ->> 'password_rotation_id' is not null
   or raw_user_meta_data ->> 'must_change_password' = 'true'
on conflict (user_id, generation) do nothing;

-- Live status for the current authenticated identity; never read another
-- user or rely on the potentially stale contents of app_metadata in a JWT.
create function public.klasse_password_rotation_status()
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog
as $$
declare
  caller uuid := auth.uid();
  result jsonb;
  last_completed_at timestamptz;
  session_claim text;
begin
  if caller is null then
    raise exception 'authentication required' using errcode = '28000';
  end if;
  select jsonb_build_object(
    'required', completed_at is null,
    'generation', generation,
    'completed_at', completed_at
  ), completed_at into result, last_completed_at
  from klasse_auth_security.password_rotations
  where user_id = caller
  order by event_id desc
  limit 1;
  if result is null then
    return jsonb_build_object('required', false, 'generation', null, 'completed_at', null, 'session_stale', false);
  end if;
  session_claim := auth.jwt() ->> 'session_id';
  if session_claim is not null and session_claim !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then session_claim := null; end if;
  return result || jsonb_build_object('session_stale', last_completed_at is not null and not exists (
    select 1 from auth.sessions
    where user_id = caller
      and id = session_claim::uuid
      and created_at > last_completed_at
  ));
end;
$$;

revoke all on function public.klasse_password_rotation_status() from public, anon, authenticated;
grant execute on function public.klasse_password_rotation_status() to authenticated;

-- The completion operation is service-only and generation-bound. The future
-- trusted Auth endpoint must independently verify the actual password update
-- before invoking it. No browser or JWT claim can invoke it directly.
create function public.klasse_password_rotation_complete(p_user_id uuid, p_generation uuid)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  latest_id bigint;
  latest_generation uuid;
  done_at timestamptz;
begin
  -- Serialize with the auth.users row update and its rotation trigger.
  perform 1 from auth.users where id = p_user_id for update;
  if not found then return false; end if;
  select event_id, generation, completed_at
    into latest_id, latest_generation, done_at
  from klasse_auth_security.password_rotations
  where user_id = p_user_id order by event_id desc limit 1;
  if latest_id is null or latest_generation is distinct from p_generation then
    return false;
  end if;
  if done_at is not null then return true; end if;
  update klasse_auth_security.password_rotations
  set completed_at = clock_timestamp()
  where event_id = latest_id;
  return true;
end;
$$;

revoke all on function public.klasse_password_rotation_complete(uuid, uuid) from public, anon, authenticated;
grant execute on function public.klasse_password_rotation_complete(uuid, uuid) to service_role;

-- Guard prepared for a future coordinated activation. It is intentionally
-- NOT installed as pgrst.db_pre_request in this foundation migration.
create function public.klasse_password_rotation_pre_request()
returns void
language plpgsql
set search_path = pg_catalog
as $$
declare
  state jsonb;
begin
  if current_user <> 'authenticated' then return; end if;
  if current_setting('request.path', true) = '/rpc/klasse_password_rotation_status' then return; end if;
  state := public.klasse_password_rotation_status();
  if (state->>'required')::boolean or (state->>'session_stale')::boolean then
    raise exception 'PASSWORD_ROTATION_REQUIRED' using errcode = '42501';
  end if;
end;
$$;

revoke all on function public.klasse_password_rotation_pre_request() from public, anon, authenticated;
grant execute on function public.klasse_password_rotation_pre_request() to anon, authenticated, service_role;

commit;
