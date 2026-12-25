-- CANDIDATO NAO APLICADO. Homologar antes; aplicar uma vez com ordem expressa.
-- Central de Atendimento WhatsApp (numero institucional): sessoes Flow opacas,
-- tickets de suporte da escola directa (modelo partner_support_tickets, sem
-- afiliado), intake demonstracao -> marketing_leads + crm_leads, pedidos de
-- formacao e de contacto humano, catalogo app_plan_limits em runtime.
-- Depende do candidato #923 (whatsapp_reset_flow_v1.sql): norm, rate counters,
-- dedupe, elegibilidade/telefone verificado. Sem operacoes escolares, sem
-- dados cross-escola: telefone so liga a conta se estiver verificado.
begin;

create table if not exists public.klasse_central_sessions (
  token_hash text primary key,
  phone_norm text not null,
  account_id uuid,
  escola_id uuid,
  state text not null default 'open' check (state in ('open','closed')),
  exchanges int not null default 0,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_klasse_central_sessions_expires
  on public.klasse_central_sessions (expires_at);

create table if not exists public.klasse_central_tickets (
  id uuid primary key default gen_random_uuid(),
  numero bigint generated always as identity unique,
  referencia text generated always as ('KLS-' || lpad(numero::text, 6, '0')) stored unique,
  idempotency_key text not null unique,
  phone_norm text not null,
  account_id uuid,
  escola_id uuid,
  escola_nome text not null check (length(btrim(escola_nome)) between 2 and 160),
  nome_contacto text not null check (length(btrim(nome_contacto)) between 2 and 120),
  categoria text not null check (categoria in
    ('nao_consigo_entrar','erro_plataforma','dificuldade_funcionalidade','desempenho','outro')),
  descricao text not null check (length(btrim(descricao)) between 10 and 1000),
  status text not null default 'aberto' check (status in
    ('aberto','em_atendimento','aguardando_cliente','escalado_klasse','resolvido')),
  gravidade text not null default 'media' check (gravidade in ('alta','media','baixa')),
  responsavel_user_id uuid references public.crm_internal_members(user_id) on delete restrict,
  first_response_due_at timestamptz not null,
  resolution_due_at timestamptz not null,
  first_responded_at timestamptz,
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_klasse_central_tickets_status
  on public.klasse_central_tickets (status, created_at desc);
create index if not exists idx_klasse_central_tickets_responsavel
  on public.klasse_central_tickets (responsavel_user_id, status, created_at desc);
create index if not exists idx_klasse_central_tickets_phone
  on public.klasse_central_tickets (phone_norm, created_at desc);

create table if not exists public.klasse_central_training_requests (
  id uuid primary key default gen_random_uuid(),
  numero bigint generated always as identity unique,
  referencia text generated always as ('FOR-' || lpad(numero::text, 6, '0')) stored unique,
  idempotency_key text not null unique,
  phone_norm text not null,
  account_id uuid,
  escola_id uuid,
  escola_nome text not null check (length(btrim(escola_nome)) between 2 and 160),
  nome_contacto text not null check (length(btrim(nome_contacto)) between 2 and 120),
  tipo text not null check (tipo in
    ('primeiros_passos','secretaria','pedagogico','financeiro','direccao','outro')),
  participantes text check (participantes is null or length(participantes) <= 60),
  horario text not null default 'qualquer' check (horario in ('manha','tarde','qualquer')),
  status text not null default 'aberto' check (status in ('aberto','em_atendimento','concluido')),
  responsavel_user_id uuid references public.crm_internal_members(user_id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_klasse_central_training_status
  on public.klasse_central_training_requests (status, created_at desc);

create table if not exists public.klasse_central_handoffs (
  id uuid primary key default gen_random_uuid(),
  numero bigint generated always as identity unique,
  referencia text generated always as ('HUM-' || lpad(numero::text, 6, '0')) stored unique,
  idempotency_key text not null unique,
  phone_norm text not null,
  account_id uuid,
  nome_contacto text not null check (length(btrim(nome_contacto)) between 2 and 120),
  assunto text not null default 'outro' check (assunto in ('suporte','comercial','formacao','outro')),
  mensagem text not null check (length(btrim(mensagem)) between 5 and 600),
  contexto text not null default 'sem_conta_identificada'
    check (contexto in ('conta_identificada','sem_conta_identificada')),
  status text not null default 'aberto' check (status in ('aberto','em_atendimento','resolvido')),
  responsavel_user_id uuid references public.crm_internal_members(user_id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- Anti-loop: no maximo um pedido humano aberto por telefone.
create unique index if not exists uq_klasse_central_handoff_open_phone
  on public.klasse_central_handoffs (phone_norm)
  where status in ('aberto','em_atendimento');
create index if not exists idx_klasse_central_handoffs_status
  on public.klasse_central_handoffs (status, created_at desc);

-- Registo de intake da demonstracao (idempotencia); o lead continua a ser
-- marketing_leads/crm_leads, sem segunda fonte de verdade comercial.
create table if not exists public.klasse_central_demo_requests (
  idempotency_key text primary key,
  phone_norm text not null,
  crm_lead_id uuid references public.crm_leads(id) on delete set null,
  marketing_lead_id uuid references public.marketing_leads(id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.klasse_central_audit (
  id bigint generated always as identity primary key,
  event text not null,
  phone_hash text,
  referencia text,
  detail text,
  created_at timestamptz not null default now()
);
create index if not exists idx_klasse_central_audit_created
  on public.klasse_central_audit (created_at);

alter table public.klasse_central_sessions enable row level security;
alter table public.klasse_central_tickets enable row level security;
alter table public.klasse_central_training_requests enable row level security;
alter table public.klasse_central_handoffs enable row level security;
alter table public.klasse_central_demo_requests enable row level security;
alter table public.klasse_central_audit enable row level security;
revoke all on public.klasse_central_sessions, public.klasse_central_tickets,
  public.klasse_central_training_requests, public.klasse_central_handoffs,
  public.klasse_central_demo_requests, public.klasse_central_audit
  from public, anon, authenticated;

-- Conta ligada apenas por telefone VERIFICADO (fonte #923). Sem verificacao,
-- o pedido nasce sem conta/escola: nunca inferir escola pelo texto livre.
create or replace function public.klasse_central_account_for_phone(p_phone_norm text)
returns uuid language sql stable security definer set search_path = '' as $$
  select v.account_id from public.klasse_verified_phones v where v.phone_norm = p_phone_norm
$$;

create or replace function public.klasse_central_identity_v1(p_phone text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_phone text := public.klasse_whatsapp_reset_norm(p_phone);
        v_account uuid; v_escola uuid;
begin
  if v_phone is null then
    return jsonb_build_object('account_id', null, 'escola_id', null, 'rate_limited', false);
  end if;
  if public.klasse_whatsapp_reset_rate_hit(
       'central:identity:' || encode(sha256(v_phone::bytea),'hex'), 10) then
    return jsonb_build_object('account_id', null, 'escola_id', null, 'rate_limited', true);
  end if;
  v_account := public.klasse_central_account_for_phone(v_phone);
  if v_account is null
     or not public.klasse_whatsapp_reset_eligible(v_account, v_phone) then
    return jsonb_build_object('account_id', null, 'escola_id', null, 'rate_limited', false);
  end if;
  select coalesce(p.escola_id, p.current_escola_id) into v_escola
    from public.profiles p where p.user_id = v_account;
  return jsonb_build_object('account_id', v_account, 'escola_id', v_escola, 'rate_limited', false);
end $$;

create or replace function public.klasse_central_session_issue_v1(
  p_phone text, p_token_hash text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_phone text := public.klasse_whatsapp_reset_norm(p_phone);
        v_account uuid; v_escola uuid;
begin
  if v_phone is null or p_token_hash is null or length(p_token_hash) <> 64 then
    return false;
  end if;
  if public.klasse_whatsapp_reset_rate_hit(
       'central:entry:' || encode(sha256(v_phone::bytea),'hex'), 5) then
    insert into public.klasse_central_audit(event, phone_hash)
    values ('entry_rate_limited', encode(sha256(v_phone::bytea),'hex'));
    return false;
  end if;
  v_account := public.klasse_central_account_for_phone(v_phone);
  if v_account is not null
     and public.klasse_whatsapp_reset_eligible(v_account, v_phone) then
    select coalesce(p.escola_id, p.current_escola_id) into v_escola
      from public.profiles p where p.user_id = v_account;
  else
    v_account := null;
  end if;
  insert into public.klasse_central_sessions(token_hash, phone_norm, account_id, escola_id, expires_at)
  values (p_token_hash, v_phone, v_account, v_escola, now() + interval '30 minutes')
  on conflict (token_hash) do nothing;
  return found;
end $$;

create or replace function public.klasse_central_session_touch_v1(p_token_hash text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_phone text; v_account uuid; v_escola uuid;
begin
  update public.klasse_central_sessions
     set exchanges = exchanges + 1, updated_at = now()
   where token_hash = p_token_hash and state = 'open'
     and expires_at > now() and exchanges < 20
   returning phone_norm, account_id, escola_id into v_phone, v_account, v_escola;
  if v_phone is null then return 'null'::jsonb; end if;
  return jsonb_build_object('phone', v_phone, 'account_id', v_account, 'escola_id', v_escola);
end $$;

create or replace function public.klasse_central_session_close_v1(p_token_hash text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  update public.klasse_central_sessions set state = 'closed', updated_at = now()
   where token_hash = p_token_hash and state = 'open';
  return found;
end $$;

create or replace function public.klasse_central_hint_claim_v1(p_phone text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_phone text := public.klasse_whatsapp_reset_norm(p_phone);
begin
  if v_phone is null then return false; end if;
  return not public.klasse_whatsapp_reset_rate_hit(
    'central:hint:' || encode(sha256(v_phone::bytea),'hex'), 1);
end $$;

create or replace function public.klasse_central_ticket_create_v1(
  p_idempotency_key text, p_phone text, p_categoria text,
  p_descricao text, p_nome text, p_escola text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_phone text := public.klasse_whatsapp_reset_norm(p_phone);
        v_ref text; v_account uuid; v_escola uuid;
begin
  select referencia into v_ref from public.klasse_central_tickets
   where idempotency_key = p_idempotency_key;
  if v_ref is not null then
    return jsonb_build_object('created', false, 'referencia', v_ref);
  end if;
  if v_phone is null
     or p_categoria not in ('nao_consigo_entrar','erro_plataforma',
       'dificuldade_funcionalidade','desempenho','outro')
     or length(btrim(coalesce(p_descricao,''))) not between 10 and 1000
     or length(btrim(coalesce(p_nome,''))) not between 2 and 120
     or length(btrim(coalesce(p_escola,''))) not between 2 and 160 then
    return jsonb_build_object('created', false, 'referencia', null);
  end if;
  if public.klasse_whatsapp_reset_rate_hit(
       'central:ticket:' || encode(sha256(v_phone::bytea),'hex'), 3) then
    return jsonb_build_object('created', false, 'referencia', null, 'rate_limited', true);
  end if;
  v_account := public.klasse_central_account_for_phone(v_phone);
  if v_account is not null then
    select coalesce(p.escola_id, p.current_escola_id) into v_escola
      from public.profiles p where p.user_id = v_account;
  end if;
  insert into public.klasse_central_tickets(
    idempotency_key, phone_norm, account_id, escola_id, escola_nome,
    nome_contacto, categoria, descricao,
    first_response_due_at, resolution_due_at)
  values (p_idempotency_key, v_phone, v_account, v_escola, btrim(p_escola),
    btrim(p_nome), p_categoria, btrim(p_descricao),
    now() + public.partner_support_sla_interval('media','first_response'),
    now() + public.partner_support_sla_interval('media','resolution'))
  on conflict (idempotency_key) do nothing
  returning referencia into v_ref;
  if v_ref is null then
    select referencia into v_ref from public.klasse_central_tickets
     where idempotency_key = p_idempotency_key;
    return jsonb_build_object('created', false, 'referencia', v_ref);
  end if;
  insert into public.klasse_central_audit(event, phone_hash, referencia, detail)
  values ('ticket_created', encode(sha256(v_phone::bytea),'hex'), v_ref, p_categoria);
  return jsonb_build_object('created', true, 'referencia', v_ref);
end $$;

-- Atribuicao pronta para crm_internal_members area suporte (UI interna e
-- trabalho seguinte; aqui so o contrato seguro).
create or replace function public.klasse_central_ticket_assign_v1(
  p_ticket_id uuid, p_user_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.crm_internal_members m
                  where m.user_id = p_user_id and m.area = 'suporte' and m.ativo) then
    return false;
  end if;
  update public.klasse_central_tickets
     set responsavel_user_id = p_user_id,
         status = case when status = 'aberto' then 'em_atendimento' else status end,
         updated_at = now()
   where id = p_ticket_id and status <> 'resolvido';
  return found;
end $$;

create or replace function public.klasse_central_demo_create_v1(
  p_idempotency_key text, p_phone text, p_nome text, p_escola text,
  p_email text, p_alunos_faixa text, p_horario text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_phone text := public.klasse_whatsapp_reset_norm(p_phone);
        v_lead uuid; v_marketing uuid; v_alunos int;
begin
  if exists (select 1 from public.klasse_central_demo_requests
              where idempotency_key = p_idempotency_key) then
    return jsonb_build_object('created', false, 'referencia', null, 'existing', true);
  end if;
  if v_phone is null
     or length(btrim(coalesce(p_nome,''))) not between 2 and 120
     or length(btrim(coalesce(p_escola,''))) not between 2 and 160
     or coalesce(p_email,'') !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'
     or p_alunos_faixa not in ('ate_300','301_600','601_1500','mais_1500')
     or coalesce(p_horario,'qualquer') not in ('manha','tarde','qualquer') then
    return jsonb_build_object('created', false, 'referencia', null, 'rate_limited', true);
  end if;
  if public.klasse_whatsapp_reset_rate_hit(
       'central:demo:' || encode(sha256(v_phone::bytea),'hex'), 3) then
    return jsonb_build_object('created', false, 'referencia', null, 'rate_limited', true);
  end if;
  perform pg_advisory_xact_lock(hashtext('klasse_central_demo:' || v_phone));
  -- Dedupe: mesmo telefone + lead aberto = nao criar segundo lead.
  select l.id into v_lead from public.crm_leads l
   where public.klasse_whatsapp_reset_norm(l.telefone) = v_phone
     and l.etapa not in ('ganho','perdido') and l.archived_at is null
   order by l.created_at desc limit 1;
  if v_lead is not null then
    insert into public.klasse_central_demo_requests(idempotency_key, phone_norm, crm_lead_id)
    values (p_idempotency_key, v_phone, v_lead)
    on conflict (idempotency_key) do nothing;
    return jsonb_build_object('created', false, 'referencia', null, 'existing', true);
  end if;
  v_alunos := case p_alunos_faixa when 'ate_300' then 300 when '301_600' then 600
                when '601_1500' then 1500 else 1501 end;
  insert into public.crm_leads(
    nome_escola, nome_contacto, telefone, email, alunos_estimados,
    etapa, proxima_acao)
  values (btrim(p_escola), btrim(p_nome), v_phone, lower(btrim(p_email)),
    v_alunos, 'apresentacao', 'Demonstração pedida via WhatsApp Central')
  returning id into v_lead;
  insert into public.marketing_leads(
    nome, escola, whatsapp, email, score, origem, status,
    respostas_json, metadata_json, crm_lead_id)
  values (btrim(p_nome), btrim(p_escola), v_phone, lower(btrim(p_email)), 0,
    'whatsapp_central', 'NOVO',
    jsonb_build_object('alunos_faixa', p_alunos_faixa, 'horario', coalesce(p_horario,'qualquer')),
    jsonb_build_object('canal', 'whatsapp_central'), v_lead)
  returning id into v_marketing;
  insert into public.klasse_central_demo_requests(
    idempotency_key, phone_norm, crm_lead_id, marketing_lead_id)
  values (p_idempotency_key, v_phone, v_lead, v_marketing)
  on conflict (idempotency_key) do nothing;
  insert into public.klasse_central_audit(event, phone_hash, detail)
  values ('demo_created', encode(sha256(v_phone::bytea),'hex'), p_alunos_faixa);
  return jsonb_build_object('created', true, 'referencia', null, 'existing', false);
end $$;

create or replace function public.klasse_central_training_create_v1(
  p_idempotency_key text, p_phone text, p_tipo text, p_escola text,
  p_nome text, p_participantes text, p_horario text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_phone text := public.klasse_whatsapp_reset_norm(p_phone);
        v_ref text; v_account uuid; v_escola uuid;
begin
  select referencia into v_ref from public.klasse_central_training_requests
   where idempotency_key = p_idempotency_key;
  if v_ref is not null then
    return jsonb_build_object('created', false, 'referencia', v_ref);
  end if;
  if v_phone is null
     or p_tipo not in ('primeiros_passos','secretaria','pedagogico','financeiro','direccao','outro')
     or length(btrim(coalesce(p_escola,''))) not between 2 and 160
     or length(btrim(coalesce(p_nome,''))) not between 2 and 120
     or coalesce(p_horario,'qualquer') not in ('manha','tarde','qualquer') then
    return jsonb_build_object('created', false, 'referencia', null);
  end if;
  if public.klasse_whatsapp_reset_rate_hit(
       'central:training:' || encode(sha256(v_phone::bytea),'hex'), 3) then
    return jsonb_build_object('created', false, 'referencia', null, 'rate_limited', true);
  end if;
  v_account := public.klasse_central_account_for_phone(v_phone);
  if v_account is not null then
    select coalesce(p.escola_id, p.current_escola_id) into v_escola
      from public.profiles p where p.user_id = v_account;
  end if;
  insert into public.klasse_central_training_requests(
    idempotency_key, phone_norm, account_id, escola_id, escola_nome,
    nome_contacto, tipo, participantes, horario)
  values (p_idempotency_key, v_phone, v_account, v_escola, btrim(p_escola),
    btrim(p_nome), p_tipo, nullif(btrim(coalesce(p_participantes,'')), ''),
    coalesce(p_horario,'qualquer'))
  on conflict (idempotency_key) do nothing
  returning referencia into v_ref;
  if v_ref is null then
    select referencia into v_ref from public.klasse_central_training_requests
     where idempotency_key = p_idempotency_key;
    return jsonb_build_object('created', false, 'referencia', v_ref);
  end if;
  insert into public.klasse_central_audit(event, phone_hash, referencia, detail)
  values ('training_created', encode(sha256(v_phone::bytea),'hex'), v_ref, p_tipo);
  return jsonb_build_object('created', true, 'referencia', v_ref);
end $$;

create or replace function public.klasse_central_handoff_create_v1(
  p_idempotency_key text, p_phone text, p_assunto text,
  p_mensagem text, p_nome text, p_contexto text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_phone text := public.klasse_whatsapp_reset_norm(p_phone);
        v_ref text; v_account uuid;
begin
  select referencia into v_ref from public.klasse_central_handoffs
   where idempotency_key = p_idempotency_key;
  if v_ref is not null then
    return jsonb_build_object('created', false, 'referencia', v_ref, 'existing', true);
  end if;
  if v_phone is null
     or coalesce(p_assunto,'outro') not in ('suporte','comercial','formacao','outro')
     or length(btrim(coalesce(p_mensagem,''))) not between 5 and 600
     or length(btrim(coalesce(p_nome,''))) not between 2 and 120
     or coalesce(p_contexto,'sem_conta_identificada') not in
        ('conta_identificada','sem_conta_identificada') then
    return jsonb_build_object('created', false, 'referencia', null);
  end if;
  if public.klasse_whatsapp_reset_rate_hit(
       'central:handoff:' || encode(sha256(v_phone::bytea),'hex'), 3) then
    return jsonb_build_object('created', false, 'referencia', null, 'rate_limited', true);
  end if;
  perform pg_advisory_xact_lock(hashtext('klasse_central_handoff:' || v_phone));
  select referencia into v_ref from public.klasse_central_handoffs
   where phone_norm = v_phone and status in ('aberto','em_atendimento')
   order by created_at desc limit 1;
  if v_ref is not null then
    return jsonb_build_object('created', false, 'referencia', v_ref, 'existing', true);
  end if;
  v_account := public.klasse_central_account_for_phone(v_phone);
  insert into public.klasse_central_handoffs(
    idempotency_key, phone_norm, account_id, nome_contacto, assunto, mensagem, contexto)
  values (p_idempotency_key, v_phone, v_account, btrim(p_nome),
    coalesce(p_assunto,'outro'), btrim(p_mensagem),
    coalesce(p_contexto,'sem_conta_identificada'))
  on conflict (idempotency_key) do nothing
  returning referencia into v_ref;
  if v_ref is null then
    select referencia into v_ref from public.klasse_central_handoffs
     where idempotency_key = p_idempotency_key;
    return jsonb_build_object('created', false, 'referencia', v_ref, 'existing', true);
  end if;
  insert into public.klasse_central_audit(event, phone_hash, referencia, detail)
  values ('handoff_created', encode(sha256(v_phone::bytea),'hex'), v_ref, coalesce(p_assunto,'outro'));
  return jsonb_build_object('created', true, 'referencia', v_ref, 'existing', false);
end $$;

-- Catalogo comercial SSOT, campos publicos apenas (sem promo/desconto ate
-- decisao comercial). Preco 0 = sob consulta na copy, nunca inventado.
create or replace function public.klasse_central_plans_v1()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'plan', plan::text, 'price_mensal_kz', price_mensal_kz,
    'price_anual_kz', price_anual_kz, 'max_alunos', max_alunos,
    'max_admin_users', max_admin_users, 'trial_days', trial_days)
    order by case plan::text when 'essencial' then 1 when 'profissional' then 2 else 3 end),
    '[]'::jsonb)
  from public.app_plan_limits
$$;

-- Retencao definida, sem cron novo: sessoes 7d, audit 180d, handoffs
-- resolvidos 1 ano, formacao concluida 2 anos, intake demo 2 anos.
-- Tickets nunca apagados automaticamente (registo operacional).
create or replace function public.klasse_central_retention_v1()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare a int; b int; c int; d int; e int;
begin
  delete from public.klasse_central_sessions where created_at < now() - interval '7 days';
  get diagnostics a = row_count;
  delete from public.klasse_central_audit where created_at < now() - interval '180 days';
  get diagnostics b = row_count;
  delete from public.klasse_central_handoffs
   where status = 'resolvido' and updated_at < now() - interval '1 year';
  get diagnostics c = row_count;
  delete from public.klasse_central_training_requests
   where status = 'concluido' and updated_at < now() - interval '2 years';
  get diagnostics d = row_count;
  delete from public.klasse_central_demo_requests where created_at < now() - interval '2 years';
  get diagnostics e = row_count;
  return jsonb_build_object('sessions',a,'audit',b,'handoffs',c,'training',d,'demo_intake',e);
end $$;

revoke all on function
  public.klasse_central_account_for_phone(text),
  public.klasse_central_identity_v1(text),
  public.klasse_central_session_issue_v1(text,text),
  public.klasse_central_session_touch_v1(text),
  public.klasse_central_session_close_v1(text),
  public.klasse_central_hint_claim_v1(text),
  public.klasse_central_ticket_create_v1(text,text,text,text,text,text),
  public.klasse_central_ticket_assign_v1(uuid,uuid),
  public.klasse_central_demo_create_v1(text,text,text,text,text,text,text),
  public.klasse_central_training_create_v1(text,text,text,text,text,text,text),
  public.klasse_central_handoff_create_v1(text,text,text,text,text,text),
  public.klasse_central_plans_v1(),
  public.klasse_central_retention_v1()
  from public, anon, authenticated;
grant execute on function
  public.klasse_central_identity_v1(text),
  public.klasse_central_session_issue_v1(text,text),
  public.klasse_central_session_touch_v1(text),
  public.klasse_central_session_close_v1(text),
  public.klasse_central_hint_claim_v1(text),
  public.klasse_central_ticket_create_v1(text,text,text,text,text,text),
  public.klasse_central_ticket_assign_v1(uuid,uuid),
  public.klasse_central_demo_create_v1(text,text,text,text,text,text,text),
  public.klasse_central_training_create_v1(text,text,text,text,text,text,text),
  public.klasse_central_handoff_create_v1(text,text,text,text,text,text),
  public.klasse_central_plans_v1(),
  public.klasse_central_retention_v1()
  to service_role;

commit;
