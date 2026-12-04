-- Only in a disposable database after foundation + concurrency fixtures.
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000011',false);
select set_config('test.rotation','allowed',false);
select support_thread_action('00000000-0000-4000-8000-000000000001',auth.uid(),'00000000-0000-4000-8000-000000000021','00000000-0000-4000-8000-000000000031',auth.uid(),'school','reply','Ainda não consigo',0);
select support_thread_action('00000000-0000-4000-8000-000000000001',auth.uid(),'00000000-0000-4000-8000-000000000021','00000000-0000-4000-8000-000000000031',auth.uid(),'school','reply','Ainda não consigo',0);
do $$ begin
 if (select count(*) from support_messages)<>1 then raise exception 'duplicate reply';end if;
 begin
 perform support_thread_action('00000000-0000-4000-8000-000000000001',auth.uid(),'00000000-0000-4000-8000-000000000021',gen_random_uuid(),auth.uid(),'operator','resolve','',1);
 raise exception 'forged operator';
 exception when insufficient_privilege then null;end;
 begin
 perform support_thread_action('00000000-0000-4000-8000-000000000001',auth.uid(),'00000000-0000-4000-8000-000000000021',gen_random_uuid(),auth.uid(),'school','reply','Anexo',1,'00000000-0000-4000-8000-000000000001/00000000-0000-4000-8000-000000000011/00000000-0000-4000-8000-000000000021/fake','fake.pdf');
 raise exception 'forged attachment';
 exception when insufficient_privilege then null;end;
 begin insert into storage.objects values(gen_random_uuid(),'support-private');raise exception 'storage bypass';exception when insufficient_privilege then null;end;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000012',false);
do $$ begin
 if (select count(*) from support_messages)<>0 then raise exception 'cross user message';end if;
 begin
 perform support_thread_action('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000011','00000000-0000-4000-8000-000000000021',gen_random_uuid(),auth.uid(),'school','reply','Tentativa',1);
 raise exception 'cross user reply';
 exception when insufficient_privilege then null;end;
end $$;
reset role;
set role service_role;
select support_thread_action('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000011','00000000-0000-4000-8000-000000000021',gen_random_uuid(),'00000000-0000-4000-8000-000000000099','operator','start','',1);
select support_thread_action('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000011','00000000-0000-4000-8000-000000000021',gen_random_uuid(),'00000000-0000-4000-8000-000000000099','operator','reply','Estamos a tratar',2);
select support_thread_action('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000011','00000000-0000-4000-8000-000000000021',gen_random_uuid(),'00000000-0000-4000-8000-000000000099','operator','resolve','',3);
do $$ begin if not exists(select 1 from support_reports where id='00000000-0000-4000-8000-000000000021' and school_unread and status='resolved' and revision=4) then raise exception 'notification missing';end if;end $$;
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000011',false);
select support_thread_action('00000000-0000-4000-8000-000000000001',auth.uid(),'00000000-0000-4000-8000-000000000021',gen_random_uuid(),auth.uid(),'school','read','',3);
do $$ begin if not exists(select 1 from support_reports where id='00000000-0000-4000-8000-000000000021' and school_unread) then raise exception 'stale ack cleared unread';end if;end $$;
select support_thread_action('00000000-0000-4000-8000-000000000001',auth.uid(),'00000000-0000-4000-8000-000000000021',gen_random_uuid(),auth.uid(),'school','read','',4);
do $$ begin if exists(select 1 from support_reports where id='00000000-0000-4000-8000-000000000021' and school_unread) then raise exception 'read ack failed';end if;end $$;
select support_thread_action('00000000-0000-4000-8000-000000000001',auth.uid(),'00000000-0000-4000-8000-000000000021','00000000-0000-4000-8000-000000000032',auth.uid(),'school','reopen','Continua a falhar',4);
select support_thread_action('00000000-0000-4000-8000-000000000001',auth.uid(),'00000000-0000-4000-8000-000000000021','00000000-0000-4000-8000-000000000032',auth.uid(),'school','reopen','Continua a falhar',4);
do $$ begin if not exists(select 1 from support_reports where id='00000000-0000-4000-8000-000000000021' and operator_unread and status='in_progress' and revision=5) then raise exception 'reopen failed';end if;end $$;
reset role;
set role service_role;
insert into support_pending_uploads(path,escola_id,reporter_id,report_id,actor_id,name) values('00000000-0000-4000-8000-000000000001/00000000-0000-4000-8000-000000000011/00000000-0000-4000-8000-000000000021/file','00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000011','00000000-0000-4000-8000-000000000021','00000000-0000-4000-8000-000000000011','prova.pdf');
reset role;
set role authenticated;
select support_thread_action('00000000-0000-4000-8000-000000000001',auth.uid(),'00000000-0000-4000-8000-000000000021',gen_random_uuid(),auth.uid(),'school','reply','Anexo',5,'00000000-0000-4000-8000-000000000001/00000000-0000-4000-8000-000000000011/00000000-0000-4000-8000-000000000021/file','prova.pdf');
do $$ begin
 if not exists(select 1 from support_messages where attachment_name='prova.pdf') then raise exception 'attachment missing';end if;
 begin
 perform support_thread_action('00000000-0000-4000-8000-000000000001',auth.uid(),'00000000-0000-4000-8000-000000000021',gen_random_uuid(),auth.uid(),'school','reply','Anexo',6,'00000000-0000-4000-8000-000000000001/00000000-0000-4000-8000-000000000011/00000000-0000-4000-8000-000000000021/file','prova.pdf');
 raise exception 'attachment token reused';exception when insufficient_privilege then null;end;
end $$;
reset role;
