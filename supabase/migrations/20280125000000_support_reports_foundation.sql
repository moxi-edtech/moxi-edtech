begin;
create table public.support_reports (
  id uuid not null,
  escola_id uuid not null references public.escolas(id),
  reporter_id uuid not null,
  operation text not null check (operation in ('manual','page.load','secretaria.documents.list','balcao.payment','balcao.reconciliation','enrollment.finalize','teacher.assignment','grades.save','documents.issue','grades.historical','grades.finalize')),
  correlation_id uuid,
  http_status integer check (http_status between 400 and 599),
  note text check (char_length(note) <= 1000),
  category text check (category in ('alunos','matriculas','financeiro','academico','documentos','acesso','tecnico','outro')),
  subject text check (char_length(btrim(subject)) between 3 and 120),
  constraint support_report_origin_fields check (
    (operation='manual' and category is not null and subject is not null and note is not null
     and char_length(btrim(note))>=3 and correlation_id is null and http_status is null)
    or (operation<>'manual' and category is null and subject is null)
  ),
  created_at timestamptz not null default now(),
  status text not null default 'new' check (status in ('new','in_progress','resolved')),
  revision integer not null default 0 check (revision >= 0),
  updated_at timestamptz,
  updated_by uuid,
  primary key (escola_id, reporter_id, id)
);
create index support_reports_created_idx on public.support_reports (created_at desc);
create index support_reports_reporter_created_idx on public.support_reports (escola_id, reporter_id, created_at desc);
alter table public.support_reports enable row level security;
revoke all on public.support_reports from public, anon, authenticated, service_role;
grant select on public.support_reports to authenticated;
grant insert (id, escola_id, reporter_id, operation, correlation_id, http_status, note, category, subject) on public.support_reports to authenticated;
grant select on public.support_reports to service_role;
create policy support_reports_select_own on public.support_reports for select to authenticated using (
  reporter_id = (select auth.uid()) and exists (
    select 1 from public.escola_users m where m.escola_id = support_reports.escola_id and m.user_id = (select auth.uid())
    and m.papel in ('admin','admin_escola','staff_admin','diretor','secretaria','secretaria_financeiro','admin_financeiro','financeiro','admin_secretaria','admin_secretario','professor')
  )
);
create policy support_reports_insert_own on public.support_reports for insert to authenticated with check (
  reporter_id = (select auth.uid()) and exists (
    select 1 from public.escola_users m where m.escola_id = support_reports.escola_id and m.user_id = (select auth.uid())
    and m.papel in ('admin','admin_escola','staff_admin','diretor','secretaria','secretaria_financeiro','admin_financeiro','financeiro','admin_secretaria','admin_secretario','professor')
  )
);
create policy klasse_password_rotation_guard on public.support_reports as restrictive for all to authenticated
  using ((select public.klasse_password_rotation_allows_access()))
  with check ((select public.klasse_password_rotation_allows_access()));
-- Rate limit enforced even when PostgREST is called directly.
create function public.support_report_rate_guard() returns trigger
language plpgsql security invoker set search_path = pg_catalog, public as $$
begin
  if new.reporter_id is distinct from auth.uid() or not public.klasse_password_rotation_allows_access() or not exists (
    select 1 from public.escola_users m where m.escola_id=new.escola_id and m.user_id=auth.uid()
    and m.papel in ('admin','admin_escola','staff_admin','diretor','secretaria','secretaria_financeiro','admin_financeiro','financeiro','admin_secretaria','admin_secretario','professor')
  ) then raise exception 'SUPPORT_FORBIDDEN' using errcode='42501'; end if;
  -- One lock per user and school; separate from business operations.
  perform pg_advisory_xact_lock(hashtextextended('support:' || new.escola_id::text || ':' || new.reporter_id::text, 0));
  if exists (select 1 from public.support_reports r where r.escola_id=new.escola_id and r.reporter_id=new.reporter_id and r.id=new.id) then
    return new;
  end if;
  if (select count(*) from public.support_reports r where r.escola_id=new.escola_id and r.reporter_id=new.reporter_id and r.created_at >= clock_timestamp()-interval '10 minutes') >= 5 then
    raise exception 'SUPPORT_RATE_LIMIT';
  end if;
  return new;
end $$;
revoke all on function public.support_report_rate_guard() from public, anon, authenticated;
create trigger support_report_rate_guard before insert on public.support_reports for each row execute function public.support_report_rate_guard();
create index support_reports_status_created_idx on public.support_reports(status,created_at desc);
create table public.support_incidents (
  escola_id uuid not null references public.escolas(id),
  actor_id uuid not null,
  correlation_id uuid not null,
  operation text not null check (operation in ('secretaria.documents.list','balcao.payment','balcao.reconciliation','enrollment.finalize','teacher.assignment','grades.save','documents.issue','grades.historical','grades.finalize')),
  http_status integer not null check (http_status between 400 and 599),
  duration_ms integer not null check(duration_ms>=0),
  created_at timestamptz not null default now(),
  primary key (escola_id,actor_id,correlation_id)
);
create index support_incidents_correlation_idx on public.support_incidents(correlation_id);
alter table public.support_incidents enable row level security;
revoke all on public.support_incidents from public,anon,authenticated,service_role;
grant select,insert on public.support_incidents to service_role;

-- Shared conversation; the parent row serializes replies, status changes and read acknowledgements.
alter table public.support_reports add column school_unread boolean not null default false,
  add column operator_unread boolean not null default true;
create index support_reports_school_unread_idx on public.support_reports(escola_id,reporter_id) where school_unread;
create table public.support_messages (
  escola_id uuid not null,
  reporter_id uuid not null,
  report_id uuid not null,
  id uuid not null,
  actor_id uuid not null,
  side text not null check(side in ('school','operator')),
  kind text not null check(kind in ('reply','reopened','status')),
  body text not null check(char_length(btrim(body)) between 1 and 2000),
  attachment_path text,
  attachment_name text,
  created_at timestamptz not null default now(),
  primary key(escola_id,reporter_id,report_id,id),
  foreign key(escola_id,reporter_id,report_id) references public.support_reports(escola_id,reporter_id,id),
  check((attachment_path is null and attachment_name is null) or (attachment_path is not null and attachment_name is not null and char_length(attachment_name)<=120))
);
create index support_messages_thread_idx on public.support_messages(escola_id,reporter_id,report_id,created_at desc,id desc);
alter table public.support_messages enable row level security;
revoke all on public.support_messages from public,anon,authenticated,service_role;
grant select on public.support_messages to authenticated,service_role;
create policy support_messages_own on public.support_messages for select to authenticated using(
  exists(select 1 from public.support_reports r where r.escola_id=support_messages.escola_id and r.reporter_id=support_messages.reporter_id and r.id=support_messages.report_id)
);
create policy klasse_password_rotation_guard on public.support_messages as restrictive for all to authenticated using((select public.klasse_password_rotation_allows_access())) with check((select public.klasse_password_rotation_allows_access()));
create table public.support_pending_uploads(
  path text primary key, escola_id uuid not null, reporter_id uuid not null, report_id uuid not null, actor_id uuid not null,
  name text not null check(char_length(name) between 1 and 120), created_at timestamptz not null default now(),
  foreign key(escola_id,reporter_id,report_id) references public.support_reports(escola_id,reporter_id,id)
);
alter table public.support_pending_uploads enable row level security;
revoke all on public.support_pending_uploads from public,anon,authenticated,service_role;
grant select,insert,delete on public.support_pending_uploads to service_role;
create schema if not exists support_private;
revoke all on schema support_private from public,anon,authenticated;
grant usage on schema support_private to authenticated,service_role;
-- Authenticated caller identity is obtained from auth.uid(), never from browser payload.
create function support_private.mutate_thread(p_school uuid,p_reporter uuid,p_report uuid,p_id uuid,p_actor uuid,p_side text,p_action text,p_body text,p_revision integer,p_attachment_path text,p_attachment_name text)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare r public.support_reports%rowtype; next_status text; message_kind text; message_body text; is_operator boolean;
begin
  is_operator := current_setting('role',true)='service_role';
  if is_operator then
    if p_side is distinct from 'operator' or p_actor is null then raise exception 'SUPPORT_FORBIDDEN' using errcode='42501'; end if;
  else
    if p_side is distinct from 'school' or p_actor is distinct from auth.uid() or p_reporter is distinct from auth.uid() or not coalesce(public.klasse_password_rotation_allows_access(),false)
    or not exists(select 1 from public.escola_users m where m.escola_id=p_school and m.user_id=auth.uid() and m.papel in ('admin','admin_escola','staff_admin','diretor','secretaria','secretaria_financeiro','admin_financeiro','financeiro','admin_secretaria','admin_secretario','professor'))
    then raise exception 'SUPPORT_FORBIDDEN' using errcode='42501'; end if;

  end if;
  select * into r from public.support_reports where escola_id=p_school and reporter_id=p_reporter and id=p_report for update;
  if not found then raise exception 'SUPPORT_NOT_FOUND' using errcode='42501'; end if;
  if p_action='read' then
    if r.revision=p_revision then
      if is_operator then update public.support_reports set operator_unread=false where escola_id=p_school and reporter_id=p_reporter and id=p_report;
      else update public.support_reports set school_unread=false where escola_id=p_school and reporter_id=p_reporter and id=p_report; end if;
    end if;
    return jsonb_build_object('ok',true);
  end if;
  if p_id is null then raise exception 'SUPPORT_INVALID'; end if;
  if exists(select 1 from public.support_messages m where m.escola_id=p_school and m.reporter_id=p_reporter and m.report_id=p_report and m.id=p_id and m.actor_id=p_actor and m.side=p_side) then return jsonb_build_object('ok',true,'duplicate',true); end if;
  if r.revision is distinct from p_revision then raise exception 'SUPPORT_CONFLICT'; end if;
  if not is_operator then
    if (select count(*) from public.support_messages m where m.escola_id=p_school and m.reporter_id=p_reporter and m.report_id=p_report and m.side='school' and m.created_at>=clock_timestamp()-interval '10 minutes')>=20 then raise exception 'SUPPORT_RATE_LIMIT'; end if;
  end if;
  next_status:=r.status;
  if p_action='reply' and r.status<>'resolved' then message_kind:='reply';message_body:=btrim(p_body);
  elsif p_action='reopen' and r.status='resolved' and not is_operator then next_status:='in_progress';message_kind:='reopened';message_body:=btrim(p_body);
  elsif is_operator and p_action='resolve' and r.status='in_progress' then next_status:='resolved';message_kind:='status';message_body:='Pedido resolvido';
  elsif is_operator and p_action='start' and r.status in ('new','resolved') then next_status:='in_progress';message_kind:='status';message_body:='Pedido em resolução';
  else raise exception 'SUPPORT_CONFLICT';end if;
  if message_body is null or char_length(message_body) not between 1 and 2000 then raise exception 'SUPPORT_INVALID';end if;
  if p_attachment_path is not null or p_attachment_name is not null then
    if p_action<>'reply' or p_attachment_path is null or p_attachment_name is null or p_attachment_path not like p_school::text||'/'||p_reporter::text||'/'||p_report::text||'/%' then raise exception 'SUPPORT_INVALID'; end if;
    delete from public.support_pending_uploads u where u.path=p_attachment_path and u.escola_id=p_school and u.reporter_id=p_reporter and u.report_id=p_report and u.actor_id=p_actor and u.name=p_attachment_name and u.created_at>clock_timestamp()-interval '15 minutes';
    if not found then raise exception 'SUPPORT_FORBIDDEN' using errcode='42501';end if;
  end if;
  insert into public.support_messages(escola_id,reporter_id,report_id,id,actor_id,side,kind,body,attachment_path,attachment_name)
    values(p_school,p_reporter,p_report,p_id,p_actor,p_side,message_kind,message_body,p_attachment_path,p_attachment_name);
  update public.support_reports set status=next_status,revision=revision+1,updated_at=clock_timestamp(),updated_by=p_actor,
    school_unread=case when is_operator then true else school_unread end,
    operator_unread=case when is_operator then operator_unread else true end
  where escola_id=p_school and reporter_id=p_reporter and id=p_report;
  return jsonb_build_object('ok',true,'duplicate',false);
end $$;
revoke all on function support_private.mutate_thread(uuid,uuid,uuid,uuid,uuid,text,text,text,integer,text,text) from public,anon,authenticated;
grant execute on function support_private.mutate_thread(uuid,uuid,uuid,uuid,uuid,text,text,text,integer,text,text) to authenticated,service_role;
create function public.support_thread_action(p_school uuid,p_reporter uuid,p_report uuid,p_id uuid,p_actor uuid,p_side text,p_action text,p_body text,p_revision integer,p_attachment_path text default null,p_attachment_name text default null)
returns jsonb language sql security invoker set search_path=pg_catalog as $$
  select support_private.mutate_thread(p_school,p_reporter,p_report,p_id,p_actor,p_side,p_action,p_body,p_revision,p_attachment_path,p_attachment_name)
$$;
revoke all on function public.support_thread_action(uuid,uuid,uuid,uuid,uuid,text,text,text,integer,text,text) from public,anon,authenticated;
grant execute on function public.support_thread_action(uuid,uuid,uuid,uuid,uuid,text,text,text,integer,text,text) to authenticated,service_role;
-- Service-only Storage; a restrictive policy also blocks unrelated broad object policies.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('support-private','support-private',false,3145728,array['application/pdf','image/png','image/jpeg']);
create policy support_private_objects_guard on storage.objects as restrictive for all to anon,authenticated
using(bucket_id<>'support-private') with check(bucket_id<>'support-private');

notify pgrst, 'reload schema';
commit;
