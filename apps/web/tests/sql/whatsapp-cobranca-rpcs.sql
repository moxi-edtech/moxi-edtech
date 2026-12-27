-- Fixture PostgreSQL real para as RPCs da cobranca WhatsApp.
-- Executar: stub -> candidato #923 -> candidato Central -> candidato
-- cobranca -> este ficheiro. Runner em docs/qa/WHATSAPP_COBRANCA_FLOW.md.
\set ON_ERROR_STOP on
do $$
declare
  esc uuid := '11111111-1111-1111-1111-111111111111';
  fin_user uuid := '22222222-2222-2222-2222-222222222222';
  prof_user uuid := '33333333-3333-3333-3333-333333333333';
  shared_user uuid := '44444444-4444-4444-4444-444444444444';
  sub uuid := '55555555-5555-5555-5555-555555555555';
  ch0 uuid := '66666666-6666-6666-6666-666666666666';
  ch1 uuid := '77777777-7777-7777-7777-777777777777';
  ch2 uuid := '88888888-8888-8888-8888-888888888888';
  r jsonb; claim1 uuid; claim2 uuid; pend_pay uuid;
  v_today date := (now() at time zone 'Africa/Luanda')::date;
begin
  insert into public.escolas(id,nome,nif,tenant_type)
    values (esc,'Escola Fixture','5000000000','k12');
  insert into auth.users(id,email,email_confirmed_at) values
    (fin_user,'fin@fixture.ao',now()),(prof_user,'prof@fixture.ao',now()),
    (shared_user,'shared@fixture.ao',now());
  insert into public.profiles(user_id,role,telefone,escola_id) values
    (fin_user,'admin_financeiro','933000001',esc),
    (prof_user,'professor','933000002',esc);
  insert into public.escola_users(escola_id,user_id,papel) values
    (esc,fin_user,'admin_financeiro'),(esc,prof_user,'professor');
  insert into public.klasse_verified_phones(account_id,phone_norm,method) values
    (fin_user,'244933000001','whatsapp_code'),
    (prof_user,'244933000002','whatsapp_code');
  insert into public.assinaturas(id,escola_id,plano,ciclo,status,metodo_pagamento,
    valor_kz,data_renovacao,billing_first_due_on,billing_contract_start_on,
    billing_contract_months,billing_contract_end_on,billing_issued_count)
  values (sub,esc,'essencial','mensal','pendente','transferencia',80000,now(),
    v_today-10,v_today-10,12,v_today+350,3);
  insert into public.saas_billing_charges(id,assinatura_id,escola_id,sequence_no,
    due_on,period_end,amount_kz) values
    (ch0,sub,esc,0,v_today-10,v_today+20,80000),
    (ch1,sub,esc,1,v_today+21,v_today+50,80000),
    (ch2,sub,esc,2,v_today+51,v_today+80,80000);

  -- identidade: financeiro verificado resolve; professor e desconhecido nao
  r := public.klasse_cobranca_identity_v1('933000001');
  assert (r->>'account_id')::uuid = fin_user
     and (r->>'escola_nome') = 'Escola Fixture', 'identidade financeiro';
  r := public.klasse_cobranca_identity_v1('933000002');
  assert (r->>'account_id') is null, 'professor sem acesso financeiro recusado';
  r := public.klasse_cobranca_identity_v1('933000099');
  assert (r->>'account_id') is null, 'desconhecido recusado generico';

  -- numero partilhado: segundo perfil com o mesmo telefone recusa tudo
  insert into public.profiles(user_id,role,telefone,escola_id)
    values (shared_user,'professor','933000001',esc);
  r := public.klasse_cobranca_identity_v1('933000001');
  assert (r->>'account_id') is null, 'numero partilhado recusado';
  r := public.klasse_cobranca_charge_v1('933000001');
  assert not (r->>'found')::boolean, 'partilhado nao ve mensalidade';
  delete from public.profiles where user_id = shared_user;

  -- mensalidade mais antiga em aberto, valor da BD
  r := public.klasse_cobranca_charge_v1('933000001');
  assert (r->>'found')::boolean and (r->>'amount_kz')::int = 80000
     and (r->>'estado') = 'vencida', 'charge runtime vencida';

  -- sessao kind=cobranca; Central continua kind=central
  assert public.klasse_cobranca_session_issue_v1('933000001', repeat('c',64)),
    'cobranca session issue';
  r := public.klasse_central_session_touch_v1(repeat('c',64));
  assert r->>'kind' = 'cobranca' and r->>'phone' = '244933000001', 'touch kind cobranca';
  assert public.klasse_central_session_issue_v1('933000001', repeat('d',64)),
    'central session issue';
  r := public.klasse_central_session_touch_v1(repeat('d',64));
  assert r->>'kind' = 'central', 'touch kind central';

  -- claim atomico: primeiro reserva, segundo ve generating, attach, replay existing
  r := public.klasse_cobranca_reference_claim_v1('933000001', repeat('1',64));
  assert r->>'outcome' = 'claimed' and (r->>'amount_kz')::int = 80000, 'claim';
  claim1 := (r->>'claim_id')::uuid;
  r := public.klasse_cobranca_reference_claim_v1('933000001', repeat('2',64));
  assert r->>'outcome' = 'generating', 'segunda sessao nao gera outra';
  assert public.klasse_cobranca_reference_attach_v1(
    claim1,'12345','123456789',now()+interval '3 days','prov-1'), 'attach';
  r := public.klasse_cobranca_reference_claim_v1('933000001', repeat('3',64));
  assert r->>'outcome' = 'existing' and r->>'referencia' = '123456789',
    'replay devolve referencia existente';
  assert (select count(*) from public.klasse_cobranca_referencias
           where charge_id = ch0) = 1, 'uma referencia por charge';

  -- webhook: valor errado e referencia desconhecida nao pagam nada
  r := public.klasse_cobranca_webhook_confirm_v1(
    '12345','123456789',70000,v_today,'evt-wrong-amount');
  assert r->>'outcome' = 'rejected', 'valor divergente recusado';
  r := public.klasse_cobranca_webhook_confirm_v1(
    '12345','999999999',80000,v_today,'evt-unknown');
  assert r->>'outcome' = 'rejected', 'referencia desconhecida recusada';
  assert (select count(*) from public.pagamentos_saas) = 0, 'sem pagamento falso';

  -- webhook correcto paga uma vez; replay idempotente
  r := public.klasse_cobranca_webhook_confirm_v1(
    '12345','123456789',80000,v_today,'evt-1');
  assert r->>'outcome' = 'paid', 'webhook paga';
  r := public.klasse_cobranca_webhook_confirm_v1(
    '12345','123456789',80000,v_today,'evt-1');
  assert r->>'outcome' = 'already_paid', 'replay idempotente';
  r := public.klasse_cobranca_webhook_confirm_v1(
    '12345','123456789',80000,v_today,'evt-1-retry-outro-id');
  assert r->>'outcome' = 'already_paid', 'replay outro evento idempotente';
  assert (select count(*) from public.pagamentos_saas
           where status = 'confirmado') = 1, 'um so pagamento';
  assert (select billing_confirmation_snapshot is not null
            from public.pagamentos_saas), 'snapshot confirmacao';
  assert (select status from public.assinaturas where id = sub) = 'activa',
    'assinatura activada apos seq0';
  assert exists (select 1 from public.outbox_events
                  where event_type = 'saas_billing_email'), 'outbox confirmed';
  assert (select status from public.klasse_cobranca_referencias
           where id = claim1) = 'pago', 'referencia paga';

  -- proxima mensalidade: referencia expira, gera outra; pagamento tardio da
  -- expirada (pago antes da validade) confirma; a nova nao duplica
  r := public.klasse_cobranca_charge_v1('933000001');
  assert (r->>'found')::boolean and (r->>'estado') = 'aberta', 'segunda charge';
  r := public.klasse_cobranca_reference_claim_v1('933000001', repeat('4',64));
  claim2 := (r->>'claim_id')::uuid;
  assert public.klasse_cobranca_reference_attach_v1(
    claim2,'12345','222222222',now()+interval '1 day','prov-2'), 'attach 2';
  update public.klasse_cobranca_referencias
     set expires_at = now() - interval '1 day' where id = claim2;
  r := public.klasse_cobranca_reference_claim_v1('933000001', repeat('5',64));
  assert r->>'outcome' = 'claimed', 'expirada liberta nova referencia';
  assert public.klasse_cobranca_reference_attach_v1(
    (r->>'claim_id')::uuid,'12345','333333333',now()+interval '3 days','prov-3'),
    'attach 3';
  r := public.klasse_cobranca_webhook_confirm_v1(
    '12345','222222222',80000,v_today-1,'evt-late');
  assert r->>'outcome' = 'paid', 'pago antes da validade confirma';
  r := public.klasse_cobranca_webhook_confirm_v1(
    '12345','333333333',80000,v_today,'evt-double');
  assert r->>'outcome' = 'rejected' and r->>'reason' = 'already_settled',
    'segunda referencia nao duplica pagamento';
  assert (select count(*) from public.pagamentos_saas
           where status = 'confirmado') = 2, 'dois pagamentos, um por charge';

  -- pagamento pendente por comprovativo reserva a charge: nao gerar referencia
  insert into public.pagamentos_saas(assinatura_id,escola_id,valor_kz,metodo,
    status,periodo_inicio,periodo_fim)
  values (sub,esc,80000,'transferencia','pendente',v_today+51,v_today+80)
  returning id into pend_pay;
  insert into public.saas_billing_allocations(payment_id,charge_id,amount_kz)
    values (pend_pay,ch2,80000);
  r := public.klasse_cobranca_charge_v1('933000001');
  assert (r->>'estado') = 'aguarda_confirmacao', 'estado aguarda confirmacao';
  r := public.klasse_cobranca_reference_claim_v1('933000001', repeat('6',64));
  assert r->>'outcome' = 'pending', 'pendente nao gera referencia';
end $$;
select 'FIXTURE_OK' as result;
