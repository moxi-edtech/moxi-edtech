BEGIN;

-- confirmar_conciliacao_transacao: autorização e escritor canónico.
--
-- A versão instalada é SECURITY DEFINER, não validava a escola do chamador e
-- aceitava o actor por parâmetro. Marcava a mensalidade como paga sem criar registo
-- em pagamentos, por isso o valor não chegava ao ledger, às alocações nem à caixa.
--
-- Agora:
-- - o actor vem da sessão; p_user_id mantém-se na assinatura mas é ignorado;
-- - exige papel financeiro em p_escola_id;
-- - só aceita linhas de crédito do extracto;
-- - o pagamento é criado e liquidado por financeiro_registrar_pagamento_secretaria e
--   financeiro_settle_pagamento, que tratam ordem de dívida, alocação e ledger.
--
-- A mensalidade é lida sem lock: o escritor canónico adquire primeiro o lock do aluno
-- e revalida o saldo. Bloqueá-la aqui inverteria a ordem e permitiria deadlocks.
CREATE OR REPLACE FUNCTION public.confirmar_conciliacao_transacao(
    p_escola_id uuid,
    p_transacao_id uuid,
    p_aluno_id uuid,
    p_mensalidade_id uuid DEFAULT NULL::uuid,
    p_user_id uuid DEFAULT NULL::uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
    v_actor_id uuid := public.safe_auth_uid();
    v_transacao public.financeiro_transacoes_importadas;
    v_mensalidade public.mensalidades;
    v_saldo numeric;
    v_pagamento public.pagamentos;
    v_estornos integer;
BEGIN
    IF v_actor_id IS NULL THEN
        RETURN jsonb_build_object('ok', FALSE, 'erro', 'Não autenticado.');
    END IF;

    IF p_escola_id IS NULL OR public.user_has_role_in_school(
        p_escola_id,
        ARRAY['secretaria', 'financeiro', 'secretaria_financeiro', 'admin_financeiro', 'admin', 'admin_escola', 'staff_admin']
    ) IS NOT TRUE THEN
        RETURN jsonb_build_object('ok', FALSE, 'erro', 'Sem permissão para conciliar movimentos nesta escola.');
    END IF;

    SELECT * INTO v_transacao
    FROM public.financeiro_transacoes_importadas
    WHERE id = p_transacao_id AND escola_id = p_escola_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', FALSE, 'erro', 'Transação importada não encontrada ou não pertence à escola.');
    END IF;

    IF v_transacao.status <> 'pendente' THEN
        RETURN jsonb_build_object('ok', FALSE, 'erro', 'Transação importada já foi processada.');
    END IF;

    IF v_transacao.tipo IS DISTINCT FROM 'credito' THEN
        RETURN jsonb_build_object('ok', FALSE, 'erro', 'Só entradas do extracto podem ser conciliadas como pagamento de aluno.');
    END IF;

    PERFORM 1 FROM public.alunos WHERE id = p_aluno_id AND escola_id = p_escola_id;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', FALSE, 'erro', 'Aluno não encontrado ou não pertence à escola.');
    END IF;

    IF p_mensalidade_id IS NOT NULL THEN
        SELECT * INTO v_mensalidade
        FROM public.mensalidades
        WHERE id = p_mensalidade_id AND aluno_id = p_aluno_id AND escola_id = p_escola_id;

        IF NOT FOUND THEN
            RETURN jsonb_build_object('ok', FALSE, 'erro', 'Mensalidade não encontrada ou não corresponde ao aluno/escola.');
        END IF;

        v_saldo := GREATEST(COALESCE(v_mensalidade.valor_previsto, v_mensalidade.valor, 0) - COALESCE(v_mensalidade.valor_pago_total, 0), 0);

        IF v_mensalidade.status = 'pago' OR v_saldo = 0 THEN
            RETURN jsonb_build_object('ok', FALSE, 'erro', 'Mensalidade já está paga.');
        END IF;

        IF abs(v_transacao.valor - v_saldo) > 0.01 THEN
            RETURN jsonb_build_object('ok', FALSE, 'erro', format(
                'O valor da transação (%s Kz) é diferente do saldo da mensalidade (%s Kz). Registe este pagamento na Secretaria.',
                round(v_transacao.valor, 2), round(v_saldo, 2)));
        END IF;
    END IF;

    -- A chave muda depois de um estorno; senão o escritor devolveria o pagamento anulado.
    SELECT count(*) INTO v_estornos
    FROM public.pagamentos p
    WHERE p.escola_id = p_escola_id
      AND p.status = 'voided'
      AND p.meta->>'transacao_importada_id' = v_transacao.id::text;

    v_pagamento := public.financeiro_registrar_pagamento_secretaria(
        p_escola_id,
        p_aluno_id,
        p_mensalidade_id,
        v_transacao.valor,
        'transfer'::public.pagamento_metodo,
        v_transacao.referencia,
        'extrato-bancario:' || v_transacao.id::text,
        NULL,
        jsonb_build_object(
            'origem', 'conciliacao_bancaria',
            'transacao_importada_id', v_transacao.id,
            'idempotency_key', 'conciliacao:' || v_transacao.id::text
                || CASE WHEN v_estornos > 0 THEN ':' || v_estornos ELSE '' END
        )
    );

    -- A data do recebimento é a do extracto, não a da conciliação.
    IF v_pagamento.status = 'pending' AND v_transacao.data IS NOT NULL THEN
        UPDATE public.pagamentos
        SET data_pagamento = v_transacao.data, conciliado = TRUE
        WHERE id = v_pagamento.id;
    END IF;

    v_pagamento := public.financeiro_settle_pagamento(
        p_escola_id,
        v_pagamento.id,
        jsonb_build_object('origem', 'conciliacao_bancaria')
    );

    UPDATE public.financeiro_transacoes_importadas
    SET
        status = 'conciliado',
        aluno_match_details = COALESCE(aluno_match_details, '{}'::jsonb)
          || jsonb_build_object(
            'mensalidadeConciliadaId', p_mensalidade_id,
            'pagamentoId', v_pagamento.id
          ),
        updated_at = NOW()
    WHERE id = v_transacao.id;

    INSERT INTO public.audit_logs (escola_id, actor_id, action, entity, entity_id, portal, details)
    VALUES (
        p_escola_id,
        v_actor_id,
        'CONCILIACAO_TRANSACAO_CONFIRMADA',
        'financeiro_transacoes_importadas',
        v_transacao.id::text,
        'financeiro',
        jsonb_build_object(
            'aluno_id', p_aluno_id,
            'mensalidade_id', p_mensalidade_id,
            'valor_transacao', v_transacao.valor,
            'pagamento_id', v_pagamento.id
        )
    );

    RETURN jsonb_build_object('ok', TRUE, 'pagamento_id', v_pagamento.id);
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.confirmar_conciliacao_transacao(uuid, uuid, uuid, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.confirmar_conciliacao_transacao(uuid, uuid, uuid, uuid, uuid) TO authenticated, service_role;

COMMIT;
