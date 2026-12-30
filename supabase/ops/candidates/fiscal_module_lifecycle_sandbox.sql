-- REVIEW CANDIDATE. Disposable PG17 only, after fiscal_module_authority_sandbox.sql.
--
-- Closes three gates of the 2026-12-30 audit:
--   P0-06 a voided payment produces exactly one credit note for the original document, or cancels
--         a request that provably never reached the provider;
--   P0-07 one read catalogue of external documents (never the native signed ledger), with an
--         explicit check so a native SAF-T cannot silently omit official external documents;
--   P1-01/02 reconciliation payments <-> documents for Super Admin, and a portal projection.
BEGIN;

-- Catalogue of documents issued by an external provider ------------------------
CREATE TABLE public.fiscal_external_documents_sandbox (
  operation_id uuid PRIMARY KEY REFERENCES public.fiscal_operations(id) ON DELETE RESTRICT,
  empresa_id uuid NOT NULL,
  connection_id uuid NOT NULL,
  payment_id uuid REFERENCES public.pagamentos(id) ON DELETE RESTRICT,
  original_operation_id uuid REFERENCES public.fiscal_external_documents_sandbox(operation_id) ON DELETE RESTRICT,
  document_type text NOT NULL CHECK (document_type IN ('FT','FR','RC','NC','ND')),
  document_number text NOT NULL,
  external_document_id text NOT NULL,
  issue_date date NOT NULL,
  net_amount numeric(18,2) NOT NULL CHECK (net_amount >= 0),
  tax_amount numeric(18,2) NOT NULL CHECK (tax_amount >= 0),
  total_amount numeric(18,2) NOT NULL CHECK (total_amount > 0),
  customer_name text NOT NULL,
  customer_nif text,
  lines jsonb NOT NULL CHECK (jsonb_typeof(lines)='array'),
  simulated boolean NOT NULL,
  -- What the tax authority confirmed, never what KLASSE did. No writer exists until a partner
  -- returns verifiable evidence, and a simulated document can never leave the first state.
  agt_status text NOT NULL DEFAULT 'not_transmitted' CHECK (agt_status IN ('not_transmitted','submitted','accepted','rejected')),
  agt_reference text,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  CHECK (net_amount+tax_amount=total_amount),
  CHECK ((document_type='NC')=(original_operation_id IS NOT NULL)),
  CHECK (NOT simulated OR (agt_status='not_transmitted' AND agt_reference IS NULL)),
  CHECK (agt_status NOT IN ('accepted','rejected') OR agt_reference IS NOT NULL),
  UNIQUE (connection_id,external_document_id),
  UNIQUE (connection_id,document_type,document_number)
);
CREATE INDEX fiscal_external_documents_period_sandbox ON public.fiscal_external_documents_sandbox(empresa_id,issue_date,operation_id);
CREATE INDEX fiscal_external_documents_payment_sandbox ON public.fiscal_external_documents_sandbox(payment_id) WHERE payment_id IS NOT NULL;

CREATE TABLE public.fiscal_credit_notes_sandbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- The ledger only voids whole payments, so one full credit per original is the limit.
  original_operation_id uuid NOT NULL UNIQUE REFERENCES public.fiscal_operations(id) ON DELETE RESTRICT,
  payment_id uuid NOT NULL REFERENCES public.pagamentos(id) ON DELETE RESTRICT,
  reason text NOT NULL,
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','enqueued','not_required')),
  blocked_code text CHECK (blocked_code IN ('ORIGINAL_UNRESOLVED','ORIGINAL_CONNECTION_INACTIVE')),
  credit_operation_id uuid UNIQUE REFERENCES public.fiscal_operations(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((state='enqueued')=(credit_operation_id IS NOT NULL)),
  CHECK (state='pending' OR blocked_code IS NULL)
);
CREATE INDEX fiscal_credit_notes_pending_sandbox ON public.fiscal_credit_notes_sandbox(updated_at,id) WHERE state='pending';
CREATE INDEX fiscal_credit_notes_payment_sandbox ON public.fiscal_credit_notes_sandbox(payment_id);

ALTER TABLE public.fiscal_external_documents_sandbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fiscal_credit_notes_sandbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.fiscal_external_documents_sandbox,public.fiscal_credit_notes_sandbox FROM PUBLIC,anon,authenticated,service_role;

-- Recorded in the same transaction that marks the operation as succeeded.
CREATE FUNCTION public.fiscal_external_document_record_sandbox() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE o public.fiscal_operations%ROWTYPE; v_provider text; v_total numeric; v_net numeric; v_payment uuid; v_original uuid;
BEGIN
  SELECT * INTO STRICT o FROM public.fiscal_operations WHERE id=NEW.operation_id;
  SELECT c.provider_code INTO STRICT v_provider FROM public.fiscal_provider_connections c WHERE c.id=NEW.connection_id;
  v_total:=(o.request_payload->>'expectedTotal')::numeric;
  -- Legacy simulated snapshots carry no tax split and were always zero-rated.
  v_net:=coalesce((o.request_payload->>'expectedNet')::numeric,v_total);
  IF o.source_kind='payment' THEN v_payment:=o.source_id;
  ELSIF o.source_kind='credit_note' THEN
    SELECT n.payment_id,n.original_operation_id INTO STRICT v_payment,v_original FROM public.fiscal_credit_notes_sandbox n WHERE n.id=o.source_id;
  END IF;
  -- A reused number or id means the response is not this document: reconcile, never overwrite.
  IF EXISTS (SELECT 1 FROM public.fiscal_external_documents_sandbox d WHERE d.connection_id=NEW.connection_id
      AND (d.external_document_id=NEW.external_document_id OR (d.document_type=o.document_type AND d.document_number=NEW.document_number)))
  THEN RAISE EXCEPTION 'FISCAL_DOCUMENT_DUPLICATE' USING ERRCODE='23505'; END IF;
  INSERT INTO public.fiscal_external_documents_sandbox(operation_id,empresa_id,connection_id,payment_id,original_operation_id,
      document_type,document_number,external_document_id,issue_date,net_amount,tax_amount,total_amount,customer_name,customer_nif,lines,simulated)
    VALUES(o.id,o.empresa_id,o.connection_id,v_payment,v_original,o.document_type,NEW.document_number,NEW.external_document_id,
      (o.request_payload->>'issueDate')::date,v_net,v_total-v_net,v_total,
      o.request_payload->'customer'->>'name',o.request_payload->'customer'->>'nif',o.request_payload->'lines',v_provider='mock');
  RETURN NULL;
END $$;
CREATE TRIGGER fiscal_external_document_record AFTER UPDATE OF status ON public.fiscal_operation_processing
  FOR EACH ROW WHEN (NEW.status='succeeded' AND OLD.status IS DISTINCT FROM 'succeeded')
  EXECUTE FUNCTION public.fiscal_external_document_record_sandbox();

-- Credit notes ----------------------------------------------------------------
-- Moves one pending credit as far as the evidence allows. Idempotent; safe to repeat.
--   original never reached the provider -> cancel it, no credit note is due;
--   original failed                    -> nothing was issued, no credit note is due;
--   original issued                    -> enqueue the NC on the SAME connection;
--   outcome unknown / connection off   -> stay pending with a visible reason.
CREATE FUNCTION public.fiscal_credit_note_advance_one_sandbox(p_credit uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE n public.fiscal_credit_notes_sandbox%ROWTYPE; p public.fiscal_operation_processing%ROWTYPE;
  o public.fiscal_operations%ROWTYPE; v_block text; v_op uuid;
BEGIN
  SELECT * INTO n FROM public.fiscal_credit_notes_sandbox WHERE id=p_credit FOR UPDATE;
  IF NOT FOUND OR n.state<>'pending' THEN RETURN n.state; END IF;
  SELECT * INTO STRICT p FROM public.fiscal_operation_processing WHERE operation_id=n.original_operation_id FOR NO KEY UPDATE;
  SELECT * INTO STRICT o FROM public.fiscal_operations WHERE id=n.original_operation_id;
  IF p.status IN ('queued','retry') THEN
    -- 'retry' is only reached when the provider was not called or proved non-issuance.
    UPDATE public.fiscal_operation_processing SET status='failed',last_error_code='SOURCE_VOIDED_BEFORE_ISSUE' WHERE operation_id=p.operation_id;
    INSERT INTO public.fiscal_operation_events(operation_id,empresa_id,event_type,fencing_token,attempt,error_code)
      VALUES(p.operation_id,p.empresa_id,'failed',p.fencing_token,p.attempts,'SOURCE_VOIDED_BEFORE_ISSUE');
    UPDATE public.fiscal_credit_notes_sandbox SET state='not_required',blocked_code=NULL,updated_at=now() WHERE id=n.id;
    RETURN 'not_required';
  ELSIF p.status='failed' THEN
    UPDATE public.fiscal_credit_notes_sandbox SET state='not_required',blocked_code=NULL,updated_at=now() WHERE id=n.id;
    RETURN 'not_required';
  ELSIF p.status<>'succeeded' THEN v_block:='ORIGINAL_UNRESOLVED';
  ELSE
    PERFORM 1 FROM public.fiscal_provider_connections c WHERE c.id=o.connection_id AND c.status='active' FOR SHARE;
    IF NOT FOUND THEN v_block:='ORIGINAL_CONNECTION_INACTIVE'; END IF;
  END IF;
  IF v_block IS NOT NULL THEN
    UPDATE public.fiscal_credit_notes_sandbox SET blocked_code=v_block,updated_at=clock_timestamp() WHERE id=n.id;
    RETURN 'pending';
  END IF;
  v_op:=public.fiscal_provider_enqueue_sandbox(o.empresa_id,o.connection_id,'credit_note',n.id,'NC','credit:'||n.id::text,
    o.request_payload||jsonb_build_object('issueDate',to_char(now() AT TIME ZONE 'Africa/Luanda','YYYY-MM-DD'),
      'originalDocumentId',p.external_document_id,'originalDocumentNumber',p.document_number,'creditReason',n.reason));
  UPDATE public.fiscal_credit_notes_sandbox SET state='enqueued',credit_operation_id=v_op,blocked_code=NULL,updated_at=now() WHERE id=n.id;
  RETURN 'enqueued';
END $$;

-- Any ledger writer that voids a settled payment reaches this, in its own transaction.
CREATE FUNCTION public.fiscal_payment_void_sandbox() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_original uuid; v_credit uuid;
BEGIN
  UPDATE public.fiscal_held_payments_sandbox SET closed_at=now(),closed_as='voided' WHERE payment_id=NEW.id AND closed_at IS NULL;
  -- By payment, not by current company: a rebound school still credits the original issuer.
  FOR v_original IN SELECT o.id FROM public.fiscal_operations o
    WHERE o.source_kind='payment' AND o.source_id=NEW.id AND o.document_type='FR' LOOP
    INSERT INTO public.fiscal_credit_notes_sandbox(original_operation_id,payment_id,reason)
      VALUES(v_original,NEW.id,left(coalesce(nullif(btrim(NEW.meta->'reversao'->>'motivo'),''),'Pagamento anulado'),500))
      ON CONFLICT(original_operation_id) DO NOTHING RETURNING id INTO v_credit;
    IF v_credit IS NOT NULL THEN PERFORM public.fiscal_credit_note_advance_one_sandbox(v_credit); END IF;
  END LOOP;
  RETURN NULL;
END $$;
CREATE INDEX fiscal_operations_source_sandbox ON public.fiscal_operations(source_id,source_kind);
CREATE TRIGGER zz_fiscal_payment_void AFTER UPDATE OF status ON public.pagamentos
  FOR EACH ROW WHEN (OLD.status::text='settled' AND NEW.status::text IN ('voided','estornado'))
  EXECUTE FUNCTION public.fiscal_payment_void_sandbox();

-- Called by the worker before claiming. Oldest untouched first, so blocked ones rotate.
CREATE FUNCTION public.fiscal_credit_notes_advance_sandbox(p_limit integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v uuid; n integer:=0;
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 50 THEN RAISE EXCEPTION 'FISCAL_CLAIM_LIMIT_INVALID' USING ERRCODE='22023'; END IF;
  FOR v IN SELECT c.id FROM public.fiscal_credit_notes_sandbox c WHERE c.state='pending'
    ORDER BY c.updated_at,c.id LIMIT p_limit FOR UPDATE SKIP LOCKED LOOP
    IF public.fiscal_credit_note_advance_one_sandbox(v)<>'pending' THEN n:=n+1; END IF;
  END LOOP;
  RETURN n;
END $$;

-- Reconciliation ----------------------------------------------------------------
-- Every settled payment of the period falls in exactly one bucket, so the buckets always add
-- up to the ledger. 'uncovered' is the honest name for money without any fiscal request.
CREATE FUNCTION public.fiscal_module_read_sandbox(p_escola uuid,p_from date,p_to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE e uuid; shared boolean; ent jsonb; rules jsonb; report jsonb; docs jsonb; credits jsonb; hist jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT coalesce(public.is_super_admin(),false) THEN RAISE EXCEPTION 'FISCAL_MODULE_FORBIDDEN' USING ERRCODE='42501'; END IF;
  IF p_from IS NULL OR p_to IS NULL OR p_to<p_from OR p_to-p_from>366 THEN RAISE EXCEPTION 'FISCAL_MODULE_INVALID' USING ERRCODE='22023'; END IF;
  SELECT b.empresa_id INTO e FROM public.fiscal_escola_bindings b
    WHERE b.escola_id=p_escola AND b.is_primary AND b.effective_to IS NULL AND b.effective_from<=current_date;
  SELECT EXISTS(SELECT 1 FROM public.fiscal_escola_bindings b WHERE b.empresa_id=e AND b.is_primary AND b.effective_to IS NULL AND b.escola_id<>p_escola) INTO shared;
  SELECT to_jsonb(x)||jsonb_build_object('effective',public.fiscal_school_entitled_sandbox(p_escola,(now() AT TIME ZONE 'Africa/Luanda')::date))
    INTO ent FROM (SELECT status,contract_reference,valid_from,valid_until,revision FROM public.fiscal_school_entitlements_sandbox WHERE escola_id=p_escola) x;
  SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.service_key,x.effective_from DESC),'[]'::jsonb) INTO rules FROM (
    SELECT id,service_key,tax_rate,exemption_code,legal_basis,evidence_reference,effective_from,effective_to
    FROM public.fiscal_tax_rules_sandbox WHERE empresa_id=e ORDER BY service_key,effective_from DESC LIMIT 200) x;

  WITH paid AS (
    SELECT p.id,p.valor_pago,p.fiscal_documento_id,coalesce(p.data_pagamento,(p.settled_at AT TIME ZONE 'Africa/Luanda')::date,p.day_key) AS d
    FROM public.pagamentos p WHERE p.escola_id=p_escola AND p.status::text='settled' AND p.valor_pago>0
  ), placed AS (
    SELECT q.id,q.valor_pago,q.d,h.service_key,
      CASE WHEN c.state IS NOT NULL THEN 'resettled'
        WHEN pr.status='succeeded' THEN 'documented' WHEN pr.status IN ('failed','dead') THEN 'failed'
        WHEN pr.status IS NOT NULL THEN 'pending' WHEN q.fiscal_documento_id IS NOT NULL THEN 'documented'
        WHEN h.payment_id IS NOT NULL THEN 'held' ELSE 'uncovered' END AS bucket,
      CASE WHEN c.state IS NOT NULL THEN 'SETTLED_AGAIN_AFTER_VOID' WHEN pr.status IN ('failed','dead') THEN pr.last_error_code ELSE h.reason END AS code
    FROM paid q
    LEFT JOIN LATERAL (SELECT x.id FROM public.fiscal_operations x WHERE x.source_id=q.id AND x.source_kind='payment'
      AND x.document_type='FR' ORDER BY x.created_at DESC,x.id LIMIT 1) o ON true
    LEFT JOIN public.fiscal_operation_processing pr ON pr.operation_id=o.id
    LEFT JOIN public.fiscal_credit_notes_sandbox c ON c.original_operation_id=o.id
    LEFT JOIN public.fiscal_held_payments_sandbox h ON h.payment_id=q.id AND h.closed_at IS NULL
    WHERE q.d BETWEEN p_from AND p_to
  )
  SELECT jsonb_build_object(
    'ledger',(SELECT jsonb_build_object('count',count(*),'total',to_char(coalesce(sum(valor_pago),0),'FM999999999999990.00')) FROM placed),
    'buckets',coalesce((SELECT jsonb_object_agg(b.bucket,jsonb_build_object('count',b.n,'total',to_char(b.t,'FM999999999999990.00')))
      FROM (SELECT bucket,count(*) n,sum(valor_pago) t FROM placed GROUP BY bucket) b),'{}'::jsonb),
    'exceptions',coalesce((SELECT jsonb_agg(jsonb_build_object('payment_id',x.id,'date',x.d,'amount',to_char(x.valor_pago,'FM999999999999990.00'),
        'bucket',x.bucket,'code',x.code,'service_key',x.service_key) ORDER BY x.d,x.id)
      FROM (SELECT * FROM placed WHERE bucket NOT IN ('documented','pending') ORDER BY d,id LIMIT 50) x),'[]'::jsonb)) INTO report;

  -- Company documents are limited to the ones that came from this school's payments.
  SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.document_type,x.simulated),'[]'::jsonb) INTO docs FROM (
    SELECT d.document_type,d.simulated,d.agt_status,count(*) AS count,to_char(sum(d.net_amount),'FM999999999999990.00') AS net,
      to_char(sum(d.tax_amount),'FM999999999999990.00') AS tax,to_char(sum(d.total_amount),'FM999999999999990.00') AS total
    FROM public.fiscal_external_documents_sandbox d JOIN public.pagamentos p ON p.id=d.payment_id AND p.escola_id=p_escola
    WHERE d.issue_date BETWEEN p_from AND p_to GROUP BY 1,2,3) x;
  SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.created_at,x.id),'[]'::jsonb) INTO credits FROM (
    SELECT n.id,n.payment_id,n.blocked_code,n.created_at FROM public.fiscal_credit_notes_sandbox n
    JOIN public.pagamentos p ON p.id=n.payment_id AND p.escola_id=p_escola
    WHERE n.state='pending' ORDER BY n.created_at,n.id LIMIT 50) x;
  SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC,x.action_id),'[]'::jsonb) INTO hist FROM (
    SELECT action_id,actor_id,created_at,request FROM public.fiscal_module_decisions_sandbox
    WHERE escola_id=p_escola ORDER BY created_at DESC,action_id LIMIT 20) x;
  RETURN jsonb_build_object('empresa_id',e,'shared',shared,'entitlement',ent,'rules',rules,'report',report,
    'documents',docs,'pending_credits',credits,'history',hist);
END $$;

-- Portal: same authority as individual documents. The purchaser may be a third party, so its
-- name and NIF are never returned here, only whether the document has an identified purchaser.
CREATE FUNCTION public.fiscal_portal_documents_sandbox(p_escola uuid,p_aluno uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM public._aluno_documento_autorizar(p_escola,p_aluno);
  RETURN coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.issue_date DESC,x.id) FROM (
    SELECT d.operation_id AS id,d.payment_id,d.document_type,d.document_number,d.issue_date,
      to_char(d.total_amount,'FM999999999999990.00') AS total,d.simulated,d.agt_status,
      d.customer_nif IS NOT NULL AND d.customer_nif<>'999999999' AS identified_purchaser,
      EXISTS (SELECT 1 FROM public.fiscal_external_documents_sandbox nc WHERE nc.original_operation_id=d.operation_id) AS credited
    FROM public.fiscal_external_documents_sandbox d
    JOIN public.pagamentos p ON p.id=d.payment_id AND p.escola_id=p_escola AND p.aluno_id=p_aluno
    ORDER BY d.issue_date DESC,d.operation_id LIMIT 50) x),'[]'::jsonb);
END $$;

-- Official (non-simulated) external documents a native-only SAF-T would leave out.
CREATE FUNCTION public.fiscal_saft_external_count_sandbox(p_empresa uuid,p_from date,p_to date) RETURNS bigint
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT count(*) FROM public.fiscal_external_documents_sandbox d
  WHERE d.empresa_id=p_empresa AND d.issue_date BETWEEN p_from AND p_to AND NOT d.simulated
$$;

REVOKE ALL ON FUNCTION public.fiscal_external_document_record_sandbox(),public.fiscal_credit_note_advance_one_sandbox(uuid),
  public.fiscal_payment_void_sandbox(),public.fiscal_credit_notes_advance_sandbox(integer),
  public.fiscal_module_read_sandbox(uuid,date,date),public.fiscal_portal_documents_sandbox(uuid,uuid),
  public.fiscal_saft_external_count_sandbox(uuid,date,date) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.fiscal_credit_notes_advance_sandbox(integer),public.fiscal_saft_external_count_sandbox(uuid,date,date) TO service_role;
GRANT EXECUTE ON FUNCTION public.fiscal_module_read_sandbox(uuid,date,date),public.fiscal_portal_documents_sandbox(uuid,uuid) TO authenticated;
COMMIT;
