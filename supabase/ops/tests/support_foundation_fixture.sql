-- Run ONLY in a fresh disposable PostgreSQL database.
create role anon;
create role authenticated;
create role service_role bypassrls;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
grant usage on schema auth to authenticated;
create table public.escolas(id uuid primary key);
create table public.escola_users(escola_id uuid,user_id uuid,papel text);
grant select on escola_users to authenticated;
create function public.klasse_password_rotation_allows_access() returns boolean language sql stable as $$ select current_setting('test.rotation',true) is distinct from 'required' $$;
insert into escolas values ('00000000-0000-4000-8000-000000000001'),('00000000-0000-4000-8000-000000000002');
insert into escola_users values ('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000011','secretaria'),('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000012','professor'),('00000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000013','admin');

create schema storage;
create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
create table storage.objects(id uuid,bucket_id text);
alter table storage.objects enable row level security;
grant usage on schema storage to anon,authenticated,service_role;
grant select,insert on storage.objects to authenticated;
create policy fixture_broad on storage.objects for all to authenticated using(true) with check(true);
