\set ON_ERROR_STOP on
set role authenticated;
select set_config('test.school',public.fixture_id(1)::text,false),set_config('test.actor',public.fixture_id(11)::text,false),set_config('test.email','',false),set_config('test.session_live','true',false);
do $audit$ declare v jsonb; begin
 v:=public.aluno_boletim_acompanhamento(public.fixture_id(1),public.fixture_id(21),public.fixture_id(31),public.fixture_id(41));
 if jsonb_array_length(v)<>2 or not v @> '[{"nota":0}]'::jsonb or not v @> '[{"nota":17}]'::jsonb then raise exception 'paid live grades missing or blank converted to zero';end if;
 if exists(select 1 from public.notas) or exists(select 1 from public.vw_boletim_por_matricula where matricula_id=public.fixture_id(31)) then raise exception 'general publication boundary regressed';end if;
 if public.aluno_trimestres_publicados(public.fixture_id(1),public.fixture_id(31))<>'{}'::integer[] then raise exception 'publication fabricated';end if;
end $audit$;
-- Wrong student, class, tenant and year; all must fail before grade read.
do $audit$ declare x record; begin
 for x in select * from (values (1,22,32,41),(2,23,33,42),(1,21,31,42),(1,22,31,41),(1,21,34,41)) t(s,a,m,c) loop
  begin perform public.aluno_boletim_acompanhamento(public.fixture_id(x.s),public.fixture_id(x.a),public.fixture_id(x.m),public.fixture_id(x.c));
   raise exception 'foreign or unpaid enrollment accepted: %',row_to_json(x);
  exception when insufficient_privilege then if SQLERRM<>'BOLETIM_ACOMPANHAMENTO_FORBIDDEN' then raise;end if;end;
 end loop;
end $audit$;
select set_config('test.actor',public.fixture_id(14)::text,false),set_config('test.email','guardian@example.invalid',false);
do $audit$ begin
 if jsonb_array_length(public.aluno_boletim_acompanhamento(public.fixture_id(1),public.fixture_id(21),public.fixture_id(31),public.fixture_id(41)))<>2 then raise exception 'linked guardian lost paid access';end if;
end $audit$;
select set_config('test.actor',public.fixture_id(11)::text,false),set_config('test.email','',false),set_config('test.session_live','false',false);
do $audit$ begin
 begin perform public.aluno_boletim_acompanhamento(public.fixture_id(1),public.fixture_id(21),public.fixture_id(31),public.fixture_id(41));raise exception 'stale session accepted';exception when insufficient_privilege then if SQLERRM<>'BOLETIM_ACOMPANHAMENTO_FORBIDDEN' then raise;end if;end;
end $audit$;
reset role;
update public.pagamento_intents set status='pending' where id=public.fixture_id(161);
set role authenticated;
select set_config('test.session_live','true',false);
do $audit$ begin
 begin perform public.aluno_boletim_acompanhamento(public.fixture_id(1),public.fixture_id(21),public.fixture_id(31),public.fixture_id(41));raise exception 'revoked payment accepted';exception when insufficient_privilege then if SQLERRM<>'BOLETIM_ACOMPANHAMENTO_FORBIDDEN' then raise;end if;end;
end $audit$;
reset role;
do $audit$ begin
 if has_function_privilege('anon','public.aluno_boletim_acompanhamento(uuid,uuid,uuid,uuid)','EXECUTE') or has_function_privilege('service_role','public.aluno_boletim_acompanhamento(uuid,uuid,uuid,uuid)','EXECUTE') then raise exception 'unintended execute grant';end if;
end $audit$;
select 'PASS: paid live bulletin, isolation and unchanged publication' as result;
