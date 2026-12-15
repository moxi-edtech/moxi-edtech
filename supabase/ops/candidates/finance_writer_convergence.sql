-- Candidate only: converge imported bank transaction reconciliation on existing writers.
-- Keep immediate cash and the existing counter/service settlement contract.
-- Do not activate KLASSE ID grants or replay historical migrations.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
SET LOCAL search_path=public,extensions,pg_catalog;
DO $preflight$
BEGIN
 IF md5(pg_get_functiondef(to_regprocedure('public.financeiro_registrar_pagamento_secretaria(uuid,uuid,uuid,numeric,public.pagamento_metodo,text,text,text,jsonb)'))) IS DISTINCT FROM '173557bbc358f0d896e1d0d6d10b6df1' THEN RAISE EXCEPTION 'FINANCE_WRITER_BASELINE_CHANGED: financeiro_registrar_pagamento_secretaria'; END IF;
 IF md5(pg_get_functiondef(to_regprocedure('public.financeiro_settle_pagamento(uuid,uuid,jsonb)'))) IS DISTINCT FROM 'e9f16d7ec6a9f95852b625fbc341ffae' THEN RAISE EXCEPTION 'FINANCE_WRITER_BASELINE_CHANGED: financeiro_settle_pagamento'; END IF;
 IF md5(pg_get_functiondef(to_regprocedure('public.validar_pagamento(uuid,boolean,text)'))) IS DISTINCT FROM 'a7744312335aac27bc85aa26e073fbc9' THEN RAISE EXCEPTION 'FINANCE_WRITER_BASELINE_CHANGED: validar_pagamento'; END IF;
 IF md5(pg_get_functiondef(to_regprocedure('public.reverter_pagamento_realizado(uuid,text,text)'))) IS DISTINCT FROM '912f681ca7487daccc45076a325854a6' THEN RAISE EXCEPTION 'FINANCE_WRITER_BASELINE_CHANGED: reverter_pagamento_realizado'; END IF;
 IF md5(pg_get_functiondef(to_regprocedure('public.confirmar_conciliacao_transacao(uuid,uuid,uuid,uuid,uuid)'))) IS DISTINCT FROM 'd207a49c34b74c33c21cba9587fafa24' THEN RAISE EXCEPTION 'FINANCE_WRITER_BASELINE_CHANGED: confirmar_conciliacao_transacao'; END IF;
 IF md5(pg_get_functiondef(to_regprocedure('public.finance_confirm_payment(uuid,text)'))) IS DISTINCT FROM 'e2b8014c1de398e49aa5b89aa02e6a77' THEN RAISE EXCEPTION 'FINANCE_WRITER_BASELINE_CHANGED: finance_confirm_payment'; END IF;
 IF md5(pg_get_functiondef('public.appypay_confirm_payment(uuid)'::regprocedure)) IS DISTINCT FROM '0d3d7b15c74c09ff3e815ee8563c9343'
 OR md5(pg_get_functiondef('public.appypay_confirm_service_payment(uuid,text)'::regprocedure)) IS DISTINCT FROM 'a4bd2c3568acaddd5ab8b6e9d6ee2893'
 OR md5(pg_get_functiondef('public.realizar_pagamento_balcao(uuid,uuid,jsonb,text,numeric)'::regprocedure)) IS DISTINCT FROM '7409ba8b82e906cae601070547a2d831'
 THEN RAISE EXCEPTION 'GATEWAY_BASELINE_CHANGED'; END IF;
 IF md5(pg_get_functiondef('public.validar_lote_pagamentos(uuid,boolean,text)'::regprocedure)) IS DISTINCT FROM '3412cf6c14c19fb900cb02a284375318' THEN RAISE EXCEPTION 'FINANCE_BATCH_BASELINE_CHANGED'; END IF;
 IF to_regprocedure('klasse_private.finance_radar_view_allowed(uuid)') IS NULL THEN RAISE EXCEPTION 'FINANCE_AUTHORITY_MISSING'; END IF;
END $preflight$;

CREATE OR REPLACE FUNCTION public.financeiro_registrar_pagamento_secretaria(p_escola_id uuid, p_aluno_id uuid, p_mensalidade_id uuid, p_valor numeric, p_metodo pagamento_metodo, p_reference text DEFAULT NULL::text, p_evidence_url text DEFAULT NULL::text, p_gateway_ref text DEFAULT NULL::text, p_meta jsonb DEFAULT '{}'::jsonb)
 RETURNS pagamentos
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth', 'extensions'
AS $function$
DECLARE
  v_actor uuid := public.safe_auth_uid();
  v_row public.pagamentos%ROWTYPE;
  v_status public.pagamento_status;
  v_legacy_metodo text;
  v_ordem jsonb;
  v_idem text := NULLIF(btrim(COALESCE(p_meta->>'idempotency_key','')), '');
  v_m public.mensalidades%ROWTYPE;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'AUTH: not_authenticated';
  END IF;

  IF NOT public.is_super_admin()
     AND NOT public.user_has_role_in_school(
       p_escola_id,
       ARRAY['secretaria','financeiro','secretaria_financeiro','admin_financeiro','admin_escola','admin','staff_admin']
     ) THEN
    RAISE EXCEPTION 'AUTH: forbidden';
  END IF;

  IF NOT coalesce(klasse_private.finance_radar_view_allowed(p_escola_id),false) THEN
    RAISE EXCEPTION 'AUTH: forbidden' USING ERRCODE='42501';
  END IF;
  IF p_aluno_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.alunos a WHERE a.id=p_aluno_id AND a.escola_id=p_escola_id AND a.deleted_at IS NULL
  ) THEN RAISE EXCEPTION 'DATA: aluno fora do contexto'; END IF;
  IF p_metodo IS NULL OR p_valor IS NULL OR p_valor::text IN ('NaN','Infinity','-Infinity') OR round(p_valor,2)<=0 THEN
    RAISE EXCEPTION 'DATA: valor ou método inválido';
  END IF;

  IF COALESCE(p_valor,0) <= 0 THEN
    RAISE EXCEPTION 'DATA: valor inválido';
  END IF;

  -- Serialize financial writes for the same school/student. This prevents
  -- concurrent checkouts from acquiring mensalidades/pagamentos locks in
  -- opposite order while preserving concurrency across different students.
  PERFORM pg_advisory_xact_lock(
    hashtextextended(
      'financeiro:student:' || p_escola_id::text || ':' || p_aluno_id::text,
      0
    )
  );

  IF v_idem IS NOT NULL THEN
    SELECT *
      INTO v_row
    FROM public.pagamentos
    WHERE escola_id = p_escola_id
      AND idempotency_key = v_idem
    LIMIT 1;

    IF FOUND THEN
      IF v_row.aluno_id IS DISTINCT FROM p_aluno_id
       OR v_row.mensalidade_id IS DISTINCT FROM p_mensalidade_id
       OR v_row.valor_pago IS DISTINCT FROM round(p_valor,2)
       OR v_row.metodo IS DISTINCT FROM p_metodo::text
       OR v_row.reference IS DISTINCT FROM p_reference
       OR v_row.evidence_url IS DISTINCT FROM p_evidence_url
       OR v_row.gateway_ref IS DISTINCT FROM p_gateway_ref
      THEN RAISE EXCEPTION 'STATE: idempotency_key_conflict' USING ERRCODE='23505'; END IF;
      RETURN v_row;
    END IF;
  END IF;

  IF p_metodo = 'tpa' AND COALESCE(btrim(p_reference),'') = '' THEN
    RAISE EXCEPTION 'DATA: reference_required_for_tpa';
  END IF;

  IF p_metodo = 'transfer' AND COALESCE(btrim(p_evidence_url),'') = '' THEN
    RAISE EXCEPTION 'DATA: evidence_required_for_transfer';
  END IF;

  IF p_mensalidade_id IS NOT NULL THEN
    SELECT *
      INTO v_m
    FROM public.mensalidades
    WHERE id = p_mensalidade_id
    FOR SHARE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'DATA: mensalidade não encontrada';
    END IF;

    IF v_m.escola_id IS DISTINCT FROM p_escola_id
       OR v_m.aluno_id IS DISTINCT FROM p_aluno_id THEN
      RAISE EXCEPTION 'AUTH: mensalidade fora do contexto informado';
    END IF;

    v_ordem := public.financeiro_validar_ordem_pagamento_mensalidade(
      p_escola_id,p_aluno_id,p_mensalidade_id
    );

    IF COALESCE((v_ordem->>'ok')::boolean,false) IS NOT TRUE THEN
      RAISE EXCEPTION '%',COALESCE(v_ordem->>'message','Existe uma mensalidade anterior em aberto.');
    END IF;
  END IF;

  v_status := CASE WHEN p_metodo = 'cash' THEN 'settled' ELSE 'pending' END;
  v_legacy_metodo := CASE p_metodo
    WHEN 'cash' THEN 'dinheiro'
    WHEN 'tpa' THEN 'tpa'
    WHEN 'transfer' THEN 'transferencia'
    WHEN 'mcx' THEN 'multicaixa'
    WHEN 'kwik' THEN 'multicaixa'
  END;

  INSERT INTO public.pagamentos (
    escola_id,aluno_id,mensalidade_id,valor_pago,data_pagamento,
    metodo,metodo_pagamento,status,reference,evidence_url,gateway_ref,
    created_by,settled_at,settled_by,meta,idempotency_key
  )
  VALUES (
    p_escola_id,p_aluno_id,p_mensalidade_id,round(p_valor,2),CURRENT_DATE,
    p_metodo,v_legacy_metodo,v_status,p_reference,p_evidence_url,p_gateway_ref,
    v_actor,
    CASE WHEN v_status='settled' THEN now() ELSE NULL END,
    CASE WHEN v_status='settled' THEN v_actor ELSE NULL END,
    COALESCE(p_meta,'{}'::jsonb),
    v_idem
  )
  ON CONFLICT (escola_id,idempotency_key)
    WHERE idempotency_key IS NOT NULL
  DO NOTHING
  RETURNING * INTO v_row;

  IF NOT FOUND AND v_idem IS NOT NULL THEN
    SELECT *
      INTO v_row
    FROM public.pagamentos
    WHERE escola_id=p_escola_id AND idempotency_key=v_idem
    LIMIT 1;
    IF NOT FOUND THEN RAISE EXCEPTION 'STATE: idempotency_result_missing'; END IF;
      IF v_row.aluno_id IS DISTINCT FROM p_aluno_id
       OR v_row.mensalidade_id IS DISTINCT FROM p_mensalidade_id
       OR v_row.valor_pago IS DISTINCT FROM round(p_valor,2)
       OR v_row.metodo IS DISTINCT FROM p_metodo::text
       OR v_row.reference IS DISTINCT FROM p_reference
       OR v_row.evidence_url IS DISTINCT FROM p_evidence_url
       OR v_row.gateway_ref IS DISTINCT FROM p_gateway_ref
      THEN RAISE EXCEPTION 'STATE: idempotency_key_conflict' USING ERRCODE='23505'; END IF;
    RETURN v_row;
  END IF;

  IF v_status='settled' AND p_mensalidade_id IS NOT NULL THEN
    PERFORM public.financeiro_aplicar_pagamento_existente(v_row.id,v_actor);
  END IF;

  RETURN v_row;
END;
$function$;

-- Verified provider data is written only by the server, never by an institutional user.
CREATE OR REPLACE FUNCTION klasse_private.finance_gateway_evidence_allowed(p_intent_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $gateway$
 SELECT EXISTS (
  SELECT 1 FROM public.finance_payment_intents i
  JOIN public.payment_references r ON r.school_id=i.escola_id AND r.obligation_id=i.mensalidade_id AND r.amount=i.amount AND r.currency='AOA'
  JOIN public.school_payment_providers p ON p.id=r.provider_id AND p.school_id=r.school_id AND p.status='active'
  JOIN public.payment_provider_events e ON e.provider_id=p.id AND e.school_id=p.school_id AND e.idempotency_key=i.dedupe_key
  WHERE i.id=p_intent_id AND i.currency='AOA' AND i.method='referencia' AND i.amount>0
    AND i.amount::text NOT IN ('NaN','Infinity','-Infinity')
    AND i.external_ref IS NOT NULL AND i.external_ref<>'' AND i.dedupe_key=p.provider_type||':'||i.external_ref
    AND e.event_type='payment' AND e.status IN ('pending','processing','processed')
    AND e.provider_event_id=i.external_ref
    AND CASE WHEN jsonb_typeof(e.payload->'amount') IN ('number','string') AND (e.payload->>'amount') ~ '^[0-9]+(\.[0-9]{1,2})?$'
          THEN (e.payload->>'amount')::numeric=i.amount ELSE false END
    AND ((p.provider_type='appypay' AND r.provider_reference_id=i.external_ref
       AND e.payload->>'id'=i.external_ref AND e.payload->>'merchantTransactionId'=r.provider_payload->>'merchant_id'
       AND e.payload->'responseStatus'->>'source'='REF' AND e.payload->'responseStatus'->>'successful'='true'
       AND e.payload->'responseStatus'->>'status'='Success' AND e.payload->'responseStatus'->>'code'='100')
      OR (p.provider_type='proxypay' AND r.provider_reference_id=e.payload->>'reference_id'
       AND coalesce(e.payload->>'id',e.payload->>'transaction_id')=i.external_ref))
 );
$gateway$;
REVOKE ALL ON FUNCTION klasse_private.finance_gateway_evidence_allowed(uuid) FROM PUBLIC,anon,authenticated;
GRANT USAGE ON SCHEMA klasse_private TO service_role;
GRANT EXECUTE ON FUNCTION klasse_private.finance_gateway_evidence_allowed(uuid) TO service_role;

CREATE OR REPLACE FUNCTION klasse_private.financeiro_settle_pagamento_core(p_escola_id uuid, p_pagamento_id uuid, p_settle_meta jsonb, p_bank_tx_id uuid)
 RETURNS pagamentos
 LANGUAGE plpgsql
 SECURITY INVOKER
 SET search_path TO 'pg_catalog', 'public', 'auth', 'extensions'
AS $function$
DECLARE
  v_actor uuid := public.safe_auth_uid();
  v_row public.pagamentos%ROWTYPE;
  v_ordem jsonb;
  v_machine boolean := current_setting('role',true)='service_role' AND coalesce(auth.role(),'')='service_role';
  v_intent public.finance_payment_intents%ROWTYPE;
BEGIN
  IF NOT coalesce(v_machine,false) THEN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'AUTH: not_authenticated';
  END IF;

  IF NOT public.is_super_admin()
     AND NOT public.user_has_role_in_school(
       p_escola_id,
       ARRAY['secretaria','financeiro','secretaria_financeiro','admin_financeiro','admin_escola','admin','staff_admin']
     ) THEN
    RAISE EXCEPTION 'AUTH: forbidden';
  END IF;

  IF NOT coalesce(klasse_private.finance_radar_view_allowed(p_escola_id),false) THEN
    RAISE EXCEPTION 'AUTH: forbidden' USING ERRCODE='42501';
  END IF;

  END IF;

  SELECT * INTO v_row FROM public.pagamentos WHERE escola_id=p_escola_id AND id=p_pagamento_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'DATA: pagamento não encontrado'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('financeiro:student:'||v_row.escola_id::text||':'||v_row.aluno_id::text,0));
  SELECT * INTO v_row FROM public.pagamentos WHERE escola_id=p_escola_id AND id=p_pagamento_id FOR UPDATE;

  IF NOT FOUND OR v_row.escola_id IS DISTINCT FROM p_escola_id THEN
    RAISE EXCEPTION 'DATA: pagamento não encontrado';
  END IF;

  IF coalesce(v_machine,false) THEN
    SELECT * INTO v_intent FROM public.finance_payment_intents i
      WHERE i.escola_id=p_escola_id AND i.dedupe_key=v_row.idempotency_key
        AND i.mensalidade_id=v_row.mensalidade_id AND i.external_ref=v_row.gateway_ref
        AND i.amount=v_row.valor_pago AND i.status IN ('pending','confirmed');
    IF NOT FOUND OR v_row.metodo<>'mcx' OR v_row.created_by IS NOT NULL
      OR NOT coalesce(klasse_private.finance_gateway_evidence_allowed(v_intent.id),false)
    THEN RAISE EXCEPTION 'AUTH: gateway evidence required' USING ERRCODE='42501'; END IF;
  ELSIF v_row.status='pending' AND (v_row.created_by IS NULL OR v_row.created_by=v_actor) THEN
    -- A bank import supplies the separate, immutable first actor. No caller
    -- supplied "confirmed_by" or origin flag is itself proof of segregation.
    IF NOT EXISTS (SELECT 1 FROM public.financeiro_transacoes_importadas t
       JOIN public.conciliacao_uploads u ON u.id=t.import_id AND u.escola_id=t.escola_id
       WHERE t.escola_id=p_escola_id AND t.id=p_bank_tx_id AND v_row.idempotency_key='conciliacao:transacao:'||t.id::text
         AND t.status='pendente' AND t.tipo='credito' AND t.valor=v_row.valor_pago
         AND u.uploaded_by IS NOT NULL AND u.uploaded_by<>v_actor
         AND v_row.reference IS NOT DISTINCT FROM nullif(btrim(t.referencia),''))
    THEN RAISE EXCEPTION 'AUTH: self_approval_not_allowed' USING ERRCODE='42501'; END IF;
  END IF;

  IF v_row.status='settled' THEN
    IF v_row.mensalidade_id IS NOT NULL THEN
      PERFORM public.financeiro_aplicar_pagamento_existente(v_row.id,v_actor);
    END IF;
    RETURN v_row;
  END IF;

  IF v_row.status <> 'pending' THEN
    RAISE EXCEPTION 'STATE: pagamento não está pendente';
  END IF;

  IF v_row.mensalidade_id IS NOT NULL THEN
    v_ordem := public.financeiro_validar_ordem_pagamento_mensalidade(
      v_row.escola_id,v_row.aluno_id,v_row.mensalidade_id
    );
    IF COALESCE((v_ordem->>'ok')::boolean,false) IS NOT TRUE THEN
      RAISE EXCEPTION '%',COALESCE(v_ordem->>'message','Existe uma mensalidade anterior em aberto.');
    END IF;
  END IF;

  UPDATE public.pagamentos
  SET status='settled',
      settled_at=now(),
      settled_by=v_actor,
      updated_at=now(),
      meta=COALESCE(meta,'{}'::jsonb) ||
        jsonb_build_object('settle_meta',COALESCE(p_settle_meta,'{}'::jsonb))
  WHERE id=v_row.id
  RETURNING * INTO v_row;

  IF v_row.mensalidade_id IS NOT NULL THEN
    PERFORM public.financeiro_aplicar_pagamento_existente(v_row.id,v_actor);
  END IF;

  RETURN v_row;
END;
$function$;

REVOKE ALL ON FUNCTION klasse_private.financeiro_settle_pagamento_core(uuid,uuid,jsonb,uuid) FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION public.financeiro_settle_pagamento(p_escola_id uuid,p_pagamento_id uuid,p_settle_meta jsonb DEFAULT '{}'::jsonb)
RETURNS public.pagamentos LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $settle$
BEGIN
 RETURN klasse_private.financeiro_settle_pagamento_core(p_escola_id,p_pagamento_id,p_settle_meta,NULL);
END;
$settle$;

CREATE OR REPLACE FUNCTION public.validar_pagamento(p_pagamento_id uuid, p_aprovado boolean, p_mensagem_secretaria text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth', 'extensions'
AS $function$
DECLARE
  v_actor_id uuid := public.safe_auth_uid();
  v_escola_id uuid := public.current_tenant_escola_id();
  v_pagamento public.pagamentos%ROWTYPE;
  v_intent public.pagamento_intents%ROWTYPE;
  v_apply jsonb;
BEGIN
  IF v_actor_id IS NULL OR v_escola_id IS NULL THEN
    RAISE EXCEPTION 'AUTH: not_authenticated_or_tenant_not_resolved';
  END IF;

  IF NOT public.user_has_role_in_school(
    v_escola_id,
    ARRAY['secretaria','financeiro','secretaria_financeiro','admin_financeiro','admin_escola','admin','staff_admin']
  ) THEN
    RAISE EXCEPTION 'AUTH: forbidden';
  END IF;

  IF NOT coalesce(klasse_private.finance_radar_view_allowed(v_escola_id),false) THEN
    RAISE EXCEPTION 'AUTH: forbidden' USING ERRCODE='42501';
  END IF;
  IF p_aprovado IS NULL THEN RAISE EXCEPTION 'DATA: decisão obrigatória'; END IF;

  SELECT * INTO v_pagamento FROM public.pagamentos WHERE escola_id=v_escola_id AND id=p_pagamento_id;
  IF FOUND THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('financeiro:student:'||v_pagamento.escola_id::text||':'||v_pagamento.aluno_id::text,0));
    SELECT * INTO v_pagamento FROM public.pagamentos WHERE escola_id=v_escola_id AND id=p_pagamento_id FOR UPDATE;
  END IF;

  IF FOUND THEN
    IF v_pagamento.escola_id IS DISTINCT FROM v_escola_id THEN
      RAISE EXCEPTION 'AUTH: cross_tenant_forbidden';
    END IF;

    IF v_pagamento.mensalidade_id IS NULL AND NOT EXISTS (
      SELECT 1 FROM public.servico_pedidos p WHERE p.escola_id=v_escola_id AND p.aluno_id=v_pagamento.aluno_id
      AND p.id::text=coalesce(v_pagamento.meta->>'pedido_id',v_pagamento.meta->>'servico_pedido_id')
      AND p.status IN ('pending_payment','granted')
    ) THEN RAISE EXCEPTION 'DATA: pagamento sem obrigação associada'; END IF;

    IF v_pagamento.status='pending' AND (v_pagamento.created_by IS NULL OR v_pagamento.created_by=v_actor_id) THEN
      RAISE EXCEPTION 'AUTH: self_approval_not_allowed' USING ERRCODE='42501';
    END IF;

    IF NOT p_aprovado THEN
      IF COALESCE(NULLIF(btrim(p_mensagem_secretaria),''),'')='' THEN
        RAISE EXCEPTION 'DATA: mensagem de rejeição obrigatória';
      END IF;

      IF v_pagamento.status='rejected' THEN
        RETURN jsonb_build_object(
          'ok',true,'idempotent',true,'status','rejected','pagamento_id',v_pagamento.id
        );
      END IF;

      IF v_pagamento.status <> 'pending' THEN
        RAISE EXCEPTION 'STATE: apenas pagamento pendente pode ser rejeitado';
      END IF;

      UPDATE public.pagamentos
      SET status='rejected',
          updated_at=now(),
          meta=COALESCE(meta,'{}'::jsonb) ||
            jsonb_build_object(
              'validacao',
              jsonb_build_object(
                'aprovado',false,
                'validator_user_id',v_actor_id,
                'validated_at',now(),
                'mensagem_secretaria',p_mensagem_secretaria
              )
            )
      WHERE id=v_pagamento.id;

      RETURN jsonb_build_object(
        'ok',true,'idempotent',false,'status','rejected','pagamento_id',v_pagamento.id
      );
    END IF;

    IF v_pagamento.status NOT IN ('pending','settled') THEN
      RAISE EXCEPTION 'STATE: pagamento não pode ser aprovado no estado actual';
    END IF;
    DECLARE v_retry boolean := v_pagamento.status='settled';
    BEGIN
      SELECT * INTO v_pagamento FROM public.financeiro_settle_pagamento(v_escola_id,v_pagamento.id,jsonb_build_object('origem','validacao_recebimentos'));
      IF NOT v_retry THEN
        UPDATE public.pagamentos SET meta=coalesce(meta,'{}'::jsonb)||jsonb_build_object('validacao',
          jsonb_build_object('aprovado',true,'validator_user_id',v_actor_id,'validated_at',now()))
        WHERE id=v_pagamento.id AND escola_id=v_escola_id;
      END IF;
      IF v_pagamento.mensalidade_id IS NOT NULL THEN
        SELECT jsonb_build_object('mensalidade_status',m.status,'valor_pago_total',m.valor_pago_total,'alocacao_id',a.id,
          'fiscal_documento_origem_id',a.fiscal_documento_origem_id,'requires_rc',a.fiscal_documento_origem_id IS NOT NULL,
          'valor_bruto_aoa',a.valor_bruto_aoa,'valor_liquido_aoa',a.valor_liquido_aoa,'valor_imposto_aoa',a.valor_imposto_aoa)
        INTO v_apply FROM public.mensalidades m JOIN public.financeiro_pagamento_alocacoes a ON a.mensalidade_id=m.id AND a.escola_id=m.escola_id
        WHERE m.id=v_pagamento.mensalidade_id AND m.escola_id=v_escola_id AND a.pagamento_id=v_pagamento.id AND a.natureza='aplicacao';
      END IF;
      RETURN jsonb_build_object('ok',true,'idempotent',v_retry,
        'status',CASE WHEN v_pagamento.mensalidade_id IS NULL OR v_apply->>'mensalidade_status'='pago' THEN 'approved' ELSE 'approved_parcial' END,
        'pagamento_id',v_pagamento.id,'allocation',v_apply);
    END;
  END IF;

  SELECT *
    INTO v_intent
  FROM public.pagamento_intents
  WHERE id=p_pagamento_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'DATA: Pagamento não encontrado.';
  END IF;

  IF v_intent.escola_id IS DISTINCT FROM v_escola_id THEN
    RAISE EXCEPTION 'AUTH: cross_tenant_forbidden';
  END IF;

  IF v_intent.status='pending' AND (v_intent.created_by IS NULL OR v_intent.created_by=v_actor_id) THEN
    RAISE EXCEPTION 'AUTH: self_approval_not_allowed' USING ERRCODE='42501';
  END IF;

  IF NOT p_aprovado THEN
    IF COALESCE(NULLIF(btrim(p_mensagem_secretaria),''),'')='' THEN
      RAISE EXCEPTION 'DATA: mensagem de rejeição obrigatória';
    END IF;

    IF v_intent.status='failed' THEN
      RETURN jsonb_build_object(
        'ok',true,'idempotent',true,'status','rejected','pagamento_id',p_pagamento_id
      );
    END IF;
    IF v_intent.status <> 'pending' THEN
      RAISE EXCEPTION 'STATE: apenas comprovativo de serviço pendente pode ser rejeitado';
    END IF;

    UPDATE public.pagamento_intents
    SET status='failed',
        meta=COALESCE(meta,'{}'::jsonb) ||
          jsonb_build_object(
            'reject_reason',p_mensagem_secretaria,
            'validated_at',now(),
            'validator_user_id',v_actor_id
          )
    WHERE id=p_pagamento_id;

    UPDATE public.servico_pedidos
    SET status='canceled'
    WHERE id=v_intent.servico_pedido_id;

    RETURN jsonb_build_object(
      'ok',true,'status','rejected','pagamento_id',p_pagamento_id
    );
  END IF;

  IF v_intent.status='settled' THEN
    RETURN jsonb_build_object(
      'ok',true,'idempotent',true,'status','approved','pagamento_id',p_pagamento_id
    );
  END IF;

  IF v_intent.status <> 'pending' THEN
    RAISE EXCEPTION 'STATE: apenas comprovativo de serviço pendente pode ser aprovado';
  END IF;

  UPDATE public.pagamento_intents
  SET status='settled',
      settled_at=now(),
      meta=COALESCE(meta,'{}'::jsonb) ||
        jsonb_build_object(
          'confirmed_via','portal_validacao_recebimentos',
          'validated_at',now(),
          'validator_user_id',v_actor_id
        )
  WHERE id=p_pagamento_id;

  UPDATE public.servico_pedidos
  SET status='granted'
  WHERE id=v_intent.servico_pedido_id;

  RETURN jsonb_build_object(
    'ok',true,'idempotent',false,'status','approved','pagamento_id',p_pagamento_id
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.validar_lote_pagamentos(p_pagamento_id uuid, p_aprovado boolean, p_mensagem_secretaria text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_school uuid := public.current_tenant_escola_id();
  v_student uuid;
  v_lote text;
  v_proof text;
  v_batch text;
  v_row record;
  v_result jsonb;
  v_results jsonb := '[]'::jsonb;
  v_count integer := 0;
BEGIN
  IF public.safe_auth_uid() IS NULL OR v_school IS NULL OR NOT public.user_has_role_in_school(v_school,ARRAY['secretaria','financeiro','secretaria_financeiro','admin_financeiro','admin_escola','admin','staff_admin']) THEN
    RAISE EXCEPTION 'AUTH: forbidden';
  END IF;
  SELECT aluno_id,NULLIF(meta->>'lote_id',''),evidence_url,NULLIF(meta->>'batch_idempotency_key','') INTO v_student,v_lote,v_proof,v_batch
  FROM public.pagamentos WHERE id=p_pagamento_id AND escola_id=v_school;
  IF FOUND THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('financeiro:student:'||v_school::text||':'||v_student::text,0));
    IF v_batch IS NOT NULL AND EXISTS(SELECT 1 FROM public.pagamentos WHERE escola_id=v_school AND aluno_id=v_student AND meta->>'batch_idempotency_key'=v_batch AND evidence_url IS DISTINCT FROM v_proof) THEN RAISE EXCEPTION 'STATE: comprovativos divergentes no checkout'; END IF;
    IF v_lote IS NOT NULL AND EXISTS (SELECT 1 FROM public.pagamentos WHERE escola_id=v_school AND aluno_id=v_student AND meta->>'lote_id'=v_lote AND evidence_url IS DISTINCT FROM v_proof) THEN
      RAISE EXCEPTION 'STATE: comprovativos divergentes no lote';
    END IF;
    FOR v_row IN
      SELECT p.id FROM public.pagamentos p LEFT JOIN public.mensalidades m ON m.id=p.mensalidade_id AND m.escola_id=p.escola_id
      WHERE p.escola_id=v_school AND p.aluno_id=v_student
        AND (p.id=p_pagamento_id OR (v_lote IS NOT NULL AND p.meta->>'lote_id'=v_lote) OR (v_batch IS NOT NULL AND p.meta->>'batch_idempotency_key'=v_batch))
      ORDER BY m.data_vencimento NULLS LAST,p.id FOR UPDATE OF p
    LOOP
      v_result := public.validar_pagamento(v_row.id,p_aprovado,p_mensagem_secretaria);
      IF NOT COALESCE((v_result->>'ok')::boolean,false) THEN RAISE EXCEPTION 'DATA: falha ao validar lote'; END IF;
      v_results := v_results || jsonb_build_array(v_result);
      v_count := v_count+1;
    END LOOP;
  ELSIF EXISTS (SELECT 1 FROM public.pagamento_intents WHERE id=p_pagamento_id AND escola_id=v_school) THEN
    v_result := public.validar_pagamento(p_pagamento_id,p_aprovado,p_mensagem_secretaria);
    IF NOT COALESCE((v_result->>'ok')::boolean,false) THEN RAISE EXCEPTION 'DATA: falha ao validar serviço'; END IF;
    v_results := jsonb_build_array(v_result);
    v_count := 1;
  ELSE
    RAISE EXCEPTION 'DATA: pagamento não encontrado';
  END IF;
  IF v_count=0 THEN RAISE EXCEPTION 'DATA: pagamento não encontrado'; END IF;
  RETURN jsonb_build_object('ok',true,'lote_id',v_lote,'quantidade',v_count,'aprovado',p_aprovado,'resultados',v_results);
END;
$function$;

CREATE OR REPLACE FUNCTION public.reverter_pagamento_realizado(p_pagamento_id uuid, p_motivo text, p_idempotency_key text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth', 'extensions'
AS $function$
DECLARE
  v_actor_id uuid := public.safe_auth_uid();
  v_escola_id uuid := public.current_tenant_escola_id();
  v_pagamento public.pagamentos%ROWTYPE;
  v_mensalidade public.mensalidades%ROWTYPE;
  v_motivo text := NULLIF(btrim(p_motivo),'');
  v_idem text := NULLIF(btrim(p_idempotency_key),'');
  v_reversao public.financeiro_pagamento_reversoes%ROWTYPE;
  v_app public.financeiro_pagamento_alocacoes%ROWTYPE;
  v_rev_alloc_id uuid;
  v_estorno_id uuid;
  v_expected numeric(18,2);
  v_paid_before numeric(18,2);
  v_paid_after numeric(18,2);
  v_status_after text;
BEGIN
  IF v_actor_id IS NULL OR v_escola_id IS NULL THEN
    RAISE EXCEPTION 'AUTH: not_authenticated_or_tenant_not_resolved';
  END IF;

  IF v_motivo IS NULL THEN
    RAISE EXCEPTION 'DATA: motivo obrigatório para reversão';
  END IF;

  IF v_idem IS NULL THEN
    RAISE EXCEPTION 'DATA: idempotency_key obrigatória para reversão';
  END IF;

  IF NOT public.user_has_role_in_school(
    v_escola_id,
    ARRAY['secretaria','financeiro','admin_financeiro','secretaria_financeiro','admin_escola','admin','staff_admin']
  ) THEN
    RAISE EXCEPTION 'AUTH: forbidden';
  END IF;

  IF NOT coalesce(klasse_private.finance_radar_view_allowed(v_escola_id),false) THEN
    RAISE EXCEPTION 'AUTH: forbidden' USING ERRCODE='42501';
  END IF;

  SELECT *
    INTO v_pagamento
  FROM public.pagamentos
  WHERE id=p_pagamento_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'DATA: pagamento não encontrado';
  END IF;

  IF v_pagamento.escola_id IS DISTINCT FROM v_escola_id THEN
    RAISE EXCEPTION 'AUTH: cross_tenant_forbidden';
  END IF;

  SELECT *
    INTO v_reversao
  FROM public.financeiro_pagamento_reversoes
  WHERE escola_id=v_escola_id AND pagamento_id=v_pagamento.id
  LIMIT 1;

  IF FOUND THEN
    IF v_reversao.idempotency_key IS DISTINCT FROM v_idem OR v_reversao.motivo IS DISTINCT FROM v_motivo THEN
      RAISE EXCEPTION 'STATE: reversal_idempotency_conflict' USING ERRCODE='23505';
    END IF;
    RETURN jsonb_build_object(
      'ok',true,
      'idempotent',true,
      'pagamento_id',v_pagamento.id,
      'reversao_id',v_reversao.id,
      'status',v_pagamento.status
    );
  END IF;

  IF EXISTS (SELECT 1 FROM public.financeiro_pagamento_reversoes r
    WHERE r.idempotency_key=v_idem AND r.pagamento_id<>v_pagamento.id) THEN
    RAISE EXCEPTION 'STATE: reversal_idempotency_conflict' USING ERRCODE='23505';
  END IF;
  IF v_pagamento.status NOT IN ('settled','concluido','pago') THEN
    RAISE EXCEPTION 'STATE: apenas pagamentos realizados podem ser revertidos';
  END IF;

  INSERT INTO public.financeiro_pagamento_reversoes (
    escola_id,pagamento_id,motivo,idempotency_key,created_by,metadata
  )
  VALUES (
    v_pagamento.escola_id,v_pagamento.id,v_motivo,v_idem,v_actor_id,
    jsonb_build_object(
      'payment_status_before',v_pagamento.status,
      'valor_pago',v_pagamento.valor_pago,
      'fiscal_documento_id',v_pagamento.fiscal_documento_id,
      'fiscal_action_required',v_pagamento.fiscal_documento_id IS NOT NULL,
      'fiscal_action_owner','BILL-010'
    )
  )
  RETURNING * INTO v_reversao;

  FOR v_app IN
    SELECT a.*
    FROM public.financeiro_pagamento_alocacoes a
    WHERE a.pagamento_id=v_pagamento.id
      AND a.natureza='aplicacao'
      AND NOT EXISTS (
        SELECT 1
        FROM public.financeiro_pagamento_alocacoes r
        WHERE r.alocacao_origem_id=a.id
          AND r.natureza='reversao'
      )
    ORDER BY a.created_at,a.id
    FOR UPDATE
  LOOP
    INSERT INTO public.financeiro_pagamento_alocacoes (
      escola_id,pagamento_id,mensalidade_id,fiscal_documento_origem_id,
      natureza,alocacao_origem_id,valor_bruto_aoa,valor_liquido_aoa,
      valor_imposto_aoa,idempotency_key,metadata,created_by
    )
    VALUES (
      v_app.escola_id,v_app.pagamento_id,v_app.mensalidade_id,
      v_app.fiscal_documento_origem_id,'reversao',v_app.id,
      v_app.valor_bruto_aoa,v_app.valor_liquido_aoa,v_app.valor_imposto_aoa,
      format('reversao:%s:alocacao:%s:v1',v_reversao.id,v_app.id),
      jsonb_build_object(
        'reversao_id',v_reversao.id,
        'motivo',v_motivo
      ),
      v_actor_id
    )
    RETURNING id INTO v_rev_alloc_id;

    IF v_app.mensalidade_id IS NOT NULL THEN
      SELECT *
        INTO v_mensalidade
      FROM public.mensalidades
      WHERE id=v_app.mensalidade_id
      FOR UPDATE;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'DATA: mensalidade da alocação não encontrada';
      END IF;

      v_expected := round(COALESCE(v_mensalidade.valor_previsto,v_mensalidade.valor,0)::numeric,2);
      v_paid_before := round(COALESCE(v_mensalidade.valor_pago_total,0)::numeric,2);

      IF v_paid_before + 0.01 < v_app.valor_bruto_aoa THEN
        RAISE EXCEPTION 'STATE: mensalidade possui saldo pago inferior à alocação a reverter';
      END IF;

      v_paid_after := GREATEST(round(v_paid_before-v_app.valor_bruto_aoa,2),0);
      v_status_after := CASE
        WHEN v_paid_after <= 0 THEN 'pendente'
        WHEN v_paid_after >= v_expected-0.01 THEN 'pago'
        ELSE 'pago_parcial'
      END;

      UPDATE public.mensalidades
      SET
        status=v_status_after,
        valor_pago_total=v_paid_after,
        data_pagamento_efetiva=CASE
          WHEN v_paid_after<=0 THEN NULL ELSE data_pagamento_efetiva
        END,
        metodo_pagamento=CASE
          WHEN v_paid_after<=0 THEN NULL ELSE metodo_pagamento
        END,
        observacao=concat_ws(
          ' ',
          NULLIF(observacao,''),
          '[REVERSAO_PAGAMENTO]',
          v_motivo
        ),
        updated_at=now(),
        updated_by=v_actor_id
      WHERE id=v_mensalidade.id;

      INSERT INTO public.financeiro_estornos (
        escola_id,mensalidade_id,valor,motivo,created_by,
        pagamento_id,alocacao_id,reversao_id,idempotency_key
      )
      VALUES (
        v_pagamento.escola_id,
        v_mensalidade.id,
        v_app.valor_bruto_aoa,
        v_motivo,
        v_actor_id,
        v_pagamento.id,
        v_rev_alloc_id,
        v_reversao.id,
        format('reversao:%s:mensalidade:%s:v1',v_reversao.id,v_mensalidade.id)
      )
      RETURNING id INTO v_estorno_id;
    END IF;
  END LOOP;

  UPDATE public.pagamentos
  SET
    status='voided',
    updated_at=now(),
    meta=COALESCE(meta,'{}'::jsonb) ||
      jsonb_build_object(
        'reversao',
        jsonb_build_object(
          'reversao_id',v_reversao.id,
          'motivo',v_motivo,
          'actor_id',v_actor_id,
          'reversed_at',now(),
          'idempotency_key',v_idem
        )
      )
  WHERE id=v_pagamento.id;

  INSERT INTO public.audit_logs (
    escola_id,actor_id,action,entity,entity_id,portal,details,before,after
  )
  VALUES (
    v_pagamento.escola_id,
    v_actor_id,
    'PAGAMENTO_REVERTIDO',
    'pagamentos',
    v_pagamento.id::text,
    'financeiro',
    jsonb_build_object(
      'reversao_id',v_reversao.id,
      'motivo',v_motivo,
      'valor_revertido',v_pagamento.valor_pago
    ),
    jsonb_build_object(
      'status',v_pagamento.status,
      'settled_at',v_pagamento.settled_at,
      'settled_by',v_pagamento.settled_by
    ),
    jsonb_build_object(
      'status','voided',
      'reversao_id',v_reversao.id
    )
  );

  RETURN jsonb_build_object(
    'ok',true,
    'idempotent',false,
    'pagamento_id',v_pagamento.id,
    'reversao_id',v_reversao.id,
    'status','voided'
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.confirmar_conciliacao_transacao(p_escola_id uuid, p_transacao_id uuid, p_aluno_id uuid, p_mensalidade_id uuid DEFAULT NULL::uuid, p_user_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth', 'extensions'
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_tx public.financeiro_transacoes_importadas%ROWTYPE;
  v_upload public.conciliacao_uploads%ROWTYPE;
  v_payment public.pagamentos%ROWTYPE;
  v_method public.pagamento_metodo;
  v_proof text;
  v_key text;
BEGIN
  IF v_actor IS NULL OR (p_user_id IS NOT NULL AND p_user_id IS DISTINCT FROM v_actor)
     OR NOT coalesce(klasse_private.finance_radar_view_allowed(p_escola_id),false)
     OR NOT coalesce(public.user_has_role_in_school(p_escola_id,ARRAY['secretaria','financeiro','secretaria_financeiro','admin_financeiro','admin_escola','admin','staff_admin']),false)
  THEN RAISE EXCEPTION 'AUTH: forbidden' USING ERRCODE='42501'; END IF;
  SELECT * INTO v_tx FROM public.financeiro_transacoes_importadas
  WHERE escola_id=p_escola_id AND id=p_transacao_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'DATA: transação não encontrada'; END IF;
  v_key := 'conciliacao:transacao:'||v_tx.id::text;
  IF v_tx.status='conciliado' THEN
    SELECT * INTO v_payment FROM public.pagamentos
      WHERE escola_id=p_escola_id AND idempotency_key=v_key;
    IF FOUND AND v_payment.aluno_id IS NOT DISTINCT FROM p_aluno_id
       AND v_payment.mensalidade_id IS NOT DISTINCT FROM p_mensalidade_id AND v_payment.status='settled' THEN
      RETURN jsonb_build_object('ok',true,'idempotent',true,'pagamento_id',v_payment.id,'data',to_jsonb(v_payment));
    END IF;
    RAISE EXCEPTION 'STATE: transação já conciliada; reconciliação histórica necessária';
  END IF;
  IF v_tx.status IS DISTINCT FROM 'pendente' OR v_tx.tipo IS DISTINCT FROM 'credito'
     OR v_tx.valor IS NULL OR v_tx.valor::text IN ('NaN','Infinity','-Infinity') OR round(v_tx.valor,2)<=0
  THEN RAISE EXCEPTION 'STATE: movimento não elegível para conciliação'; END IF;
  SELECT * INTO v_upload FROM public.conciliacao_uploads WHERE escola_id=p_escola_id AND id=v_tx.import_id FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'DATA: origem bancária não encontrada'; END IF;
  -- The bank statement submitter and the reconciliation reviewer are distinct.
  IF v_upload.uploaded_by IS NULL OR v_upload.uploaded_by=v_actor THEN
    RAISE EXCEPTION 'AUTH: self_approval_not_allowed' USING ERRCODE='42501';
  END IF;
  v_method := CASE WHEN nullif(btrim(v_tx.referencia),'') IS NULL THEN 'transfer'::public.pagamento_metodo ELSE 'tpa'::public.pagamento_metodo END;
  v_proof := CASE WHEN v_method='transfer' THEN coalesce(nullif(v_upload.storage_path,''),nullif(v_upload.file_path,'')) ELSE NULL END;
  SELECT * INTO v_payment FROM public.financeiro_registrar_pagamento_secretaria(
    p_escola_id,p_aluno_id,p_mensalidade_id,v_tx.valor,v_method,
    nullif(btrim(v_tx.referencia),''),v_proof,NULL,
    jsonb_build_object('origem','conciliacao','idempotency_key',v_key,'transacao_id',v_tx.id,'banco',v_tx.banco,'conta',v_tx.conta)
  );
  SELECT * INTO v_payment FROM klasse_private.financeiro_settle_pagamento_core(
    p_escola_id,v_payment.id,jsonb_build_object('origem','conciliacao','idempotency_key',v_key,'transacao_id',v_tx.id),v_tx.id
  );
  IF v_payment.status IS DISTINCT FROM 'settled' THEN RAISE EXCEPTION 'STATE: liquidação não concluída'; END IF;
  UPDATE public.financeiro_transacoes_importadas
     SET status='conciliado', aluno_match_details=coalesce(aluno_match_details,'{}'::jsonb)||
       jsonb_build_object('mensalidadeConciliadaId',p_mensalidade_id,'pagamentoId',v_payment.id),
       updated_at=now(),updated_by=v_actor
   WHERE escola_id=p_escola_id AND id=v_tx.id;
  INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details)
   VALUES(p_escola_id,v_actor,'CONCILIACAO_TRANSACAO_CONFIRMADA','financeiro_transacoes_importadas',v_tx.id::text,'financeiro',
   jsonb_build_object('aluno_id',p_aluno_id,'mensalidade_id',p_mensalidade_id,'valor_transacao',v_tx.valor,'pagamento_id',v_payment.id));
  RETURN jsonb_build_object('ok',true,'idempotent',false,'pagamento_id',v_payment.id,'data',to_jsonb(v_payment));
END;
$function$;

CREATE OR REPLACE FUNCTION public.finance_confirm_payment(p_intent_id uuid,p_dedupe_key_override text DEFAULT NULL::text)
RETURNS public.finance_payment_intents LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $gateway$
DECLARE v_intent public.finance_payment_intents%ROWTYPE; v_payment public.pagamentos%ROWTYPE; v_month public.mensalidades%ROWTYPE;
BEGIN
 IF current_setting('role',true) IS DISTINCT FROM 'service_role' OR coalesce(auth.role(),'')<>'service_role'
 THEN RAISE EXCEPTION 'AUTH: gateway worker required' USING ERRCODE='42501'; END IF;
 SELECT * INTO v_intent FROM public.finance_payment_intents WHERE id=p_intent_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'GATEWAY_INTENT_NOT_FOUND'; END IF;
 IF p_dedupe_key_override IS NOT NULL AND p_dedupe_key_override IS DISTINCT FROM v_intent.dedupe_key THEN RAISE EXCEPTION 'GATEWAY_KEY_CONFLICT'; END IF;
 IF NOT coalesce(klasse_private.finance_gateway_evidence_allowed(v_intent.id),false) THEN RAISE EXCEPTION 'GATEWAY_EVIDENCE_REQUIRED'; END IF;
 IF v_intent.status='confirmed' THEN RETURN v_intent; END IF;
 IF v_intent.status<>'pending' THEN RAISE EXCEPTION 'GATEWAY_INTENT_INVALID'; END IF;
 SELECT * INTO v_month FROM public.mensalidades WHERE id=v_intent.mensalidade_id AND escola_id=v_intent.escola_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'APPYPAY_BALANCE_CHANGED'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('financeiro:student:'||v_month.escola_id::text||':'||v_month.aluno_id::text,0));
 SELECT * INTO v_month FROM public.mensalidades WHERE id=v_intent.mensalidade_id AND escola_id=v_intent.escola_id FOR UPDATE;
 IF NOT FOUND OR v_month.status NOT IN ('pendente','pago_parcial')
 OR round(coalesce(v_month.valor_previsto,v_month.valor,0)-coalesce(v_month.valor_pago_total,0),2)<>v_intent.amount
 OR (v_intent.aluno_id IS NOT NULL AND v_intent.aluno_id IS DISTINCT FROM v_month.aluno_id)
 THEN RAISE EXCEPTION 'APPYPAY_BALANCE_CHANGED'; END IF;
 -- Do not directly settle or change a receivable. Only create a pending
 -- record bound to verified provider evidence and invoke the canonical writer.
 INSERT INTO public.pagamentos(escola_id,aluno_id,mensalidade_id,valor_pago,metodo,metodo_pagamento,status,reference,gateway_ref,transacao_id_externo,idempotency_key,meta)
 VALUES(v_intent.escola_id,v_month.aluno_id,v_month.id,v_intent.amount,'mcx','multicaixa','pending',v_intent.external_ref,v_intent.external_ref,v_intent.external_ref,v_intent.dedupe_key,
 jsonb_build_object('origem','gateway_verified','provider_intent_id',v_intent.id,'idempotency_key',v_intent.dedupe_key))
 ON CONFLICT(escola_id,idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING RETURNING * INTO v_payment;
 IF NOT FOUND THEN SELECT * INTO v_payment FROM public.pagamentos WHERE escola_id=v_intent.escola_id AND idempotency_key=v_intent.dedupe_key; END IF;
 IF v_payment.id IS NULL OR v_payment.aluno_id IS DISTINCT FROM v_month.aluno_id OR v_payment.mensalidade_id IS DISTINCT FROM v_month.id
 OR v_payment.valor_pago IS DISTINCT FROM v_intent.amount OR v_payment.gateway_ref IS DISTINCT FROM v_intent.external_ref
 THEN RAISE EXCEPTION 'GATEWAY_KEY_CONFLICT'; END IF;
 SELECT * INTO v_payment FROM public.financeiro_settle_pagamento(v_intent.escola_id,v_payment.id,jsonb_build_object('origem','gateway_verified','provider_intent_id',v_intent.id));
 IF v_payment.status IS DISTINCT FROM 'settled' THEN RAISE EXCEPTION 'GATEWAY_SETTLEMENT_FAILED'; END IF;
 UPDATE public.finance_payment_intents SET status='confirmed',confirmed_at=now(),confirmed_by=NULL WHERE id=v_intent.id AND escola_id=v_intent.escola_id RETURNING * INTO v_intent;
 INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details)
 VALUES(v_intent.escola_id,NULL,'FINANCE_PAYMENT_CONFIRMED','finance_payment_intents',v_intent.id::text,'financeiro',
 jsonb_build_object('intent_id',v_intent.id,'payment_id',v_payment.id,'provider_key',v_intent.dedupe_key));
 INSERT INTO public.outbox_events(escola_id,event_type,dedupe_key,idempotency_key,payload)
 VALUES(v_intent.escola_id,'FINANCE_PAYMENT_CONFIRMED',v_intent.id,'finance_payment_confirmed:'||v_intent.id::text,
 jsonb_build_object('intent_id',v_intent.id,'escola_id',v_intent.escola_id,'mensalidade_id',v_intent.mensalidade_id,'amount',v_intent.amount,'currency',v_intent.currency,'method',v_intent.method))
 ON CONFLICT DO NOTHING;
 RETURN v_intent;
END;
$gateway$;

CREATE OR REPLACE FUNCTION public.appypay_confirm_payment(p_intent_id uuid)
RETURNS public.finance_payment_intents LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $gateway$
BEGIN
 IF current_setting('role',true) IS DISTINCT FROM 'service_role' OR coalesce(auth.role(),'')<>'service_role' THEN RAISE EXCEPTION 'APPYPAY_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.finance_payment_intents i WHERE i.id=p_intent_id AND i.dedupe_key='appypay:'||i.external_ref)
 THEN RAISE EXCEPTION 'APPYPAY_INTENT_INVALID'; END IF;
 RETURN public.finance_confirm_payment(p_intent_id);
END;
$gateway$;
REVOKE EXECUTE ON FUNCTION public.finance_confirm_payment(uuid,text),public.appypay_confirm_payment(uuid),public.appypay_confirm_service_payment(uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.finance_confirm_payment(uuid,text),public.appypay_confirm_payment(uuid),public.appypay_confirm_service_payment(uuid,text) TO service_role;
REVOKE INSERT,UPDATE,DELETE,TRUNCATE ON public.finance_payment_intents,public.payment_provider_events,public.payment_references,public.payment_provider_transactions,public.school_payment_providers FROM PUBLIC,anon,authenticated;
-- Session reads are subject to the installed live institutional authority.
-- Provider secrets are never exposed through a user JWT.
CREATE POLICY finance_gateway_provider_read_fence ON public.school_payment_providers AS RESTRICTIVE FOR SELECT TO authenticated USING (klasse_private.finance_radar_view_allowed(school_id));
CREATE POLICY finance_gateway_reference_read_fence ON public.payment_references AS RESTRICTIVE FOR SELECT TO authenticated USING (klasse_private.finance_radar_view_allowed(school_id));
CREATE POLICY finance_gateway_event_read_fence ON public.payment_provider_events AS RESTRICTIVE FOR SELECT TO authenticated USING (klasse_private.finance_radar_view_allowed(school_id));
CREATE POLICY finance_gateway_tx_read_fence ON public.payment_provider_transactions AS RESTRICTIVE FOR SELECT TO authenticated USING (klasse_private.finance_radar_view_allowed(school_id));
CREATE POLICY finance_gateway_intent_read_fence ON public.finance_payment_intents AS RESTRICTIVE FOR SELECT TO authenticated USING (klasse_private.finance_radar_view_allowed(escola_id));
REVOKE SELECT ON public.school_payment_providers FROM PUBLIC,anon,authenticated;
GRANT SELECT(id,school_id,provider_type,status,environment,entity_code,products_enabled,created_at,updated_at,updated_by) ON public.school_payment_providers TO authenticated;

-- No obsolete cash desk RPC may bypass the existing checkout batch.
REVOKE EXECUTE ON FUNCTION public.realizar_pagamento_balcao(uuid,uuid,jsonb,text,numeric) FROM PUBLIC,anon,authenticated,service_role;

DO $post$
BEGIN
 IF has_function_privilege('anon','public.finance_confirm_payment(uuid,text)','EXECUTE')
 OR has_function_privilege('authenticated','public.finance_confirm_payment(uuid,text)','EXECUTE')
 OR has_function_privilege('authenticated','public.appypay_confirm_payment(uuid)','EXECUTE')
 OR has_any_column_privilege('authenticated','public.payment_provider_events','INSERT')
 OR has_any_column_privilege('authenticated','public.finance_payment_intents','UPDATE')
 OR has_any_column_privilege('authenticated','public.payment_references','UPDATE')
 OR has_column_privilege('authenticated','public.school_payment_providers','config','SELECT')
 OR has_function_privilege('authenticated','public.financeiro_aplicar_pagamento_existente(uuid,uuid)','EXECUTE')
 OR NOT has_function_privilege('service_role','public.finance_confirm_payment(uuid,text)','EXECUTE')
 THEN RAISE EXCEPTION 'FINANCE_WRITER_ACL_FAILED'; END IF;
END $post$;
NOTIFY pgrst,'reload schema';
COMMIT;
