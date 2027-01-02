-- Base descartável vazia, a partir da raiz do repositório. Nunca produção/QA.
create role authenticated;
create role anon;
create role service_role bypassrls;
-- Como no Supabase: o back-end acede às tabelas; os candidatos retiram o que não deve.
alter default privileges in schema public grant all on tables to service_role;
create schema auth;
create table auth.users (id uuid primary key);
insert into auth.users values ('11111111-1111-4111-8111-111111111111');
create function auth.uid() returns uuid language sql stable
  as $$select nullif(current_setting('test.uid', true), '')::uuid$$;
create function auth.role() returns text language sql stable
  as $$select coalesce(nullif(current_setting('test.role', true), ''), 'authenticated')$$;
create function public.is_super_admin() returns boolean language sql stable
  as $$select current_setting('test.super', true) = 'yes'$$;
create function public.klasse_auth_session_live() returns boolean language sql stable
  as $$select current_setting('test.live', true) = 'yes'$$;
create function public.user_has_role_in_school(uuid, text[]) returns boolean
  language sql stable as $$select true$$;
create table public.escolas (id uuid primary key, nome text);
create table public.audit_logs (
  escola_id uuid, actor_id uuid, action text, entity text,
  entity_id text, portal text, details jsonb);
create table public.outbox_notificacoes (
  id uuid primary key default gen_random_uuid(),
  escola_id uuid not null references public.escolas(id),
  aluno_id uuid, canal text not null, destino text, mensagem text,
  status text not null default 'pending'
    constraint outbox_notificacoes_status_check check (status in ('pending','processing','sent','error')),
  request_id uuid,
  mensagem_id text, error_message text, payload jsonb,
  sent_at timestamptz, processed_at timestamptz,
  created_at timestamptz not null default now());
insert into public.escolas values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Alfa'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Beta');
\i supabase/migrations/20260626130000_create_school_notification_providers.sql
alter table public.school_notification_providers
  drop constraint school_notification_providers_provider_type_check;
alter table public.school_notification_providers
  add constraint school_notification_providers_type_check
  check (provider_type in ('whatsapp_manual','whatsapp_waha','email','sms','whatsapp_official'));
\i supabase/migrations/20260626210000_whatsapp_utility_v2.sql
-- Contactos como estão em produção: telefone com indicativo e sinal +.
create table public.notification_contacts (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.escolas(id) on delete cascade,
  person_type text not null default 'other' check (person_type in ('student','guardian','staff','other')),
  person_id uuid, name text,
  phone_e164 text not null constraint notification_contacts_phone_e164_check check (phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  whatsapp_opt_in boolean not null default false,
  opt_in_source text, opt_in_at timestamptz,
  created_at timestamptz not null default now());
insert into public.notification_contacts(school_id, person_type, phone_e164, whatsapp_opt_in)
  values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'guardian', '+244900000003', true);
\i supabase/ops/candidates/school_waha_configuration.sql
\i supabase/ops/candidates/school_notification_providers_read_boundary.sql
\i supabase/ops/candidates/school_whatsapp_meta_credentials_v1.sql
\i supabase/ops/candidates/school_whatsapp_meta_provider_type.sql
\i supabase/ops/candidates/school_whatsapp_meta_connection_configuration_v1.sql
