-- Cópia de leitura da função instalada em produção (2026-12-30), md5(prosrc) dbff7d535437b670d3cab0627022f934.
-- Veio de 20260927153607 e 20261223153014, que não estão em supabase/migrations. Só para testes: não é migração.
CREATE OR REPLACE FUNCTION public.fn_sync_financeiro_ledger() RETURNS trigger LANGUAGE plpgsql
SECURITY DEFINER SET search_path = pg_catalog, public, extensions AS $ledger$
BEGIN
  IF TG_TABLE_NAME = 'mensalidades' THEN
    IF TG_OP = 'INSERT' THEN
      PERFORM public.fn_ledger_insert_once(
        NEW.escola_id, NEW.aluno_id, 'debito', 'mensalidade',
        'mensalidades', NEW.id, 'criado', 1,
        format('mensalidades:%s:criado:v1', NEW.id::text),
        COALESCE(NEW.valor_previsto, NEW.valor),
        make_date(
          COALESCE(NEW.ano_referencia, EXTRACT(YEAR FROM NEW.data_vencimento)::int),
          COALESCE(NEW.mes_referencia, EXTRACT(MONTH FROM NEW.data_vencimento)::int),
          1
        ),
        'Lançamento de mensalidade: ' ||
          COALESCE(NEW.mes_referencia::text,'') || '/' ||
          COALESCE(NEW.ano_referencia::text,''),
        '{}'::jsonb
      );
    ELSIF TG_OP = 'UPDATE' THEN
      IF OLD.valor_previsto IS DISTINCT FROM NEW.valor_previsto
         OR OLD.valor IS DISTINCT FROM NEW.valor THEN
        PERFORM public.fn_ledger_insert_once(
          NEW.escola_id, NEW.aluno_id,
          CASE
            WHEN COALESCE(NEW.valor_previsto,NEW.valor) >
                 COALESCE(OLD.valor_previsto,OLD.valor)
            THEN 'debito'::public.financeiro_tipo_transacao
            ELSE 'credito'::public.financeiro_tipo_transacao
          END,
          'ajuste', 'mensalidades', NEW.id, 'ajuste_valor', 1,
          format(
            'mensalidades:%s:ajuste_valor:%s',
            NEW.id::text,
            clock_timestamp()::text
          ),
          ABS(
            COALESCE(NEW.valor_previsto,NEW.valor) -
            COALESCE(OLD.valor_previsto,OLD.valor)
          ),
          make_date(
            COALESCE(NEW.ano_referencia,EXTRACT(YEAR FROM NEW.data_vencimento)::int),
            COALESCE(NEW.mes_referencia,EXTRACT(MONTH FROM NEW.data_vencimento)::int),
            1
          ),
          'Ajuste de valor de mensalidade',
          '{}'::jsonb
        );
      END IF;

      IF OLD.status IS DISTINCT FROM NEW.status AND NEW.status = 'cancelado' THEN
        PERFORM public.fn_ledger_insert_once(
          NEW.escola_id, NEW.aluno_id, 'credito', 'estorno',
          'mensalidades', NEW.id, 'cancelado', 1,
          format('mensalidades:%s:cancelado:v1',NEW.id::text),
          COALESCE(NEW.valor_previsto,NEW.valor),
          make_date(
            COALESCE(NEW.ano_referencia,EXTRACT(YEAR FROM NEW.data_vencimento)::int),
            COALESCE(NEW.mes_referencia,EXTRACT(MONTH FROM NEW.data_vencimento)::int),
            1
          ),
          'Estorno por cancelamento de mensalidade',
          '{}'::jsonb
        );
      END IF;
    END IF;
  END IF;

  IF TG_TABLE_NAME = 'pagamentos' THEN
    IF NEW.status IN ('settled','concluido','pago')
       AND (
         TG_OP = 'INSERT'
         OR COALESCE(OLD.status,'') NOT IN ('settled','concluido','pago')
       ) THEN
      PERFORM public.fn_ledger_insert_once(
        NEW.escola_id, NEW.aluno_id, 'credito', 'mensalidade',
        'pagamentos', NEW.id, 'liquidado', 1,
        format('pagamentos:%s:liquidado:v1',NEW.id::text),
        NEW.valor_pago,
        COALESCE(NEW.data_pagamento,NEW.created_at::date),
        'Recebimento de pagamento',
        jsonb_build_object(
          'metodo',NEW.metodo,
          'referencia',COALESCE(NEW.reference,NEW.referencia)
        )
      );
    END IF;

    IF TG_OP = 'UPDATE'
       AND OLD.status IN ('settled','concluido','pago')
       AND NEW.status IN ('voided','estornado','cancelado','rejeitado','rejected') THEN
      PERFORM public.fn_ledger_insert_once(
        NEW.escola_id, NEW.aluno_id, 'debito', 'estorno',
        'pagamentos', NEW.id, NEW.status, 1,
        format('pagamentos:%s:%s:v1',NEW.id::text,NEW.status),
        NEW.valor_pago,
        COALESCE(NEW.data_pagamento,NEW.created_at::date),
        'Reversão de pagamento liquidado',
        jsonb_build_object(
          'metodo',NEW.metodo,
          'referencia',COALESCE(NEW.reference,NEW.referencia),
          'status',NEW.status
        )
      );
    END IF;
  END IF;

  IF TG_TABLE_NAME = 'financeiro_lancamentos' THEN
    IF TG_OP = 'INSERT' AND NEW.origem = 'venda_avulsa' THEN
      PERFORM public.fn_ledger_insert_once(
        NEW.escola_id, NEW.aluno_id, NEW.tipo, 'venda_avulsa',
        'financeiro_lancamentos', NEW.id, 'criado', 1,
        format('financeiro_lancamentos:%s:criado:v1',NEW.id::text),
        NEW.valor_total,
        COALESCE(NEW.data_pagamento::date,NEW.created_at::date),
        NEW.descricao,
        '{}'::jsonb
      );
    END IF;
  END IF;

  RETURN NULL;
END;
$ledger$;
