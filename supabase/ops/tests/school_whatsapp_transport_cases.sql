-- Casos do transporte WhatsApp escolar. Corre depois do fixture + candidato.
\set ON_ERROR_STOP on
set test.uid = '11111111-1111-4111-8111-111111111111';
set test.super = 'yes';
set test.live = 'yes';
set test.role = 'authenticated';

-- Alfa: WAHA ligado antes do candidato mantém-se activo (backfill já correu
-- no candidato; aqui a sessão liga-se e a activação é explícita).
do $$
declare alfa uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
        beta uuid := 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
        sealed text := 'v1.' || repeat('a', 16) || '.' || repeat('b', 60);
        state jsonb; msg uuid; note uuid; attempt uuid; ctx jsonb;
begin
  perform public.configure_school_waha(alfa, 'Alfa WAHA', null, 50, 500, null);
  update public.school_notification_providers set status = 'connected'
   where school_id = alfa and provider_type = 'whatsapp_waha';
  perform public.school_whatsapp_transport_activate_v1(
    alfa, 'whatsapp_waha', null, null, 'Activação inicial WAHA da escola Alfa');

  -- Mensagem fixa WAHA no enqueue.
  insert into public.communication_outbox
    (school_id, message_type, recipient_type, body, status, idempotency_key, metadata)
  values (alfa, 'school_notice', 'encarregado', 'Olá', 'queued', 'alfa-waha-1',
          '{"phone":"244900000001"}')
  returning id into msg;
  if not exists (select 1 from public.communication_outbox
                  where id = msg and transport = 'whatsapp_waha' and provider = 'waha') then
    raise exception 'pin WAHA falhou';
  end if;

  -- Configurar Meta não activa nem troca o transporte.
  perform public.school_whatsapp_meta_write_v2(
    alfa, '123456789', '987654321', sealed, sealed, 0,
    'Configuração Meta da escola Alfa');
  state := public.school_whatsapp_transport_read_v1(alfa);
  if state->>'activeTransport' <> 'whatsapp_waha' then
    raise exception 'configurar Meta trocou o transporte: %', state;
  end if;
  if (state->'meta'->>'webhookSecretConfigured')::boolean is not true then
    raise exception 'segredo webhook não registado';
  end if;

  -- Activar sem prova verificada é recusado.
  begin
    perform public.school_whatsapp_transport_activate_v1(
      alfa, 'whatsapp_meta', 'whatsapp_waha', 1, 'Activação Meta sem prova');
    raise exception 'activou sem prova';
  exception when object_not_in_prerequisite_state then null;
  end;

  -- Prova verificada com modelo Utility aprovado (begin/finish service_role).
  set local role service_role;
  ctx := public.school_whatsapp_meta_connection_begin_v1(alfa, 1);
  attempt := (ctx->>'attemptId')::uuid;
  perform public.school_whatsapp_meta_connection_finish_v1(
    alfa, 1, attempt, true, '11111111-1111-4111-8111-111111111111',
    '{"displayPhoneNumber":"+244 900 000 000","verifiedName":"Alfa",
      "messagingLimitTier":"TIER_250",
      "approvedUtilityTemplates":[{"name":"school_general_notice","language":"pt_PT",
        "category":"UTILITY","status":"APPROVED"}]}'::jsonb);
  reset role;

  -- CAS errado perde; CAS certo activa Meta e desactiva WAHA atomicamente.
  begin
    perform public.school_whatsapp_transport_activate_v1(
      alfa, 'whatsapp_meta', null, 1, 'CAS errado deve falhar');
    raise exception 'CAS errado activou';
  exception when sqlstate 'PT409' then null;
  end;
  perform public.school_whatsapp_transport_activate_v1(
    alfa, 'whatsapp_meta', 'whatsapp_waha', 1, 'Activação Meta da escola Alfa');
  -- A troca funciona nos dois sentidos, seja qual for a ordem física das linhas.
  for i in 1..3 loop
    perform public.school_whatsapp_transport_activate_v1(
      alfa, 'whatsapp_waha', 'whatsapp_meta', null, 'Regresso ao WAHA da escola Alfa');
    perform public.school_whatsapp_transport_activate_v1(
      alfa, 'whatsapp_meta', 'whatsapp_waha', 1, 'Regresso ao Meta da escola Alfa');
  end loop;
  if (select count(*) from public.school_notification_providers
       where school_id = alfa and is_active_transport) <> 1 then
    raise exception 'mais de um transporte activo';
  end if;
  if exists (select 1 from public.school_notification_providers
              where school_id = alfa and provider_type = 'whatsapp_waha'
                and is_active_transport) then
    raise exception 'WAHA continuou activo';
  end if;

  -- Nova mensagem fixa Meta+revisão; a antiga continua WAHA.
  insert into public.communication_outbox
    (school_id, message_type, recipient_type, body, status, idempotency_key,
     template_key, metadata)
  values (alfa, 'school_notice', 'encarregado', 'Olá', 'queued', 'alfa-meta-1',
          'school_general_notice',
          '{"phone":"244900000001","variables":{"guardianName":"Ana","schoolName":"Alfa","noticeBody":"Aviso"}}')
  returning id into msg;
  if not exists (select 1 from public.communication_outbox
                  where id = msg and transport = 'whatsapp_meta'
                    and credential_revision = 1 and provider = 'meta') then
    raise exception 'pin Meta+revisão falhou';
  end if;

  -- Claim entrega as duas; incerto Meta nunca é reclamado outra vez.
  set local role service_role;
  if (select count(*) from public.claim_communication_outbox(25)) <> 2 then
    raise exception 'claim não entregou WAHA+Meta';
  end if;
  update public.communication_outbox
     set dispatch_outcome = 'uncertain', provider_error_code = 'META_SEND_UNCERTAIN',
         sending_at = now() - interval '1 hour'
   where id = msg;
  update public.communication_outbox
     set sending_at = now() - interval '1 hour'
   where school_id = alfa and transport = 'whatsapp_waha';
  if exists (select 1 from public.claim_communication_outbox(25) c where c.id = msg) then
    raise exception 'incerto Meta foi reclamado para reenvio';
  end if;
  reset role;

  -- Reconciliação manual fecha o incerto sem reenviar.
  perform public.school_whatsapp_meta_reconcile_v1(
    alfa, 'communication', msg, 'sent', 'wamid.alfa.1',
    'Confirmado no painel da Meta pela equipa');
  if not exists (select 1 from public.communication_outbox
                  where id = msg and status = 'sent'
                    and provider_message_id = 'wamid.alfa.1') then
    raise exception 'reconciliação falhou';
  end if;

  -- Webhook: dedup, estado monotónico, custo e opt-out; escola cruzada não.
  set local role service_role;
  ctx := public.school_whatsapp_meta_webhook_apply_v1(alfa, '123456789', '987654321',
    '[{"key":"status:wamid.alfa.1:delivered:1700000000","kind":"status",
       "providerMessageId":"wamid.alfa.1","status":"delivered",
       "costCategory":"utility","billable":true,"payload":{}},
      {"key":"message:wamid.in.1","kind":"message","providerMessageId":"wamid.in.1",
       "fromPhone":"244900000001","optOut":true,"payload":{}},
      {"key":"message:wamid.in.2","kind":"message","providerMessageId":"wamid.in.2",
       "fromPhone":"244900000003","optOut":true,"payload":{}}]'::jsonb);
  if (ctx->>'inserted')::int <> 3 then raise exception 'webhook não inseriu: %', ctx; end if;
  ctx := public.school_whatsapp_meta_webhook_apply_v1(alfa, '123456789', '987654321',
    '[{"key":"status:wamid.alfa.1:delivered:1700000000","kind":"status",
       "providerMessageId":"wamid.alfa.1","status":"delivered","payload":{}}]'::jsonb);
  if (ctx->>'inserted')::int <> 0 then raise exception 'replay webhook não deduplicou'; end if;
  begin
    perform public.school_whatsapp_meta_webhook_apply_v1(
      beta, '123456789', '987654321', '[]'::jsonb);
    raise exception 'webhook de outra escola aceite';
  exception when insufficient_privilege then null;
  end;
  reset role;
  if not exists (select 1 from public.communication_outbox
                  where id = msg and status = 'delivered'
                    and cost_category = 'utility' and billable) then
    raise exception 'estado/custo webhook não aplicado';
  end if;
  if not exists (select 1 from public.notification_contacts
                  where school_id = alfa and phone_e164 = '+244900000001'
                    and whatsapp_opt_in = false)
     or (select array_agg(whatsapp_opt_in) from public.notification_contacts
          where school_id = alfa and phone_e164 = '+244900000003') <> array[false] then
    raise exception 'opt-out não registado';
  end if;

  -- Notificações: o claim respeita as restrições reais da tabela.
  insert into public.outbox_notificacoes (escola_id, canal, destino, mensagem)
  values (alfa, 'whatsapp', '244900000001', 'Olá') returning id into note;
  set local role service_role;
  if not exists (select 1 from public.claim_outbox_notificacoes_whatsapp(25) c
                  where c.id = note and c.status = 'sending' and c.transport = 'whatsapp_meta') then
    raise exception 'claim de notificações falhou';
  end if;
  reset role;
  -- Revisão antiga e verificação repetida respondem conflito, nunca 40001.
  begin
    perform public.school_whatsapp_meta_write_v2(alfa, '123456789', '987654321', sealed, null, 0, 'Revisão desactualizada');
    raise exception 'revisão antiga aceite';
  exception when sqlstate 'PT409' then null;
  end;
  begin
    perform public.school_whatsapp_meta_connection_begin_v1(alfa, 9);
    raise exception 'verificação de revisão antiga aceite';
  exception when sqlstate 'PT409' then null;
  end;

  -- Rotação de credencial desactiva Meta e invalida a prova anterior.
  perform public.school_whatsapp_meta_write_v2(
    alfa, '123456789', '987654321', sealed, null, 1,
    'Rotação da credencial Meta da Alfa');
  state := public.school_whatsapp_transport_read_v1(alfa);
  if state->>'activeTransport' is not null then
    raise exception 'rotação manteve transporte activo: %', state;
  end if;
  if state->'meta'->'connection'->>'state' <> 'unverified' then
    raise exception 'prova antiga sobreviveu à rotação';
  end if;
  -- Contexto de despacho da revisão antiga já não existe.
  set local role service_role;
  if public.school_whatsapp_meta_dispatch_context_v1(alfa, 1) is not null then
    raise exception 'contexto da revisão antiga continua disponível';
  end if;
  reset role;

  -- Beta sem transporte: enqueue recusado, claim de notificações não reclama.
  begin
    insert into public.communication_outbox
      (school_id, message_type, recipient_type, body, status, idempotency_key)
    values (beta, 'school_notice', 'encarregado', 'Olá', 'queued', 'beta-1');
    raise exception 'enqueue sem transporte aceite';
  exception when object_not_in_prerequisite_state then null;
  end;
  insert into public.outbox_notificacoes (escola_id, canal, destino, mensagem)
  values (beta, 'whatsapp', '244900000002', 'Olá') returning id into note;
  set local role service_role;
  if exists (select 1 from public.claim_outbox_notificacoes_whatsapp(25) c
              where c.id = note) then
    raise exception 'claim reclamou escola sem transporte';
  end if;
  reset role;

  -- Não super-admin não activa nem lê.
  set local test.super = 'no';
  begin
    perform public.school_whatsapp_transport_read_v1(alfa);
    raise exception 'leitura sem super admin aceite';
  exception when insufficient_privilege then null;
  end;
  set local test.super = 'yes';
end $$;

select 'ok: transporte WhatsApp escolar' as result;
