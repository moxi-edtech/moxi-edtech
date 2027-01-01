-- Executar apenas numa base descartável vazia, a partir da raiz do repositório.
create role authenticated;
create role anon;
create schema auth;
create function auth.uid() returns uuid language sql as $$select '11111111-1111-4111-8111-111111111111'::uuid$$;
create function public.is_super_admin() returns boolean language sql as $$select current_setting('test.super',true)='yes'$$;
create table escolas(id uuid primary key);
create table audit_logs(escola_id uuid,actor_id uuid,action text,entity text,entity_id text,portal text,details jsonb);
insert into escolas values ('22222222-2222-4222-8222-222222222222');
\i supabase/migrations/20260626130000_create_school_notification_providers.sql
\i supabase/ops/candidates/school_waha_configuration.sql
\i supabase/ops/candidates/school_notification_providers_read_boundary.sql
set role authenticated;
set test.super='yes';
do $$
declare school uuid:='22222222-2222-4222-8222-222222222222'; rev timestamptz;
begin
rev:=configure_school_waha(school,'Alpha',null,10,20,null);
perform configure_school_waha(school,'Beta',null,8,16,rev);
begin perform configure_school_waha(school,'stale',null,2,8,rev); raise exception 'stale allowed'; exception when serialization_failure then null; end;
update school_notification_providers set status='connected' where school_id=school;
if found then raise exception 'direct update allowed'; end if;
if not exists(select from school_notification_providers where school_id=school and display_name='Beta' and status='disabled') then raise exception 'incorrect configuration'; end if;
perform set_config('test.super','no',true);
begin perform configure_school_waha(school,'no',null,1,1,null); raise exception 'role allowed'; exception when insufficient_privilege then null; end;
end $$;
reset role;
do $$begin if (select count(*) from audit_logs)<>2 then raise exception 'audit mismatch'; end if; end$$;
