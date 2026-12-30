BEGIN;

-- Phase 3 foundation, sandbox only. Durable processing state, bounded leases and fencing
-- for the immutable outbox. fiscal_operations stays append-only (its status records
-- admission only); every mutable processing field lives here, one row per operation,
-- and every transition is recorded in an append-only event in the same transaction.
-- No worker is scheduled by this migration and no external provider can be reached.
CREATE TABLE public.fiscal_operation_processing (
  operation_id uuid PRIMARY KEY,
  empresa_id uuid NOT NULL,
  connection_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued','leased','retry','reconcile','succeeded','failed','dead')),
  mode text CHECK (mode IN ('issue','reconcile')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  fencing_token bigint NOT NULL DEFAULT 0 CHECK (fencing_token >= 0),
  lease_owner text CHECK (lease_owner IS NULL OR (char_length(lease_owner) BETWEEN 1 AND 128 AND lease_owner = btrim(lease_owner))),
  lease_expires_at timestamptz,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  last_error_code text CHECK (last_error_code IS NULL OR char_length(last_error_code) BETWEEN 1 AND 64),
  external_document_id text CHECK (external_document_id IS NULL OR char_length(btrim(external_document_id)) BETWEEN 1 AND 200),
  document_number text CHECK (document_number IS NULL OR char_length(btrim(document_number)) BETWEEN 1 AND 200),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (empresa_id,connection_id,operation_id)
    REFERENCES public.fiscal_operations(empresa_id,connection_id,id) ON DELETE RESTRICT,
  UNIQUE (operation_id,empresa_id),
  -- A lease is either fully present (owner, expiry, mode) or fully absent.
  CHECK ((status = 'leased') = (lease_owner IS NOT NULL)),
  CHECK ((lease_owner IS NULL) = (lease_expires_at IS NULL)),
  CHECK ((lease_owner IS NULL) = (mode IS NULL)),
  -- Success is only recorded with the provider's document reference.
  CHECK ((status = 'succeeded') = (external_document_id IS NOT NULL AND document_number IS NOT NULL)),
  CHECK (status NOT IN ('failed','dead') OR last_error_code IS NOT NULL)
);
CREATE INDEX fiscal_operation_processing_due_idx
  ON public.fiscal_operation_processing(next_attempt_at,operation_id) WHERE status IN ('queued','retry','reconcile');
CREATE INDEX fiscal_operation_processing_lease_idx
  ON public.fiscal_operation_processing(lease_expires_at,operation_id) WHERE status = 'leased';

CREATE TABLE public.fiscal_operation_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  operation_id uuid NOT NULL,
  empresa_id uuid NOT NULL,
  event_type text NOT NULL CHECK (event_type IN
    ('enqueued','claimed','reclaimed','succeeded','failed','retry_scheduled','reconcile_scheduled','dead')),
  fencing_token bigint NOT NULL CHECK (fencing_token >= 0),
  attempt integer NOT NULL CHECK (attempt >= 0),
  worker text,
  mode text CHECK (mode IN ('issue','reconcile')),
  error_code text,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (operation_id,empresa_id)
    REFERENCES public.fiscal_operation_processing(operation_id,empresa_id) ON DELETE RESTRICT
);
CREATE INDEX fiscal_operation_events_operation_idx ON public.fiscal_operation_events(operation_id,id);

-- Admission and processing state are created atomically with the request.
CREATE FUNCTION public.fiscal_operation_processing_init()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
BEGIN
  INSERT INTO public.fiscal_operation_processing(operation_id,empresa_id,connection_id)
  VALUES (NEW.id,NEW.empresa_id,NEW.connection_id);
  INSERT INTO public.fiscal_operation_events(operation_id,empresa_id,event_type,fencing_token,attempt)
  VALUES (NEW.id,NEW.empresa_id,'enqueued',0,0);
  RETURN NULL;
END;
$$;
CREATE TRIGGER fiscal_operation_processing_init AFTER INSERT ON public.fiscal_operations
FOR EACH ROW EXECUTE FUNCTION public.fiscal_operation_processing_init();

-- Defence in depth for the trusted backend role: identity is pinned, terminal states are
-- final, fencing tokens and attempts only move forward, and rows start clean.
CREATE FUNCTION public.fiscal_operation_processing_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'queued' OR NEW.attempts <> 0 OR NEW.fencing_token <> 0
       OR NEW.lease_owner IS NOT NULL OR NEW.external_document_id IS NOT NULL OR NEW.last_error_code IS NOT NULL THEN
      RAISE EXCEPTION 'FISCAL_PROCESSING_INSERT_INVALID' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.operation_id,NEW.empresa_id,NEW.connection_id,NEW.created_at)
     IS DISTINCT FROM (OLD.operation_id,OLD.empresa_id,OLD.connection_id,OLD.created_at) THEN
    RAISE EXCEPTION 'FISCAL_PROCESSING_IDENTITY_IMMUTABLE' USING ERRCODE = '23514';
  END IF;
  IF OLD.status IN ('succeeded','failed','dead') THEN
    RAISE EXCEPTION 'FISCAL_OPERATION_TERMINAL' USING ERRCODE = '55000';
  END IF;
  IF NEW.fencing_token < OLD.fencing_token OR NEW.attempts < OLD.attempts THEN
    RAISE EXCEPTION 'FISCAL_FENCING_REGRESSION' USING ERRCODE = '23514';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;
CREATE TRIGGER fiscal_operation_processing_guard BEFORE INSERT OR UPDATE ON public.fiscal_operation_processing
FOR EACH ROW EXECUTE FUNCTION public.fiscal_operation_processing_guard();

-- Claims due work with SKIP LOCKED: concurrent workers never receive the same operation.
-- An expired lease is never re-issued blindly: the previous attempt may have reached the
-- provider, so it is reclaimed in reconcile mode with a new fencing token. Exhausted
-- expired leases go to manual resolution ('dead'). The connection row is share-locked so
-- claim and disable serialize; a disabled connection is never claimed.
CREATE FUNCTION public.fiscal_provider_claim_sandbox(p_worker text, p_lease_seconds integer, p_limit integer)
RETURNS TABLE(operation_id uuid, empresa_id uuid, connection_id uuid, mode text,
              fencing_token bigint, attempt integer, lease_expires_at timestamptz)
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
#variable_conflict use_column
DECLARE
  c_max_attempts constant integer := 8;
  v_claimed uuid[];
BEGIN
  IF p_worker IS NULL OR char_length(p_worker) NOT BETWEEN 1 AND 128 OR p_worker <> btrim(p_worker) THEN
    RAISE EXCEPTION 'FISCAL_WORKER_INVALID' USING ERRCODE = '22023';
  END IF;
  IF p_lease_seconds IS NULL OR p_lease_seconds NOT BETWEEN 15 AND 600 THEN
    RAISE EXCEPTION 'FISCAL_LEASE_INVALID' USING ERRCODE = '22023';
  END IF;
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 50 THEN
    RAISE EXCEPTION 'FISCAL_CLAIM_LIMIT_INVALID' USING ERRCODE = '22023';
  END IF;

  WITH exhausted AS (
    SELECT p.operation_id FROM public.fiscal_operation_processing p
    WHERE p.status = 'leased' AND p.lease_expires_at <= now() AND p.attempts >= c_max_attempts
    ORDER BY p.lease_expires_at, p.operation_id
    LIMIT 50
    FOR NO KEY UPDATE OF p SKIP LOCKED
  ), dead AS (
    UPDATE public.fiscal_operation_processing p
    SET status = 'dead', mode = NULL, lease_owner = NULL, lease_expires_at = NULL, last_error_code = 'LEASE_EXHAUSTED'
    FROM exhausted x WHERE p.operation_id = x.operation_id
    RETURNING p.operation_id, p.empresa_id, p.fencing_token, p.attempts
  )
  INSERT INTO public.fiscal_operation_events(operation_id,empresa_id,event_type,fencing_token,attempt,error_code)
  SELECT d.operation_id, d.empresa_id, 'dead', d.fencing_token, d.attempts, 'LEASE_EXHAUSTED' FROM dead d;

  WITH candidates AS (
    SELECT p.operation_id, p.status AS previous_status
    FROM public.fiscal_operation_processing p
    JOIN public.fiscal_provider_connections c
      ON c.empresa_id = p.empresa_id AND c.id = p.connection_id
    WHERE c.status = 'active' AND c.environment = 'sandbox' AND public.fiscal_provider_plug_ready(c.provider_code)
      AND ((p.status IN ('queued','retry','reconcile') AND p.next_attempt_at <= now())
        OR (p.status = 'leased' AND p.lease_expires_at <= now() AND p.attempts < c_max_attempts))
    ORDER BY p.next_attempt_at, p.operation_id
    LIMIT p_limit
    FOR NO KEY UPDATE OF p SKIP LOCKED
    FOR SHARE OF c
  ), claimed AS (
    UPDATE public.fiscal_operation_processing p
    SET mode = CASE WHEN p.status IN ('queued','retry') THEN 'issue' ELSE 'reconcile' END,
        status = 'leased',
        attempts = p.attempts + 1,
        fencing_token = p.fencing_token + 1,
        lease_owner = p_worker,
        lease_expires_at = now() + make_interval(secs => p_lease_seconds)
    FROM candidates k
    WHERE p.operation_id = k.operation_id
    RETURNING p.operation_id, p.empresa_id, p.connection_id, p.mode, p.fencing_token,
              p.attempts, p.lease_expires_at, k.previous_status
  ), logged AS (
    INSERT INTO public.fiscal_operation_events(operation_id,empresa_id,event_type,fencing_token,attempt,worker,mode)
    SELECT cl.operation_id, cl.empresa_id,
           CASE WHEN cl.previous_status = 'leased' THEN 'reclaimed' ELSE 'claimed' END,
           cl.fencing_token, cl.attempts, p_worker, cl.mode
    FROM claimed cl
    RETURNING 1
  )
  SELECT coalesce(array_agg(cl.operation_id), '{}'::uuid[]) INTO v_claimed FROM claimed cl;

  RETURN QUERY
  SELECT p.operation_id, p.empresa_id, p.connection_id, p.mode, p.fencing_token, p.attempts, p.lease_expires_at
  FROM public.fiscal_operation_processing p
  WHERE p.operation_id = ANY (v_claimed)
  ORDER BY p.operation_id;
END;
$$;

-- Records the outcome of a lease. The fencing token, not the wall clock, is the authority:
-- a stale holder (its lease was reclaimed) is rejected, while the current holder may still
-- complete after expiry because it holds the row lock and the token has not moved.
--   issued    -> succeeded (requires the provider document reference)
--   rejected  -> failed (terminal, requires error code)
--   retryable -> retry (issue mode) or reconcile (reconcile mode): provider proved no effect
--   unknown   -> reconcile: the provider may have issued; never retried blindly
--   not_found -> retry; reconcile mode only, the provider proved non-issuance
-- Any non-terminal outcome at the attempt limit becomes dead (manual resolution).
CREATE FUNCTION public.fiscal_provider_complete_sandbox(
  p_operation_id uuid, p_fencing_token bigint, p_outcome text,
  p_external_document_id text DEFAULT NULL, p_document_number text DEFAULT NULL, p_error_code text DEFAULT NULL
) RETURNS text LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
DECLARE
  c_max_attempts constant integer := 8;
  v public.fiscal_operation_processing%ROWTYPE;
  v_status text;
  v_event text;
  v_error text := NULLIF(btrim(p_error_code), '');
  v_next timestamptz;
BEGIN
  IF p_outcome IS NULL OR p_outcome NOT IN ('issued','rejected','retryable','unknown','not_found') THEN
    RAISE EXCEPTION 'FISCAL_OUTCOME_INVALID' USING ERRCODE = '22023';
  END IF;
  IF v_error IS NOT NULL AND char_length(v_error) > 64 THEN
    RAISE EXCEPTION 'FISCAL_OUTCOME_INVALID' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v FROM public.fiscal_operation_processing p
  WHERE p.operation_id = p_operation_id
  FOR NO KEY UPDATE;
  IF NOT FOUND OR v.status <> 'leased' OR v.fencing_token IS DISTINCT FROM p_fencing_token THEN
    RAISE EXCEPTION 'FISCAL_LEASE_FENCED' USING ERRCODE = '55000';
  END IF;

  IF p_outcome = 'issued' THEN
    IF NULLIF(btrim(p_external_document_id), '') IS NULL OR NULLIF(btrim(p_document_number), '') IS NULL THEN
      RAISE EXCEPTION 'FISCAL_OUTCOME_INVALID' USING ERRCODE = '22023';
    END IF;
    v_status := 'succeeded'; v_event := 'succeeded'; v_error := NULL;
  ELSIF p_outcome = 'rejected' THEN
    IF v_error IS NULL THEN RAISE EXCEPTION 'FISCAL_OUTCOME_INVALID' USING ERRCODE = '22023'; END IF;
    v_status := 'failed'; v_event := 'failed';
  ELSIF p_outcome = 'not_found' THEN
    IF v.mode <> 'reconcile' THEN RAISE EXCEPTION 'FISCAL_OUTCOME_INVALID' USING ERRCODE = '22023'; END IF;
    v_status := 'retry'; v_event := 'retry_scheduled'; v_error := coalesce(v_error, 'NOT_FOUND_AT_PROVIDER');
  ELSIF p_outcome = 'retryable' THEN
    IF v_error IS NULL THEN RAISE EXCEPTION 'FISCAL_OUTCOME_INVALID' USING ERRCODE = '22023'; END IF;
    IF v.mode = 'issue' THEN v_status := 'retry'; v_event := 'retry_scheduled';
    ELSE v_status := 'reconcile'; v_event := 'reconcile_scheduled'; END IF;
  ELSE -- unknown
    v_status := 'reconcile'; v_event := 'reconcile_scheduled'; v_error := coalesce(v_error, 'OUTCOME_UNKNOWN');
  END IF;

  IF v_status IN ('retry','reconcile') THEN
    IF v.attempts >= c_max_attempts THEN
      v_status := 'dead'; v_event := 'dead';
    ELSE
      v_next := now() + make_interval(secs => least(3600, 30 * power(2, greatest(v.attempts - 1, 0))));
    END IF;
  END IF;

  UPDATE public.fiscal_operation_processing p
  SET status = v_status, mode = NULL, lease_owner = NULL, lease_expires_at = NULL,
      next_attempt_at = coalesce(v_next, p.next_attempt_at),
      last_error_code = v_error,
      external_document_id = CASE WHEN v_status = 'succeeded' THEN btrim(p_external_document_id) END,
      document_number = CASE WHEN v_status = 'succeeded' THEN btrim(p_document_number) END
  WHERE p.operation_id = p_operation_id;

  INSERT INTO public.fiscal_operation_events(operation_id,empresa_id,event_type,fencing_token,attempt,worker,mode,error_code)
  VALUES (v.operation_id, v.empresa_id, v_event, v.fencing_token, v.attempts, v.lease_owner, v.mode, v_error);
  RETURN v_status;
END;
$$;

-- Private to the trusted backend, like the outbox. Events are append-only for service_role.
ALTER TABLE public.fiscal_operation_processing ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fiscal_operation_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.fiscal_operation_processing, public.fiscal_operation_events FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON public.fiscal_operation_processing TO service_role;
GRANT SELECT, INSERT ON public.fiscal_operation_events TO service_role;
REVOKE ALL ON SEQUENCE public.fiscal_operation_events_id_seq FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fiscal_provider_claim_sandbox(text,integer,integer) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.fiscal_provider_complete_sandbox(uuid,bigint,text,text,text,text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fiscal_provider_claim_sandbox(text,integer,integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.fiscal_provider_complete_sandbox(uuid,bigint,text,text,text,text) TO service_role;
REVOKE ALL ON FUNCTION public.fiscal_operation_processing_init() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fiscal_operation_processing_guard() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fiscal_operation_processing_init() TO service_role;
GRANT EXECUTE ON FUNCTION public.fiscal_operation_processing_guard() TO service_role;

COMMIT;
