BEGIN;

-- Atomic payment -> fiscal outbox, sandbox only (approved: trigger on pagamentos).
-- When a payment becomes 'settled', the same transaction enqueues one FR request, but
-- only if the school's primary active fiscal company has an active sandbox
-- connection on a ready plug. Every other school is unaffected apart from one indexed lookup on settle.
-- No payment column, constraint, writer or existing trigger changes; the native fiscal
-- adapter keeps running as today (sandbox documents are simulated). Existing settled
-- payments are not backfilled. Tax/exemption mapping and the payer identity are
-- placeholders until partner homologation: 0% and Consumidor final, as the native fallback.
CREATE FUNCTION public.fiscal_provider_payment_outbox_sandbox()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_empresa uuid;
  v_connection uuid;
  v_amount text;
BEGIN
  IF NEW.valor_pago IS NULL OR NEW.valor_pago <= 0 THEN
    RETURN NULL;
  END IF;

  SELECT b.empresa_id INTO v_empresa
  FROM public.fiscal_escola_bindings b
  WHERE b.escola_id = NEW.escola_id AND b.is_primary AND b.effective_to IS NULL
    AND b.effective_from <= current_date;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  -- Same lock as admission: a disable in flight is waited for, then re-checked.
  SELECT c.id INTO v_connection
  FROM public.fiscal_provider_connections c
  WHERE c.empresa_id = v_empresa AND c.environment = 'sandbox' AND public.fiscal_provider_plug_ready(c.provider_code) AND c.status = 'active'
  FOR SHARE;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  -- One FR per payment: a later re-settlement (e.g. after a void) is a reversal matter,
  -- not a new document, and never blocks the payment.
  IF EXISTS (SELECT 1 FROM public.fiscal_operations o
             WHERE o.empresa_id = v_empresa AND o.source_kind = 'payment'
               AND o.source_id = NEW.id AND o.document_type = 'FR') THEN
    RETURN NULL;
  END IF;

  -- Amounts are never rounded silently. Fails the settlement only for connected schools.
  IF NEW.valor_pago <> round(NEW.valor_pago, 2) THEN
    RAISE EXCEPTION 'FISCAL_PAYMENT_AMOUNT_INVALID' USING ERRCODE = '22023';
  END IF;
  v_amount := to_char(NEW.valor_pago, 'FM999999999999990.00');

  PERFORM public.fiscal_provider_enqueue_sandbox(
    v_empresa, v_connection, 'payment', NEW.id, 'FR', 'payment:' || NEW.id::text || ':FR',
    jsonb_build_object(
      'issueDate', to_char(coalesce(NEW.data_pagamento, (NEW.settled_at AT TIME ZONE 'Africa/Luanda')::date, NEW.day_key), 'YYYY-MM-DD'),
      'currency', 'AOA',
      'customer', jsonb_build_object('name', 'Consumidor final', 'nif', '999999999'),
      'lines', jsonb_build_array(jsonb_build_object(
        'description', CASE WHEN NEW.mensalidade_id IS NULL THEN 'Pagamento' ELSE 'Pagamento de mensalidade' END,
        'quantity', '1', 'unitPrice', v_amount, 'taxRate', '0')),
      'expectedTotal', v_amount));
  RETURN NULL;
END;
$$;

CREATE TRIGGER zz_fiscal_provider_payment_outbox_insert
AFTER INSERT ON public.pagamentos
FOR EACH ROW WHEN (NEW.status = 'settled')
EXECUTE FUNCTION public.fiscal_provider_payment_outbox_sandbox();

CREATE TRIGGER zz_fiscal_provider_payment_outbox_settle
AFTER UPDATE OF status ON public.pagamentos
FOR EACH ROW WHEN (NEW.status = 'settled' AND OLD.status IS DISTINCT FROM 'settled')
EXECUTE FUNCTION public.fiscal_provider_payment_outbox_sandbox();

REVOKE ALL ON FUNCTION public.fiscal_provider_payment_outbox_sandbox() FROM PUBLIC, anon, authenticated, service_role;

COMMIT;
