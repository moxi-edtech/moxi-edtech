BEGIN;

-- =================================================================
-- HARDENING: confirmar_conciliacao_transacao
--
-- PROBLEMA (P0, confirmado por leitura do código e das permissões):
-- 1. A função é SECURITY DEFINER (contorna RLS) e não verifica se o
--    chamador pertence à escola p_escola_id.
-- 2. O actor era resolvido a partir de um parâmetro do cliente, ou seja, o cliente
--    podia indicar a identidade do operador.
--
-- CORRECÇÃO:
-- - O actor é sempre derivado de auth.uid() (via safe_auth_uid()).
--   O parâmetro p_user_id é mantido por compatibilidade da assinatura, mas ignorado.
-- - Exige sessão autenticada.
-- - Exige papel financeiro/administrativo na escola p_escola_id.
-- - Corpo baseado na definição instalada (inclui 20260718134000: enums de origem e
--   método, e lancamentoId em aluno_match_details).
-- - Mantém a lógica transaccional, os locks e a auditoria existentes.
-- =================================================================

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
    v_transacao_importada public.financeiro_transacoes_importadas;
    v_mensalidade public.mensalidades;
    v_lancamento_id UUID;
    v_status_mensalidade TEXT := 'pago';
    v_actor_id uuid := public.safe_auth_uid();
BEGIN
    -- 0. Autenticação e autorização (antes de qualquer leitura ou escrita)
    IF v_actor_id IS NULL THEN
        RETURN jsonb_build_object('ok', FALSE, 'erro', 'Não autenticado.');
    END IF;

    IF p_escola_id IS NULL OR NOT public.user_has_role_in_school(
        p_escola_id,
        ARRAY['secretaria', 'financeiro', 'secretaria_financeiro', 'admin_financeiro', 'admin', 'admin_escola', 'staff_admin']
    ) THEN
        RETURN jsonb_build_object('ok', FALSE, 'erro', 'Sem permissão para conciliar movimentos nesta escola.');
    END IF;

    -- 1. Validar transação importada (com lock)
    SELECT * INTO v_transacao_importada
    FROM public.financeiro_transacoes_importadas
    WHERE id = p_transacao_id AND escola_id = p_escola_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', FALSE, 'erro', 'Transação importada não encontrada ou não pertence à escola.');
    END IF;

    IF v_transacao_importada.status <> 'pendente' THEN
        RETURN jsonb_build_object('ok', FALSE, 'erro', 'Transação importada já foi processada.');
    END IF;

    -- 2. Validar aluno
    PERFORM id FROM public.alunos WHERE id = p_aluno_id AND escola_id = p_escola_id;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', FALSE, 'erro', 'Aluno não encontrado ou não pertence à escola.');
    END IF;

    -- 3. Processar mensalidade (se fornecida)
    IF p_mensalidade_id IS NOT NULL THEN
        SELECT * INTO v_mensalidade
        FROM public.mensalidades
        WHERE id = p_mensalidade_id AND aluno_id = p_aluno_id AND escola_id = p_escola_id
        FOR UPDATE;

        IF NOT FOUND THEN
            RETURN jsonb_build_object('ok', FALSE, 'erro', 'Mensalidade não encontrada ou não corresponde ao aluno/escola.');
        END IF;

        IF v_mensalidade.status = 'pago' THEN
            RETURN jsonb_build_object('ok', FALSE, 'erro', 'Mensalidade já está paga.');
        END IF;

        IF v_transacao_importada.valor < v_mensalidade.valor THEN
            RETURN jsonb_build_object('ok', FALSE, 'erro', 'Valor da transação inferior ao valor da mensalidade. Pagamentos parciais não são suportados nesta conciliação automática.');
        END IF;

        UPDATE public.mensalidades
        SET
            status = v_status_mensalidade,
            data_pagamento_efetiva = v_transacao_importada.data,
            metodo_pagamento = 'transferencia', -- método canónico para transação bancária
            updated_at = NOW()
        WHERE id = p_mensalidade_id;
    END IF;

    -- 4. Criar lançamento financeiro
    INSERT INTO public.financeiro_lancamentos (
        escola_id,
        aluno_id,
        matricula_id,
        tipo,
        origem,
        descricao,
        valor_original,
        data_pagamento,
        metodo_pagamento,
        created_by,
        mes_referencia,
        ano_referencia,
        status,
        data_vencimento
    ) VALUES (
        p_escola_id,
        p_aluno_id,
        COALESCE(v_mensalidade.matricula_id, (SELECT id FROM public.matriculas WHERE aluno_id = p_aluno_id AND escola_id = p_escola_id ORDER BY created_at DESC LIMIT 1)),
        'credito',
        (CASE WHEN p_mensalidade_id IS NULL THEN 'ajuste' ELSE 'mensalidade' END)::public.financeiro_origem,
        'Pagamento conciliado: ' || v_transacao_importada.descricao || ' (' || v_transacao_importada.referencia || ')',
        v_transacao_importada.valor,
        NOW(),
        'transferencia'::public.metodo_pagamento_enum,
        v_actor_id,
        EXTRACT(MONTH FROM v_transacao_importada.data),
        EXTRACT(YEAR FROM v_transacao_importada.data),
        'pago',
        v_transacao_importada.data
    ) RETURNING id INTO v_lancamento_id;

    -- 5. Atualizar estado da transação importada
    UPDATE public.financeiro_transacoes_importadas
    SET
        status = 'conciliado',
        aluno_match_details = COALESCE(aluno_match_details, '{}'::jsonb)
          || jsonb_build_object(
            'mensalidadeConciliadaId', p_mensalidade_id,
            'lancamentoId', v_lancamento_id
          ),
        updated_at = NOW()
    WHERE id = p_transacao_id;

    -- 6. Auditoria
    INSERT INTO public.audit_logs (escola_id, actor_id, action, entity, entity_id, portal, details)
    VALUES (
        p_escola_id,
        v_actor_id,
        'CONCILIACAO_TRANSACAO_CONFIRMADA',
        'financeiro_transacoes_importadas',
        p_transacao_id::text,
        'financeiro',
        jsonb_build_object(
            'aluno_id', p_aluno_id,
            'mensalidade_id', p_mensalidade_id,
            'valor_transacao', v_transacao_importada.valor,
            'lancamento_id', v_lancamento_id
        )
    );

    RETURN jsonb_build_object('ok', TRUE, 'lancamento_id', v_lancamento_id);
END;
$function$;

-- Apenas utilizadores autenticados (a autorização interna decide o resto).
REVOKE EXECUTE ON FUNCTION public.confirmar_conciliacao_transacao(uuid, uuid, uuid, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.confirmar_conciliacao_transacao(uuid, uuid, uuid, uuid, uuid) TO authenticated, service_role;

COMMIT;
