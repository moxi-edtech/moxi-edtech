-- Forward-only candidate. Install in homologation and verify Auth HTTP contract before production.
begin;
do $$
begin
  if to_regclass('klasse_auth_security.password_rotations') is null
     or to_regprocedure('public.klasse_auth_session_live()') is null
     or to_regprocedure('public.klasse_password_rotation_status()') is null then
    raise exception 'ADMIN_PASSWORD_ASSIGNMENT_BASELINE_MISSING';
  end if;
end $$;

create table klasse_auth_security.admin_password_write_evidence (
  user_id uuid primary key references auth.users(id) on delete cascade,
  write_tx xid8 not null
);
alter table klasse_auth_security.admin_password_write_evidence enable row level security;
revoke all on klasse_auth_security.admin_password_write_evidence from public, anon, authenticated;

create function klasse_auth_security.record_admin_password_write()
returns trigger language plpgsql security definer set search_path = pg_catalog
as $$
begin
  if new.encrypted_password is not null and new.encrypted_password <> ''
     and new.encrypted_password is distinct from old.encrypted_password then
    insert into klasse_auth_security.admin_password_write_evidence(user_id,write_tx)
    values(new.id,pg_current_xact_id())
    on conflict(user_id) do update set write_tx=excluded.write_tx;
  end if;
  return new;
end $$;
revoke all on function klasse_auth_security.record_admin_password_write() from public,anon,authenticated;
create trigger klasse_admin_password_write after update of encrypted_password on auth.users
for each row execute function klasse_auth_security.record_admin_password_write();

create function klasse_auth_security.finish_admin_password_assignment()
returns trigger language plpgsql security definer set search_path = pg_catalog
as $$
declare
  generation uuid := (new.raw_app_meta_data->>'password_admin_assignment_id')::uuid;
  actor uuid := (new.raw_app_meta_data->>'password_admin_assignment_actor')::uuid;
  school uuid := (new.raw_app_meta_data->>'password_admin_assignment_school')::uuid;
  required boolean;
  assignment_scope text := coalesce(new.raw_app_meta_data->>'password_admin_assignment_scope','global');
begin
  if generation is null or actor is null or school is null or actor=new.id
     or jsonb_typeof(new.raw_app_meta_data->'password_admin_assignment_required') is distinct from 'boolean' then
    raise exception 'ADMIN_PASSWORD_ASSIGNMENT_INVALID' using errcode='42501';
  end if;
  required := (new.raw_app_meta_data->>'password_admin_assignment_required')::boolean;
  -- Recheck the actor and target in the Auth transaction; no tenant or role mutation.
  if assignment_scope = 'global' then
    perform 1 from public.profiles p where p.user_id=actor and p.deleted_at is null
      and p.role::text in ('super_admin','global_admin') for share;
    if not found then raise exception 'ADMIN_PASSWORD_ASSIGNMENT_FORBIDDEN' using errcode='42501'; end if;
  elsif assignment_scope = 'teacher' then
    -- A school operator can only issue a mandatory temporary password for an
    -- exclusive teacher identity. No optional rotation or global authority.
    if not required then raise exception 'TEACHER_PASSWORD_ROTATION_REQUIRED' using errcode='42501'; end if;
    perform 1 from public.profiles p where p.user_id=actor and p.deleted_at is null for share;
    if not found then raise exception 'TEACHER_PASSWORD_ACTOR_INVALID' using errcode='42501'; end if;
    perform 1 from public.escolas e where e.id=school and e.tenant_type='k12' for share;
    if not found then raise exception 'TEACHER_PASSWORD_SCHOOL_INVALID' using errcode='42501'; end if;
    perform 1 from public.escola_users e where e.user_id=actor and e.escola_id=school
      and e.tenant_type='k12' and lower(trim(coalesce(e.papel,e.role))) in
      ('admin','admin_escola','staff_admin','staff','administrador','gestor','admin_financeiro','admin_secretaria','admin_secretario') for share;
    if not found then raise exception 'TEACHER_PASSWORD_ACTOR_FORBIDDEN' using errcode='42501'; end if;
    perform 1 from public.profiles p where p.user_id=new.id and p.deleted_at is null
      and p.role::text='professor' and p.escola_id=school
      and coalesce(p.global_role,'guest') in ('','guest') for update;
    if not found then raise exception 'TEACHER_PASSWORD_TARGET_INVALID' using errcode='42501'; end if;
    perform 1 from public.teachers t where t.escola_id=school and t.profile_id=new.id for share;
    if not found then raise exception 'TEACHER_PASSWORD_RECORD_INVALID' using errcode='42501'; end if;
    perform 1 from public.escola_users e where e.user_id=new.id and e.escola_id=school
      and e.tenant_type='k12' and e.papel='professor' for share;
    if not found or exists(select 1 from public.escola_users e where e.user_id=new.id
       and (e.escola_id is distinct from school or e.tenant_type is distinct from 'k12' or e.papel is distinct from 'professor'))
       or new.email_confirmed_at is null or coalesce(new.banned_until>clock_timestamp(),false) then
      raise exception 'TEACHER_PASSWORD_TARGET_NOT_EXCLUSIVE' using errcode='42501';
    end if;
  else
    raise exception 'ADMIN_PASSWORD_ASSIGNMENT_SCOPE_INVALID' using errcode='42501';
  end if;
  perform 1 from public.profiles p where p.user_id=new.id and p.deleted_at is null
    and p.role::text not in ('super_admin','global_admin','superadmin')
    and coalesce(p.global_role,'guest') in ('','guest') for share;
  if not found then raise exception 'ADMIN_PASSWORD_ASSIGNMENT_TARGET_INVALID' using errcode='42501'; end if;
  perform 1 from public.escola_users e where e.user_id=new.id and e.escola_id=school for share;
  if not found then raise exception 'ADMIN_PASSWORD_ASSIGNMENT_MEMBERSHIP_INVALID' using errcode='42501'; end if;
  delete from klasse_auth_security.admin_password_write_evidence
    where user_id=new.id and write_tx=pg_current_xact_id();
  if not found then raise exception 'ADMIN_PASSWORD_ASSIGNMENT_PASSWORD_WRITE_REQUIRED' using errcode='40001'; end if;
  -- A new generation is authoritative for both policy choices; no old generation is edited.
  insert into klasse_auth_security.password_rotations(user_id,generation,completed_at,password_write_tx)
    values(new.id,generation,case when required then null else clock_timestamp() end,pg_current_xact_id());
  delete from auth.sessions where user_id=new.id;
  delete from auth.one_time_tokens where user_id=new.id and token_type::text in ('recovery_token','reauthentication_token');
  return new;
end $$;
revoke all on function klasse_auth_security.finish_admin_password_assignment() from public,anon,authenticated;
create constraint trigger klasse_admin_password_assignment_finish
after update on auth.users deferrable initially deferred for each row
when (new.raw_app_meta_data->>'password_admin_assignment_id' is not null and (old.raw_app_meta_data->>'password_admin_assignment_id') is distinct from (new.raw_app_meta_data->>'password_admin_assignment_id'))
execute function klasse_auth_security.finish_admin_password_assignment();

-- Service-only preflight and post-write receipt; never exposes any credentials.
create function public.klasse_admin_password_assignment_status_v1(p_user_id uuid,p_generation uuid)
returns boolean language sql stable security definer set search_path=pg_catalog
as $$
 select case when p_generation is null then exists(
   select 1 from pg_trigger where tgrelid='auth.users'::regclass and tgname='klasse_admin_password_assignment_finish' and tgenabled in ('O','A')
 ) and exists(
   select 1 from pg_trigger where tgrelid='auth.users'::regclass and tgname='klasse_admin_password_write' and tgenabled in ('O','A')
 ) else coalesce((
   select generation=p_generation from klasse_auth_security.password_rotations
   where user_id=p_user_id order by event_id desc limit 1
 ),false) end
$$;
revoke all on function public.klasse_admin_password_assignment_status_v1(uuid,uuid) from public,anon,authenticated;
grant execute on function public.klasse_admin_password_assignment_status_v1(uuid,uuid) to service_role;
commit;
