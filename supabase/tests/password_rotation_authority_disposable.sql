-- Run only against a disposable database with the minimal Supabase Auth fixture.
begin;

insert into auth.users (id, raw_app_meta_data, raw_user_meta_data) values
 ('00000000-0000-4000-8000-000000000001', '{"password_rotation_id":"10000000-0000-4000-8000-000000000001"}', '{"must_change_password":true}'),
 ('00000000-0000-4000-8000-000000000002', '{}', '{"must_change_password":true}');

-- An ordinary user may write its user metadata but it cannot create/clear the
-- privileged record. The privileged marker is a separate trust boundary.
update auth.users set raw_user_meta_data = '{"must_change_password":false}'
 where id = '00000000-0000-4000-8000-000000000001';
update auth.users set raw_app_meta_data = '{"password_rotation_id":"10000000-0000-4000-8000-000000000002"}'
 where id = '00000000-0000-4000-8000-000000000001';
update auth.users set raw_app_meta_data = '{"password_rotation_id":"10000000-0000-4000-8000-000000000001"}'
 where id = '00000000-0000-4000-8000-000000000001';

set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000001', true);
do $$
declare s jsonb;
begin
  s := public.klasse_password_rotation_status();
  if s->>'required' <> 'true' or s->>'generation' <> '10000000-0000-4000-8000-000000000002' then
    raise exception 'metadata tampering or stale generation changed authority: %', s;
  end if;
  begin
    perform public.klasse_password_rotation_pre_request();
    raise exception 'pending user passed prepared guard';
  exception when insufficient_privilege then null;
  end;
  if exists (select 1 from public.rotation_fixture) or exists (select 1 from storage.objects) or exists (select 1 from realtime.messages) then
    raise exception 'restrictive policy leaked data';
  end if;
  begin
    insert into public.rotation_fixture values (2);
    raise exception 'restrictive policy allowed write';
  exception when insufficient_privilege then null;
  end;
  begin
    execute 'update klasse_auth_security.password_rotations set completed_at = now()';
    raise exception 'authenticated unexpectedly has write access';
  exception when insufficient_privilege then null;
  end;
end $$;

select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000002', true);
do $$
begin
  if public.klasse_password_rotation_status()->>'required' <> 'false' then
    raise exception 'user metadata was trusted for a new user, or identity leaked';
  end if;
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000003', true);
do $$ begin
  if public.klasse_password_rotation_status()->>'required' <> 'true' then
    raise exception 'legacy pending account not backfilled';
  end if;
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000004', true);
do $$ begin
  if public.klasse_password_rotation_status()->>'required' <> 'false' then
    raise exception 'legacy nonpending account blocked';
  end if;
end $$;
reset role;

-- A forged metadata-only release or an old generation cannot release a newer reset.
insert into auth.sessions values
 ('20000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000001', clock_timestamp() - interval '1 day');
do $$ begin
  begin
    update auth.users set raw_app_meta_data = raw_app_meta_data ||
      '{"password_rotation_completed_id":"10000000-0000-4000-8000-000000000002","password_rotation_completion_nonce":"metadata-only"}'
      where id='00000000-0000-4000-8000-000000000001';
    set constraints all immediate;
    raise exception 'metadata-only completion released the account';
  exception when serialization_failure then null;
  end;
  begin
    update auth.users set encrypted_password='hash-rejected' where id='00000000-0000-4000-8000-000000000001';
    update auth.users set raw_app_meta_data=raw_app_meta_data ||
      '{"password_rotation_completed_id":"10000000-0000-4000-8000-000000000001","password_rotation_completion_nonce":"stale-generation"}'
      where id='00000000-0000-4000-8000-000000000001';
    set constraints all immediate;
    raise exception 'stale generation released a newer reset';
  exception when serialization_failure then null;
  end;
end $$;
set constraints all deferred;
update auth.users set encrypted_password='hash-new' where id='00000000-0000-4000-8000-000000000001';
update auth.users set raw_app_meta_data=raw_app_meta_data ||
  '{"password_rotation_completed_id":"10000000-0000-4000-8000-000000000002","password_rotation_completion_nonce":"verified"}'
  where id='00000000-0000-4000-8000-000000000001';
set constraints all immediate;
insert into auth.sessions values
 ('20000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000001', clock_timestamp() + interval '1 second');
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000001', true);
select set_config('request.jwt.claims', '{"session_id":"20000000-0000-4000-8000-000000000001"}', true);
do $$ begin
  if public.klasse_password_rotation_status()->>'session_stale' <> 'true' then
    raise exception 'old session not blocked after completion';
  end if;
  begin
    perform public.klasse_password_rotation_pre_request();
    raise exception 'old session passed prepared guard';
  exception when insufficient_privilege then null;
  end;
end $$;
select set_config('request.jwt.claims', '{"session_id":"20000000-0000-4000-8000-000000000002"}', true);
do $$ begin
  if public.klasse_password_rotation_status()->>'session_stale' <> 'false' then
    raise exception 'new session blocked';
  end if;
  perform public.klasse_password_rotation_pre_request();
  if not exists (select 1 from public.rotation_fixture) or not exists (select 1 from storage.objects) or not exists (select 1 from realtime.messages) then raise exception 'legitimate access denied'; end if;
end $$;
reset role;
set local role anon;
do $$
begin
  begin
    perform public.klasse_password_rotation_status();
    raise exception 'anonymous unexpectedly has execute access';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

do $$ begin
  if exists (select 1 from storage.buckets where id='formacao-comprovativos' and public) then raise exception 'proof bucket still public'; end if;
  if not exists (select 1 from storage.buckets where id='school-branding' and public) then raise exception 'unrelated public branding blocked'; end if;
  if exists (select 1 from pg_publication where pubname='supabase_realtime' and pubdelete) then raise exception 'DELETE publication still enabled'; end if;
end $$;
rollback;
