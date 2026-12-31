-- Operational rollback for #985 sale candidate only. Do not run before rolling back application.
-- Exact previous function from production. New nullable columns/index preserved. No data rewrite.
BEGIN;
SET LOCAL lock_timeout='3s';
DO $guard$ BEGIN
 IF md5((SELECT prosrc FROM pg_proc WHERE oid=to_regprocedure('public.registrar_venda_avulsa(uuid,uuid,uuid,integer,numeric,numeric,public.pagamento_metodo,text,text,text,text)'))) IS DISTINCT FROM 'b0e8ac8e547446d7f6ebde3558d4534a' OR md5((SELECT prosrc FROM pg_proc WHERE oid=to_regprocedure('public.venda_item_pagamento_liquidado()'))) IS DISTINCT FROM 'dc5017b25917415a307892fcd6efc585' THEN RAISE EXCEPTION 'SALE_ROLLBACK_BASELINE_CHANGED'; END IF;
 IF EXISTS(SELECT 1 FROM public.financeiro_lancamentos WHERE origem::text='venda_avulsa' AND item_id IS NOT NULL) THEN RAISE EXCEPTION 'SALE_ROLLBACK_REQUIRES_REVIEW'; END IF;
END $guard$;
DROP TRIGGER venda_item_pagamento_liquidado ON public.pagamentos;
DROP FUNCTION public.venda_item_pagamento_liquidado();
DROP FUNCTION public.registrar_venda_avulsa(uuid,uuid,uuid,integer,numeric,numeric,public.pagamento_metodo,text,text,text,text);
CREATE OR REPLACE FUNCTION public.registrar_venda_avulsa(p_escola_id uuid, p_aluno_id uuid, p_item_id uuid, p_quantidade integer, p_valor_unit numeric, p_desconto numeric DEFAULT 0, p_metodo_pagamento metodo_pagamento_enum DEFAULT 'numerario'::metodo_pagamento_enum, p_status financeiro_status DEFAULT 'pago'::financeiro_status, p_descricao text DEFAULT NULL::text, p_created_by uuid DEFAULT NULL::uuid)
 RETURNS TABLE(lancamento_id uuid, estoque_atual integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_item financeiro_itens%ROWTYPE;
  v_total numeric(12,2);
  v_desc text;
BEGIN
  IF p_quantidade IS NULL OR p_quantidade <= 0 THEN
    RAISE EXCEPTION 'Quantidade inválida';
  END IF;

  SELECT *
  INTO v_item
  FROM financeiro_itens
  WHERE id = p_item_id
    AND escola_id = p_escola_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Item não encontrado para a escola';
  END IF;

  IF v_item.controla_estoque AND v_item.estoque_atual < p_quantidade THEN
    RAISE EXCEPTION 'Estoque insuficiente';
  END IF;

  v_total := coalesce(p_valor_unit, v_item.preco) * p_quantidade;
  v_desc := coalesce(p_descricao, 'Venda de ' || v_item.nome);

  UPDATE financeiro_itens AS fi
  SET estoque_atual = fi.estoque_atual
        - CASE WHEN v_item.controla_estoque THEN p_quantidade ELSE 0 END,
      updated_at = now()
  WHERE fi.id = v_item.id
  RETURNING fi.estoque_atual INTO estoque_atual;

  INSERT INTO financeiro_lancamentos (
    escola_id,
    aluno_id,
    matricula_id,
    tipo,
    origem,
    descricao,
    valor_original,
    valor_multa,
    valor_desconto,
    status,
    data_pagamento,
    metodo_pagamento,
    created_by
  ) VALUES (
    p_escola_id,
    p_aluno_id,
    NULL,
    'debito',
    'venda_avulsa',
    v_desc,
    v_total,
    0,
    coalesce(p_desconto, 0),
    coalesce(p_status, 'pago'),
    CASE WHEN coalesce(p_status, 'pago') = 'pago' THEN now() ELSE NULL END,
    p_metodo_pagamento,
    p_created_by
  ) RETURNING id INTO lancamento_id;

  RETURN NEXT;
END;
$function$;
REVOKE ALL ON FUNCTION public.registrar_venda_avulsa(uuid,uuid,uuid,integer,numeric,numeric,public.metodo_pagamento_enum,public.financeiro_status,text,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.registrar_venda_avulsa(uuid,uuid,uuid,integer,numeric,numeric,public.metodo_pagamento_enum,public.financeiro_status,text,uuid) TO authenticated,service_role;
DO $guard$ BEGIN IF md5((SELECT prosrc FROM pg_proc WHERE oid=to_regprocedure('public.registrar_venda_avulsa(uuid,uuid,uuid,integer,numeric,numeric,public.metodo_pagamento_enum,public.financeiro_status,text,uuid)'))) IS DISTINCT FROM 'a99eac90f9c5f4d55ea11040317601f4' THEN RAISE EXCEPTION 'SALE_ROLLBACK_HASH_MISMATCH';END IF;END $guard$;
COMMIT;
