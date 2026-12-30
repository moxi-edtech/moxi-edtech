-- REVIEW CANDIDATE. Apply only to disposable PG17, after fiscal_acquirer_selection_sandbox.sql.
-- Canonical payment functions are NOT replaced. Invoker wrappers preserve caller RLS.
BEGIN;
CREATE TABLE public.fiscal_acquirer_checkout_sandbox (
  intent_id uuid PRIMARY KEY REFERENCES public.fiscal_acquirer_intents_sandbox(id),
  escola_id uuid NOT NULL,
  aluno_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  empresa_id uuid NOT NULL,
  connection_id uuid NOT NULL,
  fingerprint jsonb NOT NULL,
  expected jsonb NOT NULL,
  FOREIGN KEY (empresa_id,connection_id) REFERENCES public.fiscal_provider_connections(empresa_id,id)
);
CREATE TABLE public.fiscal_payment_acquirer_sandbox (
  payment_id uuid PRIMARY KEY REFERENCES public.pagamentos(id),
  intent_id uuid NOT NULL REFERENCES public.fiscal_acquirer_checkout_sandbox(intent_id),
  escola_id uuid NOT NULL,
  payment_key text NOT NULL,
  UNIQUE(escola_id,payment_key)
);
ALTER TABLE public.fiscal_acquirer_checkout_sandbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fiscal_payment_acquirer_sandbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.fiscal_acquirer_checkout_sandbox,public.fiscal_payment_acquirer_sandbox FROM PUBLIC,anon,authenticated,service_role;

-- This helper authorizes and reserves but does not perform any payment. Wrappers
-- call it inside the same statement as the canonical financial writer.
CREATE FUNCTION public.fiscal_checkout_reserve_sandbox(
  p_escola uuid,p_aluno uuid,p_checkout uuid,p_selection jsonb,p_key text,p_mode text,
  p_items jsonb,p_method public.pagamento_metodo,p_reference text,p_evidence text,p_gateway text,p_meta jsonb
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 a uuid; i uuid; f jsonb; e jsonb; old_row public.fiscal_acquirer_checkout_sandbox%ROWTYPE;
 v_empresa uuid; v_connection uuid;
BEGIN
 a:=public.fiscal_acquirer_authorize_sandbox(p_escola,p_aluno);
 IF p_selection IS NULL OR jsonb_typeof(p_selection)<>'object' OR coalesce(p_mode,'') NOT IN ('single','batch')
   OR p_checkout IS NULL OR p_key IS NULL OR length(p_key)>128 OR p_key NOT IN (p_checkout::text,p_checkout::text||':0')
   OR (p_mode='batch' AND p_key<>p_checkout::text)
   OR jsonb_typeof(p_items) IS DISTINCT FROM 'array' OR p_method IS NULL
   OR p_meta IS NULL OR jsonb_typeof(p_meta)<>'object'
 THEN RAISE EXCEPTION 'FISCAL_CHECKOUT_INVALID' USING ERRCODE='22023'; END IF;
 IF jsonb_array_length(p_items) NOT BETWEEN 1 AND 50
   OR (p_mode='single' AND jsonb_array_length(p_items)<>1)
   OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_items) x
     WHERE jsonb_typeof(x)<>'object' OR coalesce(x->>'tipo','') NOT IN ('mensalidade','servico')
       OR (x->>'preco') IS NULL OR (x->>'preco')::numeric<=0
       OR (x->>'preco')::numeric<>round((x->>'preco')::numeric,2)
       OR (x->>'tipo'='mensalidade' AND x->>'id' IS NULL))
 THEN RAISE EXCEPTION 'FISCAL_CHECKOUT_INVALID' USING ERRCODE='22023'; END IF;
 SELECT b.empresa_id,c.id INTO STRICT v_empresa,v_connection
 FROM public.fiscal_escola_bindings b JOIN public.fiscal_provider_connections c ON c.empresa_id=b.empresa_id
 WHERE b.escola_id=p_escola AND b.is_primary AND b.effective_to IS NULL AND b.effective_from<=current_date
 AND c.environment='sandbox' AND public.fiscal_provider_plug_ready(c.provider_code) AND c.status='active';
 i:=public.fiscal_acquirer_capture_sandbox(p_escola,p_aluno,p_checkout,
    p_selection->>'role',(p_selection->>'existing_id')::uuid,p_selection->>'kind',
    p_selection->>'name',p_selection->>'nif',coalesce((p_selection->>'save_default')::boolean,false));
 -- Full normalized request as JSONB, not a lossy hash; declaration has its own exact replay check.
 f:=jsonb_build_object('mode',p_mode,'key',p_key,'items',p_items,'method',p_method,
   'reference',p_reference,'evidence',p_evidence,'gateway',p_gateway,'meta',p_meta);
 SELECT jsonb_object_agg(CASE WHEN p_mode='batch' THEN p_key||':'||(ord-1)::text ELSE p_key END,
   jsonb_build_object('mensalidade_id',CASE WHEN x->>'tipo'='mensalidade' THEN (x->>'id')::uuid ELSE NULL END,
   'amount',(x->>'preco')::numeric,'method',p_method)) INTO e
 FROM jsonb_array_elements(p_items) WITH ORDINALITY t(x,ord);
 SELECT * INTO old_row FROM public.fiscal_acquirer_checkout_sandbox WHERE intent_id=i;
 IF FOUND THEN
   IF (old_row.escola_id,old_row.aluno_id,old_row.actor_id,old_row.empresa_id,old_row.connection_id,old_row.fingerprint,old_row.expected)
     IS DISTINCT FROM (p_escola,p_aluno,a,v_empresa,v_connection,f,e)
   THEN RAISE EXCEPTION 'FISCAL_CHECKOUT_REPLAY_CONFLICT' USING ERRCODE='23505'; END IF;
 ELSE
   -- Never attach a fiscal identity retroactively to a payment from the old path.
   IF EXISTS (SELECT 1 FROM public.pagamentos p WHERE p.escola_id=p_escola AND e ? p.idempotency_key)
   THEN RAISE EXCEPTION 'FISCAL_CHECKOUT_EXISTING_PAYMENT' USING ERRCODE='23505'; END IF;
   INSERT INTO public.fiscal_acquirer_checkout_sandbox VALUES(i,p_escola,p_aluno,a,v_empresa,v_connection,f,e);
 END IF;
 RETURN i;
END $$;
REVOKE ALL ON FUNCTION public.fiscal_checkout_reserve_sandbox(uuid,uuid,uuid,jsonb,text,text,jsonb,public.pagamento_metodo,text,text,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.fiscal_checkout_reserve_sandbox(uuid,uuid,uuid,jsonb,text,text,jsonb,public.pagamento_metodo,text,text,text,jsonb) TO authenticated;

-- A payment can only reference an authorized checkout and the exact expected child.
-- Fires before the existing zz_ outbox trigger, so the linkage is visible there.
CREATE FUNCTION public.fiscal_checkout_bind_payment_sandbox() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r public.fiscal_acquirer_checkout_sandbox%ROWTYPE; item jsonb; ref uuid;
BEGIN
 IF TG_OP='UPDATE' THEN
   IF OLD.meta ? 'fiscal_acquirer_intent_id' OR NEW.meta ? 'fiscal_acquirer_intent_id' THEN
     IF (OLD.meta->>'fiscal_acquirer_intent_id',OLD.escola_id,OLD.aluno_id,OLD.mensalidade_id,
         OLD.valor_pago,OLD.metodo,OLD.idempotency_key)
        IS DISTINCT FROM (NEW.meta->>'fiscal_acquirer_intent_id',NEW.escola_id,NEW.aluno_id,NEW.mensalidade_id,
         NEW.valor_pago,NEW.metodo,NEW.idempotency_key)
     THEN RAISE EXCEPTION 'FISCAL_PAYMENT_IDENTITY_IMMUTABLE' USING ERRCODE='23514'; END IF;
   END IF;
   RETURN NEW;
 END IF;
 IF NOT coalesce(NEW.meta ? 'fiscal_acquirer_intent_id',false) THEN RETURN NEW; END IF;
 ref:=(NEW.meta->>'fiscal_acquirer_intent_id')::uuid;
 SELECT * INTO r FROM public.fiscal_acquirer_checkout_sandbox WHERE intent_id=ref;
 item:=r.expected->NEW.idempotency_key;
 IF NOT FOUND OR r.escola_id IS DISTINCT FROM NEW.escola_id OR r.aluno_id IS DISTINCT FROM NEW.aluno_id
   OR r.actor_id IS DISTINCT FROM auth.uid() OR item IS NULL
   OR NEW.created_by IS DISTINCT FROM r.actor_id
   OR (item->>'mensalidade_id')::uuid IS DISTINCT FROM NEW.mensalidade_id
   OR (item->>'amount')::numeric IS DISTINCT FROM NEW.valor_pago
   OR item->>'method' IS DISTINCT FROM NEW.metodo::text
 THEN RAISE EXCEPTION 'FISCAL_PAYMENT_SCOPE_MISMATCH' USING ERRCODE='42501'; END IF;
 PERFORM public.fiscal_acquirer_authorize_sandbox(NEW.escola_id,NEW.aluno_id);
 INSERT INTO public.fiscal_payment_acquirer_sandbox VALUES(NEW.id,ref,NEW.escola_id,NEW.idempotency_key);
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.fiscal_checkout_bind_payment_sandbox() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER aa_fiscal_checkout_bind AFTER INSERT ON public.pagamentos
 FOR EACH ROW WHEN (NEW.meta ? 'fiscal_acquirer_intent_id') EXECUTE FUNCTION public.fiscal_checkout_bind_payment_sandbox();
CREATE TRIGGER aa_fiscal_checkout_immutable BEFORE UPDATE ON public.pagamentos
 FOR EACH ROW WHEN (OLD.meta ? 'fiscal_acquirer_intent_id' OR NEW.meta ? 'fiscal_acquirer_intent_id')
 EXECUTE FUNCTION public.fiscal_checkout_bind_payment_sandbox();

CREATE FUNCTION public.fiscal_checkout_assert_sandbox(p_intent uuid,p_ids uuid[]) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r public.fiscal_acquirer_checkout_sandbox%ROWTYPE; n integer; expected_n integer;
BEGIN
 SELECT * INTO r FROM public.fiscal_acquirer_checkout_sandbox WHERE intent_id=p_intent;
 IF NOT FOUND OR r.actor_id IS DISTINCT FROM auth.uid() THEN
   RAISE EXCEPTION 'FISCAL_PAYMENT_SCOPE_MISMATCH' USING ERRCODE='42501';
 END IF;
 PERFORM public.fiscal_acquirer_authorize_sandbox(r.escola_id,r.aluno_id);
 SELECT count(*) INTO expected_n FROM jsonb_object_keys(r.expected);
 SELECT count(*) INTO n FROM public.fiscal_payment_acquirer_sandbox WHERE intent_id=p_intent AND payment_id=ANY(p_ids);
 IF n<>expected_n OR cardinality(p_ids) IS DISTINCT FROM expected_n THEN
   RAISE EXCEPTION 'FISCAL_PAYMENT_LINK_CONFLICT' USING ERRCODE='23505';
 END IF;
END $$;
REVOKE ALL ON FUNCTION public.fiscal_checkout_assert_sandbox(uuid,uuid[]) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.fiscal_checkout_assert_sandbox(uuid,uuid[]) TO authenticated;

CREATE FUNCTION public.financeiro_registrar_pagamento_fiscal_sandbox(
 p_escola_id uuid,p_aluno_id uuid,p_mensalidade_id uuid,p_valor numeric,p_metodo public.pagamento_metodo,
 p_checkout uuid,p_selection jsonb,p_key text,p_reference text DEFAULT NULL,p_evidence_url text DEFAULT NULL,
 p_gateway_ref text DEFAULT NULL,p_meta jsonb DEFAULT '{}'::jsonb
) RETURNS public.pagamentos LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE i uuid; p public.pagamentos%ROWTYPE; items jsonb;
BEGIN
 items:=jsonb_build_array(jsonb_build_object('tipo',CASE WHEN p_mensalidade_id IS NULL THEN 'servico' ELSE 'mensalidade' END,
   'id',p_mensalidade_id,'preco',p_valor));
 i:=public.fiscal_checkout_reserve_sandbox(p_escola_id,p_aluno_id,p_checkout,p_selection,p_key,'single',
   items,p_metodo,p_reference,p_evidence_url,p_gateway_ref,p_meta);
 SELECT * INTO p FROM public.financeiro_registrar_pagamento_secretaria(p_escola_id,p_aluno_id,p_mensalidade_id,p_valor,
   p_metodo,p_reference,p_evidence_url,p_gateway_ref,p_meta||jsonb_build_object('idempotency_key',p_key,'fiscal_acquirer_intent_id',i));
 PERFORM public.fiscal_checkout_assert_sandbox(i,ARRAY[p.id]);
 RETURN p;
END $$;
REVOKE ALL ON FUNCTION public.financeiro_registrar_pagamento_fiscal_sandbox(uuid,uuid,uuid,numeric,public.pagamento_metodo,uuid,jsonb,text,text,text,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.financeiro_registrar_pagamento_fiscal_sandbox(uuid,uuid,uuid,numeric,public.pagamento_metodo,uuid,jsonb,text,text,text,text,jsonb) TO authenticated;

CREATE FUNCTION public.financeiro_registrar_pagamentos_fiscal_batch_sandbox(
 p_escola_id uuid,p_aluno_id uuid,p_itens jsonb,p_metodo public.pagamento_metodo,p_idempotency_key text,
 p_checkout uuid,p_selection jsonb,p_reference text DEFAULT NULL,p_evidence_url text DEFAULT NULL,
 p_gateway_ref text DEFAULT NULL,p_meta jsonb DEFAULT '{}'::jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE i uuid; result jsonb; ids uuid[];
BEGIN
 i:=public.fiscal_checkout_reserve_sandbox(p_escola_id,p_aluno_id,p_checkout,p_selection,p_idempotency_key,'batch',
   p_itens,p_metodo,p_reference,p_evidence_url,p_gateway_ref,p_meta);
 result:=public.financeiro_registrar_pagamentos_secretaria_batch(p_escola_id,p_aluno_id,p_itens,p_metodo,
   p_idempotency_key,p_reference,p_evidence_url,p_gateway_ref,p_meta||jsonb_build_object('fiscal_acquirer_intent_id',i));
 IF result->>'ok' IS DISTINCT FROM 'true' THEN
   -- Canonical business rejection is returned as JSON, not an exception.
   -- Raising inside this subtransaction rolls back the snapshot/default and any writes.
   RAISE EXCEPTION USING ERRCODE='P7501', MESSAGE='FISCAL_BATCH_REJECTED';
 END IF;
 SELECT array_agg((x->>'id')::uuid) INTO ids FROM jsonb_array_elements(result->'pagamentos') x;
 PERFORM public.fiscal_checkout_assert_sandbox(i,ids);
 RETURN result;
EXCEPTION WHEN SQLSTATE 'P7501' THEN RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.financeiro_registrar_pagamentos_fiscal_batch_sandbox(uuid,uuid,jsonb,public.pagamento_metodo,text,uuid,jsonb,text,text,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.financeiro_registrar_pagamentos_fiscal_batch_sandbox(uuid,uuid,jsonb,public.pagamento_metodo,text,uuid,jsonb,text,text,text,jsonb) TO authenticated;
-- Legacy simulation only. No M21, real provider or AGT claim from a declaration.
CREATE OR REPLACE FUNCTION public.fiscal_provider_payment_outbox_sandbox()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_empresa uuid;
  v_connection uuid;
  v_amount text;
  v_customer jsonb := jsonb_build_object('name','Consumidor final','nif','999999999');
  v_pin_empresa uuid;
  v_pin_connection uuid;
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

  -- Only the tenant-bound private declaration can supply an identified purchaser.
  -- A disabled/rebound connection does not redirect a previous fiscal request.
  IF NEW.meta ? 'fiscal_acquirer_intent_id' THEN
    SELECT jsonb_build_object('name',i.declaration->>'name','nif',i.declaration->>'nif'),
      r.empresa_id,r.connection_id INTO v_customer,v_pin_empresa,v_pin_connection
    FROM public.fiscal_payment_acquirer_sandbox l
    JOIN public.fiscal_acquirer_checkout_sandbox r ON r.intent_id=l.intent_id
    JOIN public.fiscal_acquirer_intents_sandbox i ON i.id=r.intent_id
    WHERE l.payment_id=NEW.id AND l.escola_id=NEW.escola_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'FISCAL_PAYMENT_LINK_MISSING' USING ERRCODE='23514'; END IF;
    IF (v_pin_empresa,v_pin_connection) IS DISTINCT FROM (v_empresa,v_connection) THEN RETURN NULL; END IF;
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
      'customer', v_customer,
      'lines', jsonb_build_array(jsonb_build_object(
        'description', CASE WHEN NEW.mensalidade_id IS NULL THEN 'Pagamento' ELSE 'Pagamento de mensalidade' END,
        'quantity', '1', 'unitPrice', v_amount, 'taxRate', '0')),
      'expectedTotal', v_amount));
  RETURN NULL;
END;
$$;


COMMIT;
