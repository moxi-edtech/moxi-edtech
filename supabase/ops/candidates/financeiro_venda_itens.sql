-- REVIEW CANDIDATE. Not a migration; not applied to any hosted database.
-- Independent of the fiscal module: a school without it needs this too.
--
-- An item sale used to change stock and write a "paid" charge, but never a payment, so the
-- money was missing from the daily cash closing and the student's ledger kept the debt.
-- Now there is one writer: the sale is the charge (financeiro_lancamentos) and the money goes
-- through financeiro_registrar_pagamento_secretaria, like every other counter payment.
-- Deploy with the matching /api/financeiro/itens/venda: the old signature is removed.
BEGIN;

-- Which item and how many. Older sales kept only free text and stay NULL.
ALTER TABLE public.financeiro_lancamentos
  ADD COLUMN item_id uuid REFERENCES public.financeiro_itens(id) ON DELETE RESTRICT,
  ADD COLUMN quantidade integer CHECK (quantidade>0),
  ADD COLUMN idempotency_key text;
CREATE UNIQUE INDEX financeiro_lancamentos_idempotency
  ON public.financeiro_lancamentos(escola_id,idempotency_key) WHERE idempotency_key IS NOT NULL;

DROP FUNCTION public.registrar_venda_avulsa(uuid,uuid,uuid,integer,numeric,numeric,
  public.metodo_pagamento_enum,public.financeiro_status,text,uuid);

-- The price is the catalogue's; p_total_esperado is what the operator saw and must match.
-- p_metodo NULL = delivered now, paid later: a pending charge and no payment.
CREATE FUNCTION public.registrar_venda_avulsa(p_escola_id uuid,p_aluno_id uuid,p_item_id uuid,p_quantidade integer,
  p_desconto numeric,p_total_esperado numeric,p_metodo public.pagamento_metodo,p_idempotency_key text,
  p_reference text DEFAULT NULL,p_evidence_url text DEFAULT NULL,p_descricao text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  a uuid:=auth.uid(); k text:=btrim(coalesce(p_idempotency_key,'')); d numeric:=coalesce(p_desconto,0);
  item public.financeiro_itens%ROWTYPE; sale public.financeiro_lancamentos%ROWTYPE; pay public.pagamentos%ROWTYPE;
  total numeric; replay boolean:=false;
BEGIN
  IF a IS NULL OR p_escola_id IS NULL OR NOT coalesce(public.is_super_admin() OR public.user_has_role_in_school(p_escola_id,
      ARRAY['secretaria','financeiro','secretaria_financeiro','admin_financeiro','admin_escola','admin','staff_admin']),false)
  THEN RAISE EXCEPTION 'SALE_FORBIDDEN' USING ERRCODE='42501'; END IF;
  IF p_aluno_id IS NULL OR p_item_id IS NULL OR p_quantidade IS NULL OR p_quantidade<=0 OR char_length(k) NOT BETWEEN 8 AND 200
     OR d<0 OR d<>round(d,2) OR p_total_esperado IS NULL
  THEN RAISE EXCEPTION 'SALE_INVALID' USING ERRCODE='22023'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.alunos s WHERE s.id=p_aluno_id AND s.escola_id=p_escola_id)
  THEN RAISE EXCEPTION 'SALE_STUDENT_NOT_FOUND' USING ERRCODE='42501'; END IF;

  -- Same per-student lock as the payment writer, taken before the item in every sale.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('financeiro:student:'||p_escola_id::text||':'||p_aluno_id::text,0));
  SELECT * INTO item FROM public.financeiro_itens i WHERE i.id=p_item_id AND i.escola_id=p_escola_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'SALE_ITEM_NOT_FOUND' USING ERRCODE='42501'; END IF;

  SELECT * INTO sale FROM public.financeiro_lancamentos l WHERE l.escola_id=p_escola_id AND l.idempotency_key=k;
  IF FOUND THEN
    replay:=true;
    SELECT * INTO pay FROM public.pagamentos p WHERE p.escola_id=p_escola_id AND p.idempotency_key='venda:'||k;
    IF (sale.aluno_id,sale.item_id,sale.quantidade,sale.valor_desconto,sale.valor_total,pay.metodo::text)
       IS DISTINCT FROM (p_aluno_id,p_item_id,p_quantidade,d,p_total_esperado,p_metodo::text)
    THEN RAISE EXCEPTION 'SALE_REPLAY_CONFLICT' USING ERRCODE='23505'; END IF;
  ELSE
    IF NOT item.ativo THEN RAISE EXCEPTION 'SALE_ITEM_INACTIVE' USING ERRCODE='23514'; END IF;
    total:=item.preco*p_quantidade-d;
    IF total<=0 THEN RAISE EXCEPTION 'SALE_INVALID' USING ERRCODE='22023'; END IF;
    IF total<>p_total_esperado THEN RAISE EXCEPTION 'SALE_PRICE_CHANGED' USING ERRCODE='40001'; END IF;
    IF item.controla_estoque THEN
      IF item.estoque_atual<p_quantidade THEN RAISE EXCEPTION 'SALE_OUT_OF_STOCK' USING ERRCODE='23514'; END IF;
      UPDATE public.financeiro_itens SET estoque_atual=estoque_atual-p_quantidade,updated_at=now() WHERE id=item.id RETURNING * INTO item;
    END IF;
    INSERT INTO public.financeiro_lancamentos(escola_id,aluno_id,tipo,origem,categoria,descricao,valor_original,valor_multa,valor_desconto,
        status,metodo_pagamento,created_by,item_id,quantidade,idempotency_key)
      VALUES(p_escola_id,p_aluno_id,'debito','venda_avulsa',item.categoria,coalesce(nullif(btrim(p_descricao),''),'Venda de '||item.nome),
        item.preco*p_quantidade,0,d,'pendente',
        (CASE p_metodo::text WHEN 'cash' THEN 'numerario' WHEN 'transfer' THEN 'transferencia' WHEN 'tpa' THEN 'multicaixa'
          WHEN 'mcx' THEN 'multicaixa' WHEN 'kwik' THEN 'multicaixa' END)::public.metodo_pagamento_enum,a,item.id,p_quantidade,k)
      RETURNING * INTO sale;
    IF p_metodo IS NOT NULL THEN
      -- Settled, pending, reference and proof rules all belong to the canonical writer.
      SELECT * INTO pay FROM public.financeiro_registrar_pagamento_secretaria(p_escola_id,p_aluno_id,NULL,total,p_metodo,
        nullif(btrim(p_reference),''),nullif(btrim(p_evidence_url),''),NULL,
        jsonb_build_object('origem','venda_avulsa','lancamento_id',sale.id,'descricao_item',sale.descricao,'idempotency_key','venda:'||k));
    END IF;
  END IF;
  RETURN jsonb_build_object('lancamento_id',sale.id,'pagamento_id',pay.id,'pagamento_status',pay.status,
    'total',to_char(sale.valor_total,'FM999999999990.00'),'estoque_atual',CASE WHEN item.controla_estoque THEN item.estoque_atual END,'replayed',replay);
END $$;

-- The charge is marked paid only by its settled payment, now or when a card or transfer is
-- confirmed later. Paid charges are immutable (block_paid_updates), so a reversal is recorded
-- on the payment, exactly as for other counter payments.
CREATE FUNCTION public.venda_item_pagamento_liquidado() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NOT pg_catalog.pg_input_is_valid(NEW.meta->>'lancamento_id','uuid') THEN RETURN NULL; END IF;
  UPDATE public.financeiro_lancamentos l SET status='pago',data_pagamento=NEW.settled_at,updated_at=now()
    WHERE l.id=(NEW.meta->>'lancamento_id')::uuid AND l.escola_id=NEW.escola_id AND l.aluno_id=NEW.aluno_id
      AND l.origem='venda_avulsa' AND l.item_id IS NOT NULL AND l.status='pendente' AND l.valor_total=NEW.valor_pago;
  RETURN NULL;
END $$;
CREATE TRIGGER venda_item_pagamento_liquidado AFTER INSERT OR UPDATE OF status ON public.pagamentos
  FOR EACH ROW WHEN (NEW.status::text='settled' AND NEW.meta ? 'lancamento_id') EXECUTE FUNCTION public.venda_item_pagamento_liquidado();

REVOKE ALL ON FUNCTION public.venda_item_pagamento_liquidado(),
  public.registrar_venda_avulsa(uuid,uuid,uuid,integer,numeric,numeric,public.pagamento_metodo,text,text,text,text)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.registrar_venda_avulsa(uuid,uuid,uuid,integer,numeric,numeric,public.pagamento_metodo,text,text,text,text) TO authenticated;
COMMIT;
