-- CANDIDATE ONLY. Manual proof review separation, not all finance operations.
-- Install only after explicit per-domain rollout review. No historical backfill.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $$ BEGIN
 IF to_regprocedure('klasse_identity.sod_required(uuid,text)') IS NULL OR to_regprocedure('public.validar_pagamento(uuid,boolean,text)') IS NULL
 OR to_regprocedure('public.validar_lote_pagamentos(uuid,boolean,text)') IS NULL
 OR to_regprocedure('internal.guard_manual_receiving_proof()') IS NULL
 OR to_regprocedure('public.safe_auth_uid()') IS NULL
 OR to_regprocedure('public.klasse_auth_session_live()') IS NULL
 THEN RAISE EXCEPTION 'IDENTITY_SOD_REQUIRES_MANUAL_RECEIVING_FOUNDATION'; END IF;
END $$;

-- Provenance belongs to the reviewed operation itself, not a new approval
-- queue or permission table. NULL means unknown, never "no maker".
ALTER TABLE public.pagamentos ADD COLUMN approval_maker_ids uuid[], ADD COLUMN approval_checker_id uuid;
ALTER TABLE public.pagamento_intents ADD COLUMN approval_maker_ids uuid[], ADD COLUMN approval_checker_id uuid;
COMMENT ON COLUMN public.pagamentos.approval_maker_ids IS 'Server-captured maker identities for manual proof review; NULL = unverified legacy provenance';
COMMENT ON COLUMN public.pagamento_intents.approval_maker_ids IS 'Server-captured maker identities for manual proof review; NULL = unverified legacy provenance';

-- Ordinary invoker trigger: no new privileged business writer. Executes inside
-- the existing locked validation/update transaction, including batch rollback.
-- Existing tenant/role/state/fiscal guards remain independently mandatory.
CREATE FUNCTION internal.guard_manual_proof_separation() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE
 v_actor uuid := public.safe_auth_uid();
 v_old_proof boolean;
 v_new_proof boolean;
 v_material_change boolean;
 v_reviewed_intent public.pagamento_intents%ROWTYPE;
BEGIN
 -- Read the real row scope, never a client-selected tenant or GUC.
 -- Even in legacy mode, do not accept fabricated provenance.
 IF TG_OP='INSERT' THEN
   IF NEW.approval_maker_ids IS NOT NULL OR NEW.approval_checker_id IS NOT NULL THEN
     RAISE EXCEPTION 'AUTH: SOD_PROVENANCE_IMMUTABLE' USING ERRCODE='42501';
   END IF;
   IF NOT klasse_identity.sod_required(NEW.escola_id,'finance') THEN RETURN NEW; END IF;
 ELSIF TG_OP='DELETE' THEN
   IF NOT klasse_identity.sod_required(OLD.escola_id,'finance') THEN RETURN OLD; END IF;
 ELSE
   IF NEW.approval_maker_ids IS DISTINCT FROM OLD.approval_maker_ids OR NEW.approval_checker_id IS DISTINCT FROM OLD.approval_checker_id THEN
     RAISE EXCEPTION 'AUTH: SOD_PROVENANCE_IMMUTABLE' USING ERRCODE='42501';
   END IF;
   IF NEW.escola_id IS DISTINCT FROM OLD.escola_id AND
      (klasse_identity.sod_required(OLD.escola_id,'finance') OR klasse_identity.sod_required(NEW.escola_id,'finance')) THEN
     RAISE EXCEPTION 'AUTH: SOD_OPERATION_IDENTITY_IMMUTABLE' USING ERRCODE='42501';
   END IF;
   IF NOT klasse_identity.sod_required(OLD.escola_id,'finance') THEN RETURN NEW; END IF;
 END IF;
 IF TG_OP='DELETE' THEN
   IF nullif(btrim(OLD.evidence_url),'') IS NOT NULL
      AND (OLD.status='pending' OR OLD.approval_maker_ids IS NOT NULL)
   THEN RAISE EXCEPTION 'STATE: SOD_PROOF_DELETE_DENIED' USING ERRCODE='23514'; END IF;
   RETURN OLD;
 END IF;
 v_new_proof := nullif(btrim(NEW.evidence_url),'') IS NOT NULL;
 IF TG_OP='INSERT' THEN
   -- Never trust a supplied list or an actor from client metadata.
   IF NEW.approval_maker_ids IS NOT NULL OR NEW.approval_checker_id IS NOT NULL THEN
     RAISE EXCEPTION 'AUTH: SOD_PROVENANCE_IMMUTABLE' USING ERRCODE='42501';
   END IF;
   IF TG_TABLE_NAME='pagamentos' THEN
     IF NEW.mensalidade_id IS NOT NULL AND
        (NEW.status='pending' OR NEW.status IN ('settled','concluido','pago','paid')) THEN
       -- Serialize preparation and direct settlement on the existing obligation.
       -- A concurrent proof attachment uses the same lock below.
       PERFORM 1 FROM public.mensalidades m
       WHERE m.id=NEW.mensalidade_id AND m.escola_id=NEW.escola_id FOR UPDATE;
       IF NOT FOUND THEN RAISE EXCEPTION 'AUTH: SOD_OBLIGATION_UNAVAILABLE' USING ERRCODE='42501'; END IF;
       IF NEW.status IN ('settled','concluido','pago','paid') AND EXISTS(
         SELECT 1 FROM public.pagamentos p WHERE p.escola_id=NEW.escola_id
         AND p.mensalidade_id=NEW.mensalidade_id AND p.status='pending'
         AND (nullif(btrim(p.evidence_url),'') IS NOT NULL OR p.approval_maker_ids IS NOT NULL)
       ) THEN RAISE EXCEPTION 'STATE: SOD_PENDING_REVIEW_EXISTS' USING ERRCODE='23514'; END IF;
     END IF;
   END IF;
   IF NEW.status IN ('settled','concluido','pago','paid') AND v_new_proof THEN
     IF TG_TABLE_NAME<>'pagamentos' THEN
       RAISE EXCEPTION 'STATE: SOD_PROOF_REVIEW_REQUIRED' USING ERRCODE='23514';
     END IF;
     -- A derived service payment may only mirror the already-reviewed intent.
     -- Do not trust client meta, trigger depth, or an arbitrary intent UUID.
     SELECT * INTO v_reviewed_intent FROM public.pagamento_intents i
     WHERE i.id=NEW.pagamento_intent_id AND i.escola_id=NEW.escola_id
       AND i.aluno_id=NEW.aluno_id AND i.status='settled'
       AND i.evidence_url=NEW.evidence_url AND i.amount=NEW.valor_pago
       AND i.reference IS NOT DISTINCT FROM NEW.reference
       AND i.method::text=NEW.metodo::text
       AND i.created_by IS NOT DISTINCT FROM NEW.created_by
       AND i.approval_checker_id IS NOT NULL
       AND i.approval_maker_ids IS NOT NULL AND cardinality(i.approval_maker_ids)>0
       AND NOT (i.approval_checker_id=ANY(i.approval_maker_ids));
     IF NOT FOUND OR NEW.mensalidade_id IS NOT NULL OR v_actor IS DISTINCT FROM v_reviewed_intent.approval_checker_id THEN
       RAISE EXCEPTION 'STATE: SOD_PROOF_REVIEW_REQUIRED' USING ERRCODE='23514';
     END IF;
     NEW.approval_maker_ids:=v_reviewed_intent.approval_maker_ids;
     NEW.approval_checker_id:=v_reviewed_intent.approval_checker_id;
     NEW.settled_by:=v_reviewed_intent.approval_checker_id;
     RETURN NEW;
   END IF;
   IF NEW.status='pending' AND v_actor IS NOT NULL AND public.klasse_auth_session_live() IS TRUE THEN
     NEW.approval_maker_ids:=ARRAY(SELECT DISTINCT x FROM unnest(ARRAY[v_actor,NEW.created_by]) x WHERE x IS NOT NULL ORDER BY x);
   END IF;
   RETURN NEW;
 END IF;
 v_old_proof := nullif(btrim(OLD.evidence_url),'') IS NOT NULL;
 IF NEW.approval_maker_ids IS DISTINCT FROM OLD.approval_maker_ids OR NEW.approval_checker_id IS DISTINCT FROM OLD.approval_checker_id THEN
   RAISE EXCEPTION 'AUTH: SOD_PROVENANCE_IMMUTABLE' USING ERRCODE='42501';
 END IF;
 IF TG_TABLE_NAME='pagamentos' THEN
   IF NEW.status='pending' AND NEW.mensalidade_id IS NOT NULL AND v_new_proof AND NOT v_old_proof THEN
     PERFORM 1 FROM public.mensalidades m WHERE m.id=NEW.mensalidade_id AND m.escola_id=NEW.escola_id FOR UPDATE;
     IF NOT FOUND THEN RAISE EXCEPTION 'AUTH: SOD_OBLIGATION_UNAVAILABLE' USING ERRCODE='42501'; END IF;
   END IF;
   IF OLD.approval_checker_id IS NOT NULL AND
       (NEW.pagamento_intent_id IS DISTINCT FROM OLD.pagamento_intent_id OR NEW.settled_by IS DISTINCT FROM OLD.settled_by)
   THEN RAISE EXCEPTION 'AUTH: SOD_PROVENANCE_IMMUTABLE' USING ERRCODE='42501'; END IF;
 END IF;
 IF v_old_proof OR OLD.approval_maker_ids IS NOT NULL THEN
   IF NEW.id IS DISTINCT FROM OLD.id OR NEW.escola_id IS DISTINCT FROM OLD.escola_id
      OR NEW.aluno_id IS DISTINCT FROM OLD.aluno_id OR NEW.created_by IS DISTINCT FROM OLD.created_by
   THEN RAISE EXCEPTION 'AUTH: SOD_OPERATION_IDENTITY_IMMUTABLE' USING ERRCODE='42501'; END IF;
   IF TG_TABLE_NAME='pagamentos' THEN
     IF NEW.mensalidade_id IS DISTINCT FROM OLD.mensalidade_id THEN
       RAISE EXCEPTION 'AUTH: SOD_OPERATION_IDENTITY_IMMUTABLE' USING ERRCODE='42501'; END IF;
     v_material_change:=NEW.valor_pago IS DISTINCT FROM OLD.valor_pago OR NEW.metodo IS DISTINCT FROM OLD.metodo;
   ELSE
     IF NEW.servico_pedido_id IS DISTINCT FROM OLD.servico_pedido_id THEN
       RAISE EXCEPTION 'AUTH: SOD_OPERATION_IDENTITY_IMMUTABLE' USING ERRCODE='42501'; END IF;
     v_material_change:=NEW.amount IS DISTINCT FROM OLD.amount OR NEW.method IS DISTINCT FROM OLD.method;
   END IF;
 ELSE
   v_material_change:=false;
 END IF;
 v_material_change:=v_material_change OR NEW.reference IS DISTINCT FROM OLD.reference
    OR NEW.evidence_url IS DISTINCT FROM OLD.evidence_url;

 -- A proof cannot first be attached during settlement, or skip review
 -- when a rejected/draft proof is sent back for processing.
 IF (v_old_proof OR v_new_proof) AND OLD.status IN ('draft','pending','failed','rejected')
    AND NEW.status IN ('settled','concluido','pago','paid')
    AND (OLD.status<>'pending' OR NOT v_old_proof)
 THEN RAISE EXCEPTION 'STATE: SOD_PROOF_REVIEW_REQUIRED' USING ERRCODE='23514'; END IF;

 IF OLD.status='pending' AND (v_old_proof OR OLD.approval_maker_ids IS NOT NULL OR OLD.created_by IS NOT NULL)
     AND NEW.status IS DISTINCT FROM OLD.status THEN
   IF NEW.status NOT IN ('settled','rejected','failed','concluido','pago','paid')
      OR v_material_change
   THEN RAISE EXCEPTION 'STATE: SOD_REVIEW_TRANSITION_INVALID' USING ERRCODE='23514'; END IF;
   IF v_actor IS NULL OR public.klasse_auth_session_live() IS DISTINCT FROM true OR OLD.approval_maker_ids IS NULL OR cardinality(OLD.approval_maker_ids)=0
      OR array_position(OLD.approval_maker_ids,NULL) IS NOT NULL
   THEN RAISE EXCEPTION 'AUTH: SOD_PROVENANCE_UNVERIFIED' USING ERRCODE='42501'; END IF;
   IF v_actor=ANY(OLD.approval_maker_ids) THEN
     RAISE EXCEPTION 'AUTH: SOD_SELF_APPROVAL' USING ERRCODE='42501';
   END IF;
   NEW.approval_checker_id:=v_actor;
   IF TG_TABLE_NAME='pagamentos' AND NEW.status IN ('settled','concluido','pago','paid') THEN
     NEW.settled_by:=v_actor;
   END IF;
   RETURN NEW;
 END IF;
 IF v_old_proof AND NOT v_new_proof THEN
   RAISE EXCEPTION 'STATE: SOD_PROOF_REMOVAL_DENIED' USING ERRCODE='23514';
 END IF;

 IF NEW.status='pending' AND (v_new_proof OR OLD.approval_maker_ids IS NOT NULL OR OLD.status IS DISTINCT FROM NEW.status) AND
    (NOT v_old_proof AND v_new_proof OR OLD.status IS DISTINCT FROM NEW.status OR v_material_change
     OR NEW.meta IS DISTINCT FROM OLD.meta)
 THEN
   -- Unknown historical proof provenance cannot be laundered by resubmission.
   IF OLD.approval_maker_ids IS NULL AND (v_old_proof OR OLD.created_by IS NOT NULL) THEN RETURN NEW; END IF;
   IF v_actor IS NULL OR public.klasse_auth_session_live() IS DISTINCT FROM true THEN
     RAISE EXCEPTION 'AUTH: SOD_PROVENANCE_UNVERIFIED' USING ERRCODE='42501';
   END IF;
   NEW.approval_checker_id:=NULL;
   NEW.approval_maker_ids:=ARRAY(SELECT DISTINCT x FROM unnest(
     coalesce(OLD.approval_maker_ids,ARRAY[]::uuid[])||ARRAY[v_actor,OLD.created_by,NEW.created_by]) x
     WHERE x IS NOT NULL ORDER BY x);
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION internal.guard_manual_proof_separation() FROM PUBLIC,anon,authenticated,service_role;
-- Run after normal BEFORE writers; do not replace the existing proof guard.
CREATE TRIGGER zz_identity_manual_proof_separation
 BEFORE INSERT OR UPDATE OR DELETE ON public.pagamentos
 FOR EACH ROW EXECUTE FUNCTION internal.guard_manual_proof_separation();
CREATE TRIGGER zz_identity_manual_proof_separation
 BEFORE INSERT OR UPDATE OR DELETE ON public.pagamento_intents
 FOR EACH ROW EXECUTE FUNCTION internal.guard_manual_proof_separation();
COMMIT;
