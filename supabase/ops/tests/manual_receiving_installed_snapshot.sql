-- Production catalogue snapshot, 2026-12-03, PostgreSQL 17.6. Schema definitions only.
-- Loaded into synthetic fixture; never run on hosted production.
CREATE OR REPLACE FUNCTION public.safe_auth_uid()
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_sub text;
BEGIN
  v_sub := nullif(current_setting('request.jwt.claim.sub', true), '');
  IF v_sub IS NOT NULL THEN
    BEGIN
      RETURN v_sub::uuid;
    EXCEPTION WHEN others THEN
      v_sub := NULL;
    END;
  END IF;

  BEGIN
    v_sub := nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub';
    RETURN v_sub::uuid;
  EXCEPTION WHEN others THEN
    RETURN NULL;
  END;
END;
$function$;

CREATE OR REPLACE FUNCTION public.current_tenant_escola_id()
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_claims jsonb := '{}'::jsonb;
  v_escola uuid := null;
  v_profile_escola uuid := null;
  v_uid uuid := public.safe_auth_uid();
BEGIN
  begin
    v_claims := current_setting('request.jwt.claims', true)::jsonb;
  exception when others then
    v_claims := '{}'::jsonb;
  end;

  if (v_claims ? 'escola_id') then
    begin
      v_escola := nullif(v_claims->>'escola_id', '')::uuid;
    exception when others then
      v_escola := null;
    end;
    if v_escola is not null then
      return v_escola;
    end if;
  end if;

  if (v_claims ? 'app_metadata') and ((v_claims->'app_metadata') ? 'escola_id') then
    begin
      v_escola := nullif((v_claims->'app_metadata')->>'escola_id', '')::uuid;
    exception when others then
      v_escola := null;
    end;
    if v_escola is not null then
      return v_escola;
    end if;
  end if;

  if v_uid is not null then
    begin
      select coalesce(p.current_escola_id, p.escola_id)::uuid
        into v_profile_escola
      from public.profiles p
      where p.user_id = v_uid
      order by p.created_at desc
      limit 1;
    exception when others then
      v_profile_escola := null;
    end;

    if v_profile_escola is not null then
      begin
        select eu.escola_id::uuid
          into v_escola
        from public.escola_usuarios eu
        where eu.user_id = v_uid
          and eu.escola_id = v_profile_escola
        order by eu.created_at nulls first
        limit 1;
      exception when others then
        v_escola := null;
      end;

      if v_escola is not null then
        return v_escola;
      end if;

      begin
        select eu.escola_id::uuid
          into v_escola
        from public.escola_users eu
        where eu.user_id = v_uid
          and eu.escola_id = v_profile_escola
        order by eu.created_at nulls first
        limit 1;
      exception when others then
        v_escola := null;
      end;

      if v_escola is not null then
        return v_escola;
      end if;
    end if;

    begin
      select eu.escola_id::uuid
        into v_escola
      from public.escola_usuarios eu
      where eu.user_id = v_uid
      order by eu.created_at nulls first
      limit 1;
    exception when others then
      v_escola := null;
    end;

    if v_escola is not null then
      return v_escola;
    end if;

    begin
      select eu.escola_id::uuid
        into v_escola
      from public.escola_users eu
      where eu.user_id = v_uid
      order by eu.created_at nulls first
      limit 1;
    exception when others then
      v_escola := null;
    end;

    if v_escola is not null then
      return v_escola;
    end if;
  end if;

  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION public.check_super_admin_role()
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := public.safe_auth_uid();
BEGIN
  RETURN public.current_user_role() IN ('super_admin', 'global_admin')
    OR (
      v_uid IS NOT NULL AND EXISTS (
        SELECT 1
        FROM public.profiles p
        WHERE p.user_id = v_uid
          AND p.role::text IN ('super_admin', 'global_admin')
      )
    );
END;
$function$;

CREATE OR REPLACE FUNCTION public.user_has_role_in_school(p_escola_id uuid, p_roles text[])
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := public.safe_auth_uid();
BEGIN
  IF public.check_super_admin_role() THEN
    RETURN true;
  END IF;

  IF v_uid IS NULL THEN
    RETURN false;
  END IF;

  RETURN EXISTS (
    SELECT 1
    FROM public.escola_users eu
    WHERE eu.escola_id = p_escola_id
      AND eu.user_id = v_uid
      AND eu.papel = ANY (
        ARRAY(
          SELECT DISTINCT expanded.role_name
          FROM unnest(coalesce(p_roles, ARRAY[]::text[])) AS requested(role_name)
          CROSS JOIN LATERAL (
            VALUES
              (lower(trim(requested.role_name))),
              (CASE WHEN lower(trim(requested.role_name)) IN ('admin', 'staff_admin', 'admin_escola') THEN 'admin' END),
              (CASE WHEN lower(trim(requested.role_name)) IN ('admin', 'staff_admin', 'admin_escola') THEN 'staff_admin' END),
              (CASE WHEN lower(trim(requested.role_name)) IN ('admin', 'staff_admin', 'admin_escola') THEN 'admin_escola' END),
              (CASE WHEN lower(trim(requested.role_name)) IN ('admin', 'staff_admin', 'admin_escola') THEN 'admin_financeiro' END),
              (CASE WHEN lower(trim(requested.role_name)) = 'financeiro' THEN 'secretaria_financeiro' END),
              (CASE WHEN lower(trim(requested.role_name)) = 'financeiro' THEN 'admin_financeiro' END),
              (CASE WHEN lower(trim(requested.role_name)) = 'secretaria' THEN 'secretaria_financeiro' END),
              (CASE WHEN lower(trim(requested.role_name)) = 'secretaria' THEN 'admin_financeiro' END),
              (CASE WHEN lower(trim(requested.role_name)) = 'secretaria' THEN 'admin_secretaria' END),
              (CASE WHEN lower(trim(requested.role_name)) = 'secretaria' THEN 'admin_secretario' END)
          ) AS expanded(role_name)
          WHERE expanded.role_name IS NOT NULL
        )
      )
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.financeiro_aplicar_pagamento_existente(p_pagamento_id uuid, p_actor_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth', 'extensions'
AS $function$
DECLARE
  v_pagamento public.pagamentos%ROWTYPE;
  v_mensalidade public.mensalidades%ROWTYPE;
  v_existing public.financeiro_pagamento_alocacoes%ROWTYPE;
  v_source public.fiscal_documentos%ROWTYPE;
  v_actor uuid;
  v_expected numeric(18,2);
  v_current numeric(18,2);
  v_outstanding numeric(18,2);
  v_payment numeric(18,2);
  v_new_paid numeric(18,2);
  v_new_status text;
  v_alloc_id uuid;
  v_active_gross numeric(18,2) := 0;
  v_active_net numeric(18,2) := 0;
  v_active_tax numeric(18,2) := 0;
  v_remaining_gross numeric(18,2);
  v_remaining_net numeric(18,2);
  v_remaining_tax numeric(18,2);
  v_alloc_net numeric(18,2);
  v_alloc_tax numeric(18,2);
  v_ratio numeric(18,8);
  v_method_legacy text;
  v_lancamento_id uuid;
  v_source_mismatch boolean := false;
BEGIN
  SELECT *
    INTO v_pagamento
  FROM public.pagamentos
  WHERE id = p_pagamento_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'DATA: pagamento não encontrado';
  END IF;

  IF v_pagamento.status NOT IN ('settled','concluido','pago') THEN
    RAISE EXCEPTION 'STATE: pagamento precisa estar liquidado antes da aplicação';
  END IF;

  IF v_pagamento.mensalidade_id IS NULL THEN
    RETURN jsonb_build_object(
      'ok', true,
      'idempotent', true,
      'pagamento_id', v_pagamento.id,
      'mensalidade_id', null,
      'requires_rc', false,
      'reason', 'pagamento_sem_mensalidade'
    );
  END IF;

  SELECT *
    INTO v_existing
  FROM public.financeiro_pagamento_alocacoes
  WHERE pagamento_id = v_pagamento.id
    AND mensalidade_id = v_pagamento.mensalidade_id
    AND natureza = 'aplicacao'
  LIMIT 1;

  IF FOUND THEN
    RETURN jsonb_build_object(
      'ok', true,
      'idempotent', true,
      'pagamento_id', v_pagamento.id,
      'mensalidade_id', v_existing.mensalidade_id,
      'alocacao_id', v_existing.id,
      'fiscal_documento_origem_id', v_existing.fiscal_documento_origem_id,
      'requires_rc', v_existing.fiscal_documento_origem_id IS NOT NULL,
      'valor_bruto_aoa', v_existing.valor_bruto_aoa,
      'valor_liquido_aoa', v_existing.valor_liquido_aoa,
      'valor_imposto_aoa', v_existing.valor_imposto_aoa
    );
  END IF;

  SELECT *
    INTO v_mensalidade
  FROM public.mensalidades
  WHERE id = v_pagamento.mensalidade_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'DATA: mensalidade associada não encontrada';
  END IF;

  IF v_mensalidade.escola_id IS DISTINCT FROM v_pagamento.escola_id
     OR v_mensalidade.aluno_id IS DISTINCT FROM v_pagamento.aluno_id THEN
    RAISE EXCEPTION 'AUTH: pagamento e mensalidade pertencem a contextos diferentes';
  END IF;

  v_actor := COALESCE(p_actor_id, v_pagamento.settled_by, v_pagamento.created_by);
  v_expected := round(COALESCE(v_mensalidade.valor_previsto, v_mensalidade.valor, 0)::numeric, 2);
  v_current := round(COALESCE(v_mensalidade.valor_pago_total, 0)::numeric, 2);
  v_outstanding := GREATEST(round(v_expected - v_current, 2), 0);
  v_payment := round(COALESCE(v_pagamento.valor_pago, 0)::numeric, 2);

  IF v_payment <= 0 THEN
    RAISE EXCEPTION 'DATA: valor do pagamento inválido';
  END IF;

  IF v_outstanding <= 0 THEN
    RAISE EXCEPTION 'STATE: mensalidade já não possui saldo por liquidar';
  END IF;

  IF v_payment > v_outstanding + 0.01 THEN
    RAISE EXCEPTION
      'DATA: valor do pagamento (%) excede saldo pendente da mensalidade (%)',
      v_payment, v_outstanding;
  END IF;

  IF v_mensalidade.fiscal_documento_id IS NOT NULL THEN
    SELECT *
      INTO v_source
    FROM public.fiscal_documentos
    WHERE id = v_mensalidade.fiscal_documento_id
      AND empresa_id IS NOT NULL
      AND tipo_documento IN ('FT','ND')
      AND status = 'emitido'
    FOR UPDATE;

    IF FOUND THEN
      SELECT
        COALESCE(round(sum(CASE WHEN natureza='aplicacao' THEN valor_bruto_aoa ELSE -valor_bruto_aoa END),2),0),
        COALESCE(round(sum(CASE WHEN natureza='aplicacao' THEN valor_liquido_aoa ELSE -valor_liquido_aoa END),2),0),
        COALESCE(round(sum(CASE WHEN natureza='aplicacao' THEN valor_imposto_aoa ELSE -valor_imposto_aoa END),2),0)
      INTO v_active_gross, v_active_net, v_active_tax
      FROM public.financeiro_pagamento_alocacoes
      WHERE fiscal_documento_origem_id = v_source.id;

      v_remaining_gross := GREATEST(round(v_source.total_bruto_aoa::numeric - v_active_gross,2),0);
      v_remaining_net := GREATEST(round(v_source.total_liquido_aoa::numeric - v_active_net,2),0);
      v_remaining_tax := GREATEST(round(v_source.total_impostos_aoa::numeric - v_active_tax,2),0);

      IF v_remaining_gross <= 0 THEN
        RAISE EXCEPTION 'STATE: documento fiscal origem já se encontra integralmente regularizado';
      END IF;

      IF v_payment > v_remaining_gross + 0.01 THEN
        RAISE EXCEPTION
          'DATA: valor a regularizar (%) excede remanescente do documento fiscal origem (%)',
          v_payment, v_remaining_gross;
      END IF;

      v_source_mismatch := abs(v_expected - round(v_source.total_bruto_aoa::numeric,2)) > 0.01;

      IF abs(v_payment - v_remaining_gross) <= 0.01 THEN
        v_alloc_net := v_remaining_net;
        v_alloc_tax := v_remaining_tax;
      ELSE
        v_ratio := v_payment / NULLIF(v_remaining_gross,0);
        v_alloc_net := LEAST(v_remaining_net, round(v_remaining_net * v_ratio,2));
        v_alloc_tax := round(v_payment - v_alloc_net,2);

        IF v_alloc_tax > v_remaining_tax + 0.01 THEN
          v_alloc_tax := v_remaining_tax;
          v_alloc_net := round(v_payment - v_alloc_tax,2);
        END IF;
      END IF;

      IF v_alloc_net < 0 OR v_alloc_tax < 0
         OR abs(round(v_alloc_net + v_alloc_tax,2) - v_payment) > 0.01 THEN
        RAISE EXCEPTION 'STATE: decomposição fiscal da alocação é inconsistente';
      END IF;
    END IF;
  END IF;

  INSERT INTO public.financeiro_pagamento_alocacoes (
    escola_id,
    pagamento_id,
    mensalidade_id,
    fiscal_documento_origem_id,
    natureza,
    valor_bruto_aoa,
    valor_liquido_aoa,
    valor_imposto_aoa,
    idempotency_key,
    metadata,
    created_by
  )
  VALUES (
    v_pagamento.escola_id,
    v_pagamento.id,
    v_mensalidade.id,
    CASE WHEN v_source.id IS NULL THEN NULL ELSE v_source.id END,
    'aplicacao',
    v_payment,
    CASE WHEN v_source.id IS NULL THEN NULL ELSE v_alloc_net END,
    CASE WHEN v_source.id IS NULL THEN NULL ELSE v_alloc_tax END,
    format('pagamento:%s:mensalidade:%s:aplicacao:v1',v_pagamento.id,v_mensalidade.id),
    jsonb_build_object(
      'allocation_method',
      CASE WHEN v_source.id IS NULL THEN 'financial_only_v1' ELSE 'proportional_residual_v1' END,
      'source_document_type', CASE WHEN v_source.id IS NULL THEN NULL ELSE v_source.tipo_documento END,
      'source_document_no', CASE WHEN v_source.id IS NULL THEN NULL ELSE v_source.numero_formatado END,
      'source_total_mismatch_with_mensalidade', v_source_mismatch,
      'mensalidade_expected_before', v_expected,
      'mensalidade_paid_before', v_current
    ),
    v_actor
  )
  RETURNING id INTO v_alloc_id;

  v_new_paid := round(v_current + v_payment,2);
  v_new_status := CASE
    WHEN v_new_paid >= v_expected - 0.01 THEN 'pago'
    ELSE 'pago_parcial'
  END;

  v_method_legacy := CASE v_pagamento.metodo::text
    WHEN 'cash' THEN 'dinheiro'
    WHEN 'tpa' THEN 'tpa'
    WHEN 'transfer' THEN 'transferencia'
    WHEN 'mcx' THEN 'multicaixa'
    WHEN 'kwik' THEN 'multicaixa'
    ELSE COALESCE(v_pagamento.metodo_pagamento,'desconhecido')
  END;

  UPDATE public.mensalidades
  SET
    status = v_new_status,
    valor_pago_total = v_new_paid,
    data_pagamento_efetiva = CASE
      WHEN v_new_status = 'pago'
        THEN COALESCE(data_pagamento_efetiva, v_pagamento.settled_at::date, v_pagamento.data_pagamento, CURRENT_DATE)
      ELSE data_pagamento_efetiva
    END,
    metodo_pagamento = v_method_legacy,
    updated_at = now(),
    updated_by = v_actor
  WHERE id = v_mensalidade.id;

  SELECT id
    INTO v_lancamento_id
  FROM public.financeiro_lancamentos
  WHERE escola_id = v_mensalidade.escola_id
    AND aluno_id = v_mensalidade.aluno_id
    AND origem = 'mensalidade'
    AND tipo = 'debito'
    AND ano_referencia IS NOT DISTINCT FROM v_mensalidade.ano_referencia
    AND mes_referencia IS NOT DISTINCT FROM v_mensalidade.mes_referencia
    AND status IS DISTINCT FROM 'pago'
  ORDER BY (matricula_id IS DISTINCT FROM v_mensalidade.matricula_id), created_at
  LIMIT 1
  FOR UPDATE;

  IF FOUND THEN
    UPDATE public.financeiro_lancamentos
    SET
      status = CASE
        WHEN v_new_status = 'pago' THEN 'pago'::public.financeiro_status
        ELSE 'parcial'::public.financeiro_status
      END,
      data_pagamento = COALESCE(v_pagamento.settled_at, now()),
      metodo_pagamento = CASE v_pagamento.metodo::text
        WHEN 'cash' THEN 'numerario'::public.metodo_pagamento_enum
        WHEN 'tpa' THEN 'multicaixa'::public.metodo_pagamento_enum
        WHEN 'mcx' THEN 'multicaixa'::public.metodo_pagamento_enum
        WHEN 'kwik' THEN 'multicaixa'::public.metodo_pagamento_enum
        WHEN 'transfer' THEN 'transferencia'::public.metodo_pagamento_enum
        ELSE metodo_pagamento
      END,
      updated_at = now()
    WHERE id = v_lancamento_id;
  END IF;

  INSERT INTO public.audit_logs (
    escola_id, actor_id, action, entity, entity_id, portal, details, before, after
  )
  VALUES (
    v_pagamento.escola_id,
    v_actor,
    'PAGAMENTO_ALOCADO',
    'pagamentos',
    v_pagamento.id::text,
    'financeiro',
    jsonb_build_object(
      'alocacao_id',v_alloc_id,
      'mensalidade_id',v_mensalidade.id,
      'fiscal_documento_origem_id',CASE WHEN v_source.id IS NULL THEN NULL ELSE v_source.id END,
      'valor_bruto_aoa',v_payment,
      'valor_liquido_aoa',CASE WHEN v_source.id IS NULL THEN NULL ELSE v_alloc_net END,
      'valor_imposto_aoa',CASE WHEN v_source.id IS NULL THEN NULL ELSE v_alloc_tax END,
      'requires_rc',v_source.id IS NOT NULL
    ),
    jsonb_build_object(
      'mensalidade_status',v_mensalidade.status,
      'valor_pago_total',v_current
    ),
    jsonb_build_object(
      'mensalidade_status',v_new_status,
      'valor_pago_total',v_new_paid
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'idempotent', false,
    'pagamento_id',v_pagamento.id,
    'mensalidade_id',v_mensalidade.id,
    'alocacao_id',v_alloc_id,
    'fiscal_documento_origem_id',CASE WHEN v_source.id IS NULL THEN NULL ELSE v_source.id END,
    'requires_rc',v_source.id IS NOT NULL,
    'valor_bruto_aoa',v_payment,
    'valor_liquido_aoa',CASE WHEN v_source.id IS NULL THEN NULL ELSE v_alloc_net END,
    'valor_imposto_aoa',CASE WHEN v_source.id IS NULL THEN NULL ELSE v_alloc_tax END,
    'mensalidade_status',v_new_status,
    'valor_pago_total',v_new_paid,
    'source_total_mismatch_with_mensalidade',v_source_mismatch
  );
END;
$function$;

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

  SELECT *
    INTO v_pagamento
  FROM public.pagamentos
  WHERE id=p_pagamento_id
  FOR UPDATE;

  IF FOUND THEN
    IF v_pagamento.escola_id IS DISTINCT FROM v_escola_id THEN
      RAISE EXCEPTION 'AUTH: cross_tenant_forbidden';
    END IF;

    IF v_pagamento.mensalidade_id IS NULL THEN
      RAISE EXCEPTION 'DATA: pagamento sem mensalidade associada';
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

    IF v_pagamento.status='settled' THEN
      v_apply := public.financeiro_aplicar_pagamento_existente(v_pagamento.id,v_actor_id);
      RETURN jsonb_build_object(
        'ok',true,
        'idempotent',true,
        'status',CASE WHEN COALESCE(v_apply->>'mensalidade_status','')='pago'
          THEN 'approved' ELSE 'approved_parcial' END,
        'pagamento_id',v_pagamento.id,
        'allocation',v_apply
      );
    END IF;

    IF v_pagamento.status <> 'pending' THEN
      RAISE EXCEPTION 'STATE: pagamento não pode ser aprovado no estado actual';
    END IF;

    UPDATE public.pagamentos
    SET status='settled',
        settled_at=now(),
        settled_by=v_actor_id,
        updated_at=now(),
        meta=COALESCE(meta,'{}'::jsonb) ||
          jsonb_build_object(
            'validacao',
            jsonb_build_object(
              'aprovado',true,
              'validator_user_id',v_actor_id,
              'validated_at',now()
            )
          )
    WHERE id=v_pagamento.id;

    v_apply := public.financeiro_aplicar_pagamento_existente(v_pagamento.id,v_actor_id);

    RETURN jsonb_build_object(
      'ok',true,
      'idempotent',false,
      'status',CASE WHEN COALESCE(v_apply->>'mensalidade_status','')='pago'
        THEN 'approved' ELSE 'approved_parcial' END,
      'pagamento_id',v_pagamento.id,
      'allocation',v_apply
    );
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

CREATE VIEW public.vw_pagamentos_pendentes WITH (security_invoker=true) AS
 WITH pending AS (
         SELECT p.id AS pagamento_id,
            p.escola_id,
            m.id AS mensalidade_id,
            m.aluno_id,
            COALESCE(a.nome_completo, a.nome) AS aluno_nome,
            COALESCE(t.turma_codigo, t.turma_code, t.nome) AS turma_codigo,
            GREATEST(COALESCE(m.valor_previsto, m.valor, 0::numeric) - COALESCE(m.valor_pago_total, 0::numeric), 0::numeric)::numeric(14,2) AS valor_esperado,
            p.valor_pago::numeric(14,2) AS valor_enviado,
            p.evidence_url AS comprovante_url,
            p.reference,
            p.metodo,
            p.created_at,
            (p.meta -> 'comprovativo'::text) ->> 'mensagem_aluno'::text AS mensagem_aluno,
            'mensalidade'::text AS tipo_entidade,
            NULL::text AS servico_codigo,
            'Mensalidade Escolar'::text AS servico_nome
           FROM pagamentos p
             JOIN mensalidades m ON m.id = p.mensalidade_id
             JOIN alunos a ON a.id = m.aluno_id
             LEFT JOIN matriculas mat ON mat.id = m.matricula_id
             LEFT JOIN turmas t ON t.id = COALESCE(m.turma_id, mat.turma_id)
          WHERE p.status = 'pending'::text
        UNION ALL
         SELECT pi.id AS pagamento_id,
            pi.escola_id,
            NULL::uuid AS mensalidade_id,
            pi.aluno_id,
            COALESCE(a.nome_completo, a.nome) AS aluno_nome,
            COALESCE(t.turma_codigo, t.turma_code, t.nome) AS turma_codigo,
            pi.amount::numeric(14,2) AS valor_esperado,
            pi.amount::numeric(14,2) AS valor_enviado,
            pi.evidence_url AS comprovante_url,
            pi.reference,
            pi.method AS metodo,
            pi.created_at,
            pi.meta ->> 'mensagem_aluno'::text AS mensagem_aluno,
            'servico'::text AS tipo_entidade,
            sp.servico_codigo,
            sp.servico_nome
           FROM pagamento_intents pi
             JOIN alunos a ON a.id = pi.aluno_id
             JOIN servico_pedidos sp ON sp.id = pi.servico_pedido_id
             LEFT JOIN matriculas mat ON mat.aluno_id = a.id AND mat.escola_id = pi.escola_id AND mat.status = 'ativo'::text
             LEFT JOIN turmas t ON t.id = mat.turma_id
          WHERE pi.status = 'pending'::text
        )
 SELECT pagamento_id,
    escola_id,
    mensalidade_id,
    aluno_id,
    aluno_nome,
    turma_codigo,
    valor_esperado,
    valor_enviado,
    comprovante_url,
    reference,
    metodo,
    created_at,
    mensagem_aluno,
    tipo_entidade,
    servico_codigo,
    servico_nome,
        CASE
            WHEN comprovante_url IS NULL THEN 'sem_comprovativo'::text
            ELSE 'comprovativo_enviado'::text
        END AS estado_operacional,
    floor(EXTRACT(epoch FROM now() - created_at) / 3600::numeric)::integer AS idade_horas,
        CASE
            WHEN created_at < (now() - '48:00:00'::interval) THEN 'urgente'::text
            WHEN created_at < (now() - '24:00:00'::interval) THEN 'importante'::text
            ELSE 'normal'::text
        END AS prioridade
   FROM pending;
GRANT SELECT ON public.vw_pagamentos_pendentes TO authenticated;
