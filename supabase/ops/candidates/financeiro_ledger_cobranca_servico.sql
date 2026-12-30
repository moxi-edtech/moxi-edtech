-- Candidato: não aplicado em nenhum ambiente remoto.
--
-- O livro-razão credita todos os pagamentos liquidados, mas só as mensalidades (e as vendas de
-- artigos) têm cobrança. Um serviço pago (matrícula, rematrícula, documento) entrava só como
-- crédito e abatia na dívida de propinas. Aqui cada serviço pago recebe a cobrança do mesmo valor.
--
-- Só acrescenta um trigger: fn_sync_financeiro_ledger, instalada em produção, não é substituída.
-- referencia_tabela = 'servicos' mantém a cobrança fora do fluxo de caixa e do «Total pago», que
-- lêem 'pagamentos'. Um pagamento sem serviço identificado continua só a crédito (pode ser um
-- adiantamento). Não altera dados antigos.
-- Reversão: DROP TRIGGER trg_ledger_cobranca_servico ON public.pagamentos; DROP FUNCTION da função.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION public.fn_ledger_cobranca_servico() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  pago constant text[] := ARRAY['settled','concluido','pago'];
  antes text := CASE WHEN TG_OP = 'UPDATE' THEN OLD.status END;
  pedido text := coalesce(NEW.meta->>'pedido_id', NEW.meta->>'servico_pedido_id',
    (SELECT i.servico_pedido_id::text FROM public.pagamento_intents i WHERE i.id = NEW.pagamento_intent_id));
  servico text;
  itens jsonb := CASE WHEN jsonb_typeof(NEW.meta->'itens_pagamento') = 'array' THEN NEW.meta->'itens_pagamento'
                      WHEN jsonb_typeof(NEW.meta->'itens') = 'array' THEN NEW.meta->'itens' END;
  linha jsonb;
  cobrado public.financeiro_ledger%ROWTYPE;
BEGIN
  IF NEW.status = ANY(pago) AND NOT coalesce(antes = ANY(pago), false) THEN
    -- Num carrinho cada pagamento é uma linha (batch_index começa em 0) e o pedido pode ser
    -- partilhado: havendo linha, é ela que diz o que foi pago.
    linha := CASE WHEN NEW.meta->>'batch_index' ~ '^[0-9]{1,3}$' THEN itens->((NEW.meta->>'batch_index')::int) END;
    IF linha IS NOT NULL THEN itens := jsonb_build_array(linha); END IF;
    IF jsonb_path_exists(itens, '$[*] ? (@.tipo == "mensalidade" || exists(@.mensalidade_id))') AND (linha IS NOT NULL OR pedido IS NULL) THEN
      RETURN NULL;
    END IF;
    -- O pedido tem de ser do mesmo aluno; uma ligação estranha não identifica nada.
    IF linha IS NULL AND pg_catalog.pg_input_is_valid(pedido, 'uuid') THEN
      SELECT p.servico_nome INTO servico FROM public.servico_pedidos p
        WHERE p.id = pedido::uuid AND p.escola_id = NEW.escola_id AND p.aluno_id = NEW.aluno_id;
    END IF;
    IF servico IS NULL AND (itens IS NULL OR itens = '[]') THEN RETURN NULL; END IF;
    IF servico IS NULL AND jsonb_array_length(itens) = 1 AND pg_catalog.pg_input_is_valid(itens->0->>'id', 'uuid') THEN
      SELECT c.nome INTO servico FROM public.servicos_escola c
        WHERE c.id = (itens->0->>'id')::uuid AND c.escola_id = NEW.escola_id;
    END IF;
    PERFORM public.fn_ledger_insert_once(NEW.escola_id, NEW.aluno_id, 'debito'::text, 'servico_balcao'::text,
      'servicos', NEW.id, 'criado', 1, format('servicos:%s:criado:v1', NEW.id), NEW.valor_pago,
      coalesce(NEW.data_pagamento, NEW.created_at::date), coalesce('Serviço: ' || servico, 'Serviço escolar'),
      jsonb_build_object('pagamento_id', NEW.id));

  ELSIF antes = ANY(pago) AND NOT NEW.status = ANY(pago) THEN
    -- Estornado o pagamento, o serviço deixa de estar cobrado: o saldo volta ao que era antes.
    SELECT l.* INTO cobrado FROM public.financeiro_ledger l WHERE l.event_key = format('servicos:%s:criado:v1', NEW.id);
    IF FOUND THEN
      PERFORM public.fn_ledger_insert_once(cobrado.escola_id, cobrado.aluno_id, 'credito'::text, 'estorno'::text,
        'servicos', NEW.id, 'cancelado', 1, format('servicos:%s:cancelado:v1', NEW.id), cobrado.valor,
        cobrado.data_competencia, 'Cancelamento: ' || cobrado.descricao, jsonb_build_object('pagamento_id', NEW.id));
    END IF;
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.fn_ledger_cobranca_servico() FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER trg_ledger_cobranca_servico AFTER INSERT OR UPDATE ON public.pagamentos
  FOR EACH ROW WHEN (NEW.mensalidade_id IS NULL) EXECUTE FUNCTION public.fn_ledger_cobranca_servico();
COMMIT;
