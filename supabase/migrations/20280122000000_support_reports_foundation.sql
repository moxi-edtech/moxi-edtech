begin;
create table public.support_reports (
  id uuid not null,
  escola_id uuid not null references public.escolas(id),
  reporter_id uuid not null,
  operation text not null check (operation in ('manual','page.load','secretaria.documents.list','balcao.payment','balcao.reconciliation')),
  correlation_id uuid,
  http_status integer check (http_status between 400 and 599),
  note text check (char_length(note) <= 1000),
  created_at timestamptz not null default now(),
  primary key (escola_id, reporter_id, id)
);
create index support_reports_created_idx on public.support_reports (created_at desc);
create index support_reports_reporter_created_idx on public.support_reports (escola_id, reporter_id, created_at desc);
alter table public.support_reports enable row level security;
revoke all on public.support_reports from public, anon, authenticated;
grant select on public.support_reports to authenticated;
grant insert (id, escola_id, reporter_id, operation, correlation_id, http_status, note) on public.support_reports to authenticated;
grant select on public.support_reports to service_role;
create policy support_reports_select_own on public.support_reports for select to authenticated using (
  reporter_id = (select auth.uid()) and exists (
    select 1 from public.escola_users m where m.escola_id = support_reports.escola_id and m.user_id = (select auth.uid())
    and m.papel in ('admin','admin_escola','staff_admin','diretor','secretaria','secretaria_financeiro','admin_financeiro','financeiro','admin_secretaria','admin_secretario')
  )
);
create policy support_reports_insert_own on public.support_reports for insert to authenticated with check (
  reporter_id = (select auth.uid()) and exists (
    select 1 from public.escola_users m where m.escola_id = support_reports.escola_id and m.user_id = (select auth.uid())
    and m.papel in ('admin','admin_escola','staff_admin','diretor','secretaria','secretaria_financeiro','admin_financeiro','financeiro','admin_secretaria','admin_secretario')
  )
);
create policy klasse_password_rotation_guard on public.support_reports as restrictive for all to authenticated
  using ((select public.klasse_password_rotation_allows_access()))
  with check ((select public.klasse_password_rotation_allows_access()));
notify pgrst, 'reload schema';
commit;
