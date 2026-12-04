-- Minimal local-only fixture, not a production schema or an Auth integration test.
create role anon nologin;
create role authenticated nologin;
create role service_role nologin;
create schema auth;
create table auth.users (
  id uuid primary key,
  raw_app_meta_data jsonb,
  raw_user_meta_data jsonb,
  encrypted_password varchar
);
create table auth.sessions (id uuid primary key, user_id uuid not null references auth.users(id), created_at timestamptz not null);
create function auth.jwt() returns jsonb language sql stable
as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
create function auth.uid() returns uuid language sql stable
as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
insert into auth.users (id,raw_app_meta_data,raw_user_meta_data) values
 ('00000000-0000-4000-8000-000000000003', '{}', '{"must_change_password":true}'),
 ('00000000-0000-4000-8000-000000000004', '{}', '{"must_change_password":false}');

create role authenticator nologin;
create schema storage;
create schema realtime;
create table public.rotation_fixture (id integer primary key);
create table storage.objects (id integer primary key);
create table storage.buckets (id text primary key, public boolean not null);
insert into storage.buckets values ('formacao-comprovativos',true),('school-branding',true);
create table realtime.messages (id integer primary key);
insert into public.rotation_fixture values (1);
insert into storage.objects values (1);
insert into realtime.messages values (1);
alter table public.rotation_fixture enable row level security;
alter table storage.objects enable row level security;
alter table realtime.messages enable row level security;
grant usage on schema storage, realtime to authenticated;
grant select, insert, update, delete on public.rotation_fixture, storage.objects, realtime.messages to authenticated;
create policy fixture_allow on public.rotation_fixture for all to authenticated using (true) with check (true);
create policy fixture_allow on storage.objects for all to authenticated using (true) with check (true);
create policy fixture_allow on realtime.messages for all to authenticated using (true) with check (true);
create publication supabase_realtime for table public.rotation_fixture;
