-- Fixture PostgreSQL real para as RPCs da Central WhatsApp.
-- Executar: stub -> candidato #923 -> candidato Central -> este ficheiro.
-- Runner documentado em docs/qa/WHATSAPP_CENTRAL_ATENDIMENTO.md (pgserver).
\set ON_ERROR_STOP on
do $$
declare
  esc uuid := '11111111-1111-1111-1111-111111111111';
  ok_user uuid := '22222222-2222-2222-2222-222222222222';
  suporte_user uuid := '66666666-6666-6666-6666-666666666666';
  comercial_user uuid := '77777777-7777-7777-7777-777777777777';
  r jsonb; ref1 text; ticket_id uuid; i int;
begin
  insert into auth.users(id,email,email_confirmed_at) values
    (ok_user,'ok@fixture.ao',now()),(suporte_user,'sup@fixture.ao',now()),
    (comercial_user,'com@fixture.ao',now());
  insert into public.profiles(user_id,role,telefone,escola_id) values
    (ok_user,'professor','933000001',esc),
    (suporte_user,'professor','933000010',esc),
    (comercial_user,'professor','933000011',esc);
  insert into public.klasse_verified_phones(account_id,phone_norm,method)
    values (ok_user,'244933000001','whatsapp_code');
  insert into public.crm_internal_members(user_id,nome,area) values
    (suporte_user,'Suporte Fixture','suporte'),
    (comercial_user,'Comercial Fixture','comercial');
  insert into public.app_plan_limits(plan,price_mensal_kz,price_anual_kz,max_alunos,max_admin_users,trial_days) values
    ('essencial',80000,960000,600,10,7),('profissional',140000,1680000,1500,30,7),
    ('premium',0,0,null,null,14);

  -- identidade: verificado resolve com escola; nao verificado nao resolve
  r := public.klasse_central_identity_v1('933000001');
  assert (r->>'account_id')::uuid = ok_user and (r->>'escola_id')::uuid = esc, 'identidade verificada';
  r := public.klasse_central_identity_v1('933000099');
  assert (r->>'account_id') is null, 'identidade nao verificada recusada';

  -- sessao opaca: issue + touch devolve telefone do servidor; anti-loop 20
  assert public.klasse_central_session_issue_v1('933000001', repeat('a',64)), 'session issue';
  r := public.klasse_central_session_touch_v1(repeat('a',64));
  assert r->>'phone' = '244933000001', 'session touch phone';
  for i in 1..19 loop
    r := public.klasse_central_session_touch_v1(repeat('a',64));
  end loop;
  r := public.klasse_central_session_touch_v1(repeat('a',64));
  assert r = 'null'::jsonb, 'session anti-loop cap';
  assert public.klasse_central_session_close_v1(repeat('a',64)), 'session close';

  -- hint 1/h
  assert public.klasse_central_hint_claim_v1('933000002'), 'hint primeira';
  assert not public.klasse_central_hint_claim_v1('933000002'), 'hint segunda recusada';

  -- ticket: cria com referencia+SLA, replay mesma referencia sem duplicar
  r := public.klasse_central_ticket_create_v1(repeat('b',64),'933000001',
    'erro_plataforma','A pagina de horarios nao carrega desde hoje.','Ana','Escola Fixture');
  assert (r->>'created')::boolean and r->>'referencia' like 'KLS-%', 'ticket criado';
  ref1 := r->>'referencia';
  r := public.klasse_central_ticket_create_v1(repeat('b',64),'933000001',
    'erro_plataforma','A pagina de horarios nao carrega desde hoje.','Ana','Escola Fixture');
  assert not (r->>'created')::boolean and r->>'referencia' = ref1, 'ticket replay idempotente';
  assert (select count(*) from public.klasse_central_tickets) = 1, 'ticket sem duplicado';
  assert (select account_id from public.klasse_central_tickets) = ok_user, 'ticket ligado a conta verificada';
  assert (select first_response_due_at > created_at from public.klasse_central_tickets), 'ticket SLA';
  -- categoria fora da allowlist: sem referencia, sem escrita
  r := public.klasse_central_ticket_create_v1(repeat('c',64),'933000001',
    'pagamentos','Descricao suficientemente longa.','Ana','Escola Fixture');
  assert (r->>'referencia') is null, 'categoria invalida recusada';
  -- atribuicao: so area suporte activa
  select id into ticket_id from public.klasse_central_tickets;
  assert not public.klasse_central_ticket_assign_v1(ticket_id, comercial_user), 'assign comercial recusado';
  assert public.klasse_central_ticket_assign_v1(ticket_id, suporte_user), 'assign suporte aceite';
  assert (select status from public.klasse_central_tickets) = 'em_atendimento', 'assign muda estado';

  -- planos do SSOT em runtime
  r := public.klasse_central_plans_v1();
  assert jsonb_array_length(r) = 3 and r->0->>'plan' = 'essencial'
     and (r->0->>'price_mensal_kz')::int = 80000, 'planos SSOT';

  -- demonstracao: cria marketing+crm lead apresentacao; dedupe telefone+aberto
  r := public.klasse_central_demo_create_v1(repeat('d',64),'933000003',
    'Bruno','Colegio Fixture','bruno@fixture.ao','301_600','manha');
  assert (r->>'created')::boolean, 'demo criada';
  assert (select count(*) from public.crm_leads where etapa='apresentacao') = 1, 'demo crm lead';
  assert (select count(*) from public.marketing_leads where origem='whatsapp_central') = 1, 'demo marketing lead';
  r := public.klasse_central_demo_create_v1(repeat('e',64),'933000003',
    'Bruno','Colegio Fixture','bruno@fixture.ao','301_600','tarde');
  assert not (r->>'created')::boolean and (r->>'existing')::boolean, 'demo dedupe lead aberto';
  assert (select count(*) from public.crm_leads) = 1, 'demo sem segundo lead';

  -- formacao: referencia + replay
  r := public.klasse_central_training_create_v1(repeat('f',64),'933000001',
    'secretaria','Escola Fixture','Ana','8','tarde');
  assert (r->>'created')::boolean and r->>'referencia' like 'FOR-%', 'formacao criada';
  ref1 := r->>'referencia';
  r := public.klasse_central_training_create_v1(repeat('f',64),'933000001',
    'secretaria','Escola Fixture','Ana','8','tarde');
  assert not (r->>'created')::boolean and r->>'referencia' = ref1, 'formacao replay';

  -- humano: um aberto por telefone (anti-loop), segundo devolve o existente
  r := public.klasse_central_handoff_create_v1(repeat('1',64),'933000004',
    'comercial','Quero falar com alguem da equipa.','Carla','sem_conta_identificada');
  assert (r->>'created')::boolean and r->>'referencia' like 'HUM-%', 'handoff criado';
  ref1 := r->>'referencia';
  r := public.klasse_central_handoff_create_v1(repeat('2',64),'933000004',
    'comercial','Outra mensagem qualquer.','Carla','sem_conta_identificada');
  assert not (r->>'created')::boolean and r->>'referencia' = ref1, 'handoff anti-loop existente';
  assert (select count(*) from public.klasse_central_handoffs) = 1, 'handoff sem duplicado';

  -- retencao corre
  r := public.klasse_central_retention_v1();
  assert r ? 'sessions', 'retention';

  raise notice 'FIXTURE_OK';
end $$;
