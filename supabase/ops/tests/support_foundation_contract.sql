set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000011',false);
insert into support_reports(id,escola_id,reporter_id,operation) values ('00000000-0000-4000-8000-000000000021','00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000011','manual') on conflict do nothing;
insert into support_reports(id,escola_id,reporter_id,operation) values ('00000000-0000-4000-8000-000000000021','00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000011','manual') on conflict do nothing;
do $$ begin
 if (select count(*) from support_reports) <> 1 then raise exception 'idempotency failed'; end if;
 begin
 insert into support_reports(id,escola_id,reporter_id,operation) values (gen_random_uuid(),'00000000-0000-4000-8000-000000000002',auth.uid(),'manual');
 raise exception 'cross school insert allowed';
 exception when insufficient_privilege then null; end;
 begin
 insert into support_reports(id,escola_id,reporter_id,operation) values (gen_random_uuid(),'00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000012','manual');
 raise exception 'spoof insert allowed';
 exception when insufficient_privilege then null; end;
 begin
 update support_reports set status='resolved';
 raise exception 'direct update allowed';
 exception when insufficient_privilege then null; end;
 begin
 perform * from support_incidents;
 raise exception 'incident read allowed';
 exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000012',false);
do $$ begin if (select count(*) from support_reports) <> 0 then raise exception 'cross user read'; end if; end $$;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000013',false);
do $$ begin if (select count(*) from support_reports) <> 0 then raise exception 'cross school read'; end if; end $$;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000011',false);
select set_config('test.rotation','required',false);
do $$ begin
 if (select count(*) from support_reports) <> 0 then raise exception 'password rotation read'; end if;
 begin
 insert into support_reports(id,escola_id,reporter_id,operation) values (gen_random_uuid(),'00000000-0000-4000-8000-000000000001',auth.uid(),'manual');
 raise exception 'rotation insert allowed';
 exception when insufficient_privilege then null; end;
end $$;
reset role;
