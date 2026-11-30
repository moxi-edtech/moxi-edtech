-- Candidate SQL, after gateway.sql; never apply directly to production.
BEGIN;
-- Prefer safety/attendance and verified financial events to informational traffic
-- within the existing per-contact and school quota. No extra quota is created.
CREATE FUNCTION klasse_connect_private.sms_signal_priority(p_event text)
RETURNS integer LANGUAGE sql IMMUTABLE STRICT SET search_path='' AS $$
 SELECT CASE p_event WHEN 'attendance.limit' THEN 0 WHEN 'attendance.absence' THEN 1
 WHEN 'payment.confirmed' THEN 2 WHEN 'receipt.available' THEN 3
 WHEN 'admission.documents' THEN 4 WHEN 'enrollment.confirmed' THEN 4
 ELSE 5 END;
$$;
REVOKE ALL ON FUNCTION klasse_connect_private.sms_signal_priority(text) FROM PUBLIC,anon,authenticated,service_role;

CREATE TABLE klasse_connect_private.sms_outbox (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 escola_id uuid NOT NULL REFERENCES public.escolas(id) ON DELETE CASCADE,
 idempotency_key uuid NOT NULL,
 origin_kind text CHECK(origin_kind IN ('finance_charge','automation','manual')),
 destination text NOT NULL CHECK(destination ~ '^\+[1-9][0-9]{6,14}$'),
 body text NOT NULL CHECK(char_length(body) BETWEEN 1 AND 70 AND btrim(body)<>''),
 dispatch_priority smallint NOT NULL DEFAULT 5 CHECK(dispatch_priority BETWEEN 0 AND 5),
 created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
 expires_at timestamptz NOT NULL,
 diagnostic_reason text CHECK(diagnostic_reason IN ('invalid_payload','authorization_expired','port_open_failed','setup_timeout','setup_rejected','setup_io_error','setup_protocol_error','prompt_timeout','prompt_rejected','prompt_io_error','prompt_protocol_error','submit_timeout','submit_rejected','submit_io_error','submit_protocol_error','submit_missing_reference')),
 modem_code text CHECK(modem_code ~ '^(CMS|CME):[0-9]{1,4}$'),
 CHECK(diagnostic_reason IS NULL OR (state='not_sent' AND diagnostic_reason NOT LIKE 'submit_%') OR (state='uncertain' AND diagnostic_reason LIKE 'submit_%')),
 CHECK(modem_code IS NULL OR (diagnostic_reason IS NOT NULL AND diagnostic_reason LIKE '%_rejected')),
 failure_reason text CHECK(failure_reason IN ('business_invalidated','orphaned_sending','modem_not_sent','modem_uncertain')),
 state text NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','leased','sending','accepted','not_sent','uncertain')),
 gateway_id uuid,
 lease_id uuid,
 lease_epoch bigint CHECK(lease_epoch>0),
 reconciled_at timestamptz,
 CHECK((state='queued')=(lease_epoch IS NULL)),
 lease_until timestamptz,
 started_at timestamptz,
 finished_at timestamptz,
 reference integer CHECK(reference BETWEEN 0 AND 255),
 UNIQUE(escola_id,idempotency_key),
 FOREIGN KEY(escola_id,gateway_id) REFERENCES klasse_connect_private.gateways(escola_id,id),
 CHECK((state='queued' AND gateway_id IS NULL AND lease_id IS NULL AND lease_until IS NULL AND started_at IS NULL AND finished_at IS NULL)
 OR (state='leased' AND gateway_id IS NOT NULL AND lease_id IS NOT NULL AND lease_until IS NOT NULL AND started_at IS NULL AND finished_at IS NULL)
 OR (state='sending' AND gateway_id IS NOT NULL AND lease_id IS NOT NULL AND lease_until IS NULL AND started_at IS NOT NULL AND finished_at IS NULL)
 OR (state IN ('accepted','not_sent','uncertain') AND gateway_id IS NOT NULL AND lease_id IS NOT NULL AND lease_until IS NULL AND started_at IS NOT NULL AND finished_at IS NOT NULL)),
 CHECK((state='accepted')=(reference IS NOT NULL))
);
ALTER TABLE klasse_connect_private.sms_outbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE klasse_connect_private.sms_outbox FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE ON TABLE klasse_connect_private.sms_outbox TO service_role;
CREATE INDEX sms_queue_ready_idx ON klasse_connect_private.sms_outbox(escola_id,dispatch_priority,created_at,id) WHERE state='queued';
CREATE INDEX sms_queue_lease_idx ON klasse_connect_private.sms_outbox(escola_id,lease_until,created_at,id) WHERE state='leased';
-- One outstanding pre-submit lease or in-flight send per SCHOOL.
CREATE UNIQUE INDEX sms_school_inflight_idx ON klasse_connect_private.sms_outbox(escola_id) WHERE state IN ('leased','sending');
CREATE INDEX sms_orphan_reconcile_idx ON klasse_connect_private.sms_outbox(escola_id,gateway_id,finished_at,id)
 WHERE state='uncertain' AND failure_reason='orphaned_sending' AND reconciled_at IS NULL;

-- Append-only transition evidence; no recipient, payload or credentials.
CREATE TABLE klasse_connect_private.sms_transitions (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 escola_id uuid NOT NULL,
 job_id uuid NOT NULL,
 gateway_id uuid,
 lease_epoch bigint,
 previous_state text,
 state text NOT NULL,
 reason text,
 modem_code text,
 occurred_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE klasse_connect_private.sms_transitions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE klasse_connect_private.sms_transitions FROM PUBLIC,anon,authenticated,service_role;
CREATE INDEX sms_transitions_school_job_idx ON klasse_connect_private.sms_transitions(escola_id,job_id,id);
CREATE INDEX sms_transitions_school_recent_idx ON klasse_connect_private.sms_transitions(escola_id,occurred_at DESC,id DESC);
CREATE FUNCTION klasse_connect_private.audit_sms_transition()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF TG_OP='INSERT' THEN
  INSERT INTO klasse_connect_private.sms_transitions(escola_id,job_id,gateway_id,lease_epoch,state,reason)
  VALUES(NEW.escola_id,NEW.id,NEW.gateway_id,NEW.lease_epoch,NEW.state,NEW.failure_reason);
 ELSIF OLD.state IS DISTINCT FROM NEW.state OR OLD.lease_epoch IS DISTINCT FROM NEW.lease_epoch
    OR OLD.diagnostic_reason IS DISTINCT FROM NEW.diagnostic_reason OR OLD.modem_code IS DISTINCT FROM NEW.modem_code
    OR OLD.reconciled_at IS DISTINCT FROM NEW.reconciled_at THEN
  INSERT INTO klasse_connect_private.sms_transitions(escola_id,job_id,gateway_id,lease_epoch,previous_state,state,reason,modem_code)
  VALUES(NEW.escola_id,NEW.id,coalesce(NEW.gateway_id,OLD.gateway_id),coalesce(NEW.lease_epoch,OLD.lease_epoch),OLD.state,NEW.state,
    coalesce(NEW.diagnostic_reason,NEW.failure_reason,CASE WHEN OLD.state='leased' AND NEW.state='queued' THEN 'lease_released' END),NEW.modem_code);
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION klasse_connect_private.audit_sms_transition() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER sms_transition_audit AFTER INSERT OR UPDATE ON klasse_connect_private.sms_outbox
 FOR EACH ROW EXECUTE FUNCTION klasse_connect_private.audit_sms_transition();

-- Trusted server producer only. No public arbitrary recipient endpoint.
-- The caller must already authorize the school/recipient/event/consent.
CREATE FUNCTION public.klasse_sms_enqueue(p_school uuid,p_key uuid,p_destination text,p_body text,p_expires timestamptz)
RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE j klasse_connect_private.sms_outbox%ROWTYPE; i integer;
BEGIN
 IF p_school IS NULL OR p_key IS NULL OR p_destination IS NULL OR p_destination !~ '^\+[1-9][0-9]{6,14}$'
 OR p_body IS NULL OR char_length(p_body) NOT BETWEEN 1 AND 70 OR p_body !~ '[^[:space:]]'
 OR p_expires IS NULL OR p_expires<=statement_timestamp() OR p_expires>statement_timestamp()+interval '7 days'
 THEN RAISE EXCEPTION 'INVALID_SMS' USING ERRCODE='22023'; END IF;
 FOR i IN 1..char_length(p_body) LOOP
   IF ascii(substr(p_body,i,1))>65535 OR (ascii(substr(p_body,i,1))<32 AND ascii(substr(p_body,i,1)) NOT IN (10,13))
      OR ascii(substr(p_body,i,1)) BETWEEN 127 AND 159
   THEN RAISE EXCEPTION 'INVALID_SMS' USING ERRCODE='22023'; END IF;
 END LOOP;
 INSERT INTO klasse_connect_private.sms_outbox(escola_id,idempotency_key,destination,body,expires_at)
 VALUES(p_school,p_key,p_destination,p_body,p_expires)
 ON CONFLICT(escola_id,idempotency_key) DO NOTHING RETURNING * INTO j;
 IF NOT FOUND THEN
  SELECT * INTO j FROM klasse_connect_private.sms_outbox WHERE escola_id=p_school AND idempotency_key=p_key;
  IF NOT FOUND OR j.destination IS DISTINCT FROM p_destination OR j.body IS DISTINCT FROM p_body OR j.expires_at IS DISTINCT FROM p_expires
    THEN RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT' USING ERRCODE='22023'; END IF;
 END IF;
 RETURN j.id;
END $$;

-- Single RPC: gateway identity always resolved from token; row lock serializes
-- claim/start/ack with revocation and other calls from this same gateway.
CREATE FUNCTION public.klasse_sms_worker(p_token_hash text,p_action text,p_job uuid DEFAULT NULL,p_lease uuid DEFAULT NULL,p_result text DEFAULT NULL,p_reference integer DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE g klasse_connect_private.gateways%ROWTYPE; j klasse_connect_private.sms_outbox%ROWTYPE;
 n timestamptz; m klasse_connect_private.school_modem%ROWTYPE;
BEGIN
 SELECT * INTO g FROM klasse_connect_private.gateways WHERE token_hash=p_token_hash AND paired_at IS NOT NULL AND revoked_at IS NULL FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','unauthorized'); END IF;
 SELECT * INTO m FROM klasse_connect_private.school_modem WHERE escola_id=g.escola_id FOR UPDATE;
 n:=clock_timestamp();
 IF p_action='claim' THEN
   -- Reconciliation is permitted for the original host even without hardware.
   IF m.escola_id IS NULL THEN RETURN jsonb_build_object('ok',true,'job',NULL); END IF;
   -- Recover a lost ACK without re-authorizing physical send.
   SELECT * INTO j FROM klasse_connect_private.sms_outbox WHERE escola_id=g.escola_id AND gateway_id=g.id AND state='sending' FOR UPDATE;
   IF FOUND THEN
     IF j.started_at>n-interval '5 minutes' THEN RETURN jsonb_build_object('ok',true,'job',NULL); END IF;
     RETURN jsonb_build_object('ok',true,'reconcile',jsonb_build_object('id',j.id,'lease',j.lease_id));
   END IF;
   -- Late evidence from the original authenticated host does not restore authority.
   SELECT * INTO j FROM klasse_connect_private.sms_outbox
    WHERE escola_id=g.escola_id AND gateway_id=g.id AND state='uncertain'
      AND failure_reason='orphaned_sending' AND reconciled_at IS NULL
    ORDER BY finished_at,id LIMIT 1 FOR UPDATE;
   IF FOUND THEN
     RETURN jsonb_build_object('ok',true,'reconcile',jsonb_build_object('id',j.id,'lease',j.lease_id));
   END IF;
   IF g.modem_state<>'ready_for_test' OR g.modem_fingerprint IS DISTINCT FROM m.fingerprint
      OR g.last_seen_at IS NULL OR g.last_seen_at<=n-interval '90 seconds'
     THEN RETURN jsonb_build_object('ok',true,'job',NULL); END IF;
   -- Serialize election via school_modem row; a healthy owner cannot be displaced.
   IF m.active_gateway IS DISTINCT FROM g.id AND EXISTS(
     SELECT 1 FROM klasse_connect_private.gateways h WHERE h.id=m.active_gateway AND h.escola_id=g.escola_id
       AND h.revoked_at IS NULL AND h.modem_state='ready_for_test' AND h.modem_fingerprint=m.fingerprint
       AND h.last_seen_at>n-interval '90 seconds')
     THEN RETURN jsonb_build_object('ok',true,'job',NULL); END IF;
   -- A different host must not acquire authority while a submission is in flight.
   -- Five minutes is a conservative cloud quarantine, not proof of physical completion.
   UPDATE klasse_connect_private.sms_outbox SET state='uncertain',finished_at=n,failure_reason='orphaned_sending'
   WHERE escola_id=g.escola_id AND gateway_id<>g.id AND state='sending' AND started_at<=n-interval '5 minutes';
   IF EXISTS(SELECT 1 FROM klasse_connect_private.sms_outbox WHERE escola_id=g.escola_id AND state='sending')
     THEN RETURN jsonb_build_object('ok',true,'job',NULL); END IF;
   UPDATE klasse_connect_private.school_modem SET active_gateway=g.id,epoch=epoch+1
    WHERE escola_id=g.escola_id AND active_gateway IS DISTINCT FROM g.id RETURNING * INTO m;
   IF NOT FOUND THEN
     SELECT * INTO m FROM klasse_connect_private.school_modem WHERE escola_id=g.escola_id;
   END IF;
   UPDATE klasse_connect_private.sms_outbox SET state='queued',gateway_id=NULL,lease_id=NULL,lease_epoch=NULL,lease_until=NULL
   WHERE escola_id=g.escola_id AND state='leased' AND (gateway_id<>g.id OR lease_epoch<>m.epoch OR lease_until<=n OR expires_at<=n);
   SELECT * INTO j FROM klasse_connect_private.sms_outbox WHERE escola_id=g.escola_id AND gateway_id=g.id AND state='leased' FOR UPDATE;
   IF FOUND THEN
     RETURN jsonb_build_object('ok',true,'job',jsonb_build_object('id',j.id,'lease',j.lease_id));
   END IF;
   -- Optional operational source adapter, installed after base automation policy.
   IF to_jsonb(m)->>'automation_enabled'='true' AND to_regprocedure('klasse_connect_private.drain_sms_signals(uuid)') IS NOT NULL THEN
     BEGIN
       PERFORM klasse_connect_private.drain_sms_signals(g.escola_id);
     EXCEPTION WHEN OTHERS THEN
       PERFORM klasse_connect_private.record_sms_prequeue_fault(g.escola_id,'signal.drain','signal_drain',SQLSTATE);
 RAISE WARNING 'klasse_sms_signal_drain_failed: %',SQLSTATE;
     END;
   END IF;
   -- Bounded consent-first discovery, optional until the renewal adapter is installed.
   IF to_jsonb(m)->>'automation_enabled'='true' AND to_regprocedure('klasse_connect_private.discover_renewal_sms(uuid)') IS NOT NULL THEN
     BEGIN
       PERFORM klasse_connect_private.discover_renewal_sms(g.escola_id);
     EXCEPTION WHEN OTHERS THEN
       PERFORM klasse_connect_private.record_sms_prequeue_fault(g.escola_id,'enrollment.renewal','discovery',SQLSTATE);
 RAISE WARNING 'klasse_sms_renewal_discovery_failed: %',SQLSTATE;
     END;
   END IF;
   IF to_jsonb(m)->>'automation_enabled'='true' AND to_regprocedure('klasse_connect_private.discover_sms_audiences(uuid)') IS NOT NULL THEN
     BEGIN
       PERFORM klasse_connect_private.discover_sms_audiences(g.escola_id);
     EXCEPTION WHEN OTHERS THEN
       PERFORM klasse_connect_private.record_sms_prequeue_fault(g.escola_id,'audience.discovery','discovery',SQLSTATE);
 RAISE WARNING 'klasse_sms_audience_discovery_failed: %',SQLSTATE;
     END;
   END IF;
   IF to_jsonb(m)->>'manual_sms_enabled'='true' AND to_regprocedure('klasse_connect_private.expand_manual_sms(uuid)') IS NOT NULL THEN
     BEGIN
       PERFORM klasse_connect_private.expand_manual_sms(g.escola_id);
     EXCEPTION WHEN OTHERS THEN
       PERFORM klasse_connect_private.record_sms_prequeue_fault(g.escola_id,'audience.discovery','discovery',SQLSTATE);
       RAISE WARNING 'klasse_sms_manual_expansion_failed: %',SQLSTATE;
     END;
   END IF;
   -- Discovery can be slow: do not allocate an already expired lease.
   n:=clock_timestamp();
   IF g.last_seen_at<=n-interval '90 seconds' THEN RETURN jsonb_build_object('ok',true,'job',NULL); END IF;
   SELECT * INTO j FROM klasse_connect_private.sms_outbox
     WHERE escola_id=g.escola_id AND expires_at>n AND (state='queued' OR (state='leased' AND lease_until<=n))
     ORDER BY dispatch_priority,created_at,id LIMIT 1 FOR UPDATE SKIP LOCKED;
   IF NOT FOUND THEN RETURN jsonb_build_object('ok',true,'job',NULL); END IF;
   UPDATE klasse_connect_private.sms_outbox SET state='leased',gateway_id=g.id,lease_id=gen_random_uuid(),lease_epoch=m.epoch,lease_until=n+interval '45 seconds'
     WHERE id=j.id RETURNING * INTO j;
   RETURN jsonb_build_object('ok',true,'job',jsonb_build_object('id',j.id,'lease',j.lease_id));
 ELSIF p_action='start' THEN
   -- Only integration-origin messages need the additional live business validation.
   -- The optional integration is installed after this candidate queue.
   SELECT * INTO j FROM klasse_connect_private.sms_outbox WHERE id=p_job AND escola_id=g.escola_id
      AND gateway_id=g.id AND lease_id=p_lease AND state='leased' AND lease_until>n AND expires_at>n
      AND m.active_gateway=g.id AND lease_epoch=m.epoch AND g.modem_fingerprint=m.fingerprint
      AND g.modem_state='ready_for_test' AND g.last_seen_at>n-interval '90 seconds' FOR UPDATE;
   IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','conflict'); END IF;
   IF j.origin_kind='finance_charge' THEN
     IF klasse_connect_private.finance_still_valid(g.escola_id,j.id) IS DISTINCT FROM true THEN
       UPDATE klasse_connect_private.sms_outbox SET state='not_sent',lease_until=NULL,started_at=n,finished_at=n,failure_reason='business_invalidated' WHERE id=j.id;
       RETURN jsonb_build_object('ok',false,'code','conflict');
     END IF;
   END IF;
   IF j.origin_kind='automation' THEN
     IF klasse_connect_private.automation_still_valid(g.escola_id,j.id) IS DISTINCT FROM true THEN
       UPDATE klasse_connect_private.sms_outbox SET state='not_sent',lease_until=NULL,started_at=n,finished_at=n,failure_reason='business_invalidated' WHERE id=j.id;
       RETURN jsonb_build_object('ok',false,'code','conflict');
     END IF;
   END IF;
   IF j.origin_kind='manual' THEN
     IF klasse_connect_private.manual_sms_still_valid(g.escola_id,j.id) IS DISTINCT FROM true THEN
       UPDATE klasse_connect_private.sms_outbox SET state='not_sent',lease_until=NULL,started_at=n,finished_at=n,failure_reason='business_invalidated' WHERE id=j.id;
       RETURN jsonb_build_object('ok',false,'code','conflict');
     END IF;
   END IF;
   -- Refresh time after live business checks, which may be expensive.
   n:=clock_timestamp();
   -- One successful start ever; losing this response must not cause a resend.
   UPDATE klasse_connect_private.sms_outbox SET state='sending',lease_until=NULL,started_at=n
    WHERE id=p_job AND escola_id=g.escola_id AND gateway_id=g.id AND lease_id=p_lease
      AND state='leased' AND lease_until>n AND expires_at>n
      AND m.active_gateway=g.id AND lease_epoch=m.epoch AND g.modem_fingerprint=m.fingerprint
      AND g.modem_state='ready_for_test' AND g.last_seen_at>n-interval '90 seconds'
    RETURNING * INTO j;
   IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','conflict'); END IF;
   RETURN jsonb_build_object('ok',true,'job',jsonb_build_object('id',j.id,'lease',j.lease_id,'destination',j.destination,'body',j.body));
 ELSIF p_action='ack' THEN
   IF p_result IS NULL OR p_result NOT IN ('accepted','not_sent','uncertain')
      OR (p_result='accepted' AND (p_reference IS NULL OR p_reference NOT BETWEEN 0 AND 255))
      OR (p_result<>'accepted' AND p_reference IS NOT NULL)
      THEN RETURN jsonb_build_object('ok',false,'code','invalid'); END IF;
   UPDATE klasse_connect_private.sms_outbox SET state=p_result,reference=p_reference,finished_at=n,failure_reason=CASE p_result WHEN 'not_sent' THEN 'modem_not_sent' WHEN 'uncertain' THEN 'modem_uncertain' ELSE NULL END
    WHERE id=p_job AND escola_id=g.escola_id AND gateway_id=g.id AND lease_id=p_lease AND state='sending'
    RETURNING * INTO j;
   IF FOUND THEN RETURN jsonb_build_object('ok',true); END IF;
   -- A stale epoch cannot START; its original job/lease can only report evidence.
   -- Orphan uncertainty never becomes queued, even when late evidence is not_sent.
   UPDATE klasse_connect_private.sms_outbox SET
    state=p_result,reference=p_reference,reconciled_at=n,
    diagnostic_reason=CASE WHEN p_result='uncertain' THEN diagnostic_reason END,
    modem_code=CASE WHEN p_result='uncertain' THEN modem_code END,
    failure_reason=CASE p_result WHEN 'accepted' THEN NULL WHEN 'not_sent' THEN 'modem_not_sent' ELSE 'orphaned_sending' END
    WHERE id=p_job AND escola_id=g.escola_id AND gateway_id=g.id AND lease_id=p_lease
      AND state='uncertain' AND failure_reason='orphaned_sending'
      AND (p_result<>'uncertain' OR reconciled_at IS NULL)
    RETURNING * INTO j;
   IF FOUND THEN RETURN jsonb_build_object('ok',true); END IF;
   IF EXISTS(SELECT 1 FROM klasse_connect_private.sms_outbox WHERE id=p_job AND escola_id=g.escola_id AND gateway_id=g.id
      AND lease_id=p_lease AND state=p_result AND reference IS NOT DISTINCT FROM p_reference)
     THEN RETURN jsonb_build_object('ok',true); END IF;
   RETURN jsonb_build_object('ok',false,'code','conflict');
 END IF;
 RETURN jsonb_build_object('ok',false,'code','invalid');
END $$;
REVOKE ALL ON FUNCTION public.klasse_sms_enqueue(uuid,uuid,text,text,timestamptz) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.klasse_sms_worker(text,text,uuid,uuid,text,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_sms_enqueue(uuid,uuid,text,text,timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.klasse_sms_worker(text,text,uuid,uuid,text,integer) TO service_role;-- Optional evidence ACK wrapper; the original RPC and agent contract remain valid.
-- Evidence is restricted to typed codes, bound to the same token/job/lease,
-- and written atomically with ACK. The first recorded evidence is immutable.
CREATE FUNCTION public.klasse_sms_ack_diagnosed(p_token_hash text,p_job uuid,p_lease uuid,p_result text,p_reference integer,p_diagnostic_reason text,p_modem_code text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE ack jsonb;
BEGIN
 IF p_diagnostic_reason IS NULL OR p_diagnostic_reason NOT IN ('invalid_payload','authorization_expired','port_open_failed','setup_timeout','setup_rejected','setup_io_error','setup_protocol_error','prompt_timeout','prompt_rejected','prompt_io_error','prompt_protocol_error','submit_timeout','submit_rejected','submit_io_error','submit_protocol_error','submit_missing_reference')
 OR p_result IS NULL OR NOT ((p_result='not_sent' AND p_diagnostic_reason NOT LIKE 'submit_%') OR (p_result='uncertain' AND p_diagnostic_reason LIKE 'submit_%'))
 OR (p_modem_code IS NOT NULL AND (p_modem_code !~ '^(CMS|CME):[0-9]{1,4}$' OR p_diagnostic_reason NOT LIKE '%_rejected'))
 THEN RETURN jsonb_build_object('ok',false,'code','invalid'); END IF;
 ack:=public.klasse_sms_worker(p_token_hash,'ack',p_job,p_lease,p_result,p_reference);
 IF ack->>'ok' IS DISTINCT FROM 'true' THEN RETURN ack; END IF;
 UPDATE klasse_connect_private.sms_outbox o SET diagnostic_reason=p_diagnostic_reason,modem_code=p_modem_code
 FROM klasse_connect_private.gateways g
 WHERE o.id=p_job AND o.lease_id=p_lease AND o.state=p_result AND o.gateway_id=g.id AND o.escola_id=g.escola_id
 AND g.token_hash=p_token_hash AND g.revoked_at IS NULL AND g.paired_at IS NOT NULL
 AND o.failure_reason IN ('modem_not_sent','modem_uncertain','orphaned_sending') AND o.diagnostic_reason IS NULL;
 -- An idempotent ACK must never change the first observed terminal evidence.
 RETURN ack;
END $$;
REVOKE ALL ON FUNCTION public.klasse_sms_ack_diagnosed(text,uuid,uuid,text,integer,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_sms_ack_diagnosed(text,uuid,uuid,text,integer,text,text) TO service_role;
COMMIT;
