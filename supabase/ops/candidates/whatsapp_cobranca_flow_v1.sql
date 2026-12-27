-- CANDIDATO NAO APLICADO. Homologar antes; aplicar uma vez com ordem expressa.
-- Flow de cobranca KLASSE (entidade/referencia, numero ...9106): mensalidade
-- SaaS da escola lida em runtime de saas_billing_charges (SSOT), referencia
-- gerada por fornecedor externo atras de gate, confirmacao SO por webhook
-- assinado do banco/gateway sobre pagamentos_saas/allocations existentes
-- (um so escritor financeiro; sem fonte paralela).
-- Depende dos candidatos #923 (telefone verificado/norm/rate), #924 (sessoes
-- Flow opacas) e do billing SaaS (charges/allocations/balance/allocate/
-- capture_confirmation/issue/refresh_renewal/queue_email em klasse_private).
-- Sem fornecedor configurado no servidor, nenhuma referencia e gerada.
begin;

-- Central e cobranca partilham Data API 4.0: despacho por kind da sessao.
alter table public.klasse_central_sessions
  add column if not exists kind text not null default 'central'
  check (kind in ('central','cobranca'));

create table if not exists public.klasse_cobranca_referencias (
  id uuid primary key default gen_random_uuid(),
  charge_id uuid not null references public.saas_billing_charges(id) on delete restrict,
  assinatura_id uuid not null references public.assinaturas(id) on delete restrict,
  escola_id uuid not null references public.escolas(id) on delete restrict,
  account_id uuid,
  phone_norm text not null,
  idempotency_key text not null unique,
  entidade text check (entidade is null or entidade ~ '^\d{4,6}$'),
  referencia text check (referencia is null or referencia ~ '^\d{6,15}$'),
  amount_kz integer not null check (amount_kz > 0),
  status text not null default 'a_gerar' check (status in
    ('a_gerar','aguarda_confirmacao','pago','expirada','falhou')),
  provider_ref text,
  expires_at timestamptz,
  payment_id uuid references public.pagamentos_saas(id) on delete restrict,
  webhook_event_id text,
  paid_on date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((status = 'a_gerar' and entidade is null and referencia is null)
      or (status <> 'a_gerar' and entidade is not null and referencia is not null)
      or status = 'falhou')
);
-- Uma referencia activa por charge: duas sessoes nao geram duas referencias
-- pagaveis para a mesma mensalidade.
create unique index if not exists uq_klasse_cobranca_one_active
  on public.klasse_cobranca_referencias (charge_id)
  where status in ('a_gerar','aguarda_confirmacao');
create unique index if not exists uq_klasse_cobranca_entidade_referencia
  on public.klasse_cobranca_referencias (entidade, referencia)
  where entidade is not null and referencia is not null;
create index if not exists idx_klasse_cobranca_ref_escola
  on public.klasse_cobranca_referencias (escola_id, created_at desc);
create index if not exists idx_klasse_cobranca_ref_status
  on public.klasse_cobranca_referencias (status, expires_at);

create table if not exists public.klasse_cobranca_audit (
  id bigint generated always as identity primary key,
  event text not null,
  phone_hash text,
  referencia text,
  detail text,
  created_at timestamptz not null default now()
);
create index if not exists idx_klasse_cobranca_audit_created
  on public.klasse_cobranca_audit (created_at);

alter table public.klasse_cobranca_referencias enable row level security;
alter table public.klasse_cobranca_audit enable row level security;
revoke all on public.klasse_cobranca_referencias, public.klasse_cobranca_audit
  from public, anon, authenticated;

-- Identidade de cobranca: telefone VERIFICADO e unico (partilhado recusado,
-- mesma regra do reset) + papel com acesso financeiro a UMA so escola.
-- Nao reutiliza a elegibilidade do reset, que exclui admin_financeiro/
-- admin_escola — exactamente quem paga a mensalidade.
create or replace function public.klasse_cobranca_identity_for_phone(p_phone_norm text)
returns table(account_id uuid, escola_id uuid, escola_nome text)
language plpgsql stable security definer set search_path = '' as $$
declare v_account uuid; v_auth_count int; v_escolas int;
begin
  select v.account_id into v_account
    from public.klasse_verified_phones v where v.phone_norm = p_phone_norm;
  if v_account is null then
    select count(*) into v_auth_count from auth.users u
     where u.phone_confirmed_at is not null
       and public.klasse_whatsapp_reset_norm(u.phone) = p_phone_norm;
    if v_auth_count = 1 then
      select u.id into v_account from auth.users u
       where u.phone_confirmed_at is not null
         and public.klasse_whatsapp_reset_norm(u.phone) = p_phone_norm;
    end if;
  end if;
  if v_account is null then return; end if;
  -- Ambiguo entre escolas = recusar (nunca adivinhar a escola).
  select count(distinct eu.escola_id) into v_escolas
    from public.escola_users eu
    join public.escolas e on e.id = eu.escola_id and e.tenant_type = 'k12'
   where eu.user_id = v_account
     and eu.papel in ('admin','admin_escola','staff_admin','diretor',
                      'admin_financeiro','financeiro');
  if v_escolas <> 1 then return; end if;
  return query
    select v_account, e.id, e.nome
      from public.profiles p
      join auth.users u on u.id = p.user_id
      join public.escola_users eu on eu.user_id = p.user_id
        and eu.papel in ('admin','admin_escola','staff_admin','diretor',
                         'admin_financeiro','financeiro')
      join public.escolas e on e.id = eu.escola_id and e.tenant_type = 'k12'
     where p.user_id = v_account
       and p.deleted_at is null
       and p.role::text not in ('super_admin','global_admin')
       and u.deleted_at is null
       and (u.banned_until is null or u.banned_until <= now())
       and u.email_confirmed_at is not null
       and public.klasse_whatsapp_reset_norm(p.telefone) = p_phone_norm
       and not exists (select 1 from public.profiles p2
                        where p2.user_id <> v_account and p2.deleted_at is null
                          and public.klasse_whatsapp_reset_norm(p2.telefone) = p_phone_norm)
       and not exists (select 1 from public.alunos a
                        where public.klasse_whatsapp_reset_norm(a.encarregado_telefone) = p_phone_norm
                           or public.klasse_whatsapp_reset_norm(a.telefone_responsavel) = p_phone_norm);
end $$;

create or replace function public.klasse_cobranca_identity_v1(p_phone text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_phone text := public.klasse_whatsapp_reset_norm(p_phone);
        v record;
begin
  if v_phone is null then
    return jsonb_build_object('account_id', null, 'escola_id', null,
      'escola_nome', null, 'rate_limited', false);
  end if;
  if public.klasse_whatsapp_reset_rate_hit(
       'cobranca:identity:' || encode(sha256(v_phone::bytea),'hex'), 10) then
    return jsonb_build_object('account_id', null, 'escola_id', null,
      'escola_nome', null, 'rate_limited', true);
  end if;
  select * into v from public.klasse_cobranca_identity_for_phone(v_phone);
  if v.account_id is null then
    return jsonb_build_object('account_id', null, 'escola_id', null,
      'escola_nome', null, 'rate_limited', false);
  end if;
  return jsonb_build_object('account_id', v.account_id, 'escola_id', v.escola_id,
    'escola_nome', v.escola_nome, 'rate_limited', false);
end $$;

create or replace function public.klasse_cobranca_session_issue_v1(
  p_phone text, p_token_hash text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_phone text := public.klasse_whatsapp_reset_norm(p_phone);
        v record;
begin
  if v_phone is null or p_token_hash is null or length(p_token_hash) <> 64 then
    return false;
  end if;
  if public.klasse_whatsapp_reset_rate_hit(
       'cobranca:entry:' || encode(sha256(v_phone::bytea),'hex'), 5) then
    insert into public.klasse_cobranca_audit(event, phone_hash)
    values ('entry_rate_limited', encode(sha256(v_phone::bytea),'hex'));
    return false;
  end if;
  select * into v from public.klasse_cobranca_identity_for_phone(v_phone);
  insert into public.klasse_central_sessions
    (token_hash, phone_norm, account_id, escola_id, kind, expires_at)
  values (p_token_hash, v_phone, v.account_id, v.escola_id, 'cobranca',
          now() + interval '30 minutes')
  on conflict (token_hash) do nothing;
  return found;
end $$;

-- Touch passa a devolver kind (despacho Central vs cobranca no endpoint).
create or replace function public.klasse_central_session_touch_v1(p_token_hash text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_phone text; v_account uuid; v_escola uuid; v_kind text;
begin
  update public.klasse_central_sessions
     set exchanges = exchanges + 1, updated_at = now()
   where token_hash = p_token_hash and state = 'open'
     and expires_at > now() and exchanges < 20
   returning phone_norm, account_id, escola_id, kind
     into v_phone, v_account, v_escola, v_kind;
  if v_phone is null then return 'null'::jsonb; end if;
  return jsonb_build_object('phone', v_phone, 'account_id', v_account,
    'escola_id', v_escola, 'kind', coalesce(v_kind, 'central'));
end $$;

-- Mensalidade em aberto mais antiga (SSOT saas_billing_charges + balance).
-- Contrato gerido unico e metodo transferencia, como o workspace billing.
create or replace function public.klasse_cobranca_charge_v1(p_phone text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_phone text := public.klasse_whatsapp_reset_norm(p_phone);
        v record; a public.assinaturas%rowtype; c record; v_n int;
        v_today date := (now() at time zone 'Africa/Luanda')::date;
begin
  if v_phone is null then return jsonb_build_object('found', false); end if;
  select * into v from public.klasse_cobranca_identity_for_phone(v_phone);
  if v.account_id is null then return jsonb_build_object('found', false); end if;
  select count(*) into v_n from public.assinaturas
   where escola_id = v.escola_id and status <> 'cancelada';
  if v_n <> 1 then return jsonb_build_object('found', false); end if;
  select * into a from public.assinaturas
   where escola_id = v.escola_id and status <> 'cancelada';
  if a.billing_first_due_on is null or a.metodo_pagamento <> 'transferencia' then
    return jsonb_build_object('found', false);
  end if;
  select ch.id, ch.due_on, ch.period_end, ch.amount_kz, b.confirmed, b.reserved
    into c
    from public.saas_billing_charges ch
    cross join lateral klasse_private.saas_billing_balance(ch.id) b
   where ch.assinatura_id = a.id and ch.escola_id = v.escola_id
     and b.confirmed < ch.amount_kz
   order by ch.sequence_no
   limit 1;
  if c.id is null then return jsonb_build_object('found', false); end if;
  return jsonb_build_object(
    'found', true, 'escola_nome', v.escola_nome,
    'due_on', c.due_on, 'period_end', c.period_end,
    'amount_kz', c.amount_kz,
    'estado', case when c.reserved > 0 then 'aguarda_confirmacao'
                   when c.due_on < v_today then 'vencida' else 'aberta' end);
end $$;

-- Reserva atomica da referencia. Revalida identidade+charge sob lock da
-- assinatura; devolve a referencia activa existente em replay/2a sessao.
create or replace function public.klasse_cobranca_reference_claim_v1(
  p_phone text, p_idempotency_key text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_phone text := public.klasse_whatsapp_reset_norm(p_phone);
        v record; a public.assinaturas%rowtype; c record; r record; v_n int;
begin
  if v_phone is null or p_idempotency_key is null
     or length(p_idempotency_key) <> 64 then
    return jsonb_build_object('outcome', 'generic');
  end if;
  select * into v from public.klasse_cobranca_identity_for_phone(v_phone);
  if v.account_id is null then return jsonb_build_object('outcome', 'generic'); end if;
  select count(*) into v_n from public.assinaturas
   where escola_id = v.escola_id and status <> 'cancelada';
  if v_n <> 1 then return jsonb_build_object('outcome', 'generic'); end if;
  select * into a from public.assinaturas
   where escola_id = v.escola_id and status <> 'cancelada' for update;
  if a.billing_first_due_on is null or a.metodo_pagamento <> 'transferencia' then
    return jsonb_build_object('outcome', 'generic');
  end if;
  select ch.id, ch.amount_kz, b.confirmed, b.reserved into c
    from public.saas_billing_charges ch
    cross join lateral klasse_private.saas_billing_balance(ch.id) b
   where ch.assinatura_id = a.id and ch.escola_id = v.escola_id
     and b.confirmed < ch.amount_kz
   order by ch.sequence_no
   limit 1;
  if c.id is null then return jsonb_build_object('outcome', 'no_charge'); end if;
  if c.reserved > 0 then return jsonb_build_object('outcome', 'pending'); end if;

  -- Expira referencias vencidas e reservas abandonadas antes de decidir.
  update public.klasse_cobranca_referencias
     set status = 'expirada', updated_at = now()
   where charge_id = c.id and status = 'aguarda_confirmacao'
     and expires_at <= now();
  update public.klasse_cobranca_referencias
     set status = 'falhou', updated_at = now()
   where charge_id = c.id and status = 'a_gerar'
     and created_at < now() - interval '10 minutes';

  select * into r from public.klasse_cobranca_referencias
   where charge_id = c.id and status in ('a_gerar','aguarda_confirmacao')
   for update;
  if r.id is not null then
    if r.status = 'aguarda_confirmacao' then
      return jsonb_build_object('outcome', 'existing', 'entidade', r.entidade,
        'referencia', r.referencia, 'amount_kz', r.amount_kz,
        'expires_at', r.expires_at);
    end if;
    return jsonb_build_object('outcome', 'generating');
  end if;

  insert into public.klasse_cobranca_referencias
    (charge_id, assinatura_id, escola_id, account_id, phone_norm,
     idempotency_key, amount_kz)
  values (c.id, a.id, v.escola_id, v.account_id, v_phone,
          p_idempotency_key, c.amount_kz)
  returning id into r.id;
  insert into public.klasse_cobranca_audit(event, phone_hash)
  values ('reference_claimed', encode(sha256(v_phone::bytea),'hex'));
  return jsonb_build_object('outcome', 'claimed', 'claim_id', r.id,
    'amount_kz', c.amount_kz);
exception when unique_violation then
  return jsonb_build_object('outcome', 'generating');
end $$;

create or replace function public.klasse_cobranca_reference_attach_v1(
  p_claim_id uuid, p_entidade text, p_referencia text,
  p_expires_at timestamptz, p_provider_ref text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if p_entidade !~ '^\d{4,6}$' or p_referencia !~ '^\d{6,15}$'
     or p_expires_at is null or p_expires_at <= now() then
    return false;
  end if;
  update public.klasse_cobranca_referencias
     set status = 'aguarda_confirmacao', entidade = p_entidade,
         referencia = p_referencia, expires_at = p_expires_at,
         provider_ref = nullif(btrim(coalesce(p_provider_ref,'')), ''),
         updated_at = now()
   where id = p_claim_id and status = 'a_gerar';
  return found;
exception when unique_violation then
  return false;
end $$;

create or replace function public.klasse_cobranca_reference_fail_v1(p_claim_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  update public.klasse_cobranca_referencias
     set status = 'falhou', updated_at = now()
   where id = p_claim_id and status = 'a_gerar';
  return found;
end $$;

-- Confirmacao SO por webhook assinado (handler valida HMAC antes de chamar).
-- Idempotente por referencia: replay devolve already_paid sem segundo
-- pagamento. Valor divergente/desconhecido/expirado = rejected, sem escrever
-- pagamento. Escreve nas tabelas canonicas com as funcoes privadas do
-- billing (allocate/capture/issue/refresh/queue_email), como o review.
create or replace function public.klasse_cobranca_webhook_confirm_v1(
  p_entidade text, p_referencia text, p_amount_kz integer,
  p_paid_on date, p_event_id text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare r public.klasse_cobranca_referencias%rowtype;
        a public.assinaturas%rowtype; c public.saas_billing_charges%rowtype;
        b record; v_payment uuid; v_commission jsonb;
        v_today date := (now() at time zone 'Africa/Luanda')::date;
begin
  if p_entidade !~ '^\d{4,6}$' or p_referencia !~ '^\d{6,15}$'
     or p_amount_kz is null or p_amount_kz <= 0 or p_paid_on is null
     or p_paid_on > v_today or p_event_id is null
     or length(btrim(p_event_id)) not between 1 and 160 then
    return jsonb_build_object('outcome', 'rejected', 'reason', 'invalid');
  end if;
  select * into r from public.klasse_cobranca_referencias
   where entidade = p_entidade and referencia = p_referencia for update;
  if r.id is null then
    insert into public.klasse_cobranca_audit(event, referencia, detail)
    values ('webhook_unknown_reference', p_entidade || '/' || p_referencia, p_event_id);
    return jsonb_build_object('outcome', 'rejected', 'reason', 'unknown_reference');
  end if;
  if r.status = 'pago' then
    if r.amount_kz = p_amount_kz then
      return jsonb_build_object('outcome', 'already_paid');
    end if;
    return jsonb_build_object('outcome', 'rejected', 'reason', 'amount_mismatch');
  end if;
  if r.status not in ('aguarda_confirmacao','expirada')
     or r.amount_kz <> p_amount_kz
     or p_paid_on > (r.expires_at at time zone 'Africa/Luanda')::date then
    insert into public.klasse_cobranca_audit(event, referencia, detail)
    values ('webhook_rejected', p_entidade || '/' || p_referencia,
            r.status || ':' || p_event_id);
    return jsonb_build_object('outcome', 'rejected',
      'reason', case when r.amount_kz <> p_amount_kz then 'amount_mismatch'
                     else 'not_payable' end);
  end if;

  select * into a from public.assinaturas where id = r.assinatura_id for update;
  select * into c from public.saas_billing_charges where id = r.charge_id;
  select * into b from klasse_private.saas_billing_balance(c.id);
  if a.escola_id <> r.escola_id or c.escola_id <> r.escola_id
     or b.confirmed <> 0 or b.reserved <> 0 then
    -- Pago por outra via entretanto: nao duplicar; reconciliacao manual.
    insert into public.klasse_cobranca_audit(event, referencia, detail)
    values ('webhook_already_settled', p_entidade || '/' || p_referencia, p_event_id);
    return jsonb_build_object('outcome', 'rejected', 'reason', 'already_settled');
  end if;

  insert into public.pagamentos_saas
    (assinatura_id, escola_id, valor_kz, metodo, status, referencia_ext,
     confirmado_por, confirmado_em, periodo_inicio, periodo_fim, billing_paid_on)
  values (a.id, r.escola_id, r.amount_kz, 'transferencia', 'confirmado',
          p_entidade || '/' || p_referencia, null, now(),
          c.due_on, c.period_end, p_paid_on)
  returning id into v_payment;
  perform klasse_private.saas_billing_allocate(v_payment,
    jsonb_build_array(jsonb_build_object(
      'charge_id', c.id, 'amount_kz', r.amount_kz)));
  perform klasse_private.saas_billing_capture_confirmation(v_payment);
  -- Comissao de parceiro como no review; actor null = webhook. Homologar a
  -- semantica com Core/David antes de activar (fail-closed se nao aceitar).
  v_commission := public.generate_partner_commission_for_saas_payment(v_payment, null);
  if coalesce((v_commission->>'ok')::boolean, false) is not true then
    raise exception 'SAAS_BILLING_COMMISSION_FAILED';
  end if;
  if a.status = 'pendente' and c.sequence_no = 0 then
    update public.assinaturas set status = 'activa' where id = a.id;
  end if;
  perform klasse_private.saas_billing_issue(a.id);
  perform klasse_private.saas_billing_refresh_renewal(a.id);
  perform klasse_private.saas_billing_queue_email(r.escola_id, 'confirmed', v_payment, null);

  update public.klasse_cobranca_referencias
     set status = 'pago', payment_id = v_payment, paid_on = p_paid_on,
         webhook_event_id = p_event_id, updated_at = now()
   where id = r.id;
  insert into public.klasse_cobranca_audit(event, referencia, detail)
  values ('webhook_paid', p_entidade || '/' || p_referencia, p_event_id);
  return jsonb_build_object('outcome', 'paid');
end $$;

create or replace function public.klasse_cobranca_retention_v1()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare a int; b int;
begin
  delete from public.klasse_cobranca_referencias
   where status in ('falhou','expirada') and created_at < now() - interval '1 year';
  get diagnostics a = row_count;
  delete from public.klasse_cobranca_audit
   where created_at < now() - interval '2 years';
  get diagnostics b = row_count;
  return jsonb_build_object('referencias', a, 'audit', b);
end $$;

revoke all on function
  public.klasse_cobranca_identity_for_phone(text),
  public.klasse_cobranca_identity_v1(text),
  public.klasse_cobranca_session_issue_v1(text,text),
  public.klasse_cobranca_charge_v1(text),
  public.klasse_cobranca_reference_claim_v1(text,text),
  public.klasse_cobranca_reference_attach_v1(uuid,text,text,timestamptz,text),
  public.klasse_cobranca_reference_fail_v1(uuid),
  public.klasse_cobranca_webhook_confirm_v1(text,text,integer,date,text),
  public.klasse_cobranca_retention_v1()
  from public, anon, authenticated;
grant execute on function
  public.klasse_cobranca_identity_v1(text),
  public.klasse_cobranca_session_issue_v1(text,text),
  public.klasse_cobranca_charge_v1(text),
  public.klasse_cobranca_reference_claim_v1(text,text),
  public.klasse_cobranca_reference_attach_v1(uuid,text,text,timestamptz,text),
  public.klasse_cobranca_reference_fail_v1(uuid),
  public.klasse_cobranca_webhook_confirm_v1(text,text,integer,date,text),
  public.klasse_cobranca_retention_v1()
  to service_role;

commit;
