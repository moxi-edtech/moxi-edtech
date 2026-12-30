-- Candidato: não aplicado em nenhum ambiente remoto.
--
-- O estorno grava pagamentos.status = 'voided', mas o trigger do livro-razão só reconhecia
-- 'estornado', 'cancelado' e 'rejeitado'. O crédito ficava, a dívida não reabria e a saída não
-- aparecia no fluxo de caixa, que já lê estes débitos (20280326000200).
--
-- Muda só o ramo da reversão de pagamentos; o resto da função é o publicado em 20260510000011.
-- Não altera dados. Estornos antigos: supabase/ops/reconcile_ledger_estornos.sql.
-- Reversão: repor a função de 20260510000011 com SECURITY DEFINER e o mesmo search_path.
BEGIN;

DO $$
BEGIN
  IF (SELECT md5(p.prosrc) FROM pg_proc p WHERE p.oid = to_regprocedure('public.fn_sync_financeiro_ledger()'))
     IS DISTINCT FROM 'f3dc3060bd03a1a5c596427a630d9f40' THEN
    RAISE EXCEPTION 'LEDGER_ESTORNOS_BASELINE_CHANGED';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_sync_financeiro_ledger()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
    v_competencia date;
    v_new_valor numeric;
    v_old_valor numeric;
    v_credito public.financeiro_ledger%ROWTYPE;
BEGIN
    IF TG_TABLE_NAME = 'mensalidades' THEN
        v_new_valor := COALESCE(NEW.valor_previsto, NEW.valor, 0);
        v_old_valor := COALESCE(OLD.valor_previsto, OLD.valor, 0);
        v_competencia := make_date(
            COALESCE(NEW.ano_referencia, EXTRACT(YEAR FROM NEW.data_vencimento)::int),
            COALESCE(NEW.mes_referencia, EXTRACT(MONTH FROM NEW.data_vencimento)::int),
            1
        );

        IF TG_OP = 'INSERT' THEN
            PERFORM public.fn_ledger_insert_once(
                NEW.escola_id,
                NEW.aluno_id,
                'debito'::text,
                'mensalidade'::text,
                'mensalidades',
                NEW.id,
                'criado',
                1,
                format('mensalidades:%s:criado:v1', NEW.id::text),
                v_new_valor,
                v_competencia,
                format('Lancamento de mensalidade %s/%s', COALESCE(NEW.mes_referencia, 0), COALESCE(NEW.ano_referencia, 0)),
                '{}'::jsonb
            );

        ELSIF TG_OP = 'UPDATE' THEN
            IF OLD.valor_previsto IS DISTINCT FROM NEW.valor_previsto OR OLD.valor IS DISTINCT FROM NEW.valor THEN
                PERFORM public.fn_ledger_insert_once(
                    NEW.escola_id,
                    NEW.aluno_id,
                    CASE WHEN v_new_valor > v_old_valor THEN 'debito' ELSE 'credito' END,
                    'ajuste',
                    'mensalidades',
                    NEW.id,
                    'ajuste_valor',
                    1,
                    format('mensalidades:%s:ajuste_valor:%s', NEW.id::text, COALESCE(NEW.updated_at, now())::text),
                    ABS(v_new_valor - v_old_valor),
                    v_competencia,
                    'Ajuste de valor de mensalidade',
                    '{}'::jsonb
                );
            END IF;

            IF OLD.status IS DISTINCT FROM NEW.status AND NEW.status = 'cancelado' THEN
                PERFORM public.fn_ledger_insert_once(
                    NEW.escola_id,
                    NEW.aluno_id,
                    'credito'::text,
                    'estorno'::text,
                    'mensalidades',
                    NEW.id,
                    'cancelado',
                    1,
                    format('mensalidades:%s:cancelado:v1', NEW.id::text),
                    v_new_valor,
                    v_competencia,
                    'Estorno por cancelamento de mensalidade',
                    '{}'::jsonb
                );
            END IF;
        END IF;
    END IF;

    IF TG_TABLE_NAME = 'pagamentos' THEN
        IF NEW.status IN ('settled', 'concluido') AND (TG_OP = 'INSERT' OR OLD.status NOT IN ('settled', 'concluido')) THEN
            PERFORM public.fn_ledger_insert_once(
                NEW.escola_id,
                NEW.aluno_id,
                'credito'::text,
                'mensalidade'::text,
                'pagamentos',
                NEW.id,
                'liquidado',
                1,
                format('pagamentos:%s:liquidado:v1', NEW.id::text),
                NEW.valor_pago,
                NEW.data_pagamento,
                'Recebimento de pagamento',
                jsonb_build_object('metodo', NEW.metodo, 'referencia', NEW.reference)
            );
        END IF;

        -- Reverte o que este livro creditou, na conta e no valor creditados. valor_pago pode ter
        -- sido corrigido depois de liquidado, e um pagamento nunca creditado nada tem a reverter.
        IF TG_OP = 'UPDATE' AND OLD.status IS DISTINCT FROM NEW.status
           AND NEW.status IN ('voided', 'estornado', 'cancelado', 'rejeitado', 'rejected') THEN
            SELECT l.* INTO v_credito
            FROM public.financeiro_ledger l
            WHERE l.event_key = format('pagamentos:%s:liquidado:v1', NEW.id::text);

            IF FOUND AND NOT EXISTS (
                SELECT 1 FROM public.financeiro_ledger r
                WHERE r.referencia_tabela = 'pagamentos' AND r.referencia_id = NEW.id AND r.tipo = 'debito'
            ) THEN
                PERFORM public.fn_ledger_insert_once(
                    v_credito.escola_id,
                    v_credito.aluno_id,
                    'debito'::text,
                    'estorno'::text,
                    'pagamentos',
                    NEW.id,
                    NEW.status,
                    1,
                    format('pagamentos:%s:%s:v1', NEW.id::text, NEW.status),
                    v_credito.valor,
                    v_credito.data_competencia,
                    'Estorno de pagamento',
                    jsonb_build_object('metodo', NEW.metodo, 'referencia', NEW.reference, 'status', NEW.status)
                );
            END IF;
        END IF;
    END IF;

    IF TG_TABLE_NAME = 'financeiro_lancamentos' THEN
        IF TG_OP = 'INSERT' AND NEW.origem = 'venda_avulsa' THEN
            PERFORM public.fn_ledger_insert_once(
                NEW.escola_id,
                NEW.aluno_id,
                NEW.tipo::text,
                'venda_avulsa'::text,
                'financeiro_lancamentos',
                NEW.id,
                'criado',
                1,
                format('financeiro_lancamentos:%s:criado:v1', NEW.id::text),
                NEW.valor_total,
                COALESCE(NEW.data_pagamento::date, NEW.created_at::date),
                NEW.descricao,
                '{}'::jsonb
            );
        END IF;
    END IF;

    RETURN NULL;
END;
$$;

COMMIT;
