-- Minimal local-only fixture, not a production schema or an Auth integration test.
create role anon nologin;
create role authenticated nologin;
create role service_role nologin;
create schema auth;
create table auth.users (
  id uuid primary key,
  raw_app_meta_data jsonb,
  raw_user_meta_data jsonb
);
create table auth.sessions (id uuid primary key, user_id uuid not null references auth.users(id), created_at timestamptz not null);
create function auth.jwt() returns jsonb language sql stable
as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
create function auth.uid() returns uuid language sql stable
as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
insert into auth.users values
 ('00000000-0000-4000-8000-000000000003', '{}', '{"must_change_password":true}'),
 ('00000000-0000-4000-8000-000000000004', '{}', '{"must_change_password":false}');
