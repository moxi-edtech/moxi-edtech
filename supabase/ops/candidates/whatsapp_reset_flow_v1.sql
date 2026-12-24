-- CANDIDATO v2 NAO APLICADO (substitui v1, nunca aplicado). Homologar antes;
-- aplicar uma vez com ordem expressa. Review David E01-E06, 2026-12-24.
-- Reset WhatsApp: telefone VERIFICADO, elegibilidade revalidada, um token
-- activo por conta, rate limits atomicos, dedupe Meta, flow_token opaco,
-- maquina de estados sem meio-reset, audit sem credenciais/PII.
-- NOTA indices: criar fora de janela de escrita ou variante CONCURRENTLY
-- (nao corre dentro de transaccao) — ver docs/qa/WHATSAPP_RESET_FLOW.md.
begin;

-- E01: telefone verificado. Sem linha aqui (ou auth phone confirmado),
-- nao ha reset por WhatsApp. Enrolamento (codigo com sessao iniciada)
-- e dependencia exacta documentada; esta tabela e a fonte canonica.
create table if not exists public.klasse_verified_phones (
  account_id uuid primary key,
  phone_norm text not null unique,
  verified_at timestamptz not null default now(),
  method text not null check (method in ('whatsapp_code','auth_phone','admin_confirmed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- E02/E03: sessao Flow opaca. flow_token = segredo aleatorio; BD so hash.
-- Sem telefone/conta no token. Uso unico atomico (used_at).
create table if not exists public.klasse_whatsapp_flow_sessions (
  token_hash text primary key,
  account_id uuid not null,
  phone_norm text not null,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

-- E04: estados issued -> claimed -> completed | failed.
create table if not exists public.klasse_whatsapp_reset_tokens (
  token_hash text primary key,
  account_id uuid not null,
  phone_norm text not null,
  state text not null default 'issued'
    check (state in ('issued','claimed','completed','failed','superseded','expired')),
  expires_at timestamptz not null,
  claim_expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists uq_klasse_wa_reset_one_active
  on public.klasse_whatsapp_reset_tokens (account_id)
  where state in ('issued','claimed');

create table if not exists public.klasse_whatsapp_reset_audit (
  id bigint generated always as identity primary key,
  event text not null,
  phone_hash text,
  account_id uuid,
  ip_hash text,
  detail text,
  created_at timestamptz not null default now()
);
create index if not exists idx_klasse_wa_reset_audit_created
  on public.klasse_whatsapp_reset_audit (created_at);

create table if not exists public.klasse_whatsapp_rate_counters (
  bucket text not null,
  window_start timestamptz not null,
  hits int not null default 0,
  primary key (bucket, window_start)
);

create table if not exists public.klasse_whatsapp_inbound_dedupe (
  message_id text primary key,
  seen_at timestamptz not null default now()
);

alter table public.klasse_verified_phones enable row level security;
alter table public.klasse_whatsapp_flow_sessions enable row level security;
alter table public.klasse_whatsapp_reset_tokens enable row level security;
alter table public.klasse_whatsapp_reset_audit enable row level security;
alter table public.klasse_whatsapp_rate_counters enable row level security;
alter table public.klasse_whatsapp_inbound_dedupe enable row level security;
revoke all on public.klasse_verified_phones, public.klasse_whatsapp_flow_sessions,
  public.klasse_whatsapp_reset_tokens, public.klasse_whatsapp_reset_audit,
  public.klasse_whatsapp_rate_counters, public.klasse_whatsapp_inbound_dedupe
  from public, anon, authenticated;

create or replace function public.klasse_whatsapp_reset_norm(p text)
returns text language sql immutable set search_path = '' as $$
  select case
    when d ~ '^2449[0-9]{8}$' then d
    when d ~ '^9[0-9]{8}$' then '244' || d
    else null end
  from (select regexp_replace(coalesce(p,''), '\D', '', 'g') as d) s
$$;

-- E05: indices telefonicos (nao existiam no repo).
create index if not exists idx_profiles_telefone_norm
  on public.profiles (public.klasse_whatsapp_reset_norm(telefone));
create index if not exists idx_alunos_encarregado_telefone_norm
  on public.alunos (public.klasse_whatsapp_reset_norm(encarregado_telefone));
create index if not exists idx_alunos_telefone_responsavel_norm
  on public.alunos (public.klasse_whatsapp_reset_norm(telefone_responsavel));

create or replace function public.klasse_whatsapp_reset_rate_hit(p_bucket text, p_limit int)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_hits int;
begin
  insert into public.klasse_whatsapp_rate_counters(bucket, window_start, hits)
  values (p_bucket, date_trunc('hour', now()), 1)
  on conflict (bucket, window_start)
  do update set hits = public.klasse_whatsapp_rate_counters.hits + 1
  returning hits into v_hits;
  return v_hits > p_limit;
end $$;

-- E01: elegibilidade completa. Privilegiados excluidos nesta fase.
create or replace function public.klasse_whatsapp_reset_eligible(p_account uuid, p_phone_norm text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.profiles p
    join auth.users u on u.id = p.user_id
    where p.user_id = p_account
      and p.deleted_at is null
      and p.role::text not in ('super_admin','global_admin','admin','admin_escola',
                               'admin_financeiro','staff_admin')
      and (p.escola_id is not null or p.current_escola_id is not null)
      and u.deleted_at is null
      and (u.banned_until is null or u.banned_until <= now())
      and u.email_confirmed_at is not null
      and (
        exists (select 1 from public.klasse_verified_phones v
                where v.account_id = p_account and v.phone_norm = p_phone_norm)
        or (u.phone_confirmed_at is not null
            and public.klasse_whatsapp_reset_norm(u.phone) = p_phone_norm)
      )
      and public.klasse_whatsapp_reset_norm(p.telefone) = p_phone_norm
      and not exists (select 1 from public.profiles p2
                      where p2.user_id <> p_account and p2.deleted_at is null
                        and public.klasse_whatsapp_reset_norm(p2.telefone) = p_phone_norm)
      and not exists (select 1 from public.alunos a
                      where public.klasse_whatsapp_reset_norm(a.encarregado_telefone) = p_phone_norm
                         or public.klasse_whatsapp_reset_norm(a.telefone_responsavel) = p_phone_norm)
  )
$$;

create or replace function public.klasse_whatsapp_reset_resolve_v1(p_phone text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_phone text := public.klasse_whatsapp_reset_norm(p_phone);
        v_account uuid; v_limited boolean; v_auth_count int;
begin
  if v_phone is null then
    return jsonb_build_object('account_id', null, 'rate_limited', false);
  end if;
  v_limited := public.klasse_whatsapp_reset_rate_hit(
    'resolve:' || encode(sha256(v_phone::bytea),'hex'), 5);
  insert into public.klasse_whatsapp_reset_audit(event, phone_hash)
  values ('resolve', encode(sha256(v_phone::bytea),'hex'));
  if v_limited then
    return jsonb_build_object('account_id', null, 'rate_limited', true);
  end if;
  select v.account_id into v_account
    from public.klasse_verified_phones v where v.phone_norm = v_phone;
  if v_account is null then
    select count(*) into v_auth_count from auth.users u
     where u.phone_confirmed_at is not null
       and public.klasse_whatsapp_reset_norm(u.phone) = v_phone;
    if v_auth_count = 1 then
      select u.id into v_account from auth.users u
       where u.phone_confirmed_at is not null
         and public.klasse_whatsapp_reset_norm(u.phone) = v_phone;
    end if;
  end if;
  if v_account is null
     or not public.klasse_whatsapp_reset_eligible(v_account, v_phone) then
    return jsonb_build_object('account_id', null, 'rate_limited', false);
  end if;
  return jsonb_build_object('account_id', v_account, 'rate_limited', false);
end $$;

create or replace function public.klasse_whatsapp_claim_message_v1(p_message_id text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_rows int;
begin
  if p_message_id is null or length(p_message_id) < 4 or length(p_message_id) > 200 then
    return false;
  end if;
  insert into public.klasse_whatsapp_inbound_dedupe(message_id) values (p_message_id)
  on conflict (message_id) do nothing;
  get diagnostics v_rows = row_count;
  return v_rows = 1;
end $$;

create or replace function public.klasse_whatsapp_flow_session_issue_v1(
  p_account uuid, p_phone text, p_token_hash text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_phone text := public.klasse_whatsapp_reset_norm(p_phone);
begin
  if v_phone is null or not public.klasse_whatsapp_reset_eligible(p_account, v_phone) then
    return false;
  end if;
  insert into public.klasse_whatsapp_flow_sessions(token_hash, account_id, phone_norm, expires_at)
  values (p_token_hash, p_account, v_phone, now() + interval '10 minutes');
  return true;
end $$;

create or replace function public.klasse_whatsapp_reset_issue_v1(
  p_flow_token_hash text, p_token_hash text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_account uuid; v_phone text; v_email text;
begin
  update public.klasse_whatsapp_flow_sessions
     set used_at = now()
   where token_hash = p_flow_token_hash and used_at is null and expires_at > now()
   returning account_id, phone_norm into v_account, v_phone;
  if v_account is null then
    return jsonb_build_object('issued', false, 'email', null, 'phone', null);
  end if;
  perform pg_advisory_xact_lock(hashtext('klasse_wa_reset:' || v_account::text));
  if public.klasse_whatsapp_reset_rate_hit('issue:' || v_account::text, 3) then
    insert into public.klasse_whatsapp_reset_audit(event, account_id)
    values ('issue_rate_limited', v_account);
    return jsonb_build_object('issued', false, 'email', null, 'phone', null);
  end if;
  if not public.klasse_whatsapp_reset_eligible(v_account, v_phone) then
    insert into public.klasse_whatsapp_reset_audit(event, account_id)
    values ('issue_ineligible', v_account);
    return jsonb_build_object('issued', false, 'email', null, 'phone', null);
  end if;
  update public.klasse_whatsapp_reset_tokens
     set state = 'failed', updated_at = now()
   where account_id = v_account and state = 'claimed' and claim_expires_at <= now();
  if exists (select 1 from public.klasse_whatsapp_reset_tokens
             where account_id = v_account and state = 'claimed') then
    return jsonb_build_object('issued', false, 'email', null, 'phone', null);
  end if;
  update public.klasse_whatsapp_reset_tokens
     set state = 'superseded', updated_at = now()
   where account_id = v_account and state = 'issued';
  insert into public.klasse_whatsapp_reset_tokens(token_hash, account_id, phone_norm, expires_at)
  values (p_token_hash, v_account, v_phone, now() + interval '10 minutes');
  insert into public.klasse_whatsapp_reset_audit(event, phone_hash, account_id)
  values ('issue', encode(sha256(v_phone::bytea),'hex'), v_account);
  select email into v_email from auth.users where id = v_account;
  return jsonb_build_object('issued', true, 'email', v_email, 'phone', v_phone);
end $$;

create or replace function public.klasse_whatsapp_reset_claim_v1(p_token_hash text, p_ip text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_account uuid; v_phone text; v_email text;
begin
  if public.klasse_whatsapp_reset_rate_hit(
       'consume_fail:' || encode(sha256(coalesce(p_ip,'unknown')::bytea),'hex'), 10) then
    return jsonb_build_object('account_id', null, 'email', null);
  end if;
  update public.klasse_whatsapp_reset_tokens
     set state = 'claimed', claim_expires_at = now() + interval '5 minutes',
         updated_at = now()
   where token_hash = p_token_hash and state = 'issued' and expires_at > now()
   returning account_id, phone_norm into v_account, v_phone;
  if v_account is null then
    insert into public.klasse_whatsapp_reset_audit(event, ip_hash)
    values ('consume_fail', encode(sha256(coalesce(p_ip,'unknown')::bytea),'hex'));
    return jsonb_build_object('account_id', null, 'email', null);
  end if;
  if not public.klasse_whatsapp_reset_eligible(v_account, v_phone) then
    update public.klasse_whatsapp_reset_tokens
       set state = 'failed', updated_at = now() where token_hash = p_token_hash;
    insert into public.klasse_whatsapp_reset_audit(event, account_id)
    values ('consume_ineligible', v_account);
    return jsonb_build_object('account_id', null, 'email', null);
  end if;
  insert into public.klasse_whatsapp_reset_audit(event, account_id, ip_hash)
  values ('claim', v_account, encode(sha256(coalesce(p_ip,'unknown')::bytea),'hex'));
  select email into v_email from auth.users where id = v_account;
  return jsonb_build_object('account_id', v_account, 'email', v_email);
end $$;

create or replace function public.klasse_whatsapp_reset_complete_v1(
  p_token_hash text, p_ok boolean, p_detail text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_account uuid;
begin
  update public.klasse_whatsapp_reset_tokens
     set state = case when p_ok then 'completed' else 'failed' end,
         updated_at = now()
   where token_hash = p_token_hash and state = 'claimed'
   returning account_id into v_account;
  if v_account is null then return false; end if;
  insert into public.klasse_whatsapp_reset_audit(event, account_id, detail)
  values (case when p_ok then 'completed' else 'password_change_failed' end,
          v_account, left(coalesce(p_detail,''), 120));
  return true;
end $$;

-- E05 retencao: tokens/sessoes/dedupe 7d, contadores 2d, audit 180d.
-- Sem cron novo: chamar de job existente ou manual (documentado).
create or replace function public.klasse_whatsapp_reset_retention_v1()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare a int; b int; c int; d int; e int;
begin
  delete from public.klasse_whatsapp_reset_tokens where created_at < now() - interval '7 days';
  get diagnostics a = row_count;
  delete from public.klasse_whatsapp_flow_sessions where created_at < now() - interval '7 days';
  get diagnostics b = row_count;
  delete from public.klasse_whatsapp_inbound_dedupe where seen_at < now() - interval '7 days';
  get diagnostics c = row_count;
  delete from public.klasse_whatsapp_rate_counters where window_start < now() - interval '2 days';
  get diagnostics d = row_count;
  delete from public.klasse_whatsapp_reset_audit where created_at < now() - interval '180 days';
  get diagnostics e = row_count;
  return jsonb_build_object('tokens',a,'flow_sessions',b,'dedupe',c,'counters',d,'audit',e);
end $$;

revoke all on function
  public.klasse_whatsapp_reset_rate_hit(text,int),
  public.klasse_whatsapp_reset_eligible(uuid,text),
  public.klasse_whatsapp_reset_resolve_v1(text),
  public.klasse_whatsapp_claim_message_v1(text),
  public.klasse_whatsapp_flow_session_issue_v1(uuid,text,text),
  public.klasse_whatsapp_reset_issue_v1(text,text),
  public.klasse_whatsapp_reset_claim_v1(text,text),
  public.klasse_whatsapp_reset_complete_v1(text,boolean,text),
  public.klasse_whatsapp_reset_retention_v1()
  from public, anon, authenticated;
grant execute on function
  public.klasse_whatsapp_reset_resolve_v1(text),
  public.klasse_whatsapp_claim_message_v1(text),
  public.klasse_whatsapp_flow_session_issue_v1(uuid,text,text),
  public.klasse_whatsapp_reset_issue_v1(text,text),
  public.klasse_whatsapp_reset_claim_v1(text,text),
  public.klasse_whatsapp_reset_complete_v1(text,boolean,text),
  public.klasse_whatsapp_reset_retention_v1()
  to service_role;

commit;
