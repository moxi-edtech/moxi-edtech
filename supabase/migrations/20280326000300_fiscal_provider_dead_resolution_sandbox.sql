BEGIN;

-- Manual resolution of dead fiscal operations, sandbox only. Super Admin decides, with a
-- mandatory reason, through a SECURITY DEFINER function whose actor comes from auth.uid();
-- the backend service role cannot take an operation out of 'dead' by itself.
-- Every decision is an append-only resolution row plus a transition event in the same
-- transaction. A requeued operation gets one supervised attempt: its attempt counter is
-- not reset, so any non-final outcome (including a not_found proof) returns it to 'dead'
-- for the next decision. Nothing is issued again without a human after exhaustion.
CREATE TABLE public.fiscal_operation_resolutions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operation_id uuid NOT NULL,
  empresa_id uuid NOT NULL,
  action text NOT NULL CHECK (action IN ('requeue_reconcile','confirm_issued','confirm_not_issued','abandon')),
  actor_user_id uuid NOT NULL,
  actor_role text NOT NULL CHECK (actor_role = 'super_admin'),
  reason text NOT NULL CHECK (char_length(reason) BETWEEN 10 AND 1000 AND reason = btrim(reason)),
  evidence_reference text CHECK (evidence_reference IS NULL OR (char_length(evidence_reference) BETWEEN 1 AND 500 AND evidence_reference = btrim(evidence_reference))),
  external_document_id text CHECK (external_document_id IS NULL OR char_length(external_document_id) BETWEEN 1 AND 200),
  document_number text CHECK (document_number IS NULL OR char_length(document_number) BETWEEN 1 AND 200),
  idempotency_key text NOT NULL CHECK (char_length(idempotency_key) BETWEEN 1 AND 200 AND idempotency_key = btrim(idempotency_key)),
  previous_status text NOT NULL CHECK (previous_status = 'dead'),
  next_status text NOT NULL CHECK (next_status IN ('reconcile','retry','succeeded','failed')),
  previous_error_code text,
  fencing_token bigint NOT NULL,
  attempts integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (operation_id,empresa_id)
    REFERENCES public.fiscal_operation_processing(operation_id,empresa_id) ON DELETE RESTRICT,
  UNIQUE (operation_id,idempotency_key),
  CHECK (next_status = CASE action WHEN 'requeue_reconcile' THEN 'reconcile' WHEN 'confirm_not_issued' THEN 'retry'
                                   WHEN 'confirm_issued' THEN 'succeeded' ELSE 'failed' END),
  CHECK (action NOT IN ('confirm_issued','confirm_not_issued') OR evidence_reference IS NOT NULL),
  CHECK ((action = 'confirm_issued') = (external_document_id IS NOT NULL AND document_number IS NOT NULL)),
  CHECK (action = 'confirm_issued' OR (external_document_id IS NULL AND document_number IS NULL))
);
CREATE INDEX fiscal_operation_resolutions_operation_idx ON public.fiscal_operation_resolutions(operation_id,created_at,id);

ALTER TABLE public.fiscal_operation_processing
  ADD COLUMN resolution_id uuid REFERENCES public.fiscal_operation_resolutions(id) ON DELETE RESTRICT;
CREATE INDEX fiscal_operation_processing_dead_idx
  ON public.fiscal_operation_processing(updated_at,operation_id) WHERE status = 'dead';

ALTER TABLE public.fiscal_operation_events
  ADD COLUMN resolution_id uuid REFERENCES public.fiscal_operation_resolutions(id) ON DELETE RESTRICT;
ALTER TABLE public.fiscal_operation_events DROP CONSTRAINT fiscal_operation_events_event_type_check;
ALTER TABLE public.fiscal_operation_events ADD CONSTRAINT fiscal_operation_events_event_type_check
  CHECK (event_type IN ('enqueued','claimed','reclaimed','succeeded','failed','retry_scheduled',
                        'reconcile_scheduled','dead','resolved'));
ALTER TABLE public.fiscal_operation_events ADD CONSTRAINT fiscal_operation_events_resolution_check
  CHECK ((event_type = 'resolved') = (resolution_id IS NOT NULL));

-- Leaving 'dead' requires a fresh resolution row for this operation and target status;
-- the resolution pointer cannot change in any other transition.
CREATE OR REPLACE FUNCTION public.fiscal_operation_processing_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'queued' OR NEW.attempts <> 0 OR NEW.fencing_token <> 0 OR NEW.lease_owner IS NOT NULL
       OR NEW.external_document_id IS NOT NULL OR NEW.last_error_code IS NOT NULL OR NEW.resolution_id IS NOT NULL THEN
      RAISE EXCEPTION 'FISCAL_PROCESSING_INSERT_INVALID' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.operation_id,NEW.empresa_id,NEW.connection_id,NEW.created_at)
     IS DISTINCT FROM (OLD.operation_id,OLD.empresa_id,OLD.connection_id,OLD.created_at) THEN
    RAISE EXCEPTION 'FISCAL_PROCESSING_IDENTITY_IMMUTABLE' USING ERRCODE = '23514';
  END IF;
  IF NEW.resolution_id IS DISTINCT FROM OLD.resolution_id THEN
    IF OLD.status <> 'dead' OR NEW.resolution_id IS NULL OR NOT EXISTS (
         SELECT 1 FROM public.fiscal_operation_resolutions r
         WHERE r.id = NEW.resolution_id AND r.operation_id = NEW.operation_id AND r.next_status = NEW.status
           -- only the decision taken for this death: an older resolution cannot be replayed
           AND r.fencing_token = OLD.fencing_token AND r.attempts = OLD.attempts) THEN
      RAISE EXCEPTION 'FISCAL_RESOLUTION_INVALID' USING ERRCODE = '23514';
    END IF;
  ELSIF OLD.status IN ('succeeded','failed','dead') THEN
    RAISE EXCEPTION 'FISCAL_OPERATION_TERMINAL' USING ERRCODE = '55000';
  END IF;
  IF NEW.fencing_token < OLD.fencing_token OR NEW.attempts < OLD.attempts THEN
    RAISE EXCEPTION 'FISCAL_FENCING_REGRESSION' USING ERRCODE = '23514';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

-- Super Admin queue of dead operations, keyset-paginated by the time they became dead.
CREATE FUNCTION public.fiscal_provider_dead_operations_sandbox(
  p_limit integer DEFAULT 20, p_after_dead_since timestamptz DEFAULT NULL, p_after_operation_id uuid DEFAULT NULL
) RETURNS TABLE(operation_id uuid, empresa_id uuid, connection_id uuid, provider_code text, source_kind text,
                source_id uuid, document_type text, attempts integer, fencing_token bigint,
                last_error_code text, dead_since timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
#variable_conflict use_column
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'FISCAL_RESOLUTION_NOT_ALLOWED' USING ERRCODE = '42501';
  END IF;
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 50 THEN
    RAISE EXCEPTION 'FISCAL_PAGE_LIMIT_INVALID' USING ERRCODE = '22023';
  END IF;
  IF (p_after_dead_since IS NULL) <> (p_after_operation_id IS NULL) THEN
    RAISE EXCEPTION 'FISCAL_PAGE_CURSOR_INVALID' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  SELECT p.operation_id, p.empresa_id, p.connection_id, c.provider_code, o.source_kind, o.source_id,
         o.document_type, p.attempts, p.fencing_token, p.last_error_code, p.updated_at
  FROM public.fiscal_operation_processing p
  JOIN public.fiscal_operations o ON o.id = p.operation_id AND o.empresa_id = p.empresa_id
  JOIN public.fiscal_provider_connections c ON c.id = p.connection_id AND c.empresa_id = p.empresa_id
  WHERE p.status = 'dead'
    AND (p_after_dead_since IS NULL OR (p.updated_at,p.operation_id) > (p_after_dead_since,p_after_operation_id))
  ORDER BY p.updated_at, p.operation_id
  LIMIT p_limit;
END;
$$;

-- Records one Super Admin decision for a dead operation. Serialized per operation by the
-- processing row lock; a replay with the same key and content returns the first decision.
CREATE FUNCTION public.fiscal_provider_resolve_dead_sandbox(
  p_operation_id uuid, p_action text, p_reason text, p_idempotency_key text,
  p_evidence_reference text DEFAULT NULL, p_external_document_id text DEFAULT NULL, p_document_number text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_reason text := btrim(coalesce(p_reason, ''));
  v_key text := btrim(coalesce(p_idempotency_key, ''));
  v_evidence text := NULLIF(btrim(p_evidence_reference), '');
  v_doc text := NULLIF(btrim(p_external_document_id), '');
  v_number text := NULLIF(btrim(p_document_number), '');
  v public.fiscal_operation_processing%ROWTYPE;
  r public.fiscal_operation_resolutions%ROWTYPE;
  v_next text;
  v_id uuid;
BEGIN
  IF v_actor IS NULL OR NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'FISCAL_RESOLUTION_NOT_ALLOWED' USING ERRCODE = '42501';
  END IF;
  IF p_action IS NULL OR p_action NOT IN ('requeue_reconcile','confirm_issued','confirm_not_issued','abandon') THEN
    RAISE EXCEPTION 'FISCAL_RESOLUTION_ACTION_INVALID' USING ERRCODE = '22023';
  END IF;
  IF char_length(v_reason) NOT BETWEEN 10 AND 1000 THEN
    RAISE EXCEPTION 'FISCAL_RESOLUTION_REASON_REQUIRED' USING ERRCODE = '22023';
  END IF;
  IF char_length(v_key) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'FISCAL_RESOLUTION_KEY_INVALID' USING ERRCODE = '22023';
  END IF;
  IF (p_action IN ('confirm_issued','confirm_not_issued') AND v_evidence IS NULL) OR char_length(v_evidence) > 500 THEN
    RAISE EXCEPTION 'FISCAL_RESOLUTION_EVIDENCE_REQUIRED' USING ERRCODE = '22023';
  END IF;
  IF p_action = 'confirm_issued' THEN
    IF v_doc IS NULL OR v_number IS NULL OR char_length(v_doc) > 200 OR char_length(v_number) > 200 THEN
      RAISE EXCEPTION 'FISCAL_RESOLUTION_DOCUMENT_REQUIRED' USING ERRCODE = '22023';
    END IF;
  ELSIF v_doc IS NOT NULL OR v_number IS NOT NULL THEN
    RAISE EXCEPTION 'FISCAL_RESOLUTION_DOCUMENT_UNEXPECTED' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v FROM public.fiscal_operation_processing p WHERE p.operation_id = p_operation_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'FISCAL_OPERATION_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO r FROM public.fiscal_operation_resolutions x
  WHERE x.operation_id = p_operation_id AND x.idempotency_key = v_key;
  IF FOUND THEN
    IF (r.action, r.reason, r.evidence_reference, r.external_document_id, r.document_number, r.actor_user_id)
       IS DISTINCT FROM (p_action, v_reason, v_evidence, v_doc, v_number, v_actor) THEN
      RAISE EXCEPTION 'FISCAL_RESOLUTION_CONFLICT' USING ERRCODE = '23505';
    END IF;
    RETURN jsonb_build_object('resolution_id', r.id, 'operation_id', r.operation_id,
                              'status', r.next_status, 'replayed', true);
  END IF;

  IF v.status <> 'dead' THEN
    RAISE EXCEPTION 'FISCAL_OPERATION_NOT_DEAD' USING ERRCODE = '55000';
  END IF;

  v_next := CASE p_action WHEN 'requeue_reconcile' THEN 'reconcile' WHEN 'confirm_not_issued' THEN 'retry'
                          WHEN 'confirm_issued' THEN 'succeeded' ELSE 'failed' END;

  INSERT INTO public.fiscal_operation_resolutions(
    operation_id, empresa_id, action, actor_user_id, actor_role, reason, evidence_reference,
    external_document_id, document_number, idempotency_key, previous_status, next_status,
    previous_error_code, fencing_token, attempts)
  VALUES (v.operation_id, v.empresa_id, p_action, v_actor, 'super_admin', v_reason, v_evidence,
          v_doc, v_number, v_key, v.status, v_next, v.last_error_code, v.fencing_token, v.attempts)
  RETURNING id INTO v_id;

  UPDATE public.fiscal_operation_processing p
  SET status = v_next,
      resolution_id = v_id,
      next_attempt_at = CASE WHEN v_next IN ('reconcile','retry') THEN now() ELSE p.next_attempt_at END,
      last_error_code = CASE v_next WHEN 'failed' THEN 'MANUAL_ABANDONED' WHEN 'succeeded' THEN NULL ELSE p.last_error_code END,
      external_document_id = v_doc,
      document_number = v_number
  WHERE p.operation_id = v.operation_id;

  INSERT INTO public.fiscal_operation_events(operation_id, empresa_id, event_type, fencing_token, attempt, resolution_id)
  VALUES (v.operation_id, v.empresa_id, 'resolved', v.fencing_token, v.attempts, v_id);

  RETURN jsonb_build_object('resolution_id', v_id, 'operation_id', v.operation_id, 'status', v_next, 'replayed', false);
END;
$$;

ALTER TABLE public.fiscal_operation_resolutions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.fiscal_operation_resolutions FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.fiscal_operation_resolutions TO service_role;
REVOKE ALL ON FUNCTION public.fiscal_provider_dead_operations_sandbox(integer,timestamptz,uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.fiscal_provider_resolve_dead_sandbox(uuid,text,text,text,text,text,text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fiscal_provider_dead_operations_sandbox(integer,timestamptz,uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fiscal_provider_resolve_dead_sandbox(uuid,text,text,text,text,text,text) TO authenticated;

COMMIT;
