-- Exact read-only homologation bodies, synthetic dependencies only.
ALTER TABLE public.pagamentos ADD COLUMN pagamento_intent_id uuid, ADD COLUMN gateway_ref text, ADD COLUMN idempotency_key text;
ALTER TABLE public.pagamento_intents ADD COLUMN terminal_id text;
CREATE TYPE public.pagamento_metodo AS ENUM ('cash','tpa','transfer','mcx','kwik');
CREATE FUNCTION public.financeiro_validar_ordem_pagamento_mensalidade(uuid,uuid,uuid) RETURNS jsonb LANGUAGE sql AS $$SELECT '{"ok":true}'::jsonb$$;

CREATE UNIQUE INDEX identity_fixture_intent_payment ON public.pagamentos(pagamento_intent_id) WHERE pagamento_intent_id IS NOT NULL;
CREATE OR REPLACE FUNCTION public.financeiro_settle_pagamento(p_escola_id uuid, p_pagamento_id uuid, p_settle_meta jsonb DEFAULT '{}'::jsonb)
 RETURNS pagamentos
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth', 'extensions'
AS $function$
DECLARE
  v_actor uuid := public.safe_auth_uid();
  v_row public.pagamentos%ROWTYPE;
  v_ordem jsonb;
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

  SELECT *
    INTO v_row
  FROM public.pagamentos
  WHERE id=p_pagamento_id
  FOR UPDATE;

  IF NOT FOUND OR v_row.escola_id IS DISTINCT FROM p_escola_id THEN
    RAISE EXCEPTION 'DATA: pagamento não encontrado';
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
$function$
;
CREATE OR REPLACE FUNCTION public.registrar_pagamento(p_mensalidade_id uuid, p_metodo_pagamento text, p_observacao text DEFAULT NULL::text, p_valor_pago numeric DEFAULT NULL::numeric, p_promessa_liquidacao date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth', 'extensions'
AS $function$
DECLARE
  v_actor uuid := public.safe_auth_uid();
  v_m public.mensalidades%ROWTYPE;
  v_payment public.pagamentos%ROWTYPE;
  v_valor numeric(18,2);
  v_outstanding numeric(18,2);
  v_metodo public.pagamento_metodo;
  v_legacy text;
  v_apply jsonb;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'AUTH: not_authenticated';
  END IF;

  SELECT *
    INTO v_m
  FROM public.mensalidades
  WHERE id=p_mensalidade_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok',false,'erro','Mensalidade não encontrada.');
  END IF;

  IF NOT public.is_super_admin()
     AND NOT public.user_has_role_in_school(
       v_m.escola_id,
       ARRAY['secretaria','financeiro','secretaria_financeiro','admin_financeiro','admin_escola','admin','staff_admin']
     ) THEN
    RAISE EXCEPTION 'AUTH: forbidden';
  END IF;

  v_outstanding := GREATEST(
    round(COALESCE(v_m.valor_previsto,v_m.valor,0)::numeric - COALESCE(v_m.valor_pago_total,0)::numeric,2),
    0
  );

  v_valor := round(COALESCE(p_valor_pago,v_outstanding)::numeric,2);

  IF v_valor <= 0 THEN
    RETURN jsonb_build_object('ok',false,'erro','Valor de pagamento deve ser maior que zero.');
  END IF;

  IF v_valor > v_outstanding + 0.01 THEN
    RETURN jsonb_build_object('ok',false,'erro','Valor pago excede o saldo da mensalidade.');
  END IF;

  v_metodo := CASE lower(COALESCE(p_metodo_pagamento,''))
    WHEN 'dinheiro' THEN 'cash'::public.pagamento_metodo
    WHEN 'numerario' THEN 'cash'::public.pagamento_metodo
    WHEN 'cash' THEN 'cash'::public.pagamento_metodo
    WHEN 'tpa' THEN 'tpa'::public.pagamento_metodo
    WHEN 'tpa_fisico' THEN 'tpa'::public.pagamento_metodo
    WHEN 'multicaixa' THEN 'mcx'::public.pagamento_metodo
    WHEN 'mcx' THEN 'mcx'::public.pagamento_metodo
    WHEN 'kwik' THEN 'kwik'::public.pagamento_metodo
    ELSE NULL
  END;

  IF v_metodo IS NULL THEN
    RETURN jsonb_build_object(
      'ok',false,
      'erro','Método legado não pode ser liquidado sem evidência; use o fluxo canónico.'
    );
  END IF;

  v_legacy := CASE v_metodo
    WHEN 'cash' THEN 'dinheiro'
    WHEN 'tpa' THEN 'tpa'
    WHEN 'mcx' THEN 'multicaixa'
    WHEN 'kwik' THEN 'multicaixa'
    ELSE 'desconhecido'
  END;

  INSERT INTO public.pagamentos (
    escola_id,aluno_id,mensalidade_id,valor_pago,data_pagamento,
    metodo,metodo_pagamento,status,created_by,settled_at,settled_by,meta
  )
  VALUES (
    v_m.escola_id,v_m.aluno_id,v_m.id,v_valor,CURRENT_DATE,
    v_metodo,v_legacy,'settled',v_actor,now(),v_actor,
    jsonb_build_object(
      'origem','registrar_pagamento_compat',
      'observacao',p_observacao,
      'promessa_liquidacao',p_promessa_liquidacao
    )
  )
  RETURNING * INTO v_payment;

  v_apply := public.financeiro_aplicar_pagamento_existente(v_payment.id,v_actor);

  RETURN jsonb_build_object(
    'ok',true,
    'pagamento_id',v_payment.id,
    'id',v_m.id,
    'valor_registrado',v_valor,
    'novo_total_pago',v_apply->'valor_pago_total',
    'status',v_apply->>'mensalidade_status',
    'allocation',v_apply,
    'mensagem','Pagamento registado com sucesso.'
  );
END;
$function$
;
CREATE OR REPLACE FUNCTION public.financeiro_materialize_intent_payment()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth', 'extensions'
AS $function$
DECLARE
  v_metodo public.pagamento_metodo;
  v_legacy text;
BEGIN
  IF NEW.status <> 'settled'
     OR (TG_OP='UPDATE' AND OLD.status IS NOT DISTINCT FROM 'settled') THEN
    RETURN NEW;
  END IF;

  v_metodo := CASE lower(COALESCE(NEW.method,''))
    WHEN 'cash' THEN 'cash'::public.pagamento_metodo
    WHEN 'tpa' THEN 'tpa'::public.pagamento_metodo
    WHEN 'transfer' THEN 'transfer'::public.pagamento_metodo
    WHEN 'mcx' THEN 'mcx'::public.pagamento_metodo
    WHEN 'kiwk' THEN 'kwik'::public.pagamento_metodo
    WHEN 'kwik' THEN 'kwik'::public.pagamento_metodo
    ELSE NULL
  END;

  IF v_metodo IS NULL THEN
    RAISE EXCEPTION 'STATE: método do pagamento intent não possui mapeamento canónico';
  END IF;

  v_legacy := CASE v_metodo
    WHEN 'cash' THEN 'dinheiro'
    WHEN 'tpa' THEN 'tpa'
    WHEN 'transfer' THEN 'transferencia'
    WHEN 'mcx' THEN 'multicaixa'
    WHEN 'kwik' THEN 'multicaixa'
  END;

  INSERT INTO public.pagamentos (
    escola_id,
    aluno_id,
    mensalidade_id,
    pagamento_intent_id,
    valor_pago,
    data_pagamento,
    metodo,
    metodo_pagamento,
    status,
    reference,
    evidence_url,
    gateway_ref,
    created_by,
    settled_at,
    settled_by,
    meta,
    idempotency_key
  )
  VALUES (
    NEW.escola_id,
    NEW.aluno_id,
    NULL,
    NEW.id,
    round(NEW.amount::numeric,2),
    COALESCE(NEW.settled_at::date,CURRENT_DATE),
    v_metodo,
    v_legacy,
    'settled',
    NEW.reference,
    NEW.evidence_url,
    NEW.terminal_id,
    NEW.created_by,
    COALESCE(NEW.settled_at,now()),
    NEW.created_by,
    COALESCE(NEW.meta,'{}'::jsonb) ||
      jsonb_build_object(
        'origem','pagamento_intent',
        'pagamento_intent_id',NEW.id,
        'servico_pedido_id',NEW.servico_pedido_id
      ),
    format('intent:%s',NEW.id)
  )
  ON CONFLICT (pagamento_intent_id)
  WHERE pagamento_intent_id IS NOT NULL
  DO NOTHING;

  RETURN NEW;
END;
$function$
;
