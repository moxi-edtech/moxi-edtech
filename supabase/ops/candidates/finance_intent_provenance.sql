-- Candidate only: explicit proof provenance, no historical backfill.
-- Install after finance_identity_checkout_wiring.sql. Old unresolved proofs
-- require reconciliation; do not infer the submitter from a draft creator.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
DO $preflight$
BEGIN
 IF md5(pg_get_functiondef('public.validar_pagamento(uuid,boolean,text)'::regprocedure)) IS DISTINCT FROM '099739c61636cf66b8dc9fe03931c099'
 OR md5(pg_get_functiondef('public.financeiro_materialize_intent_payment()'::regprocedure)) IS DISTINCT FROM '756a3211aa51aa219d5647b7cacc8af8'
 OR md5(pg_get_functiondef('public.financeiro_guard_pagamento_insert()'::regprocedure)) IS DISTINCT FROM '83de6da64372b754b1e6dabf5a23ddc8'
 THEN RAISE EXCEPTION 'FINANCE_INTENT_PROVENANCE_BASELINE_DRIFT'; END IF;
END $preflight$;
ALTER TABLE public.pagamento_intents ADD COLUMN proof_submitted_by uuid;
CREATE FUNCTION klasse_private.guard_finance_intent_provenance()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE direct_request boolean:=current_user IN ('authenticated','anon'); actor uuid:=auth.uid();
BEGIN
 -- Direct legacy submissions must retain the live receive capability.
 -- Canonical SECURITY DEFINER validation keeps its separate validate gate.
 IF direct_request AND NOT klasse_identity.checkout_capability_allowed(NEW.escola_id,'payments.receive') THEN
  RAISE EXCEPTION 'IDENTITY_CHECKOUT_CAPABILITY_REQUIRED' USING ERRCODE='42501';
 END IF;
 IF TG_OP='INSERT' THEN
  IF direct_request AND (actor IS NULL OR NEW.created_by IS DISTINCT FROM actor) THEN
   RAISE EXCEPTION 'FINANCE_INTENT_ACTOR_FORBIDDEN' USING ERRCODE='42501';
  END IF;
  NEW.proof_submitted_by:=CASE WHEN NEW.status='pending' THEN actor ELSE NULL END;
 ELSE
  IF direct_request AND (NEW.id IS DISTINCT FROM OLD.id OR NEW.escola_id IS DISTINCT FROM OLD.escola_id
   OR NEW.aluno_id IS DISTINCT FROM OLD.aluno_id OR NEW.servico_pedido_id IS DISTINCT FROM OLD.servico_pedido_id
   OR NEW.created_by IS DISTINCT FROM OLD.created_by OR NEW.amount IS DISTINCT FROM OLD.amount
   OR NEW.currency IS DISTINCT FROM OLD.currency OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
   OR (OLD.status='pending' AND (NEW.method IS DISTINCT FROM OLD.method OR NEW.reference IS DISTINCT FROM OLD.reference
       OR NEW.evidence_url IS DISTINCT FROM OLD.evidence_url OR NEW.terminal_id IS DISTINCT FROM OLD.terminal_id
       OR NEW.status NOT IN ('pending','settled')))
   OR (OLD.status='settled' AND NEW.status IS DISTINCT FROM OLD.status))
  THEN RAISE EXCEPTION 'FINANCE_INTENT_EVIDENCE_IMMUTABLE' USING ERRCODE='42501'; END IF;
  NEW.proof_submitted_by:=CASE WHEN NEW.status='pending' AND OLD.status IS DISTINCT FROM 'pending' THEN actor ELSE OLD.proof_submitted_by END;
 END IF;
 IF direct_request AND NEW.status='settled' AND (TG_OP='INSERT' OR OLD.status IS DISTINCT FROM 'settled')
 AND NOT EXISTS(SELECT 1 FROM public.pagamentos p WHERE p.pagamento_intent_id=NEW.id
   AND p.escola_id=NEW.escola_id AND p.aluno_id=NEW.aluno_id AND p.valor_pago=NEW.amount
   AND p.status='settled' AND p.settled_at IS NOT NULL
   AND p.metodo::text=CASE WHEN NEW.method='kiwk' THEN 'kwik' ELSE NEW.method END)
 THEN RAISE EXCEPTION 'FINANCE_INTENT_CANONICAL_SETTLEMENT_REQUIRED' USING ERRCODE='42501'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION klasse_private.guard_finance_intent_provenance() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER trg_finance_intent_provenance BEFORE INSERT OR UPDATE ON public.pagamento_intents
 FOR EACH ROW EXECUTE FUNCTION klasse_private.guard_finance_intent_provenance();
DO $patch$
DECLARE d text; old text; new text;
BEGIN
 d:=pg_get_functiondef('public.validar_pagamento(uuid,boolean,text)'::regprocedure);
 old:='IF v_intent.status=''pending'' AND (v_intent.created_by IS NULL OR v_intent.created_by=v_actor_id) THEN';
 new:='IF v_intent.status=''pending'' AND v_intent.proof_submitted_by IS NULL THEN RAISE EXCEPTION ''FINANCE_INTENT_PROOF_PROVENANCE_REQUIRED'' USING ERRCODE=''42501''; END IF;'||chr(10)||
 '  IF v_intent.status=''pending'' AND v_intent.proof_submitted_by=v_actor_id THEN';
 IF (length(d)-length(replace(d,old,'')))/length(old)<>1 THEN RAISE EXCEPTION 'VALIDATOR_PROVENANCE_ANCHOR_DRIFT'; END IF;
 EXECUTE replace(d,old,new);
 d:=pg_get_functiondef('public.financeiro_materialize_intent_payment()'::regprocedure);
 old:='  v_legacy text;';
 new:='  v_legacy text;'||chr(10)||'  v_actor uuid:=auth.uid();'||chr(10)||'  v_existing public.pagamentos%ROWTYPE;';
 IF (length(d)-length(replace(d,old,'')))/length(old)<>1 THEN RAISE EXCEPTION 'MATERIALIZER_ANCHOR_DRIFT'; END IF;
 d:=replace(d,old,new);
 old:='  INSERT INTO public.pagamentos (';
 new:=$materialize$
  SELECT * INTO v_existing FROM public.pagamentos WHERE pagamento_intent_id=NEW.id;
  IF FOUND THEN
   IF v_existing.escola_id IS DISTINCT FROM NEW.escola_id OR v_existing.aluno_id IS DISTINCT FROM NEW.aluno_id
     OR v_existing.valor_pago IS DISTINCT FROM round(NEW.amount::numeric,2)
     OR v_existing.metodo IS DISTINCT FROM v_metodo::text OR v_existing.status IS DISTINCT FROM 'settled'
     OR v_existing.settled_at IS NULL THEN RAISE EXCEPTION 'FINANCE_INTENT_PAYMENT_MISMATCH' USING ERRCODE='23514'; END IF;
   RETURN NEW;
  END IF;
  IF v_metodo='cash' OR v_actor IS NULL OR NEW.proof_submitted_by IS NULL
   OR v_actor=NEW.proof_submitted_by OR NEW.currency<>'AOA'
   OR NOT coalesce(klasse_private.finance_radar_view_allowed(NEW.escola_id),false)
   OR NOT klasse_identity.checkout_capability_allowed(NEW.escola_id,'payments.validate')
  THEN RAISE EXCEPTION 'FINANCE_INTENT_INDEPENDENT_VALIDATION_REQUIRED' USING ERRCODE='42501'; END IF;
  INSERT INTO public.pagamentos (
$materialize$;
 IF (length(d)-length(replace(d,old,'')))/length(old)<>1 THEN RAISE EXCEPTION 'MATERIALIZER_INSERT_ANCHOR_DRIFT'; END IF;
 d:=replace(d,old,new);
 old:=E'    NEW.created_by,\n    COALESCE(NEW.settled_at,now()),\n    NEW.created_by,';
 new:=E'    NEW.proof_submitted_by,\n    COALESCE(NEW.settled_at,now()),\n    v_actor,';
 IF (length(d)-length(replace(d,old,'')))/length(old)<>1 THEN RAISE EXCEPTION 'MATERIALIZER_ACTOR_ANCHOR_DRIFT'; END IF;
 EXECUTE replace(d,old,new);
END $patch$;
CREATE OR REPLACE FUNCTION public.financeiro_guard_pagamento_insert()
RETURNS trigger LANGUAGE plpgsql SET search_path TO 'pg_catalog','public' AS $$
BEGIN
 IF current_user <> 'postgres'
    AND NEW.status IN ('settled','concluido','pago','confirmed','paid','succeeded') THEN
  RAISE EXCEPTION 'IMMUTABILITY: pagamento liquidado deve ser criado/liquidado por RPC canónica';
 END IF;
 IF current_user IN ('authenticated','anon') THEN
  IF auth.uid() IS NULL OR (NEW.created_by IS NOT NULL AND NEW.created_by IS DISTINCT FROM auth.uid())
    OR NEW.pagamento_intent_id IS NOT NULL
    OR NEW.meta ?| ARRAY['pedido_id','servico_pedido_id','pagamento_intent_id','batch_idempotency_key','batch_fingerprint','batch_index','emitir_recibo'] THEN
    RAISE EXCEPTION 'FINANCE_DIRECT_PAYMENT_PROVENANCE_FORBIDDEN' USING ERRCODE='42501';
  END IF;
  NEW.created_by:=auth.uid();
  IF NOT klasse_identity.checkout_capability_allowed(NEW.escola_id,'payments.receive') THEN
   RAISE EXCEPTION 'IDENTITY_CHECKOUT_CAPABILITY_REQUIRED' USING ERRCODE='42501';
  END IF;
 END IF;
 RETURN NEW;
END $$;
COMMIT;
