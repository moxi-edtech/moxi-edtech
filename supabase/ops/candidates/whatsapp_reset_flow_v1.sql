-- CANDIDATO NAO APLICADO. Homologar antes; aplicar uma vez com ordem expressa.
-- Reset WhatsApp: unicidade estrita, hash-only, uso unico, rate limit, audit.
begin;

create table if not exists public.klasse_whatsapp_reset_tokens (
  token_hash text primary key,
  account_id uuid not null,
  phone text not null,
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);
create table if not exists public.klasse_whatsapp_reset_audit (
  id bigint generated always as identity primary key,
  event text not null,
  phone_hash text,
  account_id uuid,
  ip_hash text,
  created_at timestamptz not null default now()
);
alter table public.klasse_whatsapp_reset_tokens enable row level security;
alter table public.klasse_whatsapp_reset_audit enable row level security;
revoke all on public.klasse_whatsapp_reset_tokens, public.klasse_whatsapp_reset_audit from public, anon, authenticated;

create or replace function public.klasse_whatsapp_reset_norm(p text)
returns text language sql immutable set search_path = '' as $$
  select case
    when d ~ '^2449[0-9]{8}$' then d
    when d ~ '^9[0-9]{8}$' then '244' || d
    else null end
  from (select regexp_replace(coalesce(p,''), '\D', '', 'g') as d) s
$$;

create or replace function public.klasse_whatsapp_reset_resolve_v1(p_phone text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_phone text := public.klasse_whatsapp_reset_norm(p_phone); v_recent int;
begin
  if v_phone is null then
    return jsonb_build_object('account_ids','[]'::jsonb,'guardian_contact',false,'rate_limited',false);
  end if;
  insert into public.klasse_whatsapp_reset_audit(event, phone_hash)
  values ('resolve', encode(sha256(v_phone::bytea),'hex'));
  select count(*) into v_recent from public.klasse_whatsapp_reset_audit
   where event='resolve' and phone_hash=encode(sha256(v_phone::bytea),'hex')
     and created_at > now() - interval '1 hour';
  return jsonb_build_object(
    'account_ids', coalesce((select jsonb_agg(distinct user_id) from public.profiles
      where public.klasse_whatsapp_reset_norm(telefone) = v_phone and user_id is not null), '[]'::jsonb),
    -- Telefone tambem como contacto de encarregado = identidade partilhada.
    'guardian_contact', exists (select 1 from public.alunos
      where public.klasse_whatsapp_reset_norm(encarregado_telefone) = v_phone
         or public.klasse_whatsapp_reset_norm(telefone_responsavel) = v_phone),
    'rate_limited', v_recent > 5);
end $$;

create or replace function public.klasse_whatsapp_reset_issue_v1(p_account uuid, p_phone text, p_token_hash text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_recent int;
begin
  select count(*) into v_recent from public.klasse_whatsapp_reset_tokens
   where account_id = p_account and created_at > now() - interval '1 hour';
  if v_recent >= 3 then return jsonb_build_object('issued', false, 'email', null); end if;
  update public.klasse_whatsapp_reset_tokens set consumed_at = now()
   where account_id = p_account and consumed_at is null;
  insert into public.klasse_whatsapp_reset_tokens(token_hash, account_id, phone, expires_at)
  values (p_token_hash, p_account, p_phone, now() + interval '10 minutes');
  insert into public.klasse_whatsapp_reset_audit(event, phone_hash, account_id)
  values ('issue', encode(sha256(p_phone::bytea),'hex'), p_account);
  return jsonb_build_object('issued', true,
    'email', (select email from auth.users where id = p_account));
end $$;

create or replace function public.klasse_whatsapp_reset_consume_v1(p_token_hash text, p_ip text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_account uuid; v_attempts int;
begin
  select count(*) into v_attempts from public.klasse_whatsapp_reset_audit
   where event='consume_fail' and ip_hash=encode(sha256(coalesce(p_ip,'')::bytea),'hex')
     and created_at > now() - interval '1 hour';
  if v_attempts >= 10 then return jsonb_build_object('account_id', null, 'email', null); end if;
  update public.klasse_whatsapp_reset_tokens set consumed_at = now()
   where token_hash = p_token_hash and consumed_at is null and expires_at > now()
   returning account_id into v_account;
  if v_account is null then
    insert into public.klasse_whatsapp_reset_audit(event, ip_hash)
    values ('consume_fail', encode(sha256(coalesce(p_ip,'')::bytea),'hex'));
    return jsonb_build_object('account_id', null, 'email', null);
  end if;
  insert into public.klasse_whatsapp_reset_audit(event, account_id, ip_hash)
  values ('consume', v_account, encode(sha256(coalesce(p_ip,'')::bytea),'hex'));
  return jsonb_build_object('account_id', v_account,
    'email', (select email from auth.users where id = v_account));
end $$;

create or replace function public.klasse_whatsapp_reset_finish_v1(p_account uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  delete from auth.sessions where user_id = p_account;
  insert into public.klasse_whatsapp_reset_audit(event, account_id) values ('finish', p_account);
end $$;

revoke all on function public.klasse_whatsapp_reset_resolve_v1(text),
  public.klasse_whatsapp_reset_issue_v1(uuid,text,text),
  public.klasse_whatsapp_reset_consume_v1(text,text),
  public.klasse_whatsapp_reset_finish_v1(uuid) from public, anon, authenticated;
grant execute on function public.klasse_whatsapp_reset_resolve_v1(text),
  public.klasse_whatsapp_reset_issue_v1(uuid,text,text),
  public.klasse_whatsapp_reset_consume_v1(text,text),
  public.klasse_whatsapp_reset_finish_v1(uuid) to service_role;

commit;
