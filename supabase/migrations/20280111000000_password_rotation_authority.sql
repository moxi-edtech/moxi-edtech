-- Trusted password rotation state. Activation of the data-plane guard is separate.
begin;

create schema if not exists klasse_auth_security;
revoke all on schema klasse_auth_security from public, anon, authenticated;

create table klasse_auth_security.password_rotations (
  event_id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  generation uuid not null,
  required_at timestamptz not null default clock_timestamp(),
  completed_at timestamptz,
  password_write_tx xid8,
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

-- GoTrue persists password and app metadata through separate UPDATE statements
-- inside one transaction. Record evidence of a real password-hash write in
-- that transaction, then validate completion at commit (not per statement).
create function klasse_auth_security.record_password_write()
returns trigger language plpgsql security definer set search_path = pg_catalog
as $$
begin
  if new.encrypted_password is not null and new.encrypted_password <> ''
    and new.encrypted_password is distinct from old.encrypted_password then
    update klasse_auth_security.password_rotations
      set password_write_tx = pg_current_xact_id()
      where event_id = (select event_id from klasse_auth_security.password_rotations
        where user_id = new.id order by event_id desc limit 1)
        and completed_at is null;
  end if;
  return new;
end;
$$;
revoke all on function klasse_auth_security.record_password_write() from public, anon, authenticated;
create trigger klasse_password_rotation_write
after update of encrypted_password on auth.users
for each row execute function klasse_auth_security.record_password_write();

-- A privileged Auth request supplies a one-use nonce with the generation.
-- The deferred trigger rejects a metadata-only change or a stale generation,
-- rolling back the whole Auth transaction, including the password update.
create function klasse_auth_security.finish_password_rotation()
returns trigger language plpgsql security definer set search_path = pg_catalog
as $$
declare
  target_generation uuid;
  latest klasse_auth_security.password_rotations%rowtype;
begin
  if new.raw_app_meta_data ->> 'password_rotation_completion_nonce' is null then
    return new;
  end if;
  target_generation := (new.raw_app_meta_data ->> 'password_rotation_completed_id')::uuid;
  select * into latest from klasse_auth_security.password_rotations
    where user_id = new.id order by event_id desc limit 1;
  if not found or latest.generation is distinct from target_generation
    or latest.completed_at is not null
    or latest.password_write_tx is distinct from pg_current_xact_id() then
    raise exception 'PASSWORD_ROTATION_CONFLICT' using errcode = '40001';
  end if;
  update klasse_auth_security.password_rotations set completed_at = clock_timestamp()
    where event_id = latest.event_id;
  return new;
end;
$$;
revoke all on function klasse_auth_security.finish_password_rotation() from public, anon, authenticated;
create constraint trigger klasse_password_rotation_finish
after update on auth.users
deferrable initially deferred
for each row
when ((old.raw_app_meta_data ->> 'password_rotation_completion_nonce') is distinct from
      (new.raw_app_meta_data ->> 'password_rotation_completion_nonce'))
execute function klasse_auth_security.finish_password_rotation();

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
  last_required_at timestamptz;
  session_claim text;
begin
  if caller is null then
    raise exception 'authentication required' using errcode = '28000';
  end if;
  select jsonb_build_object(
    'required', completed_at is null,
    'generation', generation,
    'completed_at', completed_at
  ), completed_at, required_at into result, last_completed_at, last_required_at
  from klasse_auth_security.password_rotations
  where user_id = caller
  order by event_id desc
  limit 1;
  if result is null then
    return jsonb_build_object('required', false, 'generation', null, 'completed_at', null, 'session_stale', false, 'can_recover', false, 'aal2', coalesce(auth.jwt()->>'aal' = 'aal2', false));
  end if;
  session_claim := auth.jwt() ->> 'session_id';
  if session_claim is not null and session_claim !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then session_claim := null; end if;
  return result || jsonb_build_object('aal2', coalesce(auth.jwt()->>'aal' = 'aal2', false), 'can_recover', last_completed_at is null and exists (
    select 1 from auth.sessions where user_id = caller and id = session_claim::uuid and created_at >= last_required_at
  ) and exists (select 1 from jsonb_array_elements(case when jsonb_typeof(auth.jwt()->'amr') = 'array' then auth.jwt()->'amr' else '[]'::jsonb end) as method where method->>'method' = 'otp'),
    'session_stale', last_completed_at is not null and not exists (
    select 1 from auth.sessions
    where user_id = caller
      and id = session_claim::uuid
      and created_at > last_completed_at
  ));
end;
$$;

revoke all on function public.klasse_password_rotation_status() from public, anon, authenticated;
grant execute on function public.klasse_password_rotation_status() to authenticated;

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
