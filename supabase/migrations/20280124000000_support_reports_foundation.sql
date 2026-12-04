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
revoke all on public.support_reports from public, anon, authenticated;
grant select on public.support_reports to authenticated;
grant insert (id, escola_id, reporter_id, operation, correlation_id, http_status, note, category, subject) on public.support_reports to authenticated;
grant select on public.support_reports to service_role;
grant update (status,revision,updated_at,updated_by) on public.support_reports to service_role;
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
revoke all on public.support_incidents from public,anon,authenticated;
grant select,insert on public.support_incidents to service_role;
notify pgrst, 'reload schema';
commit;
