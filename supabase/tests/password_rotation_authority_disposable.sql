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
    perform public.klasse_password_rotation_complete('00000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000002');
    raise exception 'authenticated unexpectedly completed rotation';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.klasse_password_rotation_pre_request();
    raise exception 'pending user passed prepared guard';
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

-- A stale completion cannot release a newer reset, even as service role.
insert into auth.sessions values
 ('20000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000001', clock_timestamp() - interval '1 day');
set local role service_role;
do $$ begin
  if public.klasse_password_rotation_complete('00000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001') then
    raise exception 'stale generation released a newer reset';
  end if;
  if not public.klasse_password_rotation_complete('00000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000002') then
    raise exception 'trusted completion failed';
  end if;
end $$;
reset role;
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

rollback;
