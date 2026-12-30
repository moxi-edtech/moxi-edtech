-- REVIEW CANDIDATE. Disposable PG17 only, after the provider, acquirer and admin candidates.
-- Needs financeiro_venda_itens.sql (item of a sale). Not a migration: no hosted SQL, no production connection, no native emission is enabled.
--
-- Closes four gates of the 2026-12-30 audit:
--   P0-01 one issuer per company: native documents are refused while an external connection is active;
--   P0-03 tax is resolved from an explicit, versioned, evidenced rule. Never a default rate;
--   P0-05 every settled payment of a subscribed school is either enqueued or visibly held;
--   P0-08 the commercial subscription is checked by the database, separately from the connection.
-- A fiscal gap never blocks or rewrites the payment itself.
BEGIN;

-- Commercial entitlement: one row per school, absent = not subscribed.
CREATE TABLE public.fiscal_school_entitlements_sandbox (
  escola_id uuid PRIMARY KEY,
  status text NOT NULL CHECK (status IN ('active','suspended')),
  contract_reference text NOT NULL CHECK (char_length(contract_reference) BETWEEN 1 AND 200),
  valid_from date NOT NULL,
  valid_until date,
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  updated_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (valid_until IS NULL OR valid_until >= valid_from)
);

-- Tax classification belongs to the legal entity. service_key only ever comes from
-- fiscal_service_catalog_sandbox: 'propina', 'servico:<servicos_escola.codigo>' or
-- 'artigo:<financeiro_itens.id>'.
CREATE TABLE public.fiscal_tax_rules_sandbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.fiscal_empresas(id) ON DELETE RESTRICT,
  service_key text NOT NULL CHECK (service_key ~ '^(propina|servico:[^[:space:]](.{0,98}[^[:space:]])?|artigo:[0-9a-f-]{36})$'),
  tax_rate numeric(5,2) NOT NULL CHECK (tax_rate >= 0 AND tax_rate < 100),
  exemption_code text CHECK (exemption_code ~ '^M[0-9]{2}$'),
  legal_basis text NOT NULL CHECK (char_length(legal_basis) BETWEEN 3 AND 300),
  evidence_reference text NOT NULL CHECK (char_length(evidence_reference) BETWEEN 3 AND 500),
  effective_from date NOT NULL,
  effective_to date,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (effective_to IS NULL OR effective_to >= effective_from),
  -- Zero tax always states why; a taxed service never carries an exemption.
  CHECK ((tax_rate = 0) = (exemption_code IS NOT NULL)),
  UNIQUE (empresa_id,service_key,effective_from)
);
CREATE UNIQUE INDEX fiscal_tax_rules_open_sandbox
  ON public.fiscal_tax_rules_sandbox(empresa_id,service_key) WHERE effective_to IS NULL;

-- Settled payments that could not be turned into a request. Never silently dropped.
CREATE TABLE public.fiscal_held_payments_sandbox (
  payment_id uuid PRIMARY KEY REFERENCES public.pagamentos(id) ON DELETE RESTRICT,
  escola_id uuid NOT NULL,
  empresa_id uuid NOT NULL REFERENCES public.fiscal_empresas(id) ON DELETE RESTRICT,
  reason text NOT NULL CHECK (reason IN ('SERVICE_UNIDENTIFIED','TAX_RULE_MISSING','AMOUNT_INVALID')),
  service_key text,
  created_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz,
  closed_as text CHECK (closed_as IN ('enqueued','voided')),
  CHECK ((closed_at IS NULL) = (closed_as IS NULL))
);
CREATE INDEX fiscal_held_payments_open_sandbox
  ON public.fiscal_held_payments_sandbox(escola_id,created_at,payment_id) WHERE closed_at IS NULL;

-- Append-only decision log; the primary key is also the idempotency key.
CREATE TABLE public.fiscal_module_decisions_sandbox (
  action_id uuid PRIMARY KEY,
  actor_id uuid NOT NULL,
  escola_id uuid NOT NULL,
  empresa_id uuid,
  request jsonb NOT NULL,
  previous jsonb,
  result jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX fiscal_module_decisions_school_sandbox
  ON public.fiscal_module_decisions_sandbox(escola_id,created_at DESC,action_id);

ALTER TABLE public.fiscal_school_entitlements_sandbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fiscal_tax_rules_sandbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fiscal_held_payments_sandbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fiscal_module_decisions_sandbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.fiscal_school_entitlements_sandbox,public.fiscal_tax_rules_sandbox,
  public.fiscal_held_payments_sandbox,public.fiscal_module_decisions_sandbox
  FROM PUBLIC,anon,authenticated,service_role;

-- One issuer per company ----------------------------------------------------
-- Native insertion and external activation take the same per-company lock, so one always
-- observes the other. History is untouched; only new native documents are refused.
CREATE FUNCTION public.fiscal_native_issuer_guard_sandbox() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock_shared(pg_catalog.hashtextextended('fiscal-issuer:'||NEW.empresa_id::text,0));
  IF EXISTS (SELECT 1 FROM public.fiscal_provider_connections c
             WHERE c.empresa_id=NEW.empresa_id AND c.status='active') THEN
    RAISE EXCEPTION 'FISCAL_ISSUER_EXCLUSIVE' USING ERRCODE='23514',
      DETAIL='An external provider is the active issuer of this company.';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER aa_fiscal_native_issuer_guard BEFORE INSERT ON public.fiscal_documentos
  FOR EACH ROW EXECUTE FUNCTION public.fiscal_native_issuer_guard_sandbox();

CREATE FUNCTION public.fiscal_external_issuer_lock_sandbox() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('fiscal-issuer:'||NEW.empresa_id::text,0));
  RETURN NEW;
END $$;
CREATE TRIGGER aa_fiscal_external_issuer_lock BEFORE INSERT OR UPDATE OF status ON public.fiscal_provider_connections
  FOR EACH ROW WHEN (NEW.status='active') EXECUTE FUNCTION public.fiscal_external_issuer_lock_sandbox();

-- Entitlement and tax resolution --------------------------------------------
CREATE FUNCTION public.fiscal_school_entitled_sandbox(p_escola uuid,p_on date) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT EXISTS (SELECT 1 FROM public.fiscal_school_entitlements_sandbox e
    WHERE e.escola_id=p_escola AND e.status='active' AND e.valid_from<=p_on
      AND (e.valid_until IS NULL OR e.valid_until>=p_on))
$$;

-- Defence in depth behind the payment trigger: a new sale needs a subscribed school whatever
-- the caller. Credit notes stay allowed: suspension must not prevent correcting history.
CREATE FUNCTION public.fiscal_operation_entitlement_guard_sandbox() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NEW.document_type='NC' THEN RETURN NEW; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.fiscal_escola_bindings b
    WHERE b.empresa_id=NEW.empresa_id AND b.is_primary AND b.effective_to IS NULL
      AND public.fiscal_school_entitled_sandbox(b.escola_id,(now() AT TIME ZONE 'Africa/Luanda')::date))
  THEN RAISE EXCEPTION 'FISCAL_ENTITLEMENT_REQUIRED' USING ERRCODE='42501'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER fiscal_operation_entitlement_guard BEFORE INSERT ON public.fiscal_operations
  FOR EACH ROW EXECUTE FUNCTION public.fiscal_operation_entitlement_guard_sandbox();

-- What a school can charge, read from its own catalogues. There is no fiscal copy of them.
-- The enrolment fee has a price on the class, not a catalogue row; the admission checkout
-- already names it SERV_MATRICULA.
CREATE FUNCTION public.fiscal_service_catalog_sandbox(p_escola uuid) RETURNS TABLE(service_key text,name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT 'propina','Pagamento de mensalidade'
  UNION ALL SELECT 'servico:'||s.codigo,s.nome FROM public.servicos_escola s WHERE s.escola_id=p_escola
  UNION ALL SELECT 'servico:SERV_MATRICULA','Matrícula' WHERE NOT EXISTS
    (SELECT 1 FROM public.servicos_escola s WHERE s.escola_id=p_escola AND s.codigo='SERV_MATRICULA')
  UNION ALL SELECT 'artigo:'||i.id::text,i.nome FROM public.financeiro_itens i WHERE i.escola_id=p_escola
$$;

-- Which catalogue entry a payment is for. Only ids are read from the payment and each one is
-- looked up within the same school (and student); names and codes sent by a client are ignored.
-- No row means unidentified: the payment is held, never guessed.
CREATE FUNCTION public.fiscal_payment_service_sandbox(p_payment public.pagamentos) RETURNS TABLE(service_key text,description text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE
  m jsonb:=coalesce(p_payment.meta,'{}'::jsonb); v_items jsonb; v_index integer; v_id uuid; v_pedido uuid;
BEGIN
  IF p_payment.mensalidade_id IS NOT NULL THEN
    RETURN QUERY SELECT 'propina'::text,'Pagamento de mensalidade'::text; RETURN;
  END IF;

  -- Documents and portal requests: the ledger row points to the intent of the request.
  IF p_payment.pagamento_intent_id IS NOT NULL THEN
    RETURN QUERY SELECT 'servico:'||s.codigo,s.nome FROM public.pagamento_intents n
      JOIN public.servico_pedidos q ON q.id=n.servico_pedido_id AND q.escola_id=n.escola_id AND q.aluno_id=n.aluno_id
      JOIN public.servicos_escola s ON s.id=q.servico_escola_id AND s.escola_id=q.escola_id
      WHERE n.id=p_payment.pagamento_intent_id AND n.escola_id=p_payment.escola_id AND n.aluno_id=p_payment.aluno_id;
    RETURN;
  END IF;

  -- Counter, re-enrolment and admission carts. A batch stores the whole cart in every payment
  -- and batch_index says which line this one is. The cart may share one pedido_id, so a line
  -- that cannot be resolved must not fall back to it.
  v_items:=CASE WHEN jsonb_typeof(m->'itens')='array' THEN m->'itens' WHEN jsonb_typeof(m->'itens_pagamento')='array' THEN m->'itens_pagamento' END;
  IF jsonb_array_length(v_items)>0 THEN
    v_index:=CASE WHEN m->>'batch_index' ~ '^[0-9]{1,4}$' THEN (m->>'batch_index')::integer
                  WHEN jsonb_array_length(v_items)=1 THEN 0 END;
    IF NOT pg_input_is_valid(coalesce(v_items->v_index->>'id',''),'uuid') THEN RETURN; END IF;
    v_id:=(v_items->v_index->>'id')::uuid;
    RETURN QUERY SELECT 'servico:'||s.codigo,s.nome FROM public.servicos_escola s WHERE s.id=v_id AND s.escola_id=p_payment.escola_id;
    IF FOUND THEN RETURN; END IF;
    RETURN QUERY SELECT c.service_key,c.name FROM public.matriculas t
      JOIN public.fiscal_service_catalog_sandbox(p_payment.escola_id) c ON c.service_key='servico:SERV_MATRICULA'
      WHERE t.id=v_id AND t.escola_id=p_payment.escola_id AND t.aluno_id=p_payment.aluno_id;
    RETURN;
  END IF;

  IF pg_input_is_valid(coalesce(m->>'lancamento_id',''),'uuid') THEN
    v_id:=(m->>'lancamento_id')::uuid;
    RETURN QUERY SELECT 'artigo:'||i.id::text,CASE WHEN l.quantidade>1 THEN l.quantidade::text||' x '||i.nome ELSE i.nome END
      FROM public.financeiro_lancamentos l JOIN public.financeiro_itens i ON i.id=l.item_id AND i.escola_id=l.escola_id
      WHERE l.id=v_id AND l.escola_id=p_payment.escola_id AND l.aluno_id=p_payment.aluno_id;
    RETURN;
  END IF;

  IF pg_input_is_valid(coalesce(m->>'pedido_id',''),'uuid') THEN
    v_pedido:=(m->>'pedido_id')::uuid;
    RETURN QUERY SELECT 'servico:'||s.codigo,s.nome FROM public.servico_pedidos q
      JOIN public.servicos_escola s ON s.id=q.servico_escola_id AND s.escola_id=q.escola_id
      WHERE q.id=v_pedido AND q.escola_id=p_payment.escola_id AND q.aluno_id=p_payment.aluno_id;
  END IF;
END $$;

-- The only producer of a sale request. Returns what happened; the caller decides nothing.
-- p_payment is the payment row as just written (also valid inside its own trigger).
CREATE FUNCTION public.fiscal_payment_admit_sandbox(p_payment public.pagamentos) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  v_empresa uuid; v_connection uuid; v_pin_empresa uuid; v_pin_connection uuid;
  v_customer jsonb:=jsonb_build_object('name','Consumidor final','nif','999999999');
  v_date date; v_key text; v_description text; v_hold text; v_rule public.fiscal_tax_rules_sandbox%ROWTYPE;
  v_total numeric; v_unit numeric; v_net numeric; v_line jsonb;
BEGIN
  IF p_payment.status::text<>'settled' OR p_payment.valor_pago IS NULL OR p_payment.valor_pago<=0 THEN RETURN 'not_applicable'; END IF;
  SELECT b.empresa_id INTO v_empresa FROM public.fiscal_escola_bindings b
    WHERE b.escola_id=p_payment.escola_id AND b.is_primary AND b.effective_to IS NULL AND b.effective_from<=current_date;
  IF NOT FOUND THEN RETURN 'not_applicable'; END IF;
  SELECT c.id INTO v_connection FROM public.fiscal_provider_connections c
    WHERE c.empresa_id=v_empresa AND c.environment='sandbox' AND public.fiscal_provider_plug_ready(c.provider_code) AND c.status='active'
    FOR SHARE;
  IF NOT FOUND THEN RETURN 'not_applicable'; END IF;
  IF NOT public.fiscal_school_entitled_sandbox(p_payment.escola_id,(now() AT TIME ZONE 'Africa/Luanda')::date) THEN RETURN 'not_entitled'; END IF;
  -- Already documented by either issuer: never a second document for the same payment.
  IF p_payment.fiscal_documento_id IS NOT NULL THEN RETURN 'native_document'; END IF;
  IF EXISTS (SELECT 1 FROM public.fiscal_operations o WHERE o.empresa_id=v_empresa
      AND o.source_kind='payment' AND o.source_id=p_payment.id AND o.document_type='FR') THEN RETURN 'already_enqueued'; END IF;

  IF p_payment.meta ? 'fiscal_acquirer_intent_id' THEN
    SELECT jsonb_build_object('name',i.declaration->>'name','nif',i.declaration->>'nif'),r.empresa_id,r.connection_id
      INTO v_customer,v_pin_empresa,v_pin_connection
      FROM public.fiscal_payment_acquirer_sandbox l
      JOIN public.fiscal_acquirer_checkout_sandbox r ON r.intent_id=l.intent_id
      JOIN public.fiscal_acquirer_intents_sandbox i ON i.id=r.intent_id
      WHERE l.payment_id=p_payment.id AND l.escola_id=p_payment.escola_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'FISCAL_PAYMENT_LINK_MISSING' USING ERRCODE='23514'; END IF;
    -- A rebound school does not redirect an earlier declaration; it surfaces as uncovered.
    IF (v_pin_empresa,v_pin_connection) IS DISTINCT FROM (v_empresa,v_connection) THEN RETURN 'connection_changed'; END IF;
  END IF;

  v_date:=coalesce(p_payment.data_pagamento,(p_payment.settled_at AT TIME ZONE 'Africa/Luanda')::date,p_payment.day_key);
  SELECT x.service_key,x.description INTO v_key,v_description FROM public.fiscal_payment_service_sandbox(p_payment) x;
  IF p_payment.valor_pago<>round(p_payment.valor_pago,2) THEN v_hold:='AMOUNT_INVALID';
  ELSIF v_key IS NULL THEN v_hold:='SERVICE_UNIDENTIFIED';
  ELSE
    SELECT * INTO v_rule FROM public.fiscal_tax_rules_sandbox t
      WHERE t.empresa_id=v_empresa AND t.service_key=v_key AND t.effective_from<=v_date
        AND (t.effective_to IS NULL OR t.effective_to>=v_date);
    IF NOT FOUND THEN v_hold:='TAX_RULE_MISSING'; END IF;
  END IF;
  IF v_hold IS NOT NULL THEN
    INSERT INTO public.fiscal_held_payments_sandbox(payment_id,escola_id,empresa_id,reason,service_key)
      VALUES(p_payment.id,p_payment.escola_id,v_empresa,v_hold,v_key)
      ON CONFLICT(payment_id) DO UPDATE SET reason=excluded.reason,service_key=excluded.service_key,
        empresa_id=excluded.empresa_id,closed_at=NULL,closed_as=NULL;
    RETURN 'held';
  END IF;

  -- The amount received is the gross total of the document. Six decimals in the net unit price
  -- make net + tax return to the exact amount received, for every rate.
  v_total:=p_payment.valor_pago;
  v_unit:=CASE WHEN v_rule.tax_rate=0 THEN v_total ELSE round(v_total*100/(100+v_rule.tax_rate),6) END;
  v_net:=round(v_unit,2);
  v_line:=jsonb_build_object('serviceKey',v_key,
    'description',left(v_description,500),
    'quantity','1','unitPrice',CASE WHEN v_rule.tax_rate=0 THEN to_char(v_unit,'FM999999999999990.00') ELSE to_char(v_unit,'FM999999999999990.000000') END,
    'taxRate',to_char(v_rule.tax_rate,'FM990.00'),'taxRuleId',v_rule.id,'legalBasis',v_rule.legal_basis)
    || CASE WHEN v_rule.exemption_code IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('exemptionCode',v_rule.exemption_code) END;
  PERFORM public.fiscal_provider_enqueue_sandbox(v_empresa,v_connection,'payment',p_payment.id,'FR','payment:'||p_payment.id::text||':FR',
    jsonb_build_object('contractVersion','school-payment-v1','issueDate',to_char(v_date,'YYYY-MM-DD'),'currency','AOA',
      'customer',v_customer,'lines',jsonb_build_array(v_line),
      'expectedNet',to_char(v_net,'FM999999999999990.00'),'expectedTax',to_char(v_total-v_net,'FM999999999999990.00'),
      'expectedTotal',to_char(v_total,'FM999999999999990.00')));
  UPDATE public.fiscal_held_payments_sandbox SET closed_at=now(),closed_as='enqueued' WHERE payment_id=p_payment.id AND closed_at IS NULL;
  RETURN 'enqueued';
END $$;

-- Same trigger name and events as before: every ledger writer (counter, batch, proof approval,
-- gateway, reconciliation) reaches it because it hangs off the payment row, not off a route.
CREATE OR REPLACE FUNCTION public.fiscal_provider_payment_outbox_sandbox() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM public.fiscal_payment_admit_sandbox(NEW);
  RETURN NULL;
END $$;

-- Super Admin decisions -----------------------------------------------------
CREATE FUNCTION public.fiscal_module_command_sandbox(p_escola uuid,p_key uuid,p_action text,p_payload jsonb,p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  a uuid:=auth.uid(); req jsonb; result jsonb; prev jsonb; e uuid; v_reason text:=btrim(coalesce(p_reason,''));
  old_row public.fiscal_module_decisions_sandbox%ROWTYPE; ent public.fiscal_school_entitlements_sandbox%ROWTYPE;
  rule public.fiscal_tax_rules_sandbox%ROWTYPE; pay public.pagamentos%ROWTYPE; held public.fiscal_held_payments_sandbox%ROWTYPE;
  v_today date:=(now() AT TIME ZONE 'Africa/Luanda')::date; v_from date; v_id uuid; v_outcome text;
BEGIN
  IF a IS NULL OR NOT coalesce(public.is_super_admin(),false) THEN RAISE EXCEPTION 'FISCAL_MODULE_FORBIDDEN' USING ERRCODE='42501'; END IF;
  IF p_escola IS NULL OR p_key IS NULL OR p_action IS NULL OR p_action NOT IN ('entitlement_set','tax_rule_publish','held_release')
    OR p_payload IS NULL OR jsonb_typeof(p_payload)<>'object' OR char_length(v_reason) NOT BETWEEN 10 AND 500
  THEN RAISE EXCEPTION 'FISCAL_MODULE_INVALID' USING ERRCODE='22023'; END IF;
  req:=jsonb_build_object('action',p_action,'payload',p_payload,'reason',v_reason);
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('fiscal-module:'||p_escola::text,0));
  SELECT * INTO old_row FROM public.fiscal_module_decisions_sandbox WHERE action_id=p_key;
  IF FOUND THEN
    IF (old_row.actor_id,old_row.escola_id,old_row.request) IS DISTINCT FROM (a,p_escola,req)
    THEN RAISE EXCEPTION 'FISCAL_MODULE_REPLAY_CONFLICT' USING ERRCODE='23505'; END IF;
    RETURN old_row.result;
  END IF;
  SELECT b.empresa_id INTO e FROM public.fiscal_escola_bindings b
    WHERE b.escola_id=p_escola AND b.is_primary AND b.effective_to IS NULL AND b.effective_from<=current_date;
  IF e IS NULL THEN RAISE EXCEPTION 'FISCAL_MODULE_NO_BINDING' USING ERRCODE='23514'; END IF;

  IF p_action='entitlement_set' THEN
    SELECT * INTO ent FROM public.fiscal_school_entitlements_sandbox WHERE escola_id=p_escola FOR UPDATE;
    IF coalesce(ent.revision,0) IS DISTINCT FROM (p_payload->>'expected_revision')::integer
    THEN RAISE EXCEPTION 'FISCAL_MODULE_STALE' USING ERRCODE='40001'; END IF;
    prev:=CASE WHEN ent.escola_id IS NULL THEN NULL ELSE to_jsonb(ent) END;
    INSERT INTO public.fiscal_school_entitlements_sandbox(escola_id,status,contract_reference,valid_from,valid_until,updated_by)
      VALUES(p_escola,p_payload->>'status',btrim(p_payload->>'contract_reference'),(p_payload->>'valid_from')::date,(p_payload->>'valid_until')::date,a)
      ON CONFLICT(escola_id) DO UPDATE SET status=excluded.status,contract_reference=excluded.contract_reference,
        valid_from=excluded.valid_from,valid_until=excluded.valid_until,updated_by=excluded.updated_by,updated_at=now(),
        revision=public.fiscal_school_entitlements_sandbox.revision+1
      RETURNING * INTO ent;
    result:=jsonb_build_object('status',ent.status,'revision',ent.revision);

  ELSIF p_action='tax_rule_publish' THEN
    -- One company, several schools: a per-school decision must not reclassify the others.
    IF EXISTS (SELECT 1 FROM public.fiscal_escola_bindings b WHERE b.empresa_id=e AND b.is_primary
        AND b.effective_to IS NULL AND b.escola_id<>p_escola)
    THEN RAISE EXCEPTION 'FISCAL_MODULE_SHARED_COMPANY' USING ERRCODE='23514'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.fiscal_service_catalog_sandbox(p_escola) c WHERE c.service_key=p_payload->>'service_key')
    THEN RAISE EXCEPTION 'FISCAL_MODULE_SERVICE_UNKNOWN' USING ERRCODE='23514'; END IF;
    v_from:=(p_payload->>'effective_from')::date;
    IF v_from IS NULL THEN RAISE EXCEPTION 'FISCAL_MODULE_INVALID' USING ERRCODE='22023'; END IF;
    SELECT * INTO rule FROM public.fiscal_tax_rules_sandbox t
      WHERE t.empresa_id=e AND t.service_key=p_payload->>'service_key' AND t.effective_to IS NULL FOR UPDATE;
    IF FOUND THEN
      -- Published periods are history: a new version only replaces the future.
      IF v_from<=rule.effective_from OR v_from<=v_today THEN RAISE EXCEPTION 'FISCAL_MODULE_RULE_RETROACTIVE' USING ERRCODE='23514'; END IF;
      prev:=to_jsonb(rule);
      UPDATE public.fiscal_tax_rules_sandbox SET effective_to=v_from-1 WHERE id=rule.id;
    END IF;
    INSERT INTO public.fiscal_tax_rules_sandbox(empresa_id,service_key,tax_rate,exemption_code,legal_basis,evidence_reference,effective_from,created_by)
      VALUES(e,p_payload->>'service_key',(p_payload->>'tax_rate')::numeric,nullif(btrim(p_payload->>'exemption_code'),''),
        btrim(p_payload->>'legal_basis'),btrim(p_payload->>'evidence_reference'),v_from,a) RETURNING id INTO v_id;
    result:=jsonb_build_object('rule_id',v_id,'replaced_rule_id',rule.id);

  ELSE
    -- Lock order payment -> held row, the same as the ledger writers.
    SELECT * INTO pay FROM public.pagamentos WHERE id=(p_payload->>'payment_id')::uuid AND escola_id=p_escola FOR NO KEY UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'FISCAL_MODULE_PAYMENT_SCOPE' USING ERRCODE='42501'; END IF;
    SELECT * INTO held FROM public.fiscal_held_payments_sandbox WHERE payment_id=pay.id AND closed_at IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'FISCAL_MODULE_NOT_HELD' USING ERRCODE='55000'; END IF;
    prev:=to_jsonb(held);
    v_outcome:=public.fiscal_payment_admit_sandbox(pay);
    IF v_outcome<>'enqueued' THEN RAISE EXCEPTION 'FISCAL_MODULE_STILL_HELD' USING ERRCODE='23514',DETAIL=v_outcome; END IF;
    result:=jsonb_build_object('payment_id',pay.id,'outcome',v_outcome);
  END IF;
  INSERT INTO public.fiscal_module_decisions_sandbox(action_id,actor_id,escola_id,empresa_id,request,previous,result)
    VALUES(p_key,a,p_escola,e,req,prev,result);
  RETURN result;
END $$;

REVOKE ALL ON FUNCTION public.fiscal_native_issuer_guard_sandbox(),public.fiscal_external_issuer_lock_sandbox(),
  public.fiscal_school_entitled_sandbox(uuid,date),public.fiscal_operation_entitlement_guard_sandbox(),
  public.fiscal_service_catalog_sandbox(uuid),public.fiscal_payment_service_sandbox(public.pagamentos),
  public.fiscal_payment_admit_sandbox(public.pagamentos),public.fiscal_provider_payment_outbox_sandbox(),
  public.fiscal_module_command_sandbox(uuid,uuid,text,jsonb,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.fiscal_module_command_sandbox(uuid,uuid,text,jsonb,text) TO authenticated;
COMMIT;
