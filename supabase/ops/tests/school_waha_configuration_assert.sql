-- Executar apenas numa base descartável vazia, a partir da raiz do repositório.
create role authenticated;
create role anon;
create schema auth;
create function auth.uid() returns uuid language sql as $$select '11111111-1111-4111-8111-111111111111'::uuid$$;
create function public.is_super_admin() returns boolean language sql as $$select current_setting('test.super',true)='yes'$$;
create function public.klasse_auth_session_live() returns boolean language sql as $$select current_setting('test.live',true)='yes'$$;
create table escolas(id uuid primary key);
create table audit_logs(escola_id uuid,actor_id uuid,action text,entity text,entity_id text,portal text,details jsonb);
insert into escolas values ('22222222-2222-4222-8222-222222222222');
\i supabase/migrations/20260626130000_create_school_notification_providers.sql
-- Installed provider catalogue: preserve the existing five channels.
alter table public.school_notification_providers drop constraint school_notification_providers_provider_type_check;
alter table public.school_notification_providers add constraint school_notification_providers_type_check
 check(provider_type in ('whatsapp_manual','whatsapp_waha','email','sms','whatsapp_official'));
create policy school_notification_providers_insert on public.school_notification_providers for insert to authenticated with check(true);
create policy school_notification_providers_update on public.school_notification_providers for update to authenticated using(true) with check(true);
create policy klasse_live_session_guard on public.school_notification_providers as restrictive for all to authenticated using(public.klasse_auth_session_live()) with check(public.klasse_auth_session_live());
\i supabase/ops/candidates/school_waha_configuration.sql
\i supabase/ops/candidates/school_notification_providers_read_boundary.sql
set role authenticated;
set test.super='yes';
set test.live='yes';
do $$
declare school uuid:='22222222-2222-4222-8222-222222222222'; rev timestamptz;
begin
rev:=configure_school_waha(school,'Alpha',null,10,20,null);
perform configure_school_waha(school,'Beta',null,8,16,rev);
begin perform configure_school_waha(school,'stale',null,2,8,rev); raise exception 'stale allowed'; exception when serialization_failure then null; end;
update school_notification_providers set status='connected' where school_id=school;
if found then raise exception 'direct update allowed'; end if;
if not exists(select from school_notification_providers where school_id=school and display_name='Beta' and status='disabled') then raise exception 'incorrect configuration'; end if;
begin insert into public.school_notification_providers(school_id,provider_type,display_name) values(school,'whatsapp_waha','Blocked'); raise exception 'direct insert allowed'; exception when insufficient_privilege then null; end;
delete from school_notification_providers where school_id=school and provider_type='whatsapp_waha';
if found then raise exception 'direct delete allowed'; end if;
insert into school_notification_providers(school_id,provider_type,display_name) values(school,'email','Existing email');
update school_notification_providers set display_name='Existing email updated' where school_id=school and provider_type='email';
if not found then raise exception 'unrelated channel update rejected'; end if;
perform set_config('test.live','no',true);
begin perform configure_school_waha(school,'expired',null,1,1,null); raise exception 'expired session allowed'; exception when insufficient_privilege then null; end;
perform set_config('test.live','yes',true);
perform set_config('test.super','no',true);
begin perform configure_school_waha(school,'no',null,1,1,null); raise exception 'role allowed'; exception when insufficient_privilege then null; end;
end $$;
reset role;
do $$begin if (select count(*) from audit_logs)<>2 then raise exception 'audit mismatch'; end if; end$$;
\i supabase/ops/candidates/school_whatsapp_meta_provider_type.sql
do $$
declare school uuid := '22222222-2222-4222-8222-222222222222';
begin
  insert into school_notification_providers(school_id,provider_type,display_name)
  values (school,'whatsapp_meta','Meta'),(school,'whatsapp_manual','Manual'),(school,'sms','SMS'),(school,'whatsapp_official','Official');
  if (select count(*) from school_notification_providers where school_id=school and status='disabled') <> 6 then
    raise exception 'unexpected activation or overwritten configuration';
  end if;
  begin
    insert into school_notification_providers(school_id,provider_type,display_name) values(school,'other','Outro');
    raise exception 'unknown provider accepted';
  exception when check_violation then null;
  end;
end $$;

create role service_role;
insert into escolas values ('33333333-3333-4333-8333-333333333333');
\i supabase/ops/candidates/school_whatsapp_meta_credentials_v1.sql
set role authenticated;
set test.super='yes';
set test.live='yes';
do $$
declare a uuid:='22222222-2222-4222-8222-222222222222'; b uuid:='33333333-3333-4333-8333-333333333333'; r jsonb;
 sealed text:='v1.AAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
begin
 r:=public.school_whatsapp_meta_write_v1(a,'123456789','987654321',sealed,0,'Configuração inicial');
 if r->>'revision'<>'1' or r ? 'sealed_token' or r::text like '%AAAA%' then raise exception 'metadata mismatch'; end if;
 r:=public.school_whatsapp_meta_read_v1(b);
 if r->>'revision'<>'0' or r->>'accountId' is not null then raise exception 'unexpected other school configuration'; end if;
 begin perform public.school_whatsapp_meta_write_v1(b,'123456789','987654321',sealed,0,'Configuração duplicada'); raise exception 'duplicate accepted'; exception when unique_violation then null; end;
 begin perform public.school_whatsapp_meta_write_v1(a,'123456789','987654321',sealed,0,'Configuração repetida'); raise exception 'stale accepted'; exception when serialization_failure then null; end;
 r:=public.school_whatsapp_meta_write_v1(a,'123456789','987654321',sealed,1,'Rotação de credencial');
 if r->>'revision'<>'2' then raise exception 'revision mismatch'; end if;
 begin perform sealed_token from public.school_whatsapp_meta_credentials where school_id=a; raise exception 'direct read accepted'; exception when insufficient_privilege then null; end;
 perform set_config('test.live','no',true);
 begin perform public.school_whatsapp_meta_read_v1(a); raise exception 'expired session allowed'; exception when insufficient_privilege then null; end;
 begin perform public.school_whatsapp_meta_write_v1(a,'123456789','987654321',sealed,2,'Expired session'); raise exception 'expired session allowed'; exception when insufficient_privilege then null; end;
 perform set_config('test.live','yes',true);
 perform set_config('test.super','no',true);
 begin perform public.school_whatsapp_meta_read_v1(a); raise exception 'role allowed'; exception when insufficient_privilege then null; end;
 begin perform public.school_whatsapp_meta_write_v1(a,'123456789','987654321',sealed,2,'Alteração indevida'); raise exception 'role allowed'; exception when insufficient_privilege then null; end;
end $$;
reset role;
do $$begin
 if (select count(*) from public.audit_logs where entity='school_whatsapp_meta_credentials')<>2 then raise exception 'audit count mismatch'; end if;
 if (select count(*) from public.school_notification_providers where status<>'disabled')<>0 then raise exception 'unexpected activation'; end if;
end$$;

\i supabase/ops/candidates/school_whatsapp_meta_connection_configuration_v1.sql
set role authenticated;
set test.super='yes';
set test.live='yes';
do $$
declare a uuid:='22222222-2222-4222-8222-222222222222'; b uuid:='33333333-3333-4333-8333-333333333333'; r jsonb;
begin
 r:=public.school_whatsapp_meta_connection_read_v1(a);
 if r->>'state'<>'unverified' or r ? 'sealedToken' then raise exception 'invalid initial check'; end if;
 begin perform public.school_whatsapp_meta_connection_begin_v1(a,2); raise exception 'browser begin allowed'; exception when insufficient_privilege then null; end;
 begin perform public.school_whatsapp_meta_connection_finish_v1(a,2,gen_random_uuid(),true,a); raise exception 'browser finish allowed'; exception when insufficient_privilege then null; end;
 begin perform * from public.school_whatsapp_meta_connection_checks; raise exception 'browser table read allowed'; exception when insufficient_privilege then null; end;
 perform set_config('test.live','no',true);
 begin perform public.school_whatsapp_meta_connection_read_v1(a); raise exception 'expired check read allowed'; exception when insufficient_privilege then null; end;
 perform set_config('test.live','yes',true);
 perform set_config('test.super','no',true);
 begin perform public.school_whatsapp_meta_connection_read_v1(b); raise exception 'non-super check read allowed'; exception when insufficient_privilege then null; end;
end$$;
reset role;
set role service_role;
do $$
declare a uuid:='22222222-2222-4222-8222-222222222222'; b uuid:='33333333-3333-4333-8333-333333333333'; r jsonb; wrong uuid:=gen_random_uuid();
begin
 r:=public.school_whatsapp_meta_connection_begin_v1(a,2);
 if r->>'revision'<>'2' or r->>'accountId'<>'123456789' or r->>'sealedToken' is null then raise exception 'backend check snapshot mismatch'; end if;
 perform set_config('test.first_attempt',r->>'attemptId',false);
 begin perform public.school_whatsapp_meta_connection_begin_v1(a,2); raise exception 'duplicate check admitted'; exception when serialization_failure then null; end;
 begin perform public.school_whatsapp_meta_connection_begin_v1(b,2); raise exception 'other school snapshot allowed'; exception when serialization_failure then null; end;
 begin perform public.school_whatsapp_meta_connection_finish_v1(a,2,wrong,true,a); raise exception 'wrong attempt allowed'; exception when serialization_failure then null; end;
 begin perform * from public.school_whatsapp_meta_connection_checks; raise exception 'direct backend table read allowed'; exception when insufficient_privilege then null; end;
end$$;
reset role;
set role authenticated;
set test.super='yes';
set test.live='yes';
do $$
declare a uuid:='22222222-2222-4222-8222-222222222222'; sealed text:='v1.AAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'; r jsonb;
begin
 if public.school_whatsapp_meta_connection_read_v1(a)->>'state'<>'checking' then raise exception 'checking not visible'; end if;
 perform public.school_whatsapp_meta_write_v1(a,'123456789','987654321',sealed,2,'Rotação durante teste');
 r:=public.school_whatsapp_meta_connection_read_v1(a);
 if r->>'state'<>'unverified' OR r->>'revision' is not null then raise exception 'stale check survived rotation'; end if;
end$$;
reset role;
set role service_role;
do $$
declare a uuid:='22222222-2222-4222-8222-222222222222'; b uuid:='33333333-3333-4333-8333-333333333333'; r jsonb; actor uuid:='11111111-1111-4111-8111-111111111111';
begin
 begin perform public.school_whatsapp_meta_connection_finish_v1(a,2,current_setting('test.first_attempt')::uuid,true,actor); raise exception 'old revision verified'; exception when serialization_failure then null; end;
 r:=public.school_whatsapp_meta_connection_begin_v1(a,3);
 begin perform public.school_whatsapp_meta_connection_finish_v1(b,3,(r->>'attemptId')::uuid,true,actor); raise exception 'cross-school finish allowed'; exception when serialization_failure then null; end;
 r:=public.school_whatsapp_meta_connection_finish_v1(a,3,(r->>'attemptId')::uuid,true,actor);
 if r->>'state'<>'verified' or r ? 'sealedToken' then raise exception 'proof mismatch'; end if;
 r:=public.school_whatsapp_meta_connection_begin_v1(a,3);
 r:=public.school_whatsapp_meta_connection_finish_v1(a,3,(r->>'attemptId')::uuid,false,actor);
 if r->>'state'<>'unverified' then raise exception 'failed test retained success'; end if;
end$$;
reset role;
set role authenticated;
set test.super='yes';
set test.live='yes';
do $$
declare a uuid:='22222222-2222-4222-8222-222222222222'; b uuid:='33333333-3333-4333-8333-333333333333'; r jsonb;
begin
 r:=public.school_whatsapp_meta_connection_read_v1(a);
 if r->>'state'<>'unverified' or r->>'checkedAt' is null or r ? 'sealedToken' then raise exception 'failed check not persisted'; end if;
 if public.school_whatsapp_meta_connection_read_v1(b)->>'checkedAt' is not null then raise exception 'other school modified'; end if;
end$$;
reset role;
do $$begin
 if (select count(*) from public.school_notification_providers where status<>'disabled')<>0 then raise exception 'unexpected provider activation'; end if;
 if (select count(*) from public.audit_logs where action='verify')<>2 then raise exception 'verification audit mismatch'; end if;
end$$;
