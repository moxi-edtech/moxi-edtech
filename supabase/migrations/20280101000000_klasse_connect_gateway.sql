-- Generated from reviewed KLASSE Connect sources; all pilot flags remain off.
BEGIN;
SET LOCAL lock_timeout='5s';

-- SOURCE: gateway.sql SHA256 f2214a9f12bdf48e5a331752c24e56f5a4959a6c41de3041f9efd395d2573998
-- Candidate migration; apply only in disposable DB until registered in ledger.
CREATE SCHEMA klasse_connect_private;
REVOKE ALL ON SCHEMA klasse_connect_private FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA klasse_connect_private TO authenticated, service_role;

CREATE TABLE klasse_connect_private.gateways (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  escola_id uuid NOT NULL REFERENCES public.escolas(id) ON DELETE CASCADE,
  label text NOT NULL CHECK (char_length(label) BETWEEN 1 AND 80),
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  pairing_hash text UNIQUE,
  setup_authorized boolean NOT NULL DEFAULT false,
  pairing_expires_at timestamptz NOT NULL,
  token_hash text UNIQUE,
  paired_at timestamptz,
  revoked_at timestamptz,
  last_seen_at timestamptz,
  modem_fingerprint text CHECK(modem_fingerprint ~ '^[a-f0-9]{64}$'),
  modem_state text NOT NULL DEFAULT 'unverified'
    CHECK (modem_state IN ('absent','unverified','not_ready','ready_for_test')),
  CHECK (pairing_hash IS NULL OR pairing_hash ~ '^[a-f0-9]{64}$'),
  CHECK (token_hash IS NULL OR token_hash ~ '^[a-f0-9]{64}$')
);
ALTER TABLE klasse_connect_private.gateways ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE klasse_connect_private.gateways FROM PUBLIC, anon, authenticated;
GRANT SELECT, UPDATE ON TABLE klasse_connect_private.gateways TO service_role;
CREATE INDEX gateways_school_idx ON klasse_connect_private.gateways(escola_id,created_at DESC,id);

ALTER TABLE klasse_connect_private.gateways ADD CONSTRAINT connect_gateway_school_unique UNIQUE(escola_id,id);
CREATE TABLE klasse_connect_private.school_modem (
 escola_id uuid PRIMARY KEY REFERENCES public.escolas(id) ON DELETE CASCADE,
 fingerprint text NOT NULL UNIQUE CHECK(fingerprint ~ '^[a-f0-9]{64}$'),
 active_gateway uuid,
 epoch bigint NOT NULL DEFAULT 0 CHECK(epoch>=0),
 FOREIGN KEY(escola_id,active_gateway) REFERENCES klasse_connect_private.gateways(escola_id,id) ON DELETE SET NULL (active_gateway)
);
ALTER TABLE klasse_connect_private.school_modem ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE klasse_connect_private.school_modem FROM PUBLIC,anon,authenticated;
GRANT SELECT,UPDATE ON TABLE klasse_connect_private.school_modem TO service_role;

-- Fresh explicit membership, no user metadata or cached profile school.
CREATE FUNCTION klasse_connect_private.manage(p_school uuid,p_action text,p_label text,p_gateway uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_user uuid := auth.uid();
  v_now timestamptz := statement_timestamp();
  v_code text;
  v_id uuid;
  v_items jsonb;
BEGIN
  IF v_user IS NULL OR p_school IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.profiles p WHERE p.user_id=v_user AND p.deleted_at IS NULL
  ) OR NOT EXISTS (
    SELECT 1 FROM public.escola_users e WHERE e.escola_id=p_school AND e.user_id=v_user
      AND e.tenant_type='k12' AND lower(trim(coalesce(e.papel::text,e.role::text)))
        IN ('admin','admin_escola','staff_admin','diretor')
  ) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;

  IF p_action='bind_modem' THEN
    IF p_label IS NULL OR p_label !~ '^[a-f0-9]{64}$' THEN
      RAISE EXCEPTION 'INVALID_MODEM' USING ERRCODE='22023'; END IF;
    INSERT INTO klasse_connect_private.school_modem(escola_id,fingerprint)
    VALUES(p_school,p_label) ON CONFLICT(escola_id) DO NOTHING;
    IF NOT EXISTS(SELECT 1 FROM klasse_connect_private.school_modem WHERE escola_id=p_school AND fingerprint=p_label)
      THEN RAISE EXCEPTION 'MODEM_ALREADY_BOUND' USING ERRCODE='22023'; END IF;
    RETURN jsonb_build_object('bound',true);
  ELSIF p_action IN ('issue','issue_setup') THEN
    IF p_label IS NULL OR char_length(btrim(p_label)) NOT BETWEEN 1 AND 80
      THEN RAISE EXCEPTION 'INVALID_LABEL' USING ERRCODE='22023'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('klasse-connect:'||p_school::text,0));
    IF (SELECT count(*) FROM klasse_connect_private.gateways g
        WHERE g.escola_id=p_school AND g.revoked_at IS NULL
          AND (g.paired_at IS NOT NULL OR g.pairing_expires_at>v_now))>=10
      THEN RAISE EXCEPTION 'GATEWAY_LIMIT' USING ERRCODE='22023'; END IF;
    -- Two independent random UUIDs: 244 bits of entropy, never stored raw.
    v_code := replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
    INSERT INTO klasse_connect_private.gateways(escola_id,label,created_by,pairing_hash,pairing_expires_at,setup_authorized)
      VALUES(p_school,btrim(p_label),v_user,encode(sha256(convert_to(v_code,'UTF8')),'hex'),v_now+interval '10 minutes',p_action='issue_setup')
      RETURNING id INTO v_id;
    RETURN jsonb_build_object('gateway_id',v_id,'pairing_code',v_code,'expires_at',v_now+interval '10 minutes');
  ELSIF p_action='revoke' THEN
    UPDATE klasse_connect_private.gateways
      SET revoked_at=v_now,token_hash=NULL,pairing_hash=NULL
      WHERE id=p_gateway AND escola_id=p_school AND revoked_at IS NULL
      RETURNING id INTO v_id;
    IF v_id IS NULL THEN RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE='22023'; END IF;
    RETURN jsonb_build_object('revoked',true);
  ELSIF p_action='list' THEN
    SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.created_at DESC,q.id),'[]'::jsonb)
      INTO v_items FROM (
      SELECT g.id,g.label,g.created_at,g.last_seen_at,g.modem_state,
        EXISTS(SELECT 1 FROM klasse_connect_private.school_modem m WHERE m.escola_id=g.escola_id AND m.active_gateway=g.id AND m.fingerprint=g.modem_fingerprint AND g.modem_state='ready_for_test' AND g.last_seen_at>v_now-interval '90 seconds' AND g.revoked_at IS NULL) AS active_host,
        CASE WHEN g.revoked_at IS NOT NULL THEN 'revoked'
          WHEN g.paired_at IS NULL AND g.pairing_expires_at<=v_now THEN 'expired'
          WHEN g.paired_at IS NULL THEN 'pending'
          WHEN g.last_seen_at IS NULL OR g.last_seen_at<=v_now-interval '3 minutes' THEN 'offline'
          ELSE 'online' END AS connection_state
      FROM klasse_connect_private.gateways g WHERE g.escola_id=p_school
      ORDER BY g.created_at DESC,g.id LIMIT 50
    ) q;
    RETURN jsonb_build_object('items',v_items,'as_of',v_now);
  END IF;
  RAISE EXCEPTION 'INVALID_ACTION' USING ERRCODE='22023';
END; $$;
REVOKE ALL ON FUNCTION klasse_connect_private.manage(uuid,text,text,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_connect_private.manage(uuid,text,text,uuid) TO authenticated;
CREATE FUNCTION public.klasse_connect_manage(p_school uuid,p_action text,p_label text DEFAULT NULL,p_gateway uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT klasse_connect_private.manage(p_school,p_action,p_label,p_gateway);
$$;
REVOKE ALL ON FUNCTION public.klasse_connect_manage(uuid,text,text,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_connect_manage(uuid,text,text,uuid) TO authenticated;

-- Machine operations are service-only, invoker, narrowly scoped. Only digests
-- reach SQL. Pairing consumes the code atomically; heartbeat never accepts a school.
CREATE FUNCTION public.klasse_connect_pair(p_pair_hash text,p_token_hash text)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE v_id uuid;
BEGIN
  IF p_pair_hash IS NULL OR p_token_hash IS NULL OR
     p_pair_hash !~ '^[a-f0-9]{64}$' OR p_token_hash !~ '^[a-f0-9]{64}$' OR p_pair_hash=p_token_hash
    THEN RETURN false; END IF;
  UPDATE klasse_connect_private.gateways
    SET pairing_hash=NULL,token_hash=p_token_hash,paired_at=statement_timestamp()
    WHERE pairing_hash=p_pair_hash AND pairing_expires_at>statement_timestamp()
      AND paired_at IS NULL AND revoked_at IS NULL AND NOT setup_authorized
    RETURNING id INTO v_id;
  RETURN v_id IS NOT NULL;
EXCEPTION WHEN unique_violation THEN RETURN false;
END; $$;

-- Explicit admin-issued setup code can bind the first modem and pair the
-- computer atomically. Legacy codes cannot acquire this capability.
CREATE FUNCTION klasse_connect_private.pair_setup(p_pair_hash text,p_token_hash text,p_fingerprint text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE g klasse_connect_private.gateways%ROWTYPE; s uuid;
BEGIN
 IF p_pair_hash IS NULL OR p_token_hash IS NULL OR p_fingerprint IS NULL OR
    p_pair_hash !~ '^[a-f0-9]{64}$' OR p_token_hash !~ '^[a-f0-9]{64}$' OR p_fingerprint !~ '^[a-f0-9]{64}$'
    OR p_pair_hash=p_token_hash THEN RETURN false; END IF;
 SELECT escola_id INTO s FROM klasse_connect_private.gateways WHERE pairing_hash=p_pair_hash AND setup_authorized;
 IF NOT FOUND THEN RETURN false; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('klasse-connect:'||s::text,0));
 SELECT * INTO g FROM klasse_connect_private.gateways WHERE pairing_hash=p_pair_hash AND escola_id=s
  AND setup_authorized AND paired_at IS NULL AND revoked_at IS NULL AND pairing_expires_at>clock_timestamp() FOR UPDATE;
 IF NOT FOUND OR g.created_by IS NULL THEN RETURN false; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.profiles p WHERE p.user_id=g.created_by AND p.deleted_at IS NULL)
 OR NOT EXISTS(SELECT 1 FROM public.escola_users e WHERE e.escola_id=s AND e.user_id=g.created_by
  AND e.tenant_type='k12' AND lower(trim(coalesce(e.papel::text,e.role::text))) IN ('admin','admin_escola','staff_admin','diretor'))
 THEN RETURN false; END IF;
 -- Unique school and fingerprint constraints also serialize competing schools.
 -- Do not update a bound modem or select a gateway for physical submission.
 INSERT INTO klasse_connect_private.school_modem(escola_id,fingerprint)
 VALUES(s,p_fingerprint) ON CONFLICT DO NOTHING;
 IF NOT EXISTS(SELECT 1 FROM klasse_connect_private.school_modem WHERE escola_id=s AND fingerprint=p_fingerprint)
 THEN RETURN false; END IF;
 UPDATE klasse_connect_private.gateways SET pairing_hash=NULL,token_hash=p_token_hash,paired_at=clock_timestamp()
 WHERE id=g.id;
 RETURN true;
EXCEPTION WHEN unique_violation THEN RETURN false;
END $$;
REVOKE ALL ON FUNCTION klasse_connect_private.pair_setup(text,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_connect_private.pair_setup(text,text,text) TO service_role;
CREATE FUNCTION public.klasse_connect_pair_setup(p_pair_hash text,p_token_hash text,p_fingerprint text)
RETURNS boolean LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT klasse_connect_private.pair_setup(p_pair_hash,p_token_hash,p_fingerprint)
$$;
REVOKE ALL ON FUNCTION public.klasse_connect_pair_setup(text,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_connect_pair_setup(text,text,text) TO service_role;

CREATE FUNCTION public.klasse_connect_heartbeat(p_token_hash text,p_state text,p_fingerprint text DEFAULT NULL)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE v_id uuid; v_last timestamptz; v_old text; v_old_fingerprint text; v_now timestamptz:=statement_timestamp();
BEGIN
  IF p_token_hash IS NULL OR p_token_hash !~ '^[a-f0-9]{64}$' OR p_state IS NULL
     OR p_state NOT IN ('absent','unverified','not_ready','ready_for_test') OR (p_fingerprint IS NOT NULL AND p_fingerprint !~ '^[a-f0-9]{64}$') THEN RETURN false; END IF;
  IF p_state='ready_for_test' AND p_fingerprint IS NULL THEN p_state:='unverified'; END IF;
  IF p_state='absent' THEN p_fingerprint:=NULL; END IF;
  SELECT id,last_seen_at,modem_state,modem_fingerprint INTO v_id,v_last,v_old,v_old_fingerprint
    FROM klasse_connect_private.gateways WHERE token_hash=p_token_hash
      AND revoked_at IS NULL AND paired_at IS NOT NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF v_last IS NULL OR v_last<=v_now-interval '30 seconds' OR v_old IS DISTINCT FROM p_state OR v_old_fingerprint IS DISTINCT FROM p_fingerprint THEN
    UPDATE klasse_connect_private.gateways SET last_seen_at=v_now,modem_state=p_state,modem_fingerprint=p_fingerprint WHERE id=v_id;
  END IF;
  RETURN true;
END; $$;
REVOKE ALL ON FUNCTION public.klasse_connect_pair(text,text) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.klasse_connect_heartbeat(text,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_connect_pair(text,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.klasse_connect_heartbeat(text,text,text) TO service_role;
-- Reuse the platform's transactional rate limiter; no rows keyed by arbitrary tokens.
-- ACK has its own budget so poll traffic cannot consume confirmation capacity.
CREATE FUNCTION public.klasse_connect_request_limit(p_ip_hash text,p_token_hash text,p_action text,p_pair_hash text DEFAULT NULL)
RETURNS text LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE gid uuid; lane text; budget integer;
BEGIN
 IF p_ip_hash IS NULL OR p_ip_hash !~ '^[a-f0-9]{64}$' OR p_token_hash IS NULL OR p_token_hash !~ '^[a-f0-9]{64}$'
 OR p_action IS NULL OR p_action NOT IN ('pair','heartbeat','claim','start','ack') THEN RETURN 'unauthorized'; END IF;
 lane:=CASE p_action WHEN 'ack' THEN 'ack' WHEN 'pair' THEN 'pair' ELSE 'work' END;
 IF (public.check_public_rate_limit('klasse_connect_ip_'||lane,p_ip_hash,
    CASE WHEN lane='pair' THEN 30 ELSE 600 END,60,60)->>'allowed') IS DISTINCT FROM 'true'
 THEN RETURN 'limited'; END IF;
 IF p_action='pair' THEN
  SELECT id INTO gid FROM klasse_connect_private.gateways WHERE pairing_hash=p_pair_hash
   AND pairing_expires_at>clock_timestamp() AND paired_at IS NULL AND revoked_at IS NULL;
  budget:=10;
 ELSE
  SELECT id INTO gid FROM klasse_connect_private.gateways WHERE token_hash=p_token_hash AND paired_at IS NOT NULL AND revoked_at IS NULL;
  budget:=30;
 END IF;
 IF gid IS NULL THEN RETURN 'unauthorized'; END IF;
 IF (public.check_public_rate_limit('klasse_connect_device_'||lane,gid::text,budget,60,60)->>'allowed') IS DISTINCT FROM 'true'
 THEN RETURN 'limited'; END IF;
 RETURN 'allowed';
END $$;
REVOKE ALL ON FUNCTION public.klasse_connect_request_limit(text,text,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_connect_request_limit(text,text,text,text) TO service_role;
-- Append only on exceptional paths; no contention on an aggregate counter.
CREATE TABLE klasse_connect_private.sms_prequeue_faults (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 escola_id uuid NOT NULL REFERENCES public.escolas(id) ON DELETE CASCADE,
 operation text NOT NULL CHECK(operation IN ('payment.confirmed','receipt.available','attendance.capture','enrollment.confirmed','secretary.document','scholarship.changed','teacher.assignment','admission.capture','exam.scheduled','results.published','review.decision','schedule.changed','calendar.changed','announcement.published','signal.drain','enrollment.renewal','audience.discovery')),
 stage text NOT NULL CHECK(stage IN ('capture','discovery','signal_drain')),
 sqlstate text NOT NULL CHECK(sqlstate ~ '^[0-9A-Z]{5}$'),
 occurred_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE klasse_connect_private.sms_prequeue_faults ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE klasse_connect_private.sms_prequeue_faults FROM PUBLIC,anon,authenticated,service_role;
CREATE INDEX sms_prequeue_fault_school_recent ON klasse_connect_private.sms_prequeue_faults(escola_id,occurred_at DESC,id);
CREATE FUNCTION klasse_connect_private.record_sms_prequeue_fault(p_school uuid,p_operation text,p_stage text,p_sqlstate text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 -- No raw exception message, source identifier, credential or recipient.
 IF NOT EXISTS(SELECT 1 FROM klasse_connect_private.school_modem WHERE escola_id=p_school) THEN RETURN; END IF;
 INSERT INTO klasse_connect_private.sms_prequeue_faults(escola_id,operation,stage,sqlstate)
 VALUES(p_school,p_operation,p_stage,p_sqlstate);
EXCEPTION WHEN OTHERS THEN
 RAISE WARNING 'klasse_sms_prequeue_telemetry_failed: %',SQLSTATE;
END $$;
REVOKE ALL ON FUNCTION klasse_connect_private.record_sms_prequeue_fault(uuid,text,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_connect_private.record_sms_prequeue_fault(uuid,text,text,text) TO service_role;

-- SOURCE: queue.sql SHA256 76b4fcfec91e27bfb2b405828f9fa897b9f0c82015cd1bbd7b3844baf35c4a1d
-- Candidate SQL, after gateway.sql; never apply directly to production.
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

-- SOURCE: central.sql SHA256 cd555a62a198888d7a757fbc823a850b355d01cca8a28b44b050a299b8119fc0
-- Candidate, after gateway.sql and queue.sql.
ALTER TABLE klasse_connect_private.school_modem ADD COLUMN pilot_test_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE klasse_connect_private.sms_outbox ADD COLUMN test_requested_by uuid REFERENCES auth.users(id) ON DELETE SET NULL;
ALTER TABLE klasse_connect_private.sms_outbox ADD COLUMN is_test boolean NOT NULL DEFAULT false;
CREATE INDEX sms_school_recent_idx ON klasse_connect_private.sms_outbox(escola_id,created_at DESC,id);
CREATE INDEX sms_test_quota_idx ON klasse_connect_private.sms_outbox(escola_id,created_at DESC) WHERE is_test;

-- Empty until the manual audience source is installed, allowing the
-- incremental central/queue fixtures to run independently.
CREATE FUNCTION klasse_connect_private.sms_manual_backlog(p_school uuid)
RETURNS TABLE(pending bigint,oldest_pending timestamptz,expired bigint,not_sent bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT 0::bigint,NULL::timestamptz,0::bigint,0::bigint
$$;
REVOKE ALL ON FUNCTION klasse_connect_private.sms_manual_backlog(uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION klasse_connect_private.central(p_school uuid,p_action text,p_key uuid,p_phone text,p_consent boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE hosts jsonb; m klasse_connect_private.school_modem%ROWTYPE;
 j klasse_connect_private.sms_outbox%ROWTYPE; n timestamptz:=clock_timestamp(); result jsonb; new_id uuid;
BEGIN
 -- Reuse the authoritative DB membership guard, including direct RPC calls.
 hosts:=klasse_connect_private.manage(p_school,'list',NULL,NULL);
 IF p_action='list' THEN
   SELECT * INTO m FROM klasse_connect_private.school_modem WHERE escola_id=p_school;
   SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC,x.id),'[]'::jsonb) INTO result
   FROM (SELECT o.id,o.created_at,o.finished_at,o.is_test,o.origin_kind,o.failure_reason,to_jsonb(o)->>'automation_event' AS automation_event,
     CASE WHEN o.state IN ('queued','leased') AND o.expires_at<=n THEN 'expired' ELSE o.state END AS state,
     '••••'||right(o.destination,4) AS recipient,
     g.label AS host
     FROM klasse_connect_private.sms_outbox o LEFT JOIN klasse_connect_private.gateways g
       ON g.escola_id=o.escola_id AND g.id=o.gateway_id
     WHERE o.escola_id=p_school ORDER BY o.created_at DESC,o.id LIMIT 50) x;
   RETURN hosts||jsonb_build_object('modem_bound',m.escola_id IS NOT NULL,
     'test_enabled',coalesce(m.pilot_test_enabled,false),'queue',result,
     'metrics_24h',(SELECT coalesce(jsonb_object_agg(state,total),'{}'::jsonb) FROM
       (SELECT state,sum(total)::bigint AS total FROM (
        SELECT CASE WHEN o.state IN ('queued','leased') AND o.expires_at<=n THEN 'expired' ELSE o.state END AS state,count(*) AS total
        FROM klasse_connect_private.sms_outbox o WHERE o.escola_id=p_school AND o.created_at>=n-interval '24 hours' GROUP BY 1
        UNION ALL SELECT v.state,v.total FROM klasse_connect_private.sms_manual_backlog(p_school) b
        CROSS JOIN LATERAL (VALUES ('queued',b.pending),('expired',b.expired),('not_sent',b.not_sent)) v(state,total) WHERE v.total>0
       ) counts GROUP BY state) x));
 ELSIF p_action='test' THEN
   IF p_key IS NULL OR p_phone IS NULL OR p_phone !~ '^\+2449[0-9]{8}$' OR p_consent IS DISTINCT FROM true
     THEN RAISE EXCEPTION 'INVALID_TEST' USING ERRCODE='22023'; END IF;
   -- Per-school lock, same lock used for gateway election.
   SELECT * INTO m FROM klasse_connect_private.school_modem WHERE escola_id=p_school FOR UPDATE;
   IF NOT FOUND OR NOT m.pilot_test_enabled THEN RAISE EXCEPTION 'TEST_DISABLED' USING ERRCODE='42501'; END IF;
   SELECT * INTO j FROM klasse_connect_private.sms_outbox WHERE escola_id=p_school AND idempotency_key=p_key;
   IF FOUND THEN
     IF NOT j.is_test OR j.destination<>p_phone OR j.test_requested_by IS DISTINCT FROM auth.uid()
       THEN RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT' USING ERRCODE='22023'; END IF;
     RETURN jsonb_build_object('id',j.id);
   END IF;
   IF NOT EXISTS(SELECT 1 FROM klasse_connect_private.gateways g
     WHERE g.escola_id=p_school AND g.revoked_at IS NULL AND g.paired_at IS NOT NULL
       AND g.modem_state='ready_for_test' AND g.modem_fingerprint=m.fingerprint
       AND g.last_seen_at>n-interval '90 seconds')
     THEN RAISE EXCEPTION 'MODEM_UNAVAILABLE' USING ERRCODE='22023'; END IF;
   IF EXISTS(SELECT 1 FROM klasse_connect_private.sms_outbox WHERE escola_id=p_school AND is_test AND created_at>n-interval '1 minute')
      OR (SELECT count(*) FROM klasse_connect_private.sms_outbox WHERE escola_id=p_school AND is_test AND created_at>n-interval '24 hours')>=3
     THEN RAISE EXCEPTION 'TEST_LIMIT' USING ERRCODE='22023'; END IF;
   new_id:=public.klasse_sms_enqueue(p_school,p_key,p_phone,'KLASSE: teste de SMS da escola.',n+interval '10 minutes');
   UPDATE klasse_connect_private.sms_outbox SET is_test=true,test_requested_by=auth.uid()
     WHERE escola_id=p_school AND id=new_id;
   RETURN jsonb_build_object('id',new_id);
 END IF;
 RAISE EXCEPTION 'INVALID_ACTION' USING ERRCODE='22023';
END $$;
REVOKE ALL ON FUNCTION klasse_connect_private.central(uuid,text,uuid,text,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_connect_private.central(uuid,text,uuid,text,boolean) TO authenticated;
CREATE FUNCTION public.klasse_connect_central(p_school uuid,p_action text,p_key uuid DEFAULT NULL,p_phone text DEFAULT NULL,p_consent boolean DEFAULT false)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT klasse_connect_private.central(p_school,p_action,p_key,p_phone,p_consent);
$$;
REVOKE ALL ON FUNCTION public.klasse_connect_central(uuid,text,uuid,text,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_connect_central(uuid,text,uuid,text,boolean) TO authenticated;
-- Aggregate-only operational view, accessible through the Super Admin server.
CREATE INDEX sms_outbox_global_recent_idx ON klasse_connect_private.sms_outbox(created_at DESC);
CREATE FUNCTION klasse_connect_private.super_admin_sms_summary()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT jsonb_build_object(
 'schools_bound',(SELECT count(*) FROM klasse_connect_private.school_modem),
 'schools_online',(SELECT count(*) FROM klasse_connect_private.school_modem m WHERE EXISTS(
  SELECT 1 FROM klasse_connect_private.gateways g WHERE g.escola_id=m.escola_id AND g.revoked_at IS NULL
  AND g.paired_at IS NOT NULL AND g.modem_state='ready_for_test' AND g.modem_fingerprint=m.fingerprint
  AND g.last_seen_at>statement_timestamp()-interval '90 seconds')),
 'messages_24h',(SELECT coalesce(jsonb_object_agg(state,total),'{}'::jsonb) FROM
  (SELECT state,sum(total)::bigint AS total FROM (
   SELECT CASE WHEN o.state IN ('queued','leased') AND o.expires_at<=statement_timestamp() THEN 'expired' ELSE o.state END AS state,count(*) AS total
   FROM klasse_connect_private.sms_outbox o WHERE o.created_at>=statement_timestamp()-interval '24 hours' GROUP BY 1
   UNION ALL SELECT v.state,v.total FROM klasse_connect_private.sms_manual_backlog(NULL) b
   CROSS JOIN LATERAL (VALUES ('queued',b.pending),('expired',b.expired),('not_sent',b.not_sent)) v(state,total) WHERE v.total>0
  ) counts GROUP BY state) x),
 'failures_24h',(SELECT coalesce(jsonb_object_agg(failure_reason,total),'{}'::jsonb) FROM
  (SELECT failure_reason,count(*) AS total FROM klasse_connect_private.sms_outbox WHERE created_at>=statement_timestamp()-interval '24 hours' AND failure_reason IS NOT NULL GROUP BY 1) x)
 );
$$;
REVOKE ALL ON FUNCTION klasse_connect_private.super_admin_sms_summary() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_connect_private.super_admin_sms_summary() TO service_role;
CREATE FUNCTION public.klasse_sms_super_admin_summary()
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT klasse_connect_private.super_admin_sms_summary();
$$;
REVOKE ALL ON FUNCTION public.klasse_sms_super_admin_summary() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_sms_super_admin_summary() TO service_role;

-- SOURCE: integrations.sql SHA256 c49d7f48db196d53a330f77df381942469784156d61460f69e6cf4c3a6a0847d
-- Candidate after central.sql. Finance is explicit, opt-in, not an automatic event trigger.
ALTER TABLE klasse_connect_private.school_modem ADD COLUMN finance_sms_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE klasse_connect_private.sms_outbox ADD COLUMN origin_matricula uuid;
ALTER TABLE klasse_connect_private.sms_outbox ADD COLUMN origin_aluno uuid;
ALTER TABLE klasse_connect_private.sms_outbox ADD COLUMN origin_day date;
ALTER TABLE klasse_connect_private.sms_outbox ADD COLUMN approved_by uuid REFERENCES auth.users(id) ON DELETE SET NULL;
ALTER TABLE klasse_connect_private.sms_outbox ADD COLUMN consent_at timestamptz;
ALTER TABLE klasse_connect_private.sms_outbox ADD CONSTRAINT sms_outbox_origin_contract CHECK (
 (origin_kind IS NULL AND origin_matricula IS NULL AND origin_aluno IS NULL AND origin_day IS NULL AND consent_at IS NULL)
 OR (origin_kind='finance_charge' AND origin_matricula IS NOT NULL AND origin_aluno IS NOT NULL AND origin_day IS NOT NULL AND consent_at IS NOT NULL AND NOT is_test)
 OR (origin_kind='automation' AND origin_matricula IS NULL AND origin_aluno IS NOT NULL AND origin_day IS NOT NULL AND consent_at IS NULL AND NOT is_test)
);
CREATE UNIQUE INDEX sms_finance_daily_student ON klasse_connect_private.sms_outbox(escola_id,origin_aluno,origin_day) WHERE origin_kind='finance_charge';
CREATE INDEX sms_finance_daily_school ON klasse_connect_private.sms_outbox(escola_id,origin_day) WHERE origin_kind='finance_charge';

CREATE FUNCTION klasse_connect_private.angola_mobile(p_value text)
RETURNS text LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT CASE WHEN n ~ '^\+2449[0-9]{8}$' THEN n
             WHEN n ~ '^2449[0-9]{8}$' THEN '+'||n
             WHEN n ~ '^9[0-9]{8}$' THEN '+244'||n ELSE NULL END
 FROM (SELECT regexp_replace(btrim(p_value),'[ ()-]','','g') n) q
 WHERE p_value ~ '^[+0-9 ()-]+$';
$$;
REVOKE ALL ON FUNCTION klasse_connect_private.angola_mobile(text) FROM PUBLIC,anon,authenticated,service_role;

-- Canonical live financial rows, not the five-minute cached portfolio.
CREATE FUNCTION klasse_connect_private.finance_contact(p_school uuid,p_matricula uuid)
RETURNS TABLE(aluno_id uuid,phone text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT a.id,klasse_connect_private.angola_mobile(a.telefone_responsavel)
 FROM public.matriculas m JOIN public.alunos a ON a.id=m.aluno_id AND a.escola_id=m.escola_id
 WHERE m.escola_id=p_school AND m.id=p_matricula
   AND (lower(coalesce(m.status::text,'')) IN ('ativo','ativa','active') OR m.ativo IS TRUE)
   AND EXISTS(SELECT 1 FROM public.school_operating_profiles p WHERE p.school_id=m.escola_id AND p.status='active'
     AND p.finance_model='tuition' AND p.effective_from<=(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date
     AND (p.effective_until IS NULL OR p.effective_until>=(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date))
   AND EXISTS(SELECT 1 FROM public.mensalidades d WHERE d.escola_id=m.escola_id AND d.aluno_id=a.id
     AND d.ano_letivo=m.ano_letivo::text AND lower(d.status::text) IN ('pendente','pago_parcial')
     AND d.data_vencimento<(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date
     AND coalesce(d.valor_previsto,d.valor,0)>coalesce(d.valor_pago_total,0));
$$;
REVOKE ALL ON FUNCTION klasse_connect_private.finance_contact(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Called only by the worker service. It cannot return a phone or message.
CREATE FUNCTION klasse_connect_private.finance_still_valid(p_school uuid,p_job uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM klasse_connect_private.sms_outbox o
 JOIN klasse_connect_private.school_modem m ON m.escola_id=o.escola_id AND m.finance_sms_enabled
 CROSS JOIN LATERAL klasse_connect_private.finance_contact(o.escola_id,o.origin_matricula) c
 WHERE o.escola_id=p_school AND o.id=p_job AND o.origin_kind='finance_charge'
   AND c.aluno_id=o.origin_aluno AND c.phone=o.destination AND o.approved_by IS NOT NULL
   AND EXISTS(SELECT 1 FROM public.profiles p WHERE p.user_id=o.approved_by AND p.deleted_at IS NULL)
   AND EXISTS(SELECT 1 FROM public.escola_users e WHERE e.escola_id=o.escola_id AND e.user_id=o.approved_by
       AND e.tenant_type='k12' AND lower(trim(coalesce(e.papel::text,e.role::text))) IN ('admin','admin_escola','staff_admin','diretor','admin_financeiro','financeiro')));
$$;
REVOKE ALL ON FUNCTION klasse_connect_private.finance_still_valid(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_connect_private.finance_still_valid(uuid,uuid) TO service_role;

CREATE FUNCTION klasse_connect_private.finance_request(p_school uuid,p_action text,p_matricula uuid,p_contact_version text,p_consent boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE u uuid:=auth.uid(); d date:=(clock_timestamp() AT TIME ZONE 'Africa/Luanda')::date;
 m klasse_connect_private.school_modem%ROWTYPE; c record; j klasse_connect_private.sms_outbox%ROWTYPE; v_id uuid; v_version text;
BEGIN
 IF u IS NULL OR p_school IS NULL OR NOT EXISTS(SELECT 1 FROM public.profiles p WHERE p.user_id=u AND p.deleted_at IS NULL)
 OR NOT EXISTS(SELECT 1 FROM public.escola_users e WHERE e.escola_id=p_school AND e.user_id=u AND e.tenant_type='k12'
   AND lower(trim(coalesce(e.papel::text,e.role::text))) IN ('admin','admin_escola','staff_admin','diretor','admin_financeiro','financeiro'))
 THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_action NOT IN ('preview','enqueue') OR p_action IS NULL OR p_matricula IS NULL
 THEN RAISE EXCEPTION 'INVALID_REQUEST' USING ERRCODE='22023'; END IF;
 SELECT * INTO m FROM klasse_connect_private.school_modem WHERE escola_id=p_school FOR UPDATE;
 IF NOT FOUND OR NOT m.finance_sms_enabled THEN RAISE EXCEPTION 'FINANCE_SMS_DISABLED' USING ERRCODE='42501'; END IF;
 SELECT * INTO c FROM klasse_connect_private.finance_contact(p_school,p_matricula);
 IF NOT FOUND OR c.phone IS NULL THEN RAISE EXCEPTION 'CONTACT_OR_DEBT_UNAVAILABLE' USING ERRCODE='22023'; END IF;
 v_version:=encode(sha256(convert_to(p_school::text||':'||p_matricula::text||':'||c.phone,'UTF8')),'hex');
 IF p_action='preview' THEN
   RETURN jsonb_build_object('recipient','••••'||right(c.phone,4),'contact_version',v_version);
 END IF;
 IF p_consent IS DISTINCT FROM true OR p_contact_version IS DISTINCT FROM v_version
 THEN RAISE EXCEPTION 'CONSENT_REQUIRED' USING ERRCODE='22023'; END IF;
 SELECT * INTO j FROM klasse_connect_private.sms_outbox o WHERE o.escola_id=p_school
   AND (o.origin_kind='finance_charge' OR (o.origin_kind='automation' AND to_jsonb(o)->>'automation_event'='tuition.overdue'))
   AND o.origin_aluno=c.aluno_id AND o.origin_day=d ORDER BY o.created_at,o.id LIMIT 1;
 IF FOUND THEN RETURN jsonb_build_object('id',j.id,'state',j.state,'existing',true); END IF;
 IF to_regprocedure('klasse_connect_private.sms_school_remaining(uuid,date)') IS NOT NULL THEN
  IF klasse_connect_private.sms_school_remaining(p_school,d)=0 THEN RAISE EXCEPTION 'FINANCE_SMS_LIMIT' USING ERRCODE='22023'; END IF;
 END IF;
 -- Generic notice: no amount, pupil name or account information in SMS.
 v_id:=public.klasse_sms_enqueue(p_school,gen_random_uuid(),c.phone,'KLASSE: consulte a situação financeira no portal da escola.',clock_timestamp()+interval '10 minutes');
 UPDATE klasse_connect_private.sms_outbox SET origin_kind='finance_charge',origin_matricula=p_matricula,
   origin_aluno=c.aluno_id,origin_day=d,approved_by=u,consent_at=clock_timestamp()
 WHERE escola_id=p_school AND id=v_id;
 RETURN jsonb_build_object('id',v_id,'state','queued','existing',false);
END $$;
REVOKE ALL ON FUNCTION klasse_connect_private.finance_request(uuid,text,uuid,text,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_connect_private.finance_request(uuid,text,uuid,text,boolean) TO authenticated;
CREATE FUNCTION public.klasse_connect_finance(p_school uuid,p_action text,p_matricula uuid,p_contact_version text DEFAULT NULL,p_consent boolean DEFAULT false)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT klasse_connect_private.finance_request(p_school,p_action,p_matricula,p_contact_version,p_consent);
$$;
REVOKE ALL ON FUNCTION public.klasse_connect_finance(uuid,text,uuid,text,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_connect_finance(uuid,text,uuid,text,boolean) TO authenticated;

-- SOURCE: automations.sql SHA256 9eacedb37cd13cd814f1b0b8f2a580717a972eddf89ed5eb07c2d2889c9a67dc
-- Candidate after integrations.sql; no production activation.
ALTER TABLE klasse_connect_private.school_modem ADD COLUMN automation_enabled boolean NOT NULL DEFAULT false;
-- Optional pilot reserve; configured by platform only, no implicit quota increase.
ALTER TABLE klasse_connect_private.school_modem ADD COLUMN automation_priority_reserve_percent smallint NOT NULL DEFAULT 0 CHECK(automation_priority_reserve_percent BETWEEN 0 AND 50);
ALTER TABLE klasse_connect_private.school_modem ADD COLUMN automation_daily_ceiling integer DEFAULT NULL CHECK(automation_daily_ceiling IS NULL OR automation_daily_ceiling>0);
ALTER TABLE klasse_connect_private.school_modem ADD COLUMN automation_daily_limit integer DEFAULT NULL CHECK(automation_daily_limit IS NULL OR automation_daily_limit>0);
CREATE TABLE klasse_connect_private.sms_event_catalog (
 key text PRIMARY KEY, category text NOT NULL, label text NOT NULL, body text NOT NULL CHECK(char_length(body) BETWEEN 1 AND 70),
 implemented boolean NOT NULL DEFAULT false
);
INSERT INTO klasse_connect_private.sms_event_catalog(key,category,label,body,implemented) VALUES
('tuition.due_3d','financeiro','Propina vence em 3 dias','KLASSE: a propina vence em 3 dias. Consulte o portal.',true),
('tuition.overdue','financeiro','Propina em atraso','KLASSE: consulte a situação financeira no portal da escola.',true),
('payment.confirmed','financeiro','Pagamento confirmado','KLASSE: pagamento confirmado. Consulte o portal.',false),
('receipt.available','financeiro','Recibo disponível','KLASSE: o recibo está disponível no portal.',false),
('attendance.absence','academico','Falta registada','KLASSE: consulte a frequência no portal da escola.',false),
('attendance.limit','academico','Limite de faltas','KLASSE: consulte a frequência no portal da escola.',false),
('exam.scheduled','academico','Avaliação agendada','KLASSE: consulte o calendário de avaliações no portal.',false),
('results.published','academico','Resultados publicados','KLASSE: consulte os resultados no portal da escola.',false),
('admission.decision','secretaria','Decisão de candidatura','KLASSE: consulte o estado da candidatura no portal.',false),
('admission.documents','secretaria','Pendência documental','KLASSE: consulte a documentação da candidatura.',false),
('enrollment.confirmed','secretaria','Matrícula confirmada','KLASSE: matrícula confirmada. Consulte o portal.',false),
('enrollment.renewal','secretaria','Rematrícula disponível','KLASSE: consulte a renovação de matrícula no portal.',false),
('document.available','secretaria','Documento disponível','KLASSE: consulte os seus documentos no portal.',false),
('calendar.changed','operacional','Alteração de calendário','KLASSE: consulte o calendário da escola.',false),
('schedule.changed','operacional','Alteração de horário','KLASSE: consulte o horário actualizado no portal.',false),
('announcement.published','operacional','Comunicado publicado','KLASSE: novo comunicado da escola. Consulte o portal.',false),
('scholarship.changed','secretaria','Bolsa actualizada','KLASSE: consulte a situação da bolsa no portal.',false),
('teacher.assignment','operacional','Atribuição docente','KLASSE: consulte as suas atribuições no portal.',false),
('review.decision','academico','Decisão de reapreciação','KLASSE: consulte o estado do pedido no portal.',false),
('service.completed','secretaria','Pedido concluído','KLASSE: consulte o estado do pedido no portal.',false);
CREATE TABLE klasse_connect_private.sms_event_preferences (
 escola_id uuid NOT NULL REFERENCES public.escolas(id) ON DELETE CASCADE,
 event_key text NOT NULL REFERENCES klasse_connect_private.sms_event_catalog(key),
 enabled boolean NOT NULL DEFAULT false, updated_at timestamptz NOT NULL DEFAULT now(),
 updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
 PRIMARY KEY(escola_id,event_key)
);
-- Only independently collected/documented opt-in may be provisioned by trusted service.
-- No implicit opt-in, no arbitrary phone argument; bound to current guardian contact.
CREATE TABLE klasse_connect_private.sms_guardian_consent (
 escola_id uuid NOT NULL REFERENCES public.escolas(id) ON DELETE CASCADE,
 aluno_id uuid NOT NULL, phone text NOT NULL CHECK(phone ~ '^\+2449[0-9]{8}$'),
 evidence_id uuid NOT NULL, recorded_at timestamptz NOT NULL, expires_at timestamptz NOT NULL,
 revoked_at timestamptz,
 PRIMARY KEY(escola_id,aluno_id),
 CHECK(expires_at>recorded_at)
);
-- Immutable evidence-use tombstones prevent reactivation with any previously used consent.
CREATE TABLE klasse_connect_private.sms_consent_evidence_used (
 escola_id uuid NOT NULL REFERENCES public.escolas(id) ON DELETE CASCADE,
 evidence_id uuid NOT NULL,
 PRIMARY KEY(escola_id,evidence_id)
);
ALTER TABLE klasse_connect_private.sms_consent_evidence_used ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE klasse_connect_private.sms_consent_evidence_used FROM PUBLIC,anon,authenticated,service_role;
ALTER TABLE klasse_connect_private.sms_event_catalog ENABLE ROW LEVEL SECURITY;
ALTER TABLE klasse_connect_private.sms_event_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE klasse_connect_private.sms_guardian_consent ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE klasse_connect_private.sms_event_catalog,klasse_connect_private.sms_event_preferences,klasse_connect_private.sms_guardian_consent FROM PUBLIC,anon,authenticated,service_role;
ALTER TABLE klasse_connect_private.sms_outbox ADD COLUMN automation_event text REFERENCES klasse_connect_private.sms_event_catalog(key);
-- Assign from the single event policy at every producer's origin-binding UPDATE.
-- Manual/test traffic keeps normal FIFO; already leased/sending jobs are never preempted.
CREATE FUNCTION klasse_connect_private.assign_sms_dispatch_priority()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 NEW.dispatch_priority:=CASE WHEN NEW.origin_kind='automation' THEN coalesce(klasse_connect_private.sms_signal_priority(NEW.automation_event),5) ELSE 5 END;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION klasse_connect_private.assign_sms_dispatch_priority() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER sms_dispatch_priority BEFORE INSERT OR UPDATE OF origin_kind,automation_event,dispatch_priority ON klasse_connect_private.sms_outbox
 FOR EACH ROW EXECUTE FUNCTION klasse_connect_private.assign_sms_dispatch_priority();
ALTER TABLE klasse_connect_private.sms_outbox ADD COLUMN automation_source uuid;
-- School policy is an operational authorization basis, NOT individual consent.
CREATE TABLE klasse_connect_private.sms_contact_opt_out (
 escola_id uuid NOT NULL REFERENCES public.escolas(id) ON DELETE CASCADE,
 subject_kind text NOT NULL CHECK(subject_kind IN ('student','candidate')),
 subject_id uuid NOT NULL,
 refused_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(escola_id,subject_kind,subject_id)
);
ALTER TABLE klasse_connect_private.sms_contact_opt_out ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE klasse_connect_private.sms_contact_opt_out FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION klasse_connect_private.student_sms_policy_allowed(p_school uuid,p_student uuid,p_phone text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM public.alunos a WHERE a.escola_id=p_school AND a.id=p_student
 AND to_jsonb(a)->>'deleted_at' IS NULL
 AND klasse_connect_private.angola_mobile(a.telefone_responsavel)=p_phone)
 AND NOT EXISTS(SELECT 1 FROM klasse_connect_private.sms_contact_opt_out x
 WHERE x.escola_id=p_school AND x.subject_kind='student' AND x.subject_id=p_student)
 AND NOT EXISTS(SELECT 1 FROM klasse_connect_private.sms_guardian_consent x
 WHERE x.escola_id=p_school AND x.aluno_id=p_student AND x.revoked_at IS NOT NULL);
$$;
REVOKE ALL ON FUNCTION klasse_connect_private.student_sms_policy_allowed(uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;

ALTER TABLE klasse_connect_private.sms_outbox ADD COLUMN automation_consent_evidence uuid;
ALTER TABLE klasse_connect_private.sms_outbox ADD COLUMN automation_basis text;
ALTER TABLE klasse_connect_private.sms_outbox ADD CONSTRAINT sms_automation_basis_contract CHECK (
 CASE WHEN origin_kind='automation' THEN
 (automation_event IS NOT NULL AND automation_source IS NOT NULL AND automation_basis='school_policy' AND automation_consent_evidence IS NULL) IS TRUE
 ELSE automation_event IS NULL AND automation_source IS NULL AND automation_basis IS NULL AND automation_consent_evidence IS NULL END
);
CREATE UNIQUE INDEX sms_automation_source_unique ON klasse_connect_private.sms_outbox(escola_id,automation_event,automation_source) WHERE origin_kind='automation';
CREATE UNIQUE INDEX sms_automation_phone_event_day ON klasse_connect_private.sms_outbox(escola_id,destination,automation_event,origin_day) WHERE origin_kind='automation';
CREATE INDEX sms_automation_day ON klasse_connect_private.sms_outbox(escola_id,origin_day) WHERE origin_kind='automation';

-- Optional school-defined spending guard. NULL means no commercial quota.
-- This helper is extended after manual audience staging is installed.
CREATE FUNCTION klasse_connect_private.sms_used_on_day(p_school uuid,p_day date)
RETURNS bigint LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT count(*) FROM klasse_connect_private.sms_outbox o WHERE o.escola_id=p_school
 AND o.origin_kind IN ('automation','manual','finance_charge') AND o.origin_day=p_day
$$;
REVOKE ALL ON FUNCTION klasse_connect_private.sms_used_on_day(uuid,date) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION klasse_connect_private.sms_school_remaining(p_school uuid,p_day date)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT CASE WHEN m.automation_daily_limit IS NULL THEN NULL
 ELSE greatest(0,m.automation_daily_limit-klasse_connect_private.sms_used_on_day(p_school,p_day))::int END
 FROM klasse_connect_private.school_modem m WHERE m.escola_id=p_school
$$;
REVOKE ALL ON FUNCTION klasse_connect_private.sms_school_remaining(uuid,date) FROM PUBLIC,anon,authenticated,service_role;
-- Existing bounded discovery consumers expect an integer. MAX_INT is only
-- the internal unlimited sentinel, never a school quota or UI value.
CREATE FUNCTION klasse_connect_private.sms_daily_budget(p_school uuid,p_day date)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT CASE WHEN EXISTS(SELECT 1 FROM klasse_connect_private.school_modem m WHERE m.escola_id=p_school AND m.automation_enabled)
 THEN coalesce(klasse_connect_private.sms_school_remaining(p_school,p_day),2147483647) ELSE 0 END
$$;
REVOKE ALL ON FUNCTION klasse_connect_private.sms_daily_budget(uuid,date) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION klasse_connect_private.sms_event_budget(p_school uuid,p_day date,p_event text)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT klasse_connect_private.sms_daily_budget(p_school,p_day)
$$;
REVOKE ALL ON FUNCTION klasse_connect_private.sms_event_budget(uuid,date,text) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.klasse_sms_set_priority_reserve(p_school uuid,p_percent integer)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 IF p_percent IS DISTINCT FROM 0 THEN RAISE EXCEPTION 'INVALID_PRIORITY_RESERVE' USING ERRCODE='22023'; END IF;
 UPDATE klasse_connect_private.school_modem SET automation_priority_reserve_percent=p_percent WHERE escola_id=p_school;
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.klasse_sms_set_priority_reserve(uuid,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_sms_set_priority_reserve(uuid,integer) TO service_role;

CREATE FUNCTION klasse_connect_private.set_automation_daily_limit(p_school uuid,p_limit integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE m klasse_connect_private.school_modem%ROWTYPE;
BEGIN
 PERFORM klasse_connect_private.manage(p_school,'list',NULL,NULL);
 SELECT * INTO m FROM klasse_connect_private.school_modem WHERE escola_id=p_school FOR UPDATE;
 IF NOT FOUND OR (p_limit IS NOT NULL AND p_limit<1) THEN
  RAISE EXCEPTION 'INVALID_DAILY_LIMIT' USING ERRCODE='22023';
 END IF;
 UPDATE klasse_connect_private.school_modem SET automation_daily_limit=p_limit WHERE escola_id=p_school;
 RETURN jsonb_build_object('daily_limit',p_limit);
END $$;
REVOKE ALL ON FUNCTION klasse_connect_private.set_automation_daily_limit(uuid,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_connect_private.set_automation_daily_limit(uuid,integer) TO authenticated;
CREATE FUNCTION public.klasse_sms_set_daily_limit(p_school uuid,p_limit integer)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT klasse_connect_private.set_automation_daily_limit(p_school,p_limit);
$$;
REVOKE ALL ON FUNCTION public.klasse_sms_set_daily_limit(uuid,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_sms_set_daily_limit(uuid,integer) TO authenticated;

CREATE FUNCTION klasse_connect_private.automation_settings(p_school uuid,p_event text DEFAULT NULL,p_enabled boolean DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb; m klasse_connect_private.school_modem%ROWTYPE;
BEGIN
 PERFORM klasse_connect_private.manage(p_school,'list',NULL,NULL);
 IF p_event IS NOT NULL THEN
   SELECT * INTO m FROM klasse_connect_private.school_modem WHERE escola_id=p_school FOR UPDATE;
   IF NOT FOUND OR p_enabled IS NULL OR NOT EXISTS(SELECT 1 FROM klasse_connect_private.sms_event_catalog WHERE key=p_event AND implemented)
     THEN RAISE EXCEPTION 'EVENT_UNAVAILABLE' USING ERRCODE='22023'; END IF;
   INSERT INTO klasse_connect_private.sms_event_preferences(escola_id,event_key,enabled,updated_by)
    VALUES(p_school,p_event,p_enabled,auth.uid())
    ON CONFLICT(escola_id,event_key) DO UPDATE SET enabled=excluded.enabled,updated_at=clock_timestamp(),updated_by=excluded.updated_by;
 END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('key',c.key,'category',c.category,'label',c.label,'implemented',c.implemented,'enabled',coalesce(p.enabled,false)) ORDER BY c.category,c.key),'[]'::jsonb)
 INTO result FROM klasse_connect_private.sms_event_catalog c LEFT JOIN klasse_connect_private.sms_event_preferences p ON p.event_key=c.key AND p.escola_id=p_school;
 SELECT * INTO m FROM klasse_connect_private.school_modem WHERE escola_id=p_school;
 RETURN jsonb_build_object('pilot_enabled',coalesce(m.automation_enabled,false),'events',result,
 'daily_limit',m.automation_daily_limit,'daily_ceiling',m.automation_daily_ceiling,
 'used_today',klasse_connect_private.sms_used_on_day(p_school,(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date));
END $$;
REVOKE ALL ON FUNCTION klasse_connect_private.automation_settings(uuid,text,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_connect_private.automation_settings(uuid,text,boolean) TO authenticated;
CREATE FUNCTION public.klasse_sms_automation_settings(p_school uuid,p_event text DEFAULT NULL,p_enabled boolean DEFAULT NULL)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT klasse_connect_private.automation_settings(p_school,p_event,p_enabled);
$$;
REVOKE ALL ON FUNCTION public.klasse_sms_automation_settings(uuid,text,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_sms_automation_settings(uuid,text,boolean) TO authenticated;

-- Trusted ingestion of evidence, never a public human or device endpoint.
CREATE FUNCTION klasse_connect_private.record_sms_consent(p_school uuid,p_aluno uuid,p_evidence uuid,p_expires timestamptz,p_revoke boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE n timestamptz:=clock_timestamp(); phone_value text;
BEGIN
 PERFORM 1 FROM klasse_connect_private.school_modem WHERE escola_id=p_school FOR UPDATE;
 IF NOT FOUND OR p_aluno IS NULL OR p_revoke IS NULL THEN RETURN false; END IF;
 IF p_revoke THEN
   IF NOT EXISTS(SELECT 1 FROM public.alunos WHERE id=p_aluno AND escola_id=p_school) THEN RETURN false; END IF;
   INSERT INTO klasse_connect_private.sms_contact_opt_out(escola_id,subject_kind,subject_id)
   VALUES(p_school,'student',p_aluno) ON CONFLICT DO NOTHING;
   UPDATE klasse_connect_private.sms_guardian_consent SET revoked_at=n WHERE escola_id=p_school AND aluno_id=p_aluno AND revoked_at IS NULL;
   RETURN true;
 END IF;
 SELECT klasse_connect_private.angola_mobile(telefone_responsavel) INTO phone_value FROM public.alunos WHERE id=p_aluno AND escola_id=p_school;
 IF phone_value IS NULL OR p_evidence IS NULL OR p_expires IS NULL OR p_expires<=n OR p_expires>n+interval '365 days' THEN RETURN false; END IF;
 INSERT INTO klasse_connect_private.sms_consent_evidence_used(escola_id,evidence_id)
 VALUES(p_school,p_evidence) ON CONFLICT DO NOTHING;
 IF NOT FOUND THEN RETURN false; END IF;
 INSERT INTO klasse_connect_private.sms_guardian_consent AS c(escola_id,aluno_id,phone,evidence_id,recorded_at,expires_at)
 VALUES(p_school,p_aluno,phone_value,p_evidence,n,p_expires)
 ON CONFLICT(escola_id,aluno_id) DO UPDATE SET phone=excluded.phone,evidence_id=excluded.evidence_id,recorded_at=excluded.recorded_at,expires_at=excluded.expires_at,revoked_at=NULL
 WHERE c.evidence_id<>excluded.evidence_id;
 IF NOT FOUND THEN RETURN false; END IF;
 DELETE FROM klasse_connect_private.sms_contact_opt_out
 WHERE escola_id=p_school AND subject_kind='student' AND subject_id=p_aluno;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION klasse_connect_private.record_sms_consent(uuid,uuid,uuid,timestamptz,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_connect_private.record_sms_consent(uuid,uuid,uuid,timestamptz,boolean) TO service_role;
CREATE FUNCTION public.klasse_sms_record_consent(p_school uuid,p_aluno uuid,p_evidence uuid,p_expires timestamptz,p_revoke boolean)
RETURNS boolean LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT klasse_connect_private.record_sms_consent(p_school,p_aluno,p_evidence,p_expires,p_revoke);
$$;
REVOKE ALL ON FUNCTION public.klasse_sms_record_consent(uuid,uuid,uuid,timestamptz,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_sms_record_consent(uuid,uuid,uuid,timestamptz,boolean) TO service_role;

-- Explicit adapter registry: unsupported events cannot produce a recipient.
CREATE FUNCTION klasse_connect_private.automation_source(p_school uuid,p_event text,p_source uuid)
RETURNS TABLE(aluno_id uuid,phone text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT a.id,klasse_connect_private.angola_mobile(a.telefone_responsavel)
 FROM public.mensalidades d JOIN public.alunos a ON a.escola_id=d.escola_id AND a.id=d.aluno_id
 WHERE d.id=p_source AND d.escola_id=p_school
 AND ((p_event='tuition.due_3d' AND d.data_vencimento=(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date+3)
 OR (p_event='tuition.overdue' AND d.data_vencimento=(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date-1))
 AND lower(d.status::text) IN ('pendente','pago_parcial') AND coalesce(d.valor_previsto,d.valor,0)>coalesce(d.valor_pago_total,0)
 AND EXISTS(SELECT 1 FROM public.matriculas m WHERE m.escola_id=d.escola_id AND m.aluno_id=a.id AND m.ano_letivo::text=d.ano_letivo
 AND (lower(coalesce(m.status::text,'')) IN ('ativo','ativa','active') OR m.ativo IS TRUE))
 AND EXISTS(SELECT 1 FROM public.school_operating_profiles p WHERE p.school_id=d.escola_id AND p.status='active' AND p.finance_model='tuition'
 AND p.effective_from<=(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date AND (p.effective_until IS NULL OR p.effective_until>=(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date));
$$;
REVOKE ALL ON FUNCTION klasse_connect_private.automation_source(uuid,text,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION klasse_connect_private.automation_still_valid(p_school uuid,p_job uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM klasse_connect_private.sms_outbox o
 JOIN klasse_connect_private.school_modem m ON m.escola_id=o.escola_id AND m.automation_enabled
 JOIN klasse_connect_private.sms_event_catalog e ON e.key=o.automation_event AND e.implemented
 JOIN klasse_connect_private.sms_event_preferences p ON p.escola_id=o.escola_id AND p.event_key=e.key AND p.enabled
 CROSS JOIN LATERAL klasse_connect_private.automation_source(o.escola_id,e.key,o.automation_source) s
 WHERE o.escola_id=p_school AND o.id=p_job AND o.origin_kind='automation' AND o.automation_basis='school_policy' AND s.aluno_id=o.origin_aluno AND s.phone=o.destination
 AND klasse_connect_private.student_sms_policy_allowed(o.escola_id,s.aluno_id,s.phone));
$$;
REVOKE ALL ON FUNCTION klasse_connect_private.automation_still_valid(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_connect_private.automation_still_valid(uuid,uuid) TO service_role;

-- One bounded producer per verified school; never trust payload phone/body.
-- No trigger on generic eventos; callers pass only source identifiers.
CREATE FUNCTION klasse_connect_private.automation_enqueue(p_school uuid,p_event text,p_sources uuid[])
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE m klasse_connect_private.school_modem%ROWTYPE; e klasse_connect_private.sms_event_catalog%ROWTYPE;
 s uuid; r record; j uuid;
 n timestamptz:=statement_timestamp(); d date:=(n AT TIME ZONE 'Africa/Luanda')::date;
 added integer:=0; skipped integer:=0; budget integer;
BEGIN
 IF p_school IS NULL OR p_event IS NULL OR p_sources IS NULL OR cardinality(p_sources) NOT BETWEEN 1 AND 100
 THEN RAISE EXCEPTION 'INVALID_BATCH' USING ERRCODE='22023'; END IF;
 SELECT * INTO m FROM klasse_connect_private.school_modem WHERE escola_id=p_school FOR UPDATE;
 IF NOT FOUND OR NOT m.automation_enabled THEN RETURN jsonb_build_object('queued',0,'skipped',cardinality(p_sources)); END IF;
 SELECT * INTO e FROM klasse_connect_private.sms_event_catalog WHERE key=p_event AND implemented;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM klasse_connect_private.sms_event_preferences WHERE escola_id=p_school AND event_key=p_event AND enabled)
 THEN RETURN jsonb_build_object('queued',0,'skipped',cardinality(p_sources)); END IF;
 budget:=klasse_connect_private.sms_event_budget(p_school,d,p_event);
 FOR s IN SELECT DISTINCT x FROM unnest(p_sources) x WHERE x IS NOT NULL ORDER BY x LOOP
   IF budget=0 THEN skipped:=skipped+1; CONTINUE; END IF;
   SELECT * INTO r FROM klasse_connect_private.automation_source(p_school,p_event,s);
   IF NOT FOUND OR r.phone IS NULL THEN skipped:=skipped+1; CONTINUE; END IF;
   IF NOT klasse_connect_private.student_sms_policy_allowed(p_school,r.aluno_id,r.phone) OR EXISTS(SELECT 1 FROM klasse_connect_private.sms_outbox o WHERE o.escola_id=p_school AND (
      (o.origin_kind='automation' AND o.automation_event=p_event AND (o.automation_source=s OR (o.destination=r.phone AND o.origin_day=d)))
      OR (p_event='tuition.overdue' AND o.origin_kind='finance_charge' AND o.origin_aluno=r.aluno_id AND o.origin_day=d)))
   THEN skipped:=skipped+1; CONTINUE; END IF;
   j:=public.klasse_sms_enqueue(p_school,gen_random_uuid(),r.phone,e.body,least(n+interval '6 hours',((d+1)::timestamp AT TIME ZONE 'Africa/Luanda')));
   UPDATE klasse_connect_private.sms_outbox SET origin_kind='automation',origin_aluno=r.aluno_id,origin_day=d,
      automation_event=p_event,automation_source=s,automation_basis='school_policy'
   WHERE escola_id=p_school AND id=j;
   added:=added+1;budget:=budget-1;
 END LOOP;
 RETURN jsonb_build_object('queued',added,'skipped',skipped);
END $$;
REVOKE ALL ON FUNCTION klasse_connect_private.automation_enqueue(uuid,text,uuid[]) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_connect_private.automation_enqueue(uuid,text,uuid[]) TO service_role;
CREATE FUNCTION public.klasse_sms_automation_enqueue(p_school uuid,p_event text,p_sources uuid[])
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT klasse_connect_private.automation_enqueue(p_school,p_event,p_sources);
$$;
REVOKE ALL ON FUNCTION public.klasse_sms_automation_enqueue(uuid,text,uuid[]) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_sms_automation_enqueue(uuid,text,uuid[]) TO service_role;

-- SOURCE: operational_automations.sql SHA256 72647d31e049a2507029d8472d8cf13c415cdd5e7767de37dfb080e8006e5ff4
-- Candidate after automations.sql. Capture committed canonical transitions only.
CREATE TABLE klasse_connect_private.sms_source_signals (
 escola_id uuid NOT NULL REFERENCES public.escolas(id) ON DELETE CASCADE,
 event_key text NOT NULL REFERENCES klasse_connect_private.sms_event_catalog(key),
 source_id uuid NOT NULL,
 captured_at timestamptz NOT NULL,
 processed_at timestamptz,
 attempts smallint NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 5),
 next_attempt_at timestamptz,
 outcome text CHECK(outcome IN ('queued','suppressed','expired','failed')),
 last_sqlstate text CHECK(last_sqlstate ~ '^[0-9A-Z]{5}$'),
 PRIMARY KEY(escola_id,event_key,source_id)
);
ALTER TABLE klasse_connect_private.sms_source_signals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE klasse_connect_private.sms_source_signals FROM PUBLIC,anon,authenticated,service_role;
CREATE INDEX sms_source_pending_idx ON klasse_connect_private.sms_source_signals(escola_id,captured_at,event_key,source_id) WHERE processed_at IS NULL;

-- Durable fallback only for an event actually observed and authorized at capture.
-- The original timestamp and versioned source identifier are never regenerated.
CREATE TABLE klasse_connect_private.sms_capture_recovery (
 escola_id uuid NOT NULL REFERENCES public.escolas(id) ON DELETE CASCADE,
 event_key text NOT NULL REFERENCES klasse_connect_private.sms_event_catalog(key),
 source_id uuid NOT NULL,
 entity_id uuid,
 source_version text,
 CHECK((entity_id IS NULL)=(source_version IS NULL)),
 session_id uuid,
 turma_id uuid,
 matricula_id uuid,
 offering_id uuid,
 professor_id uuid,
 CHECK(entity_id IS NULL OR event_key IN ('admission.decision','admission.documents','scholarship.changed','teacher.assignment','exam.scheduled','results.published','review.decision','schedule.changed','calendar.changed','announcement.published')),
 CHECK(session_id IS NULL OR entity_id IS NOT NULL AND event_key IN ('exam.scheduled','results.published','review.decision','schedule.changed','calendar.changed','announcement.published')),
 CHECK(professor_id IS NULL OR entity_id IS NOT NULL AND event_key='teacher.assignment'),
 CHECK((event_key='teacher.assignment' AND entity_id IS NOT NULL)=(professor_id IS NOT NULL)),
 captured_at timestamptz NOT NULL,
 attempts smallint NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 5),
 next_attempt_at timestamptz NOT NULL,
 last_sqlstate text NOT NULL CHECK(last_sqlstate ~ '^[0-9A-Z]{5}$'),
 PRIMARY KEY(escola_id,event_key,source_id)
);
ALTER TABLE klasse_connect_private.sms_capture_recovery ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE klasse_connect_private.sms_capture_recovery FROM PUBLIC,anon,authenticated,service_role;
CREATE INDEX sms_capture_recovery_ready_idx ON klasse_connect_private.sms_capture_recovery(escola_id,next_attempt_at,captured_at) WHERE attempts<5;
CREATE UNIQUE INDEX sms_capture_recovery_entity_idx ON klasse_connect_private.sms_capture_recovery(escola_id,event_key,entity_id) WHERE entity_id IS NOT NULL;
-- Only callable by the canonical source triggers (owner); no payload, phone or body.
CREATE FUNCTION klasse_connect_private.capture_sms_signal(p_school uuid,p_event text,p_source uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE n timestamptz:=clock_timestamp(); err text;
BEGIN
 IF p_source IS NULL OR NOT EXISTS(
 SELECT 1 FROM klasse_connect_private.school_modem m JOIN klasse_connect_private.sms_event_preferences p
 ON p.escola_id=m.escola_id AND p.event_key=p_event AND p.enabled
 JOIN klasse_connect_private.sms_event_catalog c ON c.key=p.event_key AND c.implemented
 WHERE m.escola_id=p_school AND m.automation_enabled) THEN RETURN; END IF;
 BEGIN
 INSERT INTO klasse_connect_private.sms_source_signals AS s(escola_id,event_key,source_id,captured_at)
 VALUES(p_school,p_event,p_source,n)
 ON CONFLICT(escola_id,event_key,source_id) DO UPDATE SET captured_at=excluded.captured_at,processed_at=NULL,attempts=0,next_attempt_at=NULL,outcome=NULL,last_sqlstate=NULL
 WHERE p_event='attendance.limit' AND s.processed_at IS NOT NULL
 AND NOT EXISTS(SELECT 1 FROM klasse_connect_private.sms_outbox o WHERE o.escola_id=p_school AND o.origin_kind='automation'
 AND o.automation_event=p_event AND o.automation_source=p_source);
 EXCEPTION WHEN OTHERS THEN
  GET STACKED DIAGNOSTICS err=RETURNED_SQLSTATE;
  INSERT INTO klasse_connect_private.sms_capture_recovery(escola_id,event_key,source_id,captured_at,next_attempt_at,last_sqlstate)
   VALUES(p_school,p_event,p_source,n,n,err)
   ON CONFLICT(escola_id,event_key,source_id) DO NOTHING;
  PERFORM klasse_connect_private.record_sms_prequeue_fault(p_school,CASE
    WHEN p_event IN ('attendance.absence','attendance.limit') THEN 'attendance.capture'
    WHEN p_event IN ('admission.decision','admission.documents') THEN 'admission.capture'
    WHEN p_event IN ('document.available','service.completed') THEN 'secretary.document'
    ELSE p_event END,'capture',err);
 END;
END $$;
REVOKE ALL ON FUNCTION klasse_connect_private.capture_sms_signal(uuid,text,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Bounded recovery before normal drain. Never recreates an already captured signal.
-- Expired, disabled or no-longer-implemented sources cannot be revived.
CREATE FUNCTION klasse_connect_private.recover_sms_captures(p_school uuid)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r record; n timestamptz:=clock_timestamp(); total integer:=0; err text;
BEGIN
 PERFORM 1 FROM klasse_connect_private.school_modem WHERE escola_id=p_school FOR UPDATE;
 IF NOT FOUND THEN RETURN 0; END IF;
 FOR r IN SELECT * FROM klasse_connect_private.sms_capture_recovery
  WHERE escola_id=p_school AND attempts<5 AND next_attempt_at<=n
  ORDER BY next_attempt_at,captured_at,event_key,source_id LIMIT 10 FOR UPDATE SKIP LOCKED LOOP
  IF r.captured_at<=n-interval '6 hours' OR (r.captured_at AT TIME ZONE 'Africa/Luanda')::date<>(n AT TIME ZONE 'Africa/Luanda')::date
   OR NOT EXISTS(SELECT 1 FROM klasse_connect_private.school_modem m JOIN klasse_connect_private.sms_event_preferences p
      ON p.escola_id=m.escola_id AND p.event_key=r.event_key AND p.enabled
      JOIN klasse_connect_private.sms_event_catalog e ON e.key=p.event_key AND e.implemented
      WHERE m.escola_id=p_school AND m.automation_enabled)
  THEN
   DELETE FROM klasse_connect_private.sms_capture_recovery WHERE escola_id=p_school AND event_key=r.event_key AND source_id=r.source_id;
   CONTINUE;
  END IF;
  BEGIN
   -- Audience recovery must not expand a newer publication or a different scope.
   IF r.session_id IS NOT NULL THEN
    IF EXISTS(SELECT 1 FROM klasse_connect_private.sms_audience_source(p_school,r.event_key,r.entity_id) s
     WHERE s.source_version=r.source_version AND s.session_id=r.session_id
      AND s.turma_id IS NOT DISTINCT FROM r.turma_id AND s.matricula_id IS NOT DISTINCT FROM r.matricula_id
      AND s.offering_id IS NOT DISTINCT FROM r.offering_id) THEN
     INSERT INTO klasse_connect_private.sms_audience_batches(id,escola_id,event_key,entity_id,source_version,session_id,turma_id,matricula_id,offering_id,captured_at,expires_at)
      VALUES(r.source_id,p_school,r.event_key,r.entity_id,r.source_version,r.session_id,r.turma_id,r.matricula_id,r.offering_id,r.captured_at,
       least(r.captured_at+interval '6 hours',(((r.captured_at AT TIME ZONE 'Africa/Luanda')::date+1)::timestamp AT TIME ZONE 'Africa/Luanda')))
      ON CONFLICT DO NOTHING;
    END IF;
    DELETE FROM klasse_connect_private.sms_capture_recovery WHERE escola_id=p_school AND event_key=r.event_key AND source_id=r.source_id;
    total:=total+1;
    CONTINUE;
   END IF;
   -- Teacher identity and original assignment scope must still match.
   IF r.professor_id IS NOT NULL THEN
    IF EXISTS(SELECT 1 FROM public.turma_disciplinas td WHERE td.escola_id=p_school AND td.id=r.entity_id AND td.professor_id=r.professor_id
      AND md5(jsonb_build_array(td.professor_id,td.turma_id,td.curso_matriz_id)::text)=r.source_version) THEN
     INSERT INTO klasse_connect_private.sms_teacher_assignments(id,escola_id,turma_disciplina_id,professor_id,captured_at)
      VALUES(r.source_id,p_school,r.entity_id,r.professor_id,r.captured_at) ON CONFLICT DO NOTHING;
    END IF;
    IF NOT EXISTS(SELECT 1 FROM klasse_connect_private.sms_teacher_assignments t
      WHERE t.id=r.source_id AND t.escola_id=p_school AND t.turma_disciplina_id=r.entity_id AND t.professor_id=r.professor_id AND t.invalidated_at IS NULL) THEN
     DELETE FROM klasse_connect_private.sms_capture_recovery WHERE escola_id=p_school AND event_key=r.event_key AND source_id=r.source_id;
     CONTINUE;
    END IF;
   ELSIF r.entity_id IS NOT NULL THEN
    INSERT INTO klasse_connect_private.sms_versioned_occurrences(id,escola_id,event_key,entity_id,source_version)
     VALUES(r.source_id,p_school,r.event_key,r.entity_id,r.source_version) ON CONFLICT DO NOTHING;
    IF NOT EXISTS(SELECT 1 FROM klasse_connect_private.sms_versioned_occurrences v
      WHERE v.id=r.source_id AND v.escola_id=p_school AND v.event_key=r.event_key
       AND v.entity_id=r.entity_id AND v.source_version=r.source_version AND v.invalidated_at IS NULL) THEN
     DELETE FROM klasse_connect_private.sms_capture_recovery WHERE escola_id=p_school AND event_key=r.event_key AND source_id=r.source_id;
     CONTINUE;
    END IF;
   END IF;
   INSERT INTO klasse_connect_private.sms_source_signals AS s(escola_id,event_key,source_id,captured_at)
    VALUES(p_school,r.event_key,r.source_id,r.captured_at)
    ON CONFLICT(escola_id,event_key,source_id) DO UPDATE SET captured_at=excluded.captured_at,processed_at=NULL,attempts=0,next_attempt_at=NULL,outcome=NULL,last_sqlstate=NULL
    WHERE r.event_key='attendance.limit' AND s.processed_at IS NOT NULL AND s.captured_at<excluded.captured_at
    AND NOT EXISTS(SELECT 1 FROM klasse_connect_private.sms_outbox j WHERE j.escola_id=p_school AND j.origin_kind='automation'
     AND j.automation_event=r.event_key AND j.automation_source=r.source_id);
   DELETE FROM klasse_connect_private.sms_capture_recovery WHERE escola_id=p_school AND event_key=r.event_key AND source_id=r.source_id;
   total:=total+1;
  EXCEPTION WHEN OTHERS THEN
   GET STACKED DIAGNOSTICS err=RETURNED_SQLSTATE;
   UPDATE klasse_connect_private.sms_capture_recovery SET attempts=r.attempts+1,last_sqlstate=err,
    next_attempt_at=n+make_interval(secs=>30*(1<<r.attempts))
    WHERE escola_id=p_school AND event_key=r.event_key AND source_id=r.source_id;
  END;
 END LOOP;
 RETURN total;
END $$;
REVOKE ALL ON FUNCTION klasse_connect_private.recover_sms_captures(uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION klasse_connect_private.capture_payment_sms()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NEW.status IN ('settled','concluido') AND NEW.aluno_id IS NOT NULL AND NEW.valor_pago>0 THEN
   IF TG_OP='INSERT' THEN
     PERFORM klasse_connect_private.capture_sms_signal(NEW.escola_id,'payment.confirmed',NEW.id);
   ELSIF OLD.status IS DISTINCT FROM NEW.status AND OLD.status NOT IN ('settled','concluido') THEN
     PERFORM klasse_connect_private.capture_sms_signal(NEW.escola_id,'payment.confirmed',NEW.id);
   END IF;
 END IF;
 RETURN NEW;
EXCEPTION WHEN OTHERS THEN
 PERFORM klasse_connect_private.record_sms_prequeue_fault(NEW.escola_id,'payment.confirmed','capture',SQLSTATE);
 RAISE WARNING 'klasse_sms_capture_payment_failed: %',SQLSTATE;
 RETURN NEW;
END $$;
CREATE FUNCTION klasse_connect_private.capture_receipt_sms()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NEW.tipo::text='recibo' AND NEW.revoked_at IS NULL THEN
   PERFORM klasse_connect_private.capture_sms_signal(NEW.escola_id,'receipt.available',NEW.id);
 END IF;
 RETURN NEW;
EXCEPTION WHEN OTHERS THEN
 PERFORM klasse_connect_private.record_sms_prequeue_fault(NEW.escola_id,'receipt.available','capture',SQLSTATE);
 RAISE WARNING 'klasse_sms_capture_receipt_failed: %',SQLSTATE;
 RETURN NEW;
END $$;
CREATE FUNCTION klasse_connect_private.capture_attendance_sms()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NEW.status::text<>'falta' OR NEW.data<>(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' THEN
   IF OLD.status IS NOT DISTINCT FROM NEW.status THEN RETURN NEW; END IF;
 END IF;
 PERFORM klasse_connect_private.capture_sms_signal(NEW.escola_id,'attendance.absence',NEW.id);
 PERFORM klasse_connect_private.capture_sms_signal(NEW.escola_id,'attendance.limit',NEW.matricula_id);
 RETURN NEW;
EXCEPTION WHEN OTHERS THEN
 PERFORM klasse_connect_private.record_sms_prequeue_fault(NEW.escola_id,'attendance.capture','capture',SQLSTATE);
 RAISE WARNING 'klasse_sms_capture_attendance_failed: %',SQLSTATE;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION klasse_connect_private.capture_payment_sms(),klasse_connect_private.capture_receipt_sms(),klasse_connect_private.capture_attendance_sms() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER klasse_sms_payment_capture AFTER INSERT OR UPDATE OF status ON public.pagamentos FOR EACH ROW EXECUTE FUNCTION klasse_connect_private.capture_payment_sms();
CREATE TRIGGER klasse_sms_receipt_capture AFTER INSERT ON public.documentos_emitidos FOR EACH ROW EXECUTE FUNCTION klasse_connect_private.capture_receipt_sms();
CREATE TRIGGER klasse_sms_attendance_capture AFTER INSERT OR UPDATE OF status ON public.frequencias FOR EACH ROW EXECUTE FUNCTION klasse_connect_private.capture_attendance_sms();


-- Official enrollment activation only, never a pending reservation.
CREATE FUNCTION klasse_connect_private.capture_enrollment_sms()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NEW.status::text IS DISTINCT FROM 'ativo' OR NEW.ativo IS DISTINCT FROM true OR NEW.aluno_id IS NULL THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' THEN
   IF OLD.status::text='ativo' AND OLD.ativo IS TRUE THEN RETURN NEW; END IF;
 END IF;
 PERFORM klasse_connect_private.capture_sms_signal(NEW.escola_id,'enrollment.confirmed',NEW.id);
 RETURN NEW;
EXCEPTION WHEN OTHERS THEN
 PERFORM klasse_connect_private.record_sms_prequeue_fault(NEW.escola_id,'enrollment.confirmed','capture',SQLSTATE);
 RAISE WARNING 'klasse_sms_capture_enrollment_failed: %',SQLSTATE;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION klasse_connect_private.capture_enrollment_sms() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER klasse_sms_enrollment_capture AFTER INSERT OR UPDATE OF status,ativo ON public.matriculas FOR EACH ROW EXECUTE FUNCTION klasse_connect_private.capture_enrollment_sms();

-- Receipt eligibility: exact settled service payment, or a simple fully paid
-- mensalidade with a current settled payment and no reversal after issue.
-- Consolidated receipts require per-line validation and are deliberately excluded.
CREATE FUNCTION klasse_connect_private.receipt_sms_valid(p_school uuid,p_doc uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM public.documentos_emitidos r
 WHERE r.escola_id=p_school AND r.id=p_doc AND r.tipo::text='recibo' AND r.revoked_at IS NULL
 AND CASE WHEN jsonb_typeof(r.dados_snapshot->'itens_pagamento')='array' THEN jsonb_array_length(r.dados_snapshot->'itens_pagamento')<=1
          ELSE NOT (r.dados_snapshot ? 'itens_pagamento') END
 AND (
 (r.mensalidade_id IS NULL AND EXISTS(SELECT 1 FROM public.pagamentos p
  WHERE p.escola_id=r.escola_id AND p.aluno_id=r.aluno_id AND p.id::text=r.dados_snapshot->>'pagamento_id'
  AND p.mensalidade_id IS NULL AND p.status IN ('settled','concluido') AND p.valor_pago>0))
 OR
 (r.mensalidade_id IS NOT NULL AND EXISTS(SELECT 1 FROM public.mensalidades d
  WHERE d.escola_id=r.escola_id AND d.id=r.mensalidade_id AND d.aluno_id=r.aluno_id
  AND d.status::text IN ('pago','paga') AND coalesce(d.valor_previsto,d.valor,0)>0
  AND coalesce(d.valor_pago_total,0)>=coalesce(d.valor_previsto,d.valor,0))
  AND EXISTS(SELECT 1 FROM public.pagamentos p WHERE p.escola_id=r.escola_id AND p.aluno_id=r.aluno_id
    AND p.mensalidade_id=r.mensalidade_id AND p.status IN ('settled','concluido') AND p.valor_pago>0
    AND coalesce(p.settled_at,p.created_at)<=r.created_at
    AND (r.dados_snapshot->>'pagamento_id' IS NULL OR p.id::text=r.dados_snapshot->>'pagamento_id'))
  AND NOT EXISTS(SELECT 1 FROM public.pagamentos p WHERE p.escola_id=r.escola_id AND p.aluno_id=r.aluno_id
    AND p.mensalidade_id=r.mensalidade_id AND p.status IN ('voided','estornado') AND coalesce(p.updated_at,p.created_at)>=r.created_at))
 ));
$$;
REVOKE ALL ON FUNCTION klasse_connect_private.receipt_sms_valid(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Same preventive threshold as professor portal, not a legal failure rule.
-- Use current matrícula and exclude approved justifications.
CREATE FUNCTION klasse_connect_private.unexcused_absences(p_school uuid,p_matricula uuid)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT count(*)::integer FROM (
 SELECT 1 FROM public.frequencias f WHERE f.escola_id=p_school AND f.matricula_id=p_matricula
 AND f.status::text='falta' AND f.data<=(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date
 AND NOT EXISTS(SELECT 1 FROM public.aluno_falta_justificacoes j WHERE j.escola_id=f.escola_id
 AND j.matricula_id=f.matricula_id AND j.frequencia_id=f.id AND j.data_falta=f.data AND j.status='approved')
 LIMIT 3) q;
$$;
REVOKE ALL ON FUNCTION klasse_connect_private.unexcused_absences(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION klasse_connect_private.operational_sms_source(p_school uuid,p_event text,p_source uuid)
RETURNS TABLE(aluno_id uuid,phone text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT a.id,klasse_connect_private.angola_mobile(a.telefone_responsavel)
 FROM klasse_connect_private.sms_source_signals s
 JOIN LATERAL (
   SELECT p.aluno_id FROM public.pagamentos p WHERE p_event='payment.confirmed' AND p.escola_id=p_school AND p.id=p_source
    AND p.status IN ('settled','concluido') AND p.valor_pago>0
   UNION ALL
   SELECT r.aluno_id FROM public.documentos_emitidos r WHERE p_event='receipt.available' AND r.escola_id=p_school AND r.id=p_source
    AND klasse_connect_private.receipt_sms_valid(p_school,r.id)
   UNION ALL
   SELECT m.aluno_id FROM public.frequencias f JOIN public.matriculas m ON m.escola_id=f.escola_id AND m.id=f.matricula_id
   WHERE p_event='attendance.absence' AND f.escola_id=p_school AND f.id=p_source
    AND f.data=(s.captured_at AT TIME ZONE 'Africa/Luanda')::date AND f.status::text='falta'
    AND m.status::text IN ('ativo','ativa','active')
    AND NOT EXISTS(SELECT 1 FROM public.aluno_falta_justificacoes j WHERE j.escola_id=f.escola_id
      AND j.matricula_id=f.matricula_id AND j.frequencia_id=f.id AND j.data_falta=f.data AND j.status='approved')
   UNION ALL
   SELECT m.aluno_id FROM public.matriculas m WHERE p_event='attendance.limit' AND m.escola_id=p_school AND m.id=p_source
    AND m.status::text IN ('ativo','ativa','active')
    AND klasse_connect_private.unexcused_absences(p_school,m.id)>=3
    AND EXISTS(SELECT 1 FROM public.frequencias f WHERE f.escola_id=m.escola_id AND f.matricula_id=m.id
      AND f.data=(s.captured_at AT TIME ZONE 'Africa/Luanda')::date AND f.status::text='falta'
      AND NOT EXISTS(SELECT 1 FROM public.aluno_falta_justificacoes j WHERE j.escola_id=f.escola_id
        AND j.matricula_id=f.matricula_id AND j.frequencia_id=f.id AND j.data_falta=f.data AND j.status='approved'))
   UNION ALL
   SELECT m.aluno_id FROM public.matriculas m WHERE p_event='enrollment.confirmed'
    AND m.escola_id=p_school AND m.id=p_source AND m.status::text='ativo' AND m.ativo IS TRUE
 ) src ON true
 JOIN public.alunos a ON a.escola_id=s.escola_id AND a.id=src.aluno_id
 WHERE s.escola_id=p_school AND s.event_key=p_event AND s.source_id=p_source
 AND s.captured_at>statement_timestamp()-interval '6 hours'
 AND (s.captured_at AT TIME ZONE 'Africa/Luanda')::date=(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date;
$$;
REVOKE ALL ON FUNCTION klasse_connect_private.operational_sms_source(uuid,text,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION klasse_connect_private.automation_source(p_school uuid,p_event text,p_source uuid)
RETURNS TABLE(aluno_id uuid,phone text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT a.id,klasse_connect_private.angola_mobile(a.telefone_responsavel)
 FROM public.mensalidades d JOIN public.alunos a ON a.escola_id=d.escola_id AND a.id=d.aluno_id
 WHERE d.id=p_source AND d.escola_id=p_school
 AND ((p_event='tuition.due_3d' AND d.data_vencimento=(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date+3)
 OR (p_event='tuition.overdue' AND d.data_vencimento=(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date-1))
 AND lower(d.status::text) IN ('pendente','pago_parcial') AND coalesce(d.valor_previsto,d.valor,0)>coalesce(d.valor_pago_total,0)
 AND EXISTS(SELECT 1 FROM public.matriculas m WHERE m.escola_id=d.escola_id AND m.aluno_id=a.id AND m.ano_letivo::text=d.ano_letivo
 AND (lower(coalesce(m.status::text,'')) IN ('ativo','ativa','active') OR m.ativo IS TRUE))
 AND EXISTS(SELECT 1 FROM public.school_operating_profiles p WHERE p.school_id=d.escola_id AND p.status='active' AND p.finance_model='tuition'
 AND p.effective_from<=(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date AND (p.effective_until IS NULL OR p.effective_until>=(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date))
 UNION ALL
 SELECT o.aluno_id,o.phone FROM klasse_connect_private.operational_sms_source(p_school,p_event,p_source) o
 WHERE p_event IN ('payment.confirmed','receipt.available','attendance.absence','attendance.limit','enrollment.confirmed');
$$;

-- Only the existing authenticated gateway claim calls this, after acquiring
-- school_modem lock. Bounded work; no extra scheduler or polling request.
CREATE FUNCTION klasse_connect_private.drain_sms_signals(p_school uuid)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s record; r jsonb; total integer:=0; n timestamptz:=clock_timestamp(); d date:=(n AT TIME ZONE 'Africa/Luanda')::date; err text;
BEGIN
 -- Same lock order as worker claim, including trusted direct invocation.
 PERFORM 1 FROM klasse_connect_private.school_modem WHERE escola_id=p_school FOR UPDATE;
 IF NOT FOUND THEN RETURN 0; END IF;
 PERFORM klasse_connect_private.recover_sms_captures(p_school);
 FOR s IN SELECT event_key,source_id,captured_at,attempts FROM klasse_connect_private.sms_source_signals
 WHERE escola_id=p_school AND processed_at IS NULL AND (next_attempt_at IS NULL OR next_attempt_at<=n)
 ORDER BY klasse_connect_private.sms_signal_priority(event_key),captured_at,event_key,source_id
 LIMIT 20 FOR UPDATE SKIP LOCKED LOOP
   IF s.captured_at<=n-interval '6 hours' OR (s.captured_at AT TIME ZONE 'Africa/Luanda')::date<>d THEN
     UPDATE klasse_connect_private.sms_source_signals SET processed_at=n,outcome='expired'
     WHERE escola_id=p_school AND event_key=s.event_key AND source_id=s.source_id;
     CONTINUE;
   END IF;
   IF klasse_connect_private.sms_event_budget(p_school,d,s.event_key)=0 AND EXISTS(
     SELECT 1 FROM klasse_connect_private.school_modem m WHERE m.escola_id=p_school AND m.automation_enabled) THEN
     UPDATE klasse_connect_private.sms_source_signals SET next_attempt_at=n+interval '5 minutes'
     WHERE escola_id=p_school AND event_key=s.event_key AND source_id=s.source_id;
     CONTINUE;
   END IF;
   BEGIN
     -- The preventive threshold already covers the ordinary absence of the
     -- same enrolment on the same school day. Other students, schools and
     -- distinct business events retain their independent dedup contracts.
     IF s.event_key='attendance.absence' AND EXISTS(
       SELECT 1 FROM public.frequencias f
       JOIN klasse_connect_private.sms_outbox o ON o.escola_id=f.escola_id
        AND o.automation_source=f.matricula_id AND o.automation_event='attendance.limit'
        AND o.origin_kind='automation' AND o.origin_day=d
        AND o.state IN ('queued','leased','sending','accepted','uncertain')
       WHERE f.escola_id=p_school AND f.id=s.source_id AND f.data=d
     ) THEN
       UPDATE klasse_connect_private.sms_source_signals SET processed_at=clock_timestamp(),
        outcome='suppressed',last_sqlstate=NULL,next_attempt_at=NULL
       WHERE escola_id=p_school AND event_key=s.event_key AND source_id=s.source_id;
       CONTINUE;
     END IF;
     r:=klasse_connect_private.automation_enqueue(p_school,s.event_key,ARRAY[s.source_id]);
     UPDATE klasse_connect_private.sms_source_signals SET processed_at=clock_timestamp(),
     outcome=CASE WHEN r->>'queued'='1' THEN 'queued' ELSE 'suppressed' END,last_sqlstate=NULL,next_attempt_at=NULL
     WHERE escola_id=p_school AND event_key=s.event_key AND source_id=s.source_id;
     total:=total+coalesce((r->>'queued')::integer,0);
   EXCEPTION WHEN OTHERS THEN
     GET STACKED DIAGNOSTICS err=RETURNED_SQLSTATE;
     UPDATE klasse_connect_private.sms_source_signals SET attempts=s.attempts+1,last_sqlstate=err,
     next_attempt_at=CASE WHEN s.attempts<4 THEN n+make_interval(secs=>30*(1<<s.attempts)) END,
     processed_at=CASE WHEN s.attempts>=4 THEN n END,
     outcome=CASE WHEN s.attempts>=4 THEN 'failed' END
     WHERE escola_id=p_school AND event_key=s.event_key AND source_id=s.source_id;
   END;
 END LOOP;
 RETURN total;
END $$;
REVOKE ALL ON FUNCTION klasse_connect_private.drain_sms_signals(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_connect_private.drain_sms_signals(uuid) TO service_role;
UPDATE klasse_connect_private.sms_event_catalog SET implemented=true WHERE key IN ('payment.confirmed','receipt.available','attendance.absence','attendance.limit','enrollment.confirmed');
UPDATE klasse_connect_private.sms_event_catalog SET label='Aviso preventivo de 3 faltas' WHERE key='attendance.limit';

-- SOURCE: candidate_consent.sql SHA256 e23c591889d65d47d4d1c08248db0bd1672ab2b6c7bf77382208d734d0a311b7
-- Candidate after operational_automations.sql. Consent foundation only; no enqueue.
CREATE TABLE klasse_connect_private.sms_candidate_consent (
 escola_id uuid NOT NULL REFERENCES public.escolas(id) ON DELETE CASCADE,
 candidatura_id uuid NOT NULL REFERENCES public.candidaturas(id) ON DELETE CASCADE,
 phone text NOT NULL CHECK(phone ~ '^\+2449[0-9]{8}$'),
 evidence_id uuid NOT NULL,
 recorded_at timestamptz NOT NULL,
 expires_at timestamptz NOT NULL,
 revoked_at timestamptz,
 PRIMARY KEY(escola_id,candidatura_id),
 CHECK(expires_at>recorded_at)
);
ALTER TABLE klasse_connect_private.sms_candidate_consent ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE klasse_connect_private.sms_candidate_consent FROM PUBLIC,anon,authenticated,service_role;
CREATE INDEX sms_candidate_consent_candidatura_idx ON klasse_connect_private.sms_candidate_consent(candidatura_id);

-- Explicit guardian aliases only. Ambiguous, malformed or missing contacts fail closed.
-- Never fall back to the candidate's own telefone, or to a linked aluno.
CREATE FUNCTION klasse_connect_private.candidate_guardian_phone(p_data jsonb)
RETURNS text LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT CASE
 WHEN a IS NOT NULL AND pa IS NULL OR b IS NOT NULL AND pb IS NULL THEN NULL
 WHEN pa IS NOT NULL AND pb IS NOT NULL AND pa<>pb THEN NULL
 ELSE coalesce(pa,pb) END
 FROM (SELECT a,b,klasse_connect_private.angola_mobile(a) pa,klasse_connect_private.angola_mobile(b) pb
 FROM (SELECT nullif(btrim(p_data->>'responsavel_contato'),'') a,
              nullif(btrim(p_data->>'encarregado_telefone'),'') b) v) q;
$$;
CREATE FUNCTION klasse_connect_private.candidate_sms_status(p_status text,p_aluno uuid)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT p_aluno IS NULL AND coalesce(p_status IN ('submetida','pendente','documentos_reenviados','lista_espera','em_analise','aprovada','aguardando_pagamento','aguardando_compensacao','rejeitada'),false);
$$;
REVOKE ALL ON FUNCTION klasse_connect_private.candidate_guardian_phone(jsonb),klasse_connect_private.candidate_sms_status(text,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Trusted backend only. The verified number is an assertion from the evidence,
-- never the authoritative destination. Serialize with changes to the candidature.
CREATE FUNCTION klasse_connect_private.record_candidate_sms_consent(
 p_school uuid,p_candidate uuid,p_evidence uuid,p_verified_phone text,p_expires timestamptz,p_revoke boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r record; n timestamptz; phone_value text;
BEGIN
 IF p_school IS NULL OR p_candidate IS NULL OR p_revoke IS NULL THEN RETURN false; END IF;
 -- Serialize opt-out with the school worker's existing START lock.
 PERFORM 1 FROM klasse_connect_private.school_modem WHERE escola_id=p_school FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 SELECT c.status,c.aluno_id,c.dados_candidato INTO r FROM public.candidaturas c
 WHERE c.escola_id=p_school AND c.id=p_candidate FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 n:=clock_timestamp();
 IF p_revoke THEN
   INSERT INTO klasse_connect_private.sms_contact_opt_out(escola_id,subject_kind,subject_id)
   VALUES(p_school,'candidate',p_candidate) ON CONFLICT DO NOTHING;
   UPDATE klasse_connect_private.sms_candidate_consent SET revoked_at=n
   WHERE escola_id=p_school AND candidatura_id=p_candidate AND revoked_at IS NULL;
   RETURN true;
 END IF;
 IF NOT EXISTS(SELECT 1 FROM klasse_connect_private.school_modem WHERE escola_id=p_school)
 OR NOT klasse_connect_private.candidate_sms_status(r.status::text,r.aluno_id) THEN RETURN false; END IF;
 phone_value:=klasse_connect_private.candidate_guardian_phone(r.dados_candidato);
 IF phone_value IS NULL OR phone_value IS DISTINCT FROM klasse_connect_private.angola_mobile(p_verified_phone)
 OR p_evidence IS NULL OR p_expires IS NULL OR p_expires<=n OR p_expires>n+interval '365 days' THEN RETURN false; END IF;
 -- Shared evidence tombstones: an evidence ID cannot be replayed in either subject domain.
 INSERT INTO klasse_connect_private.sms_consent_evidence_used(escola_id,evidence_id)
 VALUES(p_school,p_evidence) ON CONFLICT DO NOTHING;
 IF NOT FOUND THEN RETURN false; END IF;
 INSERT INTO klasse_connect_private.sms_candidate_consent(escola_id,candidatura_id,phone,evidence_id,recorded_at,expires_at)
 VALUES(p_school,p_candidate,phone_value,p_evidence,n,p_expires)
 ON CONFLICT(escola_id,candidatura_id) DO UPDATE SET phone=excluded.phone,evidence_id=excluded.evidence_id,
 recorded_at=excluded.recorded_at,expires_at=excluded.expires_at,revoked_at=NULL;
 DELETE FROM klasse_connect_private.sms_contact_opt_out
 WHERE escola_id=p_school AND subject_kind='candidate' AND subject_id=p_candidate;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION klasse_connect_private.record_candidate_sms_consent(uuid,uuid,uuid,text,timestamptz,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_connect_private.record_candidate_sms_consent(uuid,uuid,uuid,text,timestamptz,boolean) TO service_role;
CREATE FUNCTION public.klasse_sms_record_candidate_consent(
 p_school uuid,p_candidate uuid,p_evidence uuid,p_verified_phone text,p_expires timestamptz,p_revoke boolean)
RETURNS boolean LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT klasse_connect_private.record_candidate_sms_consent(p_school,p_candidate,p_evidence,p_verified_phone,p_expires,p_revoke);
$$;
REVOKE ALL ON FUNCTION public.klasse_sms_record_candidate_consent(uuid,uuid,uuid,text,timestamptz,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_sms_record_candidate_consent(uuid,uuid,uuid,text,timestamptz,boolean) TO service_role;

-- An old opt-in must not revive if a contact or identity is edited then restored.
-- Do not swallow revocation errors: consent and source mutation must commit together.
CREATE FUNCTION klasse_connect_private.invalidate_candidate_sms_consent()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF OLD.escola_id IS DISTINCT FROM NEW.escola_id
 OR OLD.aluno_id IS DISTINCT FROM NEW.aluno_id
 OR OLD.nome_candidato IS DISTINCT FROM NEW.nome_candidato
 OR OLD.dados_candidato->>'bi_numero' IS DISTINCT FROM NEW.dados_candidato->>'bi_numero'
 OR OLD.dados_candidato->>'responsavel_nome' IS DISTINCT FROM NEW.dados_candidato->>'responsavel_nome'
 OR OLD.dados_candidato->>'encarregado_nome' IS DISTINCT FROM NEW.dados_candidato->>'encarregado_nome'
 OR OLD.dados_candidato->>'encarregado_relacao' IS DISTINCT FROM NEW.dados_candidato->>'encarregado_relacao'
 OR klasse_connect_private.candidate_guardian_phone(OLD.dados_candidato)
    IS DISTINCT FROM klasse_connect_private.candidate_guardian_phone(NEW.dados_candidato)
 OR NOT klasse_connect_private.candidate_sms_status(NEW.status::text,NEW.aluno_id) THEN
   UPDATE klasse_connect_private.sms_candidate_consent SET revoked_at=clock_timestamp()
   WHERE escola_id=OLD.escola_id AND candidatura_id=OLD.id AND revoked_at IS NULL;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION klasse_connect_private.invalidate_candidate_sms_consent() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER klasse_sms_candidate_consent_invalidate
 AFTER UPDATE OF escola_id,aluno_id,status,dados_candidato,nome_candidato ON public.candidaturas
 FOR EACH ROW EXECUTE FUNCTION klasse_connect_private.invalidate_candidate_sms_consent();

-- Internal typed recipient resolver. Callers must additionally validate their
-- event's canonical state and compare the original evidence at modem START.
CREATE FUNCTION klasse_connect_private.candidate_sms_recipient(p_school uuid,p_candidate uuid,p_captured_at timestamptz)
RETURNS TABLE(candidatura_id uuid,phone text,evidence_id uuid) LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT c.id,s.phone,s.evidence_id FROM public.candidaturas c
 JOIN klasse_connect_private.sms_candidate_consent s ON s.escola_id=c.escola_id AND s.candidatura_id=c.id
 WHERE c.escola_id=p_school AND c.id=p_candidate
 AND klasse_connect_private.candidate_sms_status(c.status::text,c.aluno_id)
 AND s.phone=klasse_connect_private.candidate_guardian_phone(c.dados_candidato)
 AND p_captured_at<=statement_timestamp() AND s.recorded_at<=p_captured_at
 AND s.revoked_at IS NULL AND s.expires_at>statement_timestamp();
$$;
REVOKE ALL ON FUNCTION klasse_connect_private.candidate_sms_recipient(uuid,uuid,timestamptz) FROM PUBLIC,anon,authenticated,service_role;

-- SOURCE: admission_automations.sql SHA256 6183a3618379eb110030f07644974144282c1ea588bb99129d15333cced5baaf
-- Candidate after candidate_consent.sql. One queue, two mutually exclusive identities.
ALTER TABLE klasse_connect_private.sms_outbox ADD COLUMN origin_candidatura uuid;
ALTER TABLE klasse_connect_private.sms_outbox DROP CONSTRAINT sms_outbox_origin_contract;
ALTER TABLE klasse_connect_private.sms_outbox ADD CONSTRAINT sms_outbox_origin_contract CHECK (
 (origin_kind IS NULL AND origin_matricula IS NULL AND origin_aluno IS NULL AND origin_candidatura IS NULL AND origin_day IS NULL AND consent_at IS NULL)
 OR (origin_kind='finance_charge' AND origin_matricula IS NOT NULL AND origin_aluno IS NOT NULL AND origin_candidatura IS NULL AND origin_day IS NOT NULL AND consent_at IS NOT NULL AND NOT is_test)
 OR (origin_kind='automation' AND origin_matricula IS NULL AND ((origin_aluno IS NOT NULL AND origin_candidatura IS NULL) OR (origin_aluno IS NULL AND origin_candidatura IS NOT NULL)) AND origin_day IS NOT NULL AND consent_at IS NULL AND NOT is_test)
);
-- Explicit domain/event pairing; IS TRUE prevents NULL bypass of CHECK.
ALTER TABLE klasse_connect_private.sms_outbox ADD CONSTRAINT sms_candidate_event_domain CHECK (
 CASE WHEN origin_kind='automation' THEN
 ((origin_candidatura IS NOT NULL) = (automation_event IN ('admission.decision','admission.documents'))) IS TRUE
 ELSE origin_candidatura IS NULL END
);
ALTER TABLE klasse_connect_private.sms_source_signals ADD COLUMN source_version text;
-- A new business transition has a new opaque source ID. Old queue IDs never revive.
CREATE TABLE klasse_connect_private.sms_versioned_occurrences (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 escola_id uuid NOT NULL REFERENCES public.escolas(id) ON DELETE CASCADE,
 event_key text NOT NULL REFERENCES klasse_connect_private.sms_event_catalog(key),
 entity_id uuid NOT NULL,
 source_version text NOT NULL,
 invalidated_at timestamptz,
 CHECK(event_key IN ('admission.decision','admission.documents','scholarship.changed'))
);
CREATE UNIQUE INDEX sms_occurrence_current ON klasse_connect_private.sms_versioned_occurrences(escola_id,event_key,entity_id) WHERE invalidated_at IS NULL;
ALTER TABLE klasse_connect_private.sms_versioned_occurrences ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE klasse_connect_private.sms_versioned_occurrences FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION klasse_connect_private.capture_sms_occurrence(p_school uuid,p_event text,p_entity uuid,p_version text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE x uuid:=gen_random_uuid(); inserted uuid; n timestamptz:=clock_timestamp(); err text;
BEGIN
 IF p_version IS NULL OR NOT EXISTS(
 SELECT 1 FROM klasse_connect_private.school_modem m JOIN klasse_connect_private.sms_event_preferences p
 ON p.escola_id=m.escola_id AND p.event_key=p_event AND p.enabled
 JOIN klasse_connect_private.sms_event_catalog e ON e.key=p.event_key AND e.implemented
 WHERE m.escola_id=p_school AND m.automation_enabled) THEN RETURN; END IF;
 BEGIN
  INSERT INTO klasse_connect_private.sms_versioned_occurrences(id,escola_id,event_key,entity_id,source_version)
   VALUES(x,p_school,p_event,p_entity,p_version)
   ON CONFLICT(escola_id,event_key,entity_id) WHERE invalidated_at IS NULL DO NOTHING RETURNING id INTO inserted;
 EXCEPTION WHEN OTHERS THEN
  GET STACKED DIAGNOSTICS err=RETURNED_SQLSTATE;
  INSERT INTO klasse_connect_private.sms_capture_recovery(escola_id,event_key,source_id,entity_id,source_version,captured_at,next_attempt_at,last_sqlstate)
   VALUES(p_school,p_event,x,p_entity,p_version,n,n,err)
   ON CONFLICT DO NOTHING;
  PERFORM klasse_connect_private.record_sms_prequeue_fault(p_school,
   CASE WHEN p_event='scholarship.changed' THEN p_event ELSE 'admission.capture' END,'capture',err);
  RETURN;
 END;
 IF inserted IS NOT NULL THEN
   PERFORM klasse_connect_private.capture_sms_signal(p_school,p_event,inserted);
 END IF;
END $$;
REVOKE ALL ON FUNCTION klasse_connect_private.capture_sms_occurrence(uuid,text,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION klasse_connect_private.invalidate_sms_occurrence(p_school uuid,p_event text,p_entity uuid)
RETURNS void LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path='' AS $$
 -- Same order as recovery: pending record first, then occurrence.
 DELETE FROM klasse_connect_private.sms_capture_recovery
 WHERE escola_id=p_school AND event_key=p_event AND entity_id=p_entity;
 UPDATE klasse_connect_private.sms_versioned_occurrences SET invalidated_at=clock_timestamp()
 WHERE escola_id=p_school AND event_key=p_event AND entity_id=p_entity AND invalidated_at IS NULL;
$$;
REVOKE ALL ON FUNCTION klasse_connect_private.invalidate_sms_occurrence(uuid,text,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Fixed, non-PII version derived only from the canonical candidature state.
CREATE FUNCTION klasse_connect_private.admission_sms_version(p_event text,p_status text,p_data jsonb,p_as_of timestamptz DEFAULT statement_timestamp())
RETURNS text LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT CASE
 WHEN p_event='admission.decision' AND p_status IN ('aprovada','aguardando_pagamento','aguardando_compensacao') THEN 'approved'
 WHEN p_event='admission.decision' AND p_status='rejeitada' THEN 'rejected'
 WHEN p_event='admission.documents' AND p_status='pendente' THEN
 CASE WHEN jsonb_typeof(p_data->'pendencias')='array' THEN
 CASE WHEN jsonb_array_length(p_data->'pendencias') BETWEEN 1 AND 20
 AND p_data->>'pendencia_at' IS NOT NULL
 AND pg_input_is_valid(p_data->>'pendencia_at','timestamp with time zone')
 AND pg_input_is_valid(p_data->>'pendencia_expira_at','timestamp with time zone')
 THEN CASE WHEN (p_data->>'pendencia_expira_at')::timestamptz>p_as_of
 AND (p_data->>'pendencia_at')::timestamptz<=p_as_of
 THEN md5(p_data->>'pendencia_at') END END END
 END;
$$;
REVOKE ALL ON FUNCTION klasse_connect_private.admission_sms_version(text,text,jsonb,timestamptz) FROM PUBLIC,anon,authenticated,service_role;

-- Only actual transitions of existing candidaturas. A signal is never revived
-- after its original decision/request ceases to be valid. One per transition.
CREATE FUNCTION klasse_connect_private.capture_admission_sms()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE k text; old_v text; new_v text; n timestamptz:=clock_timestamp();
BEGIN
 FOREACH k IN ARRAY ARRAY['admission.decision','admission.documents'] LOOP
  old_v:=klasse_connect_private.admission_sms_version(k,OLD.status::text,OLD.dados_candidato,n);
  new_v:=klasse_connect_private.admission_sms_version(k,NEW.status::text,NEW.dados_candidato,n);
  IF OLD.escola_id IS DISTINCT FROM NEW.escola_id OR NEW.aluno_id IS NOT NULL OR old_v IS DISTINCT FROM new_v THEN
   PERFORM klasse_connect_private.invalidate_sms_occurrence(OLD.escola_id,k,OLD.id);
  END IF;
  IF NEW.aluno_id IS NOT NULL OR OLD.aluno_id IS NOT NULL OR OLD.escola_id IS DISTINCT FROM NEW.escola_id
    OR NOT klasse_connect_private.candidate_sms_status(OLD.status::text,OLD.aluno_id)
    OR new_v IS NULL OR old_v IS NOT DISTINCT FROM new_v THEN CONTINUE; END IF;
  PERFORM klasse_connect_private.capture_sms_occurrence(NEW.escola_id,k,NEW.id,new_v);
 END LOOP;
 RETURN NEW;
EXCEPTION WHEN OTHERS THEN
 PERFORM klasse_connect_private.record_sms_prequeue_fault(NEW.escola_id,'admission.capture','capture',SQLSTATE);
 RAISE WARNING 'klasse_sms_admission_capture_failed: %',SQLSTATE;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION klasse_connect_private.capture_admission_sms() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER klasse_sms_admission_capture AFTER UPDATE OF status,dados_candidato,aluno_id,escola_id ON public.candidaturas
 FOR EACH ROW EXECUTE FUNCTION klasse_connect_private.capture_admission_sms();

-- Same source signal age and local-day boundary as existing operational adapters.
CREATE FUNCTION klasse_connect_private.admission_sms_recipient(p_school uuid,p_event text,p_source uuid)
RETURNS TABLE(candidatura_id uuid,phone text,evidence_id uuid) LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT c.id,klasse_connect_private.candidate_guardian_phone(c.dados_candidato),NULL::uuid
 FROM klasse_connect_private.sms_source_signals s
 JOIN klasse_connect_private.sms_versioned_occurrences v ON v.escola_id=s.escola_id AND v.event_key=s.event_key AND v.id=s.source_id AND v.invalidated_at IS NULL
 JOIN public.candidaturas c ON c.escola_id=v.escola_id AND c.id=v.entity_id
 WHERE s.escola_id=p_school AND s.event_key=p_event AND s.source_id=p_source
 AND p_event IN ('admission.decision','admission.documents')
 AND klasse_connect_private.candidate_sms_status(c.status::text,c.aluno_id)
 AND klasse_connect_private.candidate_guardian_phone(c.dados_candidato) IS NOT NULL
 AND NOT EXISTS(SELECT 1 FROM klasse_connect_private.sms_contact_opt_out x
 WHERE x.escola_id=c.escola_id AND x.subject_kind='candidate' AND x.subject_id=c.id)
 AND NOT EXISTS(SELECT 1 FROM klasse_connect_private.sms_candidate_consent x
 WHERE x.escola_id=c.escola_id AND x.candidatura_id=c.id AND x.revoked_at IS NOT NULL)
 AND v.source_version=klasse_connect_private.admission_sms_version(p_event,c.status::text,c.dados_candidato)
 AND s.captured_at>statement_timestamp()-interval '6 hours'
 AND (s.captured_at AT TIME ZONE 'Africa/Luanda')::date=(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date;
$$;
REVOKE ALL ON FUNCTION klasse_connect_private.admission_sms_recipient(uuid,text,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- One typed recipient resolver; existing student source contracts remain unchanged.
CREATE FUNCTION klasse_connect_private.automation_recipient(p_school uuid,p_event text,p_source uuid)
RETURNS TABLE(aluno_id uuid,candidatura_id uuid,phone text,evidence_id uuid) LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT s.aluno_id,NULL::uuid,s.phone,NULL::uuid
 FROM klasse_connect_private.automation_source(p_school,p_event,p_source) s
 WHERE p_event NOT IN ('admission.decision','admission.documents')
 AND klasse_connect_private.student_sms_policy_allowed(p_school,s.aluno_id,s.phone)
 UNION ALL
 SELECT NULL::uuid,s.candidatura_id,s.phone,s.evidence_id
 FROM klasse_connect_private.admission_sms_recipient(p_school,p_event,p_source) s
 WHERE p_event IN ('admission.decision','admission.documents');
$$;
REVOKE ALL ON FUNCTION klasse_connect_private.automation_recipient(uuid,text,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION klasse_connect_private.automation_still_valid(p_school uuid,p_job uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM klasse_connect_private.sms_outbox o
 JOIN klasse_connect_private.school_modem m ON m.escola_id=o.escola_id AND m.automation_enabled
 JOIN klasse_connect_private.sms_event_catalog e ON e.key=o.automation_event AND e.implemented
 JOIN klasse_connect_private.sms_event_preferences p ON p.escola_id=o.escola_id AND p.event_key=e.key AND p.enabled
 CROSS JOIN LATERAL klasse_connect_private.automation_recipient(o.escola_id,e.key,o.automation_source) s
 WHERE o.escola_id=p_school AND o.id=p_job AND o.origin_kind='automation'
 AND s.aluno_id IS NOT DISTINCT FROM o.origin_aluno
 AND s.candidatura_id IS NOT DISTINCT FROM o.origin_candidatura
 AND s.phone=o.destination AND o.automation_basis='school_policy');
$$;
CREATE OR REPLACE FUNCTION klasse_connect_private.automation_enqueue(p_school uuid,p_event text,p_sources uuid[])
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE m klasse_connect_private.school_modem%ROWTYPE; e klasse_connect_private.sms_event_catalog%ROWTYPE;
 s uuid; r record; j uuid;
 n timestamptz:=statement_timestamp(); d date:=(n AT TIME ZONE 'Africa/Luanda')::date;
 added integer:=0; skipped integer:=0; budget integer;
BEGIN
 IF p_school IS NULL OR p_event IS NULL OR p_sources IS NULL OR cardinality(p_sources) NOT BETWEEN 1 AND 100
 THEN RAISE EXCEPTION 'INVALID_BATCH' USING ERRCODE='22023'; END IF;
 SELECT * INTO m FROM klasse_connect_private.school_modem WHERE escola_id=p_school FOR UPDATE;
 IF NOT FOUND OR NOT m.automation_enabled THEN RETURN jsonb_build_object('queued',0,'skipped',cardinality(p_sources)); END IF;
 SELECT * INTO e FROM klasse_connect_private.sms_event_catalog WHERE key=p_event AND implemented;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM klasse_connect_private.sms_event_preferences WHERE escola_id=p_school AND event_key=p_event AND enabled)
 THEN RETURN jsonb_build_object('queued',0,'skipped',cardinality(p_sources)); END IF;
 budget:=klasse_connect_private.sms_event_budget(p_school,d,p_event);
 FOR s IN SELECT DISTINCT x FROM unnest(p_sources) x WHERE x IS NOT NULL ORDER BY x LOOP
   IF budget=0 THEN skipped:=skipped+1; CONTINUE; END IF;
   SELECT * INTO r FROM klasse_connect_private.automation_recipient(p_school,p_event,s);
   IF NOT FOUND OR r.phone IS NULL THEN skipped:=skipped+1; CONTINUE; END IF;
   IF EXISTS(SELECT 1 FROM klasse_connect_private.sms_outbox o WHERE o.escola_id=p_school AND (
      (o.origin_kind='automation' AND o.automation_event=p_event AND (o.automation_source=s OR (o.destination=r.phone AND o.origin_day=d)))
      OR (p_event='tuition.overdue' AND o.origin_kind='finance_charge' AND o.origin_aluno=r.aluno_id AND o.origin_day=d)))
   THEN skipped:=skipped+1; CONTINUE; END IF;
   j:=public.klasse_sms_enqueue(p_school,gen_random_uuid(),r.phone,e.body,least(n+interval '6 hours',((d+1)::timestamp AT TIME ZONE 'Africa/Luanda')));
   UPDATE klasse_connect_private.sms_outbox SET origin_kind='automation',origin_aluno=r.aluno_id,origin_candidatura=r.candidatura_id,origin_day=d,
      automation_event=p_event,automation_source=s,automation_basis='school_policy'
   WHERE escola_id=p_school AND id=j;
   added:=added+1;budget:=budget-1;
 END LOOP;
 RETURN jsonb_build_object('queued',added,'skipped',skipped);
END $$;

UPDATE klasse_connect_private.sms_event_catalog SET implemented=true WHERE key IN ('admission.decision','admission.documents');

-- SOURCE: secretary_automations.sql SHA256 29135fae2518cf23b00d4fb03a62704cf7114fa8b50ff0356249c716c92e366a
-- Candidate after admission_automations.sql. A document must be issued AND
-- accessible through the canonical portal policy, not just paid.
CREATE FUNCTION klasse_connect_private.secretary_document_type(p_type text)
RETURNS text LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT CASE p_type
 WHEN 'certificado' THEN 'DOC_CERTIFICADO_HABILITACOES'
 WHEN 'historico' THEN 'DOC_HISTORICO_ESCOLAR'
 WHEN 'declaracao_notas' THEN 'DOC_DECLARACAO_NOTAS'
 WHEN 'declaracao_frequencia' THEN 'DOC_DECLARACAO_FREQUENCIA'
 ELSE NULL END;
$$;
REVOKE ALL ON FUNCTION klasse_connect_private.secretary_document_type(text) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION klasse_connect_private.capture_secretary_document_sms()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE p text; pedido uuid;
BEGIN
 IF NEW.revoked_at IS NOT NULL OR NEW.aluno_id IS NULL
 OR klasse_connect_private.secretary_document_type(NEW.tipo::text) IS NULL THEN RETURN NEW; END IF;
 IF TG_OP='INSERT' THEN
   PERFORM klasse_connect_private.capture_sms_signal(NEW.escola_id,'document.available',NEW.id);
 END IF;
 p:=NEW.dados_snapshot->>'servico_pedido_id';
 IF p IS NULL OR NOT pg_input_is_valid(p,'uuid') THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' THEN
   IF OLD.dados_snapshot->>'servico_pedido_id' IS NOT DISTINCT FROM p THEN RETURN NEW; END IF;
 END IF;
 pedido:=p::uuid;
 IF EXISTS(SELECT 1 FROM public.servico_pedidos s WHERE s.escola_id=NEW.escola_id
 AND s.id=pedido AND s.aluno_id=NEW.aluno_id AND s.status::text='granted'
 AND s.servico_codigo=klasse_connect_private.secretary_document_type(NEW.tipo::text)
 AND s.matricula_id::text=NEW.dados_snapshot->>'matricula_id') THEN
   PERFORM klasse_connect_private.capture_sms_signal(NEW.escola_id,'service.completed',pedido);
   UPDATE klasse_connect_private.sms_source_signals SET source_version=NEW.id::text
   WHERE escola_id=NEW.escola_id AND event_key='service.completed' AND source_id=pedido
     AND processed_at IS NULL AND source_version IS NULL;
 END IF;
 RETURN NEW;
EXCEPTION WHEN OTHERS THEN
 PERFORM klasse_connect_private.record_sms_prequeue_fault(NEW.escola_id,'secretary.document','capture',SQLSTATE);
 RAISE WARNING 'klasse_sms_capture_secretary_document_failed: %',SQLSTATE;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION klasse_connect_private.capture_secretary_document_sms() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER klasse_sms_secretary_document_capture AFTER INSERT OR UPDATE OF dados_snapshot ON public.documentos_emitidos
 FOR EACH ROW EXECUTE FUNCTION klasse_connect_private.capture_secretary_document_sms();

-- Bind to the exact document, school, student and enrollment; use the existing
-- internal portal policy including academic history, current payment and approval.
-- Do not simulate a student JWT or bypass the portal policy with staff context.
CREATE FUNCTION klasse_connect_private.secretary_sms_document(p_school uuid,p_event text,p_source uuid,p_version text)
RETURNS TABLE(aluno_id uuid) LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE d record; m record; p record; access_result jsonb; doc_id uuid;
BEGIN
 IF p_event='document.available' THEN doc_id:=p_source;
 ELSIF p_event='service.completed' AND pg_input_is_valid(p_version,'uuid') THEN doc_id:=p_version::uuid;
 ELSE RETURN; END IF;
 SELECT x.id,x.aluno_id,x.tipo,x.dados_snapshot INTO d FROM public.documentos_emitidos x
 WHERE x.escola_id=p_school AND x.id=doc_id AND x.revoked_at IS NULL
 AND x.aluno_id IS NOT NULL AND klasse_connect_private.secretary_document_type(x.tipo::text) IS NOT NULL;
 IF NOT FOUND OR NOT coalesce(pg_input_is_valid(d.dados_snapshot->>'matricula_id','uuid'),false) THEN RETURN; END IF;
 SELECT x.id,x.session_id INTO m FROM public.matriculas x WHERE x.escola_id=p_school AND x.aluno_id=d.aluno_id
 AND x.id=(d.dados_snapshot->>'matricula_id')::uuid;
 IF NOT FOUND OR m.session_id IS NULL THEN RETURN; END IF;
 access_result:=public._documento_individual_politica(p_school,d.aluno_id,m.session_id,d.tipo::text,m.id,true);
 IF access_result->>'ok' IS DISTINCT FROM 'true' OR access_result->>'granted' IS DISTINCT FROM 'true'
 OR access_result->>'matricula_id' IS DISTINCT FROM m.id::text THEN RETURN; END IF;
 IF p_event='service.completed' THEN
   SELECT x.id INTO p FROM public.servico_pedidos x WHERE x.escola_id=p_school AND x.id=p_source
   AND x.aluno_id=d.aluno_id AND x.matricula_id=m.id AND x.status::text='granted'
   AND x.servico_codigo=klasse_connect_private.secretary_document_type(d.tipo::text)
   AND d.dados_snapshot->>'servico_pedido_id'=x.id::text
   AND access_result->>'pedido_id'=x.id::text;
   IF NOT FOUND THEN RETURN; END IF;
 END IF;
 RETURN QUERY SELECT d.aluno_id;
EXCEPTION WHEN OTHERS THEN
 -- An unavailable policy must not authorize any message or break gateway polling.
 RETURN;
END $$;
REVOKE ALL ON FUNCTION klasse_connect_private.secretary_sms_document(uuid,text,uuid,text) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION klasse_connect_private.secretary_sms_source(p_school uuid,p_event text,p_source uuid)
RETURNS TABLE(aluno_id uuid,phone text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT a.id,klasse_connect_private.angola_mobile(a.telefone_responsavel)
 FROM klasse_connect_private.sms_source_signals s
 CROSS JOIN LATERAL klasse_connect_private.secretary_sms_document(s.escola_id,s.event_key,s.source_id,s.source_version) x
 JOIN public.alunos a ON a.escola_id=s.escola_id AND a.id=x.aluno_id
 WHERE s.escola_id=p_school AND s.event_key=p_event AND s.source_id=p_source
 AND p_event IN ('document.available','service.completed')
 AND s.captured_at>statement_timestamp()-interval '6 hours'
 AND (s.captured_at AT TIME ZONE 'Africa/Luanda')::date=(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date;
$$;
REVOKE ALL ON FUNCTION klasse_connect_private.secretary_sms_source(uuid,text,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION klasse_connect_private.automation_source(p_school uuid,p_event text,p_source uuid)
RETURNS TABLE(aluno_id uuid,phone text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT a.id,klasse_connect_private.angola_mobile(a.telefone_responsavel)
 FROM public.mensalidades d JOIN public.alunos a ON a.escola_id=d.escola_id AND a.id=d.aluno_id
 WHERE d.id=p_source AND d.escola_id=p_school
 AND ((p_event='tuition.due_3d' AND d.data_vencimento=(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date+3)
 OR (p_event='tuition.overdue' AND d.data_vencimento=(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date-1))
 AND lower(d.status::text) IN ('pendente','pago_parcial') AND coalesce(d.valor_previsto,d.valor,0)>coalesce(d.valor_pago_total,0)
 AND EXISTS(SELECT 1 FROM public.matriculas m WHERE m.escola_id=d.escola_id AND m.aluno_id=a.id AND m.ano_letivo::text=d.ano_letivo
 AND (lower(coalesce(m.status::text,'')) IN ('ativo','ativa','active') OR m.ativo IS TRUE))
 AND EXISTS(SELECT 1 FROM public.school_operating_profiles p WHERE p.school_id=d.escola_id AND p.status='active' AND p.finance_model='tuition'
 AND p.effective_from<=(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date AND (p.effective_until IS NULL OR p.effective_until>=(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date))
 UNION ALL
 SELECT o.aluno_id,o.phone FROM klasse_connect_private.operational_sms_source(p_school,p_event,p_source) o
 WHERE p_event IN ('payment.confirmed','receipt.available','attendance.absence','attendance.limit','enrollment.confirmed')
 UNION ALL
 SELECT x.aluno_id,x.phone FROM klasse_connect_private.secretary_sms_source(p_school,p_event,p_source) x
 WHERE p_event IN ('document.available','service.completed');
$$;

UPDATE klasse_connect_private.sms_event_catalog SET implemented=true WHERE key IN ('document.available','service.completed');

-- SOURCE: scholarship_automations.sql SHA256 ce4749c8bd0f9a52d2568c6bcf8c212ba2065292944a224d4990ceac5cb90e15
-- Candidate after secretary_automations.sql.
-- Only explicit scholarship fields, not generic commercial discounts or reasons.
-- Strip free text from the competence chronology before deriving a version.
CREATE FUNCTION klasse_connect_private.scholarship_sms_version(p_integral boolean,p_inicio date,p_percent numeric,p_periodos jsonb)
RETURNS text LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT md5(jsonb_build_array(coalesce(p_integral,false),(p_inicio-DATE '2000-01-01'),trim_scale(coalesce(p_percent,0)),
 coalesce((SELECT jsonb_agg(jsonb_build_array(item->>'inicio',trim_scale((item->>'percentagem')::numeric)) ORDER BY n)
 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_periodos)='array' THEN p_periodos ELSE '[]'::jsonb END) WITH ORDINALITY AS q(item,n)), '[]'::jsonb))::text);
$$;
REVOKE ALL ON FUNCTION klasse_connect_private.scholarship_sms_version(boolean,date,numeric,jsonb) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION klasse_connect_private.capture_scholarship_sms()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v text; old_v text;
BEGIN
 v:=klasse_connect_private.scholarship_sms_version(NEW.bolsa_integral,NEW.bolsa_integral_inicio,NEW.bolsa_parcial_percentagem,NEW.bolsa_parcial_periodos);
 IF TG_OP='UPDATE' THEN
   old_v:=klasse_connect_private.scholarship_sms_version(OLD.bolsa_integral,OLD.bolsa_integral_inicio,OLD.bolsa_parcial_percentagem,OLD.bolsa_parcial_periodos);
   IF old_v=v THEN RETURN NEW; END IF;
   PERFORM klasse_connect_private.invalidate_sms_occurrence(OLD.escola_id,'scholarship.changed',OLD.id);
   IF NOT (coalesce(OLD.bolsa_integral,false) OR coalesce(OLD.bolsa_parcial_percentagem,0)>0
     OR coalesce(NEW.bolsa_integral,false) OR coalesce(NEW.bolsa_parcial_percentagem,0)>0) THEN RETURN NEW; END IF;
 ELSE
   IF NOT (coalesce(NEW.bolsa_integral,false) OR coalesce(NEW.bolsa_parcial_percentagem,0)>0) THEN RETURN NEW; END IF;
 END IF;
 IF NEW.status::text IS DISTINCT FROM 'ativo' OR NEW.ativo IS DISTINCT FROM true OR NEW.aluno_id IS NULL THEN RETURN NEW; END IF;
 PERFORM klasse_connect_private.capture_sms_occurrence(NEW.escola_id,'scholarship.changed',NEW.id,v);
 RETURN NEW;
EXCEPTION WHEN OTHERS THEN
 PERFORM klasse_connect_private.record_sms_prequeue_fault(NEW.escola_id,'scholarship.changed','capture',SQLSTATE);
 RAISE WARNING 'klasse_sms_capture_scholarship_failed: %',SQLSTATE;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION klasse_connect_private.capture_scholarship_sms() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER klasse_sms_scholarship_capture AFTER INSERT OR UPDATE OF bolsa_integral,bolsa_integral_inicio,bolsa_parcial_percentagem,bolsa_parcial_periodos ON public.matriculas FOR EACH ROW EXECUTE FUNCTION klasse_connect_private.capture_scholarship_sms();

CREATE FUNCTION klasse_connect_private.scholarship_sms_source(p_school uuid,p_source uuid)
RETURNS TABLE(aluno_id uuid,phone text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT a.id,klasse_connect_private.angola_mobile(a.telefone_responsavel)
 FROM klasse_connect_private.sms_source_signals s
 JOIN klasse_connect_private.sms_versioned_occurrences v ON v.escola_id=s.escola_id AND v.event_key=s.event_key AND v.id=s.source_id AND v.invalidated_at IS NULL
 JOIN public.matriculas m ON m.escola_id=v.escola_id AND m.id=v.entity_id
 JOIN public.alunos a ON a.escola_id=m.escola_id AND a.id=m.aluno_id
 WHERE s.escola_id=p_school AND s.event_key='scholarship.changed' AND s.source_id=p_source
 AND m.status::text='ativo' AND m.ativo IS TRUE
 AND v.source_version=klasse_connect_private.scholarship_sms_version(m.bolsa_integral,m.bolsa_integral_inicio,m.bolsa_parcial_percentagem,m.bolsa_parcial_periodos)
 AND s.captured_at>statement_timestamp()-interval '6 hours'
 AND (s.captured_at AT TIME ZONE 'Africa/Luanda')::date=(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date;
$$;
REVOKE ALL ON FUNCTION klasse_connect_private.scholarship_sms_source(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION klasse_connect_private.automation_source(p_school uuid,p_event text,p_source uuid)
RETURNS TABLE(aluno_id uuid,phone text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT a.id,klasse_connect_private.angola_mobile(a.telefone_responsavel)
 FROM public.mensalidades d JOIN public.alunos a ON a.escola_id=d.escola_id AND a.id=d.aluno_id
 WHERE d.id=p_source AND d.escola_id=p_school
 AND ((p_event='tuition.due_3d' AND d.data_vencimento=(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date+3)
 OR (p_event='tuition.overdue' AND d.data_vencimento=(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date-1))
 AND lower(d.status::text) IN ('pendente','pago_parcial') AND coalesce(d.valor_previsto,d.valor,0)>coalesce(d.valor_pago_total,0)
 AND EXISTS(SELECT 1 FROM public.matriculas m WHERE m.escola_id=d.escola_id AND m.aluno_id=a.id AND m.ano_letivo::text=d.ano_letivo
 AND (lower(coalesce(m.status::text,'')) IN ('ativo','ativa','active') OR m.ativo IS TRUE))
 AND EXISTS(SELECT 1 FROM public.school_operating_profiles p WHERE p.school_id=d.escola_id AND p.status='active' AND p.finance_model='tuition'
 AND p.effective_from<=(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date AND (p.effective_until IS NULL OR p.effective_until>=(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date))
 UNION ALL
 SELECT o.aluno_id,o.phone FROM klasse_connect_private.operational_sms_source(p_school,p_event,p_source) o
 WHERE p_event IN ('payment.confirmed','receipt.available','attendance.absence','attendance.limit','enrollment.confirmed')
 UNION ALL
 SELECT x.aluno_id,x.phone FROM klasse_connect_private.secretary_sms_source(p_school,p_event,p_source) x
 WHERE p_event IN ('document.available','service.completed')
 UNION ALL
 SELECT b.aluno_id,b.phone FROM klasse_connect_private.scholarship_sms_source(p_school,p_source) b
 WHERE p_event='scholarship.changed';
$$;


UPDATE klasse_connect_private.sms_event_catalog SET implemented=true WHERE key='scholarship.changed';

-- SOURCE: renewal_automations.sql SHA256 750fd630980177acfee8eb862e7d03c9b575ff0facf4009a91276d2892effe61
-- Candidate after scholarship_automations.sql. Do not enable the catalog until
-- full-schema parity and authorization are verified. No external I/O at START.
CREATE TABLE klasse_connect_private.sms_renewal_scan (
 escola_id uuid PRIMARY KEY REFERENCES public.escolas(id) ON DELETE CASCADE,
 window_id uuid NOT NULL,
 after_student uuid,
 next_scan_at timestamptz NOT NULL
);
ALTER TABLE klasse_connect_private.sms_renewal_scan ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE klasse_connect_private.sms_renewal_scan FROM PUBLIC,anon,authenticated,service_role;

-- One invitation per exact student/window, not one forever per historical
-- matricula. The opaque source ID is immutable once a queue item exists.
CREATE TABLE klasse_connect_private.sms_renewal_invites (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 escola_id uuid NOT NULL REFERENCES public.escolas(id) ON DELETE CASCADE,
 aluno_id uuid NOT NULL,
 window_id uuid NOT NULL,
 origin_matricula_id uuid NOT NULL,
 captured_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(escola_id,aluno_id,window_id)
);
ALTER TABLE klasse_connect_private.sms_renewal_invites ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE klasse_connect_private.sms_renewal_invites FROM PUBLIC,anon,authenticated,service_role;

-- Canonical database eligibility projection, shared by the portal verification gate and SMS.
-- Invitation suppression (an existing payment workflow) is separate from eligibility.
CREATE FUNCTION klasse_connect_private.renewal_sms_window(p_school uuid)
RETURNS TABLE(window_id uuid,target_year integer) LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 WITH active_year AS (
   SELECT a.ano FROM public.anos_letivos a
   WHERE a.escola_id=p_school AND a.ativo IS TRUE
   ORDER BY a.data_inicio DESC NULLS LAST,a.ano DESC,a.id LIMIT 1
 ), open_windows AS (
   SELECT w.id,w.ano_letivo FROM public.rematricula_janelas w JOIN active_year a ON w.ano_letivo>=a.ano
   WHERE w.escola_id=p_school AND w.ativa IS TRUE AND a.ano BETWEEN 1900 AND 3000
    AND w.data_inicio<=statement_timestamp() AND w.data_fim>=statement_timestamp()
 )
 SELECT w.id,w.ano_letivo FROM open_windows w JOIN public.rematricula_janelas j ON j.id=w.id AND j.escola_id=p_school
 ORDER BY w.ano_letivo,j.data_inicio DESC,w.id LIMIT 1;
$$;
REVOKE ALL ON FUNCTION klasse_connect_private.renewal_sms_window(uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION klasse_connect_private.renewal_sms_eligible(p_school uuid,p_student uuid,p_window uuid,p_require_ratified_override boolean)
RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE yr integer; origin record; turma record; raa jsonb; target_number integer; target_class uuid;
 svc record; fee numeric;
BEGIN
 SELECT w.target_year INTO yr FROM klasse_connect_private.renewal_sms_window(p_school) w WHERE w.window_id=p_window;
 IF yr IS NULL THEN RETURN NULL; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.alunos a WHERE a.escola_id=p_school AND a.id=p_student AND a.deleted_at IS NULL) THEN RETURN NULL; END IF;
 SELECT m.id,m.turma_id,m.ano_letivo,m.status_fecho_origem INTO origin FROM public.matriculas m
 WHERE m.escola_id=p_school AND m.aluno_id=p_student AND m.ano_letivo<yr
 AND m.status::text IN ('ativo','concluido','transferido')
 ORDER BY m.ano_letivo DESC,m.created_at DESC,m.id DESC LIMIT 1;
 IF NOT FOUND OR origin.turma_id IS NULL THEN RETURN NULL; END IF;
 -- A destination reservation is not proof of completed renewal.
 IF EXISTS(SELECT 1 FROM public.candidaturas c WHERE c.escola_id=p_school AND c.aluno_id=p_student AND c.ano_letivo=yr
 AND c.source='PORTAL_ALUNO_REMATRICULA' AND c.status::text<>'rejeitada') THEN RETURN NULL; END IF;
 -- Match the portal's newest contextual order among its 20 most recent live orders.
 IF EXISTS(
   WITH recent AS (
     SELECT p.* FROM public.servico_pedidos p WHERE p.escola_id=p_school AND p.aluno_id=p_student
     AND p.servico_codigo='SERV_REMATRICULA' AND p.status::text IN ('pending_payment','granted')
     ORDER BY p.created_at DESC,p.id DESC LIMIT 20
   ), matched AS (
     SELECT p.* FROM recent p WHERE
       (p.contexto->>'origem'='portal_rematricula' AND
        CASE WHEN pg_input_is_valid(p.contexto->>'ano_letivo','numeric') THEN (p.contexto->>'ano_letivo')::numeric=yr ELSE false END)
       OR (p.contexto->>'origem'='rematricula_balcao' AND p.contexto->>'origem_matricula_id'=origin.id::text
       AND jsonb_typeof(p.contexto->'matricula_destino_id')='string')
     ORDER BY p.created_at DESC,p.id DESC LIMIT 1
   )
   SELECT 1 FROM matched p JOIN public.matriculas m ON m.escola_id=p_school AND m.aluno_id=p_student
   AND m.id=CASE WHEN pg_input_is_valid(p.contexto->>'matricula_destino_id','uuid') THEN (p.contexto->>'matricula_destino_id')::uuid END
   WHERE p.status::text='granted' AND m.ano_letivo=yr AND lower(m.status::text) IN ('ativo','ativa','active')
   AND nullif(m.numero_matricula,'') IS NOT NULL
 ) THEN RETURN NULL; END IF;
 IF EXISTS(SELECT 1 FROM public.mensalidades d WHERE d.escola_id=p_school AND d.aluno_id=p_student
 AND (d.matricula_id=origin.id OR d.ano_referencia=origin.ano_letivo)
 AND lower(coalesce(d.status::text,'')) NOT IN ('pago','isento','cancelado')
 AND coalesce(d.valor_previsto,d.valor,0)>coalesce(d.valor_pago_total,0)
 AND d.data_vencimento<(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date) THEN RETURN NULL; END IF;
 SELECT t.curso_id,t.classe_id,c.numero,c.nome INTO turma FROM public.turmas t JOIN public.classes c
 ON c.escola_id=t.escola_id AND c.id=t.classe_id AND c.curso_id=t.curso_id
 WHERE t.escola_id=p_school AND t.id=origin.turma_id;
 IF NOT FOUND OR turma.curso_id IS NULL THEN RETURN NULL; END IF;
 raa:=public.resolve_raa_progression_for_matricula(p_school,origin.id);
 IF raa IS NULL OR raa->>'decision' IS NULL OR raa->>'destino' IS NULL THEN RETURN NULL; END IF;
 -- Automated invitation can use an override only if the shared RAA actually
 -- returned the ratified documentary result. Never infer it from status alone.
 IF p_require_ratified_override IS NOT FALSE AND origin.status_fecho_origem='override_admin'
 AND raa->>'fonte_decisao' IS DISTINCT FROM 'historico_documental_ratificado' THEN RETURN NULL; END IF;
 IF NOT ((raa->>'decision'='transitou' AND raa->>'destino' IN ('proxima_etapa','mesma_etapa'))
 OR (raa->>'decision'='inscricao_condicional' AND raa->>'destino'='proxima_etapa' AND coalesce(raa->>'efetivacao_matricula_bloqueada','false')='false')
 OR (raa->>'decision'='retido' AND raa->>'destino'='mesma_etapa')) IS TRUE THEN RETURN NULL; END IF;
 -- When canonical RAA omits its regime, use the same canonical regime resolver as the portal.
 IF raa->'regime' IS NULL OR raa->'regime'='null'::jsonb THEN
   raa:=raa||jsonb_build_object('regime',public.resolve_regime_academico(origin.turma_id));
 END IF;
 target_number:=coalesce((raa->'regime'->>'classe_num')::integer,
 CASE WHEN turma.numero>0 THEN turma.numero ELSE substring(turma.nome from '[0-9]{1,2}')::integer END);
 IF target_number IS NULL OR target_number<1 THEN RETURN NULL; END IF;
 IF raa->>'destino'='proxima_etapa' THEN target_number:=target_number+1; END IF;
 -- Same ordered candidate list as the portal; ID breaks ties deterministically.
 SELECT c.id INTO target_class FROM (
 SELECT x.id,x.numero,x.nome,x.created_at FROM public.classes x WHERE x.escola_id=p_school AND x.curso_id=turma.curso_id
 ORDER BY x.created_at DESC,x.id LIMIT 50
 ) c WHERE CASE WHEN c.numero>0 THEN c.numero ELSE substring(c.nome from '[0-9]{1,2}')::integer END=target_number
 ORDER BY c.created_at DESC,c.id LIMIT 1;
 IF target_class IS NULL THEN RETURN NULL; END IF;
 SELECT p.id,p.valor_base INTO svc FROM public.servicos_escola p
 WHERE p.escola_id=p_school AND p.codigo='SERV_REMATRICULA' AND p.ativo IS TRUE
 ORDER BY p.nome,p.id LIMIT 1;
 IF NOT FOUND THEN RETURN NULL; END IF;
 -- Same specific > class > course > global and year > historical ordering
 -- as resolveTabelaPreco with legacy monthly fallback disabled.
 SELECT p.valor_confirmacao INTO fee FROM public.financeiro_tabelas p WHERE p.escola_id=p_school
 AND (p.curso_id=turma.curso_id OR p.curso_id IS NULL) AND (p.classe_id=target_class OR p.classe_id IS NULL)
 ORDER BY CASE WHEN p.curso_id IS NOT NULL AND p.classe_id IS NOT NULL THEN 0
 WHEN p.classe_id IS NOT NULL THEN 1 WHEN p.curso_id IS NOT NULL THEN 2 ELSE 3 END,
 (p.ano_letivo=yr) DESC NULLS LAST,p.ano_letivo DESC,p.updated_at DESC,p.created_at DESC,p.id LIMIT 1;
 -- JavaScript's finite-number gate must not interpret numeric NaN/infinity as a positive fee.
 IF fee::text IN ('NaN','Infinity','-Infinity') THEN fee:=NULL; END IF;
 IF coalesce(fee,svc.valor_base,0)::text IN ('NaN','Infinity','-Infinity') OR coalesce(fee,svc.valor_base,0)<=0 THEN RETURN NULL; END IF;
 RETURN origin.id;
EXCEPTION WHEN OTHERS THEN
 -- Fail closed and surface a non-PII diagnostic, rather than silently treating schema failures as ordinary ineligibility.
 RAISE WARNING 'klasse_sms_renewal_eligibility_failed: %',SQLSTATE;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION klasse_connect_private.renewal_sms_eligible(uuid,uuid,uuid,boolean) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION klasse_connect_private.renewal_sms_eligible(p_school uuid,p_student uuid,p_window uuid)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT klasse_connect_private.renewal_sms_eligible(p_school,p_student,p_window,false);
$$;
REVOKE ALL ON FUNCTION klasse_connect_private.renewal_sms_eligible(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Portal RPC delegates to the same DB decision, with ownership verified BEFORE resolving.
-- Never grant the raw resolver to a browser or gateway.
CREATE FUNCTION klasse_connect_private.portal_renewal_eligible(p_school uuid,p_student uuid)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE w uuid;
BEGIN
 IF auth.uid() IS NULL THEN RETURN false; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.matriculas m WHERE m.escola_id=p_school AND m.aluno_id=p_student
 AND internal.klasse_grade_portal_owner(p_school,m.id))
 AND NOT (
   p_school IS NOT DISTINCT FROM public.current_tenant_escola_id()
   AND EXISTS(SELECT 1 FROM public.profiles p WHERE p.user_id=auth.uid() AND p.deleted_at IS NULL)
   AND EXISTS(SELECT 1 FROM public.escola_users u WHERE u.escola_id=p_school AND u.user_id=auth.uid() AND u.tenant_type='k12'
    AND lower(trim(coalesce(u.papel::text,u.role::text))) IN ('secretaria','admin_secretaria','admin_secretario','admin','admin_escola','staff_admin','diretor'))
 ) THEN RETURN false; END IF;
 SELECT window_id INTO w FROM klasse_connect_private.renewal_sms_window(p_school);
 RETURN w IS NOT NULL AND klasse_connect_private.renewal_sms_eligible(p_school,p_student,w) IS NOT NULL;
END $$;
REVOKE ALL ON FUNCTION klasse_connect_private.portal_renewal_eligible(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_connect_private.portal_renewal_eligible(uuid,uuid) TO authenticated;
CREATE FUNCTION public.klasse_rematricula_eligible(p_school uuid,p_student uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT klasse_connect_private.portal_renewal_eligible(p_school,p_student);
$$;
REVOKE ALL ON FUNCTION public.klasse_rematricula_eligible(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_rematricula_eligible(uuid,uuid) TO authenticated;

-- A learner may be eligible to finish an existing payment, but must not
-- receive a new invitation while a live request already exists.
CREATE FUNCTION klasse_connect_private.renewal_sms_invitation_source(p_school uuid,p_student uuid,p_window uuid)
RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE src uuid; yr integer;
BEGIN
 src:=klasse_connect_private.renewal_sms_eligible(p_school,p_student,p_window,true);
 IF src IS NULL THEN RETURN NULL; END IF;
 SELECT target_year INTO yr FROM klasse_connect_private.renewal_sms_window(p_school) WHERE window_id=p_window;
 IF EXISTS(SELECT 1 FROM public.servico_pedidos p WHERE p.escola_id=p_school AND p.aluno_id=p_student
 AND p.servico_codigo='SERV_REMATRICULA' AND p.status::text IN ('pending_payment','granted')
 AND (CASE WHEN pg_input_is_valid(p.contexto->>'ano_letivo','numeric') THEN (p.contexto->>'ano_letivo')::numeric=yr ELSE false END
 OR p.contexto->>'origem_matricula_id'=src::text OR p.contexto->>'ano_letivo' IS NULL)) THEN RETURN NULL; END IF;
 RETURN src;
END $$;
REVOKE ALL ON FUNCTION klasse_connect_private.renewal_sms_invitation_source(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION klasse_connect_private.renewal_sms_source(p_school uuid,p_source uuid)
RETURNS TABLE(aluno_id uuid,phone text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT a.id,klasse_connect_private.angola_mobile(a.telefone_responsavel)
 FROM klasse_connect_private.sms_renewal_invites s
 JOIN public.matriculas m ON m.escola_id=s.escola_id AND m.id=s.origin_matricula_id AND m.aluno_id=s.aluno_id
 JOIN public.alunos a ON a.escola_id=m.escola_id AND a.id=m.aluno_id
 WHERE s.escola_id=p_school AND s.id=p_source
 AND s.captured_at>statement_timestamp()-interval '6 hours'
 AND (s.captured_at AT TIME ZONE 'Africa/Luanda')::date=(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date
 AND klasse_connect_private.renewal_sms_invitation_source(p_school,a.id,s.window_id)=m.id;
$$;
REVOKE ALL ON FUNCTION klasse_connect_private.renewal_sms_source(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION klasse_connect_private.automation_source(p_school uuid,p_event text,p_source uuid)
RETURNS TABLE(aluno_id uuid,phone text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT a.id,klasse_connect_private.angola_mobile(a.telefone_responsavel)
 FROM public.mensalidades d JOIN public.alunos a ON a.escola_id=d.escola_id AND a.id=d.aluno_id
 WHERE d.id=p_source AND d.escola_id=p_school
 AND ((p_event='tuition.due_3d' AND d.data_vencimento=(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date+3)
 OR (p_event='tuition.overdue' AND d.data_vencimento=(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date-1))
 AND lower(d.status::text) IN ('pendente','pago_parcial') AND coalesce(d.valor_previsto,d.valor,0)>coalesce(d.valor_pago_total,0)
 AND EXISTS(SELECT 1 FROM public.matriculas m WHERE m.escola_id=d.escola_id AND m.aluno_id=a.id AND m.ano_letivo::text=d.ano_letivo
 AND (lower(coalesce(m.status::text,'')) IN ('ativo','ativa','active') OR m.ativo IS TRUE))
 AND EXISTS(SELECT 1 FROM public.school_operating_profiles p WHERE p.school_id=d.escola_id AND p.status='active' AND p.finance_model='tuition'
 AND p.effective_from<=(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date AND (p.effective_until IS NULL OR p.effective_until>=(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date))
 UNION ALL
 SELECT o.aluno_id,o.phone FROM klasse_connect_private.operational_sms_source(p_school,p_event,p_source) o
 WHERE p_event IN ('payment.confirmed','receipt.available','attendance.absence','attendance.limit','enrollment.confirmed')
 UNION ALL
 SELECT x.aluno_id,x.phone FROM klasse_connect_private.secretary_sms_source(p_school,p_event,p_source) x
 WHERE p_event IN ('document.available','service.completed')
 UNION ALL
 SELECT b.aluno_id,b.phone FROM klasse_connect_private.scholarship_sms_source(p_school,p_source) b
 WHERE p_event='scholarship.changed'
 UNION ALL
 SELECT w.aluno_id,w.phone FROM klasse_connect_private.renewal_sms_source(p_school,p_source) w
 WHERE p_event='enrollment.renewal';
$$;



-- Reuse authenticated modem claim and existing enqueue budget. Scan registered
-- students by tenant/id cursor; the central school-policy guard filters refusals.
CREATE INDEX IF NOT EXISTS klasse_sms_alunos_school_id_idx ON public.alunos(escola_id,id);
CREATE FUNCTION klasse_connect_private.discover_renewal_sms(p_school uuid)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE w record; scan record; c record; src uuid; invite_id uuid; result jsonb; last_id uuid; checked integer:=0; queued integer:=0; n timestamptz:=clock_timestamp(); d date:=(n AT TIME ZONE 'Africa/Luanda')::date;
BEGIN
 PERFORM 1 FROM klasse_connect_private.school_modem WHERE escola_id=p_school AND automation_enabled FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM klasse_connect_private.sms_event_preferences p JOIN klasse_connect_private.sms_event_catalog e
 ON e.key=p.event_key AND e.implemented WHERE p.escola_id=p_school AND p.event_key='enrollment.renewal' AND p.enabled) THEN RETURN 0; END IF;
 IF klasse_connect_private.sms_event_budget(p_school,d,'enrollment.renewal')<=0 THEN RETURN 0; END IF;
 SELECT * INTO w FROM klasse_connect_private.renewal_sms_window(p_school);
 IF NOT FOUND THEN RETURN 0; END IF;
 INSERT INTO klasse_connect_private.sms_renewal_scan(escola_id,window_id,next_scan_at)
 VALUES(p_school,w.window_id,n) ON CONFLICT(escola_id) DO UPDATE SET window_id=excluded.window_id,after_student=NULL,next_scan_at=n
 WHERE sms_renewal_scan.window_id IS DISTINCT FROM excluded.window_id;
 SELECT * INTO scan FROM klasse_connect_private.sms_renewal_scan WHERE escola_id=p_school FOR UPDATE;
 IF scan.next_scan_at>n THEN RETURN 0; END IF;
 FOR c IN SELECT a.id AS aluno_id,klasse_connect_private.angola_mobile(a.telefone_responsavel) AS phone FROM public.alunos a
 WHERE a.escola_id=p_school AND (scan.after_student IS NULL OR a.id>scan.after_student)
 ORDER BY a.id LIMIT 5 LOOP
   checked:=checked+1;last_id:=c.aluno_id;
   IF NOT klasse_connect_private.student_sms_policy_allowed(p_school,c.aluno_id,c.phone) THEN CONTINUE; END IF;
   IF EXISTS(SELECT 1 FROM klasse_connect_private.sms_outbox o WHERE o.escola_id=p_school AND o.origin_kind='automation'
   AND o.destination=c.phone AND o.origin_day=d)
   OR EXISTS(SELECT 1 FROM klasse_connect_private.sms_renewal_invites i WHERE i.escola_id=p_school AND i.aluno_id=c.aluno_id AND i.window_id=w.window_id)
   THEN CONTINUE; END IF;
   src:=klasse_connect_private.renewal_sms_invitation_source(p_school,c.aluno_id,w.window_id);
   IF src IS NULL THEN CONTINUE; END IF;
   INSERT INTO klasse_connect_private.sms_renewal_invites(escola_id,aluno_id,window_id,origin_matricula_id)
   VALUES(p_school,c.aluno_id,w.window_id,src) ON CONFLICT DO NOTHING RETURNING id INTO invite_id;
   IF NOT FOUND THEN CONTINUE; END IF;
   result:=klasse_connect_private.automation_enqueue(p_school,'enrollment.renewal',ARRAY[invite_id]);
   IF result->>'queued'='1' THEN
      queued:=queued+1;
   ELSE
      -- No job was reserved. Later sweeps may retry this window, never an existing job.
      DELETE FROM klasse_connect_private.sms_renewal_invites WHERE escola_id=p_school AND id=invite_id;
   END IF;
 END LOOP;
 UPDATE klasse_connect_private.sms_renewal_scan SET after_student=CASE WHEN checked<5 THEN NULL ELSE last_id END,
 next_scan_at=n+CASE WHEN checked<5 THEN interval '15 minutes' ELSE interval '30 seconds' END WHERE escola_id=p_school;
 RETURN queued;
END $$;
REVOKE ALL ON FUNCTION klasse_connect_private.discover_renewal_sms(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_connect_private.discover_renewal_sms(uuid) TO service_role;
-- Intentionally disabled in the catalog until real-schema equivalence and concurrency
-- tests pass. Synthetic fixture explicitly opts in only in its disposable database.

-- SOURCE: audience_automations.sql SHA256 f78a57790b97083408f1a54ce6aa6a0f11a548f97587e26ff8310097f2852723
-- Candidate after renewal_automations.sql. No SMS provider or new scheduler.
CREATE TABLE klasse_connect_private.sms_audience_batches (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 escola_id uuid NOT NULL REFERENCES public.escolas(id) ON DELETE CASCADE,
 event_key text NOT NULL REFERENCES klasse_connect_private.sms_event_catalog(key),
 entity_id uuid NOT NULL,
 source_version text NOT NULL,
 session_id uuid NOT NULL,
 turma_id uuid,
 matricula_id uuid,
 offering_id uuid,
 captured_at timestamptz NOT NULL,
 expires_at timestamptz NOT NULL,
 after_matricula uuid,
 completed_at timestamptz,
 invalidated_at timestamptz,
 seen_count integer NOT NULL DEFAULT 0,
 queued_count integer NOT NULL DEFAULT 0,
 skipped_count integer NOT NULL DEFAULT 0,
 UNIQUE(escola_id,id),
 CHECK(expires_at>captured_at),
 CHECK(event_key IN ('exam.scheduled','results.published','review.decision','schedule.changed','calendar.changed','announcement.published'))
);
CREATE UNIQUE INDEX sms_audience_current_idx ON klasse_connect_private.sms_audience_batches(escola_id,event_key,entity_id)
 WHERE invalidated_at IS NULL;
CREATE INDEX sms_audience_pending_idx ON klasse_connect_private.sms_audience_batches(escola_id,captured_at,id)
 WHERE invalidated_at IS NULL AND completed_at IS NULL;
CREATE TABLE klasse_connect_private.sms_audience_targets (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 escola_id uuid NOT NULL,
 batch_id uuid NOT NULL,
 matricula_id uuid NOT NULL,
 FOREIGN KEY(escola_id,batch_id) REFERENCES klasse_connect_private.sms_audience_batches(escola_id,id) ON DELETE CASCADE,
 UNIQUE(batch_id,matricula_id)
);
ALTER TABLE klasse_connect_private.sms_audience_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE klasse_connect_private.sms_audience_targets ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE klasse_connect_private.sms_audience_batches,klasse_connect_private.sms_audience_targets FROM PUBLIC,anon,authenticated,service_role;

-- Exact current business entity, tenant, academic session and audience.
-- Only IDs and a version digest are retained, never message text or grades.
CREATE FUNCTION klasse_connect_private.sms_audience_source(p_school uuid,p_event text,p_entity uuid)
RETURNS TABLE(session_id uuid,turma_id uuid,matricula_id uuid,offering_id uuid,source_version text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 CASE p_event
 WHEN 'exam.scheduled' THEN
   RETURN QUERY SELECT e.ano_letivo_id,e.turma_id,NULL::uuid,NULL::uuid,
   md5(jsonb_build_array(e.ano_letivo_id,e.turma_id,e.turma_disciplina_id,e.periodo_letivo_id,e.data,e.inicio,e.fim,e.tipo,e.published_at)::text)
   FROM public.calendario_avaliacoes e
   JOIN public.anos_letivos y ON y.escola_id=e.escola_id AND y.id=e.ano_letivo_id AND y.ativo
   JOIN public.turmas t ON t.escola_id=e.escola_id AND t.id=e.turma_id AND t.session_id=y.id AND t.ano_letivo_id=y.id AND t.status_validacao='ativo'
   JOIN public.turma_disciplinas td ON td.escola_id=e.escola_id AND td.id=e.turma_disciplina_id AND td.turma_id=t.id
   JOIN public.periodos_letivos pl ON pl.escola_id=e.escola_id AND pl.id=e.periodo_letivo_id AND pl.ano_letivo_id=y.id
   WHERE e.escola_id=p_school AND e.id=p_entity AND e.estado='publicado' AND e.published_at IS NOT NULL
   AND e.data>=(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date
   AND e.data BETWEEN pl.data_inicio AND pl.data_fim
   AND (pl.offering_id IS NULL OR EXISTS(SELECT 1 FROM public.school_education_offerings o WHERE o.escola_id=p_school AND o.id=pl.offering_id AND o.course_id=t.curso_id AND o.status='active'));
 WHEN 'results.published' THEN
   RETURN QUERY SELECT pl.ano_letivo_id,p.turma_id,NULL::uuid,NULL::uuid,
   md5(jsonb_build_array(p.turma_id,p.periodo_letivo_id,p.tipo,p.generated_at,p.hash,p.pdf_path)::text)
   FROM public.pautas_oficiais p JOIN public.periodos_letivos pl ON pl.escola_id=p.escola_id AND pl.id=p.periodo_letivo_id
   JOIN public.anos_letivos y ON y.escola_id=p.escola_id AND y.id=pl.ano_letivo_id AND y.ativo
   JOIN public.turmas t ON t.escola_id=p.escola_id AND t.id=p.turma_id AND t.session_id=y.id AND t.ano_letivo_id=y.id AND t.status_validacao='ativo'
   WHERE p.escola_id=p_school AND p.id=p_entity AND p.status='SUCCESS'
   AND p.generated_at IS NOT NULL AND nullif(btrim(p.pdf_path),'') IS NOT NULL
   AND (p.tipo='anual' OR (p.tipo='trimestral' AND pl.tipo::text='TRIMESTRE' AND pl.numero BETWEEN 1 AND 3));
 WHEN 'review.decision' THEN
   RETURN QUERY SELECT p.ano_letivo_id,p.turma_id,p.matricula_id,NULL::uuid,
   md5(jsonb_build_array(p.ano_letivo_id,p.turma_id,p.matricula_id,p.aluno_id,p.turma_disciplina_id,p.estado,p.decidido_em,p.decidido_por)::text)
   FROM public.reapreciacao_pedidos p
   JOIN public.matriculas m ON m.escola_id=p.escola_id AND m.id=p.matricula_id AND m.aluno_id=p.aluno_id AND m.turma_id=p.turma_id AND m.session_id=p.ano_letivo_id
   JOIN public.turma_disciplinas td ON td.escola_id=p.escola_id AND td.id=p.turma_disciplina_id AND td.turma_id=p.turma_id
   JOIN public.anos_letivos y ON y.escola_id=p.escola_id AND y.id=p.ano_letivo_id AND y.ativo
   WHERE p.escola_id=p_school AND p.id=p_entity AND p.estado IN ('deferido','indeferido')
   AND p.decidido_em IS NOT NULL AND p.decidido_por IS NOT NULL AND p.resultado_publicado_em IS NOT NULL;
 WHEN 'schedule.changed' THEN
   RETURN QUERY SELECT t.session_id,v.turma_id,NULL::uuid,NULL::uuid,
   md5(jsonb_build_array(v.turma_id,t.session_id,v.publicado_em)::text)
   FROM public.horario_versoes v JOIN public.turmas t ON t.escola_id=v.escola_id AND t.id=v.turma_id AND t.status_validacao='ativo'
   JOIN public.anos_letivos y ON y.escola_id=t.escola_id AND y.id=t.session_id AND y.id=t.ano_letivo_id AND y.ativo
   WHERE v.escola_id=p_school AND v.id=p_entity AND v.status='publicada' AND v.publicado_em IS NOT NULL
   AND EXISTS(SELECT 1 FROM public.quadro_horarios q WHERE q.escola_id=v.escola_id AND q.versao_id=v.id AND q.turma_id=v.turma_id);
 WHEN 'calendar.changed' THEN
   -- Official MED template changes require a separate grade-aware publication
   -- contract; never broaden them to all courses. Only local general events.
   RETURN QUERY SELECT e.ano_letivo_id,NULL::uuid,NULL::uuid,e.offering_id,
   md5(jsonb_build_array(e.ano_letivo_id,e.offering_id,e.tipo,e.data_inicio,e.data_fim)::text)
   FROM public.calendario_eventos e
   JOIN public.anos_letivos y ON y.escola_id=e.escola_id AND y.id=e.ano_letivo_id AND y.ativo
   WHERE e.escola_id=p_school AND e.id=p_entity AND e.tipo::text='EVENTO_GERAL'
   AND e.source_template_id IS NULL AND e.data_fim>=(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date;
 WHEN 'announcement.published' THEN
   -- Teacher-only notices must not be sent to guardians.
   RETURN QUERY SELECT y.id,NULL::uuid,NULL::uuid,NULL::uuid,
   md5(jsonb_build_array(y.id,n.publico_alvo,n.criado_em)::text)
   FROM public.notices n JOIN public.anos_letivos y ON y.escola_id=n.escola_id AND y.ativo
   WHERE n.escola_id=p_school AND n.id=p_entity AND n.publico_alvo IN ('todos','alunos','responsaveis')
   AND n.criado_em IS NOT NULL AND (SELECT count(*) FROM public.anos_letivos yy WHERE yy.escola_id=p_school AND yy.ativo)=1;
 ELSE RETURN;
 END CASE;
END $$;
REVOKE ALL ON FUNCTION klasse_connect_private.sms_audience_source(uuid,text,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION klasse_connect_private.capture_sms_audience()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE k text:=TG_ARGV[0]; school uuid; entity uuid; src record; n timestamptz:=clock_timestamp(); deadline timestamptz; x uuid:=gen_random_uuid(); err text;
BEGIN
 IF TG_OP='DELETE' THEN school:=OLD.escola_id;entity:=OLD.id;
 ELSE school:=NEW.escola_id;entity:=NEW.id; END IF;
 IF TG_OP='UPDATE' AND (OLD.escola_id IS DISTINCT FROM NEW.escola_id OR OLD.id IS DISTINCT FROM NEW.id) THEN
   DELETE FROM klasse_connect_private.sms_capture_recovery WHERE escola_id=OLD.escola_id AND event_key=k AND entity_id=OLD.id;
   UPDATE klasse_connect_private.sms_audience_batches SET invalidated_at=n
   WHERE escola_id=OLD.escola_id AND event_key=k AND entity_id=OLD.id AND invalidated_at IS NULL;
 END IF;
 IF TG_OP<>'DELETE' AND coalesce(TG_ARGV[1],'')<>'invalidate_only' THEN
   SELECT * INTO src FROM klasse_connect_private.sms_audience_source(school,k,entity);
   IF FOUND THEN
     IF EXISTS(SELECT 1 FROM klasse_connect_private.sms_audience_batches b WHERE b.escola_id=school AND b.event_key=k AND b.entity_id=entity
      AND b.source_version=src.source_version AND b.invalidated_at IS NULL) OR EXISTS(
      SELECT 1 FROM klasse_connect_private.sms_capture_recovery r WHERE r.escola_id=school AND r.event_key=k AND r.entity_id=entity
      AND r.source_version=src.source_version) THEN RETURN NEW; END IF;
     DELETE FROM klasse_connect_private.sms_capture_recovery WHERE escola_id=school AND event_key=k AND entity_id=entity;
     UPDATE klasse_connect_private.sms_audience_batches SET invalidated_at=n
     WHERE escola_id=school AND event_key=k AND entity_id=entity AND invalidated_at IS NULL;
     IF EXISTS(SELECT 1 FROM klasse_connect_private.school_modem m
        JOIN klasse_connect_private.sms_event_preferences p ON p.escola_id=m.escola_id AND p.event_key=k AND p.enabled
        JOIN klasse_connect_private.sms_event_catalog c ON c.key=p.event_key AND c.implemented
        WHERE m.escola_id=school AND m.automation_enabled) THEN
       deadline:=least(n+interval '6 hours',(((n AT TIME ZONE 'Africa/Luanda')::date+1)::timestamp AT TIME ZONE 'Africa/Luanda'));
       BEGIN
        INSERT INTO klasse_connect_private.sms_audience_batches(id,escola_id,event_key,entity_id,source_version,session_id,turma_id,matricula_id,offering_id,captured_at,expires_at)
        VALUES(x,school,k,entity,src.source_version,src.session_id,src.turma_id,src.matricula_id,src.offering_id,n,deadline);
       EXCEPTION WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS err=RETURNED_SQLSTATE;
        INSERT INTO klasse_connect_private.sms_capture_recovery(escola_id,event_key,source_id,entity_id,source_version,session_id,turma_id,matricula_id,offering_id,captured_at,next_attempt_at,last_sqlstate)
         VALUES(school,k,x,entity,src.source_version,src.session_id,src.turma_id,src.matricula_id,src.offering_id,n,n,err)
         ON CONFLICT DO NOTHING;
        PERFORM klasse_connect_private.record_sms_prequeue_fault(school,k,'capture',err);
       END;
     END IF;
     RETURN NEW;
   END IF;
 END IF;
 DELETE FROM klasse_connect_private.sms_capture_recovery WHERE escola_id=school AND event_key=k AND entity_id=entity;
 UPDATE klasse_connect_private.sms_audience_batches SET invalidated_at=n
 WHERE escola_id=school AND event_key=k AND entity_id=entity AND invalidated_at IS NULL;
 IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
EXCEPTION WHEN OTHERS THEN
 PERFORM klasse_connect_private.record_sms_prequeue_fault(school,k,'capture',SQLSTATE);
 RAISE WARNING 'klasse_sms_audience_capture_failed: %, %',k,SQLSTATE;
 IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END $$;
REVOKE ALL ON FUNCTION klasse_connect_private.capture_sms_audience() FROM PUBLIC,anon,authenticated,service_role;

-- Bind updates to semantic transitions, not generic updated_at/no-op writes.
CREATE TRIGGER klasse_sms_exam_insert AFTER INSERT OR DELETE ON public.calendario_avaliacoes FOR EACH ROW EXECUTE FUNCTION klasse_connect_private.capture_sms_audience('exam.scheduled');
CREATE TRIGGER klasse_sms_exam_change AFTER UPDATE OF estado,published_at,data,inicio,fim,tipo,periodo_letivo_id ON public.calendario_avaliacoes FOR EACH ROW
 WHEN ((OLD.estado,OLD.published_at,OLD.data,OLD.inicio,OLD.fim,OLD.tipo,OLD.periodo_letivo_id) IS DISTINCT FROM (NEW.estado,NEW.published_at,NEW.data,NEW.inicio,NEW.fim,NEW.tipo,NEW.periodo_letivo_id))
 EXECUTE FUNCTION klasse_connect_private.capture_sms_audience('exam.scheduled');
CREATE TRIGGER klasse_sms_pauta_insert AFTER INSERT OR DELETE ON public.pautas_oficiais FOR EACH ROW EXECUTE FUNCTION klasse_connect_private.capture_sms_audience('results.published');
CREATE TRIGGER klasse_sms_pauta_change AFTER UPDATE OF status,generated_at,hash,pdf_path,tipo,periodo_letivo_id ON public.pautas_oficiais FOR EACH ROW
 WHEN ((OLD.status,OLD.generated_at,OLD.hash,OLD.pdf_path,OLD.tipo,OLD.periodo_letivo_id) IS DISTINCT FROM (NEW.status,NEW.generated_at,NEW.hash,NEW.pdf_path,NEW.tipo,NEW.periodo_letivo_id))
 EXECUTE FUNCTION klasse_connect_private.capture_sms_audience('results.published');
CREATE TRIGGER klasse_sms_review_insert AFTER INSERT OR DELETE ON public.reapreciacao_pedidos FOR EACH ROW EXECUTE FUNCTION klasse_connect_private.capture_sms_audience('review.decision');
CREATE TRIGGER klasse_sms_review_change AFTER UPDATE OF estado,decidido_em,decidido_por ON public.reapreciacao_pedidos FOR EACH ROW
 WHEN ((OLD.estado,OLD.decidido_em,OLD.decidido_por) IS DISTINCT FROM (NEW.estado,NEW.decidido_em,NEW.decidido_por))
 EXECUTE FUNCTION klasse_connect_private.capture_sms_audience('review.decision');
CREATE TRIGGER klasse_sms_schedule_insert AFTER INSERT OR DELETE ON public.horario_versoes FOR EACH ROW EXECUTE FUNCTION klasse_connect_private.capture_sms_audience('schedule.changed');
CREATE TRIGGER klasse_sms_schedule_change AFTER UPDATE OF status,publicado_em ON public.horario_versoes FOR EACH ROW
 WHEN ((OLD.status,OLD.publicado_em) IS DISTINCT FROM (NEW.status,NEW.publicado_em))
 EXECUTE FUNCTION klasse_connect_private.capture_sms_audience('schedule.changed');
CREATE TRIGGER klasse_sms_calendar_insert AFTER INSERT OR DELETE ON public.calendario_eventos FOR EACH ROW EXECUTE FUNCTION klasse_connect_private.capture_sms_audience('calendar.changed');
CREATE TRIGGER klasse_sms_calendar_change AFTER UPDATE OF tipo,data_inicio,data_fim,offering_id,source_template_id ON public.calendario_eventos FOR EACH ROW
 WHEN ((OLD.tipo,OLD.data_inicio,OLD.data_fim,OLD.offering_id,OLD.source_template_id) IS DISTINCT FROM (NEW.tipo,NEW.data_inicio,NEW.data_fim,NEW.offering_id,NEW.source_template_id))
 EXECUTE FUNCTION klasse_connect_private.capture_sms_audience('calendar.changed');
CREATE TRIGGER klasse_sms_notice_insert AFTER INSERT ON public.notices FOR EACH ROW EXECUTE FUNCTION klasse_connect_private.capture_sms_audience('announcement.published');
CREATE TRIGGER klasse_sms_notice_invalidate AFTER UPDATE OR DELETE ON public.notices FOR EACH ROW EXECUTE FUNCTION klasse_connect_private.capture_sms_audience('announcement.published','invalidate_only');

-- A target is the exact matrícula, not a phone copied into a batch.
-- Validate academic scope, publication, current contact, and recipient membership.
CREATE FUNCTION klasse_connect_private.sms_audience_recipient(p_school uuid,p_batch uuid,p_matricula uuid)
RETURNS TABLE(aluno_id uuid,phone text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT a.id,klasse_connect_private.angola_mobile(a.telefone_responsavel)
 FROM klasse_connect_private.sms_audience_batches b
 JOIN LATERAL klasse_connect_private.sms_audience_source(b.escola_id,b.event_key,b.entity_id) src ON
  src.source_version=b.source_version AND src.session_id=b.session_id
  AND src.turma_id IS NOT DISTINCT FROM b.turma_id AND src.matricula_id IS NOT DISTINCT FROM b.matricula_id
  AND src.offering_id IS NOT DISTINCT FROM b.offering_id
 JOIN public.matriculas m ON m.escola_id=b.escola_id AND m.id=p_matricula AND m.session_id=b.session_id
 JOIN public.turmas t ON t.escola_id=m.escola_id AND t.id=m.turma_id AND t.session_id=m.session_id AND t.ano_letivo_id=m.session_id AND t.status_validacao='ativo'
 JOIN public.alunos a ON a.escola_id=m.escola_id AND a.id=m.aluno_id
 WHERE b.escola_id=p_school AND b.id=p_batch AND b.invalidated_at IS NULL AND b.expires_at>statement_timestamp()
 AND m.status='ativo' AND m.ativo IS TRUE AND m.created_at<=b.captured_at
 AND (b.turma_id IS NULL OR b.turma_id=m.turma_id) AND (b.matricula_id IS NULL OR b.matricula_id=m.id)
 AND (b.event_key<>'results.published' OR EXISTS(
    SELECT 1 FROM public.pautas_oficiais p JOIN public.periodos_letivos pl ON pl.escola_id=p.escola_id AND pl.id=p.periodo_letivo_id
    WHERE p.escola_id=b.escola_id AND p.id=b.entity_id
    AND internal.klasse_grade_publication(b.escola_id,m.id,CASE WHEN p.tipo='anual' THEN 0 ELSE pl.numero::integer END)))
 AND (b.event_key<>'calendar.changed' OR EXISTS(
    SELECT 1 FROM public.school_education_offerings o JOIN public.anos_letivos y ON y.escola_id=o.escola_id AND y.id=m.session_id
    WHERE o.escola_id=b.escola_id AND o.course_id=t.curso_id AND o.status='active'
    AND (b.offering_id IS NULL OR b.offering_id=o.id)
    AND (SELECT count(*) FROM public.school_education_offerings oo WHERE oo.escola_id=o.escola_id AND oo.course_id=o.course_id AND oo.status='active')=1
    AND (y.ano<2026 OR EXISTS(SELECT 1 FROM public.calendario_templates cp WHERE cp.id=o.calendar_profile_id AND cp.ano_base=y.ano AND cp.is_oficial AND cp.estado='PUBLICADO'))))
 AND klasse_connect_private.student_sms_policy_allowed(b.escola_id,a.id,klasse_connect_private.angola_mobile(a.telefone_responsavel));
$$;
REVOKE ALL ON FUNCTION klasse_connect_private.sms_audience_recipient(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION klasse_connect_private.sms_audience_target_source(p_school uuid,p_event text,p_source uuid)
RETURNS TABLE(aluno_id uuid,phone text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT x.aluno_id,x.phone FROM klasse_connect_private.sms_audience_targets t
 JOIN klasse_connect_private.sms_audience_batches b ON b.escola_id=t.escola_id AND b.id=t.batch_id AND b.event_key=p_event
 CROSS JOIN LATERAL klasse_connect_private.sms_audience_recipient(t.escola_id,t.batch_id,t.matricula_id) x
 WHERE t.escola_id=p_school AND t.id=p_source;
$$;
REVOKE ALL ON FUNCTION klasse_connect_private.sms_audience_target_source(uuid,text,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Keyset pages: at most one event and 10 enrolments per existing worker claim.
-- No group-wide insert in source triggers. Same queue, caps, idempotency and START.
CREATE INDEX IF NOT EXISTS klasse_sms_matricula_audience_idx ON public.matriculas(escola_id,session_id,turma_id,id) WHERE status='ativo' AND ativo IS TRUE;
CREATE INDEX IF NOT EXISTS klasse_sms_matricula_session_idx ON public.matriculas(escola_id,session_id,id) WHERE status='ativo' AND ativo IS TRUE;
CREATE FUNCTION klasse_connect_private.discover_sms_audiences(p_school uuid)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE b record; m record; tid uuid; result jsonb; n timestamptz:=clock_timestamp(); d date:=(n AT TIME ZONE 'Africa/Luanda')::date;
 checked integer:=0; queued integer:=0; skipped integer:=0; last_id uuid; budget integer;
BEGIN
 PERFORM 1 FROM klasse_connect_private.school_modem WHERE escola_id=p_school AND automation_enabled FOR UPDATE;
 IF NOT FOUND THEN RETURN 0; END IF;
 budget:=klasse_connect_private.sms_daily_budget(p_school,d);
 IF budget=0 THEN RETURN 0; END IF;
 SELECT x.* INTO b FROM klasse_connect_private.sms_audience_batches x
 JOIN klasse_connect_private.sms_event_catalog e ON e.key=x.event_key AND e.implemented
 JOIN klasse_connect_private.sms_event_preferences p ON p.escola_id=x.escola_id AND p.event_key=x.event_key AND p.enabled
 WHERE x.escola_id=p_school AND x.completed_at IS NULL AND x.invalidated_at IS NULL AND x.expires_at>n
 AND klasse_connect_private.sms_event_budget(p_school,d,x.event_key)>0
 ORDER BY klasse_connect_private.sms_signal_priority(x.event_key),x.captured_at,x.id LIMIT 1 FOR UPDATE OF x SKIP LOCKED;
 IF NOT FOUND THEN RETURN 0; END IF;
 budget:=klasse_connect_private.sms_event_budget(p_school,d,b.event_key);
 IF NOT EXISTS(SELECT 1 FROM klasse_connect_private.sms_audience_source(p_school,b.event_key,b.entity_id) s
 WHERE s.source_version=b.source_version AND s.session_id=b.session_id) THEN
   UPDATE klasse_connect_private.sms_audience_batches SET invalidated_at=n WHERE id=b.id AND escola_id=p_school;
   RETURN 0;
 END IF;
 FOR m IN SELECT x.id FROM public.matriculas x
 WHERE x.escola_id=p_school AND x.session_id=b.session_id AND x.status='ativo' AND x.ativo IS TRUE
 AND (b.turma_id IS NULL OR b.turma_id=x.turma_id) AND (b.matricula_id IS NULL OR b.matricula_id=x.id)
 AND (b.after_matricula IS NULL OR x.id>b.after_matricula)
 ORDER BY x.id LIMIT 10 LOOP
   EXIT WHEN budget=0;
   checked:=checked+1;last_id:=m.id;
   IF NOT EXISTS(SELECT 1 FROM klasse_connect_private.sms_audience_recipient(p_school,b.id,m.id)) THEN skipped:=skipped+1;CONTINUE; END IF;
   INSERT INTO klasse_connect_private.sms_audience_targets(escola_id,batch_id,matricula_id)
   VALUES(p_school,b.id,m.id) ON CONFLICT(batch_id,matricula_id) DO NOTHING RETURNING id INTO tid;
   IF NOT FOUND THEN skipped:=skipped+1;CONTINUE; END IF;
   result:=klasse_connect_private.automation_enqueue(p_school,b.event_key,ARRAY[tid]);
   IF result->>'queued'='1' THEN queued:=queued+1;budget:=budget-1; ELSE skipped:=skipped+1; END IF;
 END LOOP;
 UPDATE klasse_connect_private.sms_audience_batches SET after_matricula=coalesce(last_id,after_matricula),
 completed_at=CASE WHEN checked<10 AND budget>0 THEN n ELSE NULL END,
 seen_count=seen_count+checked,queued_count=queued_count+queued,skipped_count=skipped_count+skipped
 WHERE escola_id=p_school AND id=b.id;
 RETURN queued;
END $$;
REVOKE ALL ON FUNCTION klasse_connect_private.discover_sms_audiences(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_connect_private.discover_sms_audiences(uuid) TO service_role;

CREATE OR REPLACE FUNCTION klasse_connect_private.automation_source(p_school uuid,p_event text,p_source uuid)
RETURNS TABLE(aluno_id uuid,phone text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT a.id,klasse_connect_private.angola_mobile(a.telefone_responsavel)
 FROM public.mensalidades d JOIN public.alunos a ON a.escola_id=d.escola_id AND a.id=d.aluno_id
 WHERE d.id=p_source AND d.escola_id=p_school
 AND ((p_event='tuition.due_3d' AND d.data_vencimento=(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date+3)
 OR (p_event='tuition.overdue' AND d.data_vencimento=(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date-1))
 AND lower(d.status::text) IN ('pendente','pago_parcial') AND coalesce(d.valor_previsto,d.valor,0)>coalesce(d.valor_pago_total,0)
 AND EXISTS(SELECT 1 FROM public.matriculas m WHERE m.escola_id=d.escola_id AND m.aluno_id=a.id AND m.ano_letivo::text=d.ano_letivo
 AND (lower(coalesce(m.status::text,'')) IN ('ativo','ativa','active') OR m.ativo IS TRUE))
 AND EXISTS(SELECT 1 FROM public.school_operating_profiles p WHERE p.school_id=d.escola_id AND p.status='active' AND p.finance_model='tuition'
 AND p.effective_from<=(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date AND (p.effective_until IS NULL OR p.effective_until>=(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date))
 UNION ALL
 SELECT o.aluno_id,o.phone FROM klasse_connect_private.operational_sms_source(p_school,p_event,p_source) o
 WHERE p_event IN ('payment.confirmed','receipt.available','attendance.absence','attendance.limit','enrollment.confirmed')
 UNION ALL
 SELECT x.aluno_id,x.phone FROM klasse_connect_private.secretary_sms_source(p_school,p_event,p_source) x
 WHERE p_event IN ('document.available','service.completed')
 UNION ALL
 SELECT b.aluno_id,b.phone FROM klasse_connect_private.scholarship_sms_source(p_school,p_source) b
 WHERE p_event='scholarship.changed'
 UNION ALL
 SELECT w.aluno_id,w.phone FROM klasse_connect_private.renewal_sms_source(p_school,p_source) w
 WHERE p_event='enrollment.renewal'
 UNION ALL
 SELECT x.aluno_id,x.phone FROM klasse_connect_private.sms_audience_target_source(p_school,p_event,p_source) x
 WHERE p_event IN ('exam.scheduled','results.published','review.decision','schedule.changed','calendar.changed','announcement.published');
$$;




-- Candidate adapters; do not enable until fixture, real-schema and capacity gates pass.

-- SOURCE: teacher_automations.sql SHA256 23865d02e77e799bf5c71f154f3574df1a0e125c1df7bf0d1d8439ae67ca963e
-- Candidate after audience_automations.sql. A professor is not a student.
ALTER TABLE klasse_connect_private.sms_outbox ADD COLUMN origin_professor uuid;
ALTER TABLE klasse_connect_private.sms_outbox DROP CONSTRAINT sms_outbox_origin_contract;
ALTER TABLE klasse_connect_private.sms_outbox DROP CONSTRAINT sms_candidate_event_domain;
ALTER TABLE klasse_connect_private.sms_outbox ADD CONSTRAINT sms_outbox_origin_contract CHECK (
 CASE WHEN origin_kind='automation' THEN
  (origin_matricula IS NULL AND num_nonnulls(origin_aluno,origin_candidatura,origin_professor)=1 AND origin_day IS NOT NULL AND consent_at IS NULL AND NOT is_test) IS TRUE
 WHEN origin_kind='finance_charge' THEN
  (origin_matricula IS NOT NULL AND origin_aluno IS NOT NULL AND origin_candidatura IS NULL AND origin_professor IS NULL AND origin_day IS NOT NULL AND consent_at IS NOT NULL AND NOT is_test) IS TRUE
 WHEN origin_kind IS NULL THEN origin_matricula IS NULL AND origin_aluno IS NULL AND origin_candidatura IS NULL AND origin_professor IS NULL AND origin_day IS NULL AND consent_at IS NULL
 ELSE false END);
ALTER TABLE klasse_connect_private.sms_outbox ADD CONSTRAINT sms_automation_event_domain CHECK (
 CASE WHEN origin_kind='automation' THEN
 ((origin_candidatura IS NOT NULL)=(automation_event IN ('admission.decision','admission.documents'))
 AND (origin_professor IS NOT NULL)=(automation_event='teacher.assignment')) IS TRUE
 ELSE origin_candidatura IS NULL AND origin_professor IS NULL END);
ALTER TABLE klasse_connect_private.sms_contact_opt_out DROP CONSTRAINT sms_contact_opt_out_subject_kind_check;
ALTER TABLE klasse_connect_private.sms_contact_opt_out ADD CHECK(subject_kind IN ('student','candidate','teacher'));

CREATE TABLE klasse_connect_private.sms_teacher_assignments (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 escola_id uuid NOT NULL REFERENCES public.escolas(id) ON DELETE CASCADE,
 turma_disciplina_id uuid NOT NULL,
 professor_id uuid NOT NULL,
 captured_at timestamptz NOT NULL,
 invalidated_at timestamptz
);
ALTER TABLE klasse_connect_private.sms_teacher_assignments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE klasse_connect_private.sms_teacher_assignments FROM PUBLIC,anon,authenticated,service_role;
CREATE UNIQUE INDEX sms_teacher_assignment_current ON klasse_connect_private.sms_teacher_assignments(escola_id,turma_disciplina_id) WHERE invalidated_at IS NULL;

-- Capture only the primary assignment transition, then validate the shared link
-- and published curriculum after the enclosing assignment transaction commits.
CREATE FUNCTION klasse_connect_private.capture_teacher_assignment_sms()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE k constant text:='teacher.assignment'; x uuid:=gen_random_uuid(); n timestamptz:=clock_timestamp(); err text;
BEGIN
 IF TG_OP IN ('UPDATE','DELETE') THEN
   IF TG_OP='UPDATE' AND (NEW.escola_id,NEW.id,NEW.professor_id,NEW.turma_id,NEW.curso_matriz_id) IS NOT DISTINCT FROM
      (OLD.escola_id,OLD.id,OLD.professor_id,OLD.turma_id,OLD.curso_matriz_id) THEN RETURN NEW; END IF;
   DELETE FROM klasse_connect_private.sms_capture_recovery WHERE escola_id=OLD.escola_id AND event_key=k AND entity_id=OLD.id;
   UPDATE klasse_connect_private.sms_teacher_assignments SET invalidated_at=n
   WHERE escola_id=OLD.escola_id AND turma_disciplina_id=OLD.id AND invalidated_at IS NULL;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 IF NEW.professor_id IS NULL OR NOT EXISTS(SELECT 1 FROM klasse_connect_private.school_modem m
  JOIN klasse_connect_private.sms_event_preferences p ON p.escola_id=m.escola_id AND p.event_key=k AND p.enabled
  JOIN klasse_connect_private.sms_event_catalog e ON e.key=p.event_key AND e.implemented
  WHERE m.escola_id=NEW.escola_id AND m.automation_enabled) THEN RETURN NEW; END IF;
 BEGIN
  INSERT INTO klasse_connect_private.sms_teacher_assignments(id,escola_id,turma_disciplina_id,professor_id,captured_at)
  VALUES(x,NEW.escola_id,NEW.id,NEW.professor_id,n);
 EXCEPTION WHEN OTHERS THEN
  GET STACKED DIAGNOSTICS err=RETURNED_SQLSTATE;
  INSERT INTO klasse_connect_private.sms_capture_recovery(escola_id,event_key,source_id,entity_id,source_version,professor_id,captured_at,next_attempt_at,last_sqlstate)
   VALUES(NEW.escola_id,k,x,NEW.id,md5(jsonb_build_array(NEW.professor_id,NEW.turma_id,NEW.curso_matriz_id)::text),NEW.professor_id,n,n,err)
   ON CONFLICT DO NOTHING;
  PERFORM klasse_connect_private.record_sms_prequeue_fault(NEW.escola_id,k,'capture',err);
  RETURN NEW;
 END;
 PERFORM klasse_connect_private.capture_sms_signal(NEW.escola_id,k,x);
 RETURN NEW;
EXCEPTION WHEN OTHERS THEN
 PERFORM klasse_connect_private.record_sms_prequeue_fault(CASE WHEN TG_OP='DELETE' THEN OLD.escola_id ELSE NEW.escola_id END,'teacher.assignment','capture',SQLSTATE);
 RAISE WARNING 'klasse_sms_teacher_capture_failed: %',SQLSTATE;
 IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END $$;
REVOKE ALL ON FUNCTION klasse_connect_private.capture_teacher_assignment_sms() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER klasse_sms_teacher_assignment AFTER INSERT OR UPDATE OF professor_id,escola_id,turma_id,curso_matriz_id OR DELETE ON public.turma_disciplinas
 FOR EACH ROW EXECUTE FUNCTION klasse_connect_private.capture_teacher_assignment_sms();

CREATE FUNCTION klasse_connect_private.teacher_sms_recipient(p_school uuid,p_source uuid)
RETURNS TABLE(professor_id uuid,phone text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT p.id,klasse_connect_private.angola_mobile(te.telefone_principal)
 FROM klasse_connect_private.sms_teacher_assignments s
 JOIN public.turma_disciplinas td ON td.escola_id=s.escola_id AND td.id=s.turma_disciplina_id AND td.professor_id=s.professor_id
 JOIN public.turmas t ON t.escola_id=td.escola_id AND t.id=td.turma_id AND t.status_validacao='ativo'
 JOIN public.anos_letivos y ON y.escola_id=t.escola_id AND y.id=t.session_id AND y.id=t.ano_letivo_id AND y.ativo
 JOIN public.curso_matriz cm ON cm.escola_id=td.escola_id AND cm.id=td.curso_matriz_id AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id AND cm.ativo
 JOIN public.curso_curriculos cc ON cc.escola_id=cm.escola_id AND cc.id=cm.curso_curriculo_id AND cc.ano_letivo_id=y.id AND cc.status='published'
 JOIN public.professores p ON p.escola_id=td.escola_id AND p.id=td.professor_id
 JOIN public.teachers te ON te.escola_id=p.escola_id AND te.profile_id=p.profile_id
 JOIN public.profiles pr ON pr.user_id=p.profile_id AND pr.deleted_at IS NULL
 WHERE s.escola_id=p_school AND s.id=p_source AND s.invalidated_at IS NULL
 AND s.captured_at>statement_timestamp()-interval '6 hours'
 AND (s.captured_at AT TIME ZONE 'Africa/Luanda')::date=(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date
 AND (SELECT count(*) FROM public.teachers x WHERE x.escola_id=p.escola_id AND x.profile_id=p.profile_id)=1
 AND (SELECT count(*) FROM public.professores x WHERE x.escola_id=p.escola_id AND x.profile_id=p.profile_id)=1
 AND EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=p.escola_id AND eu.user_id=p.profile_id
 AND eu.tenant_type::text='k12' AND coalesce(eu.papel::text,eu.role::text) IN ('professor','teacher'))
 AND EXISTS(SELECT 1 FROM public.turma_disciplinas_professores x WHERE x.escola_id=td.escola_id AND x.turma_id=t.id AND x.disciplina_id=cm.disciplina_id AND x.professor_id=p.id)
 AND NOT EXISTS(SELECT 1 FROM public.turma_disciplinas_professores x WHERE x.escola_id=td.escola_id AND x.turma_id=t.id AND x.disciplina_id=cm.disciplina_id AND x.professor_id IS DISTINCT FROM p.id)
 AND NOT EXISTS(SELECT 1 FROM klasse_connect_private.sms_contact_opt_out x WHERE x.escola_id=p.escola_id AND x.subject_kind='teacher' AND x.subject_id=p.id)
 AND klasse_connect_private.angola_mobile(te.telefone_principal) IS NOT NULL;
$$;
REVOKE ALL ON FUNCTION klasse_connect_private.teacher_sms_recipient(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Trusted refusal ingestion only; no consent form or arbitrary number.
CREATE FUNCTION klasse_connect_private.record_teacher_sms_refusal(p_school uuid,p_teacher uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM 1 FROM klasse_connect_private.school_modem WHERE escola_id=p_school FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM public.professores p WHERE p.escola_id=p_school AND p.id=p_teacher) THEN RETURN false; END IF;
 INSERT INTO klasse_connect_private.sms_contact_opt_out(escola_id,subject_kind,subject_id)
 VALUES(p_school,'teacher',p_teacher) ON CONFLICT DO NOTHING;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION klasse_connect_private.record_teacher_sms_refusal(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_connect_private.record_teacher_sms_refusal(uuid,uuid) TO service_role;
CREATE FUNCTION public.klasse_sms_record_teacher_refusal(p_school uuid,p_teacher uuid)
RETURNS boolean LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT klasse_connect_private.record_teacher_sms_refusal(p_school,p_teacher)
$$;
REVOKE ALL ON FUNCTION public.klasse_sms_record_teacher_refusal(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_sms_record_teacher_refusal(uuid,uuid) TO service_role;

CREATE FUNCTION klasse_connect_private.automation_dispatch_recipient(p_school uuid,p_event text,p_source uuid)
RETURNS TABLE(aluno_id uuid,candidatura_id uuid,professor_id uuid,phone text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT x.aluno_id,x.candidatura_id,NULL::uuid,x.phone
 FROM klasse_connect_private.automation_recipient(p_school,p_event,p_source) x WHERE p_event<>'teacher.assignment'
 UNION ALL
 SELECT NULL::uuid,NULL::uuid,x.professor_id,x.phone
 FROM klasse_connect_private.teacher_sms_recipient(p_school,p_source) x WHERE p_event='teacher.assignment';
$$;
REVOKE ALL ON FUNCTION klasse_connect_private.automation_dispatch_recipient(uuid,text,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION klasse_connect_private.automation_still_valid(p_school uuid,p_job uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM klasse_connect_private.sms_outbox o
 JOIN klasse_connect_private.school_modem m ON m.escola_id=o.escola_id AND m.automation_enabled
 JOIN klasse_connect_private.sms_event_catalog e ON e.key=o.automation_event AND e.implemented
 JOIN klasse_connect_private.sms_event_preferences p ON p.escola_id=o.escola_id AND p.event_key=e.key AND p.enabled
 CROSS JOIN LATERAL klasse_connect_private.automation_dispatch_recipient(o.escola_id,e.key,o.automation_source) s
 WHERE o.escola_id=p_school AND o.id=p_job AND o.origin_kind='automation'
 AND s.aluno_id IS NOT DISTINCT FROM o.origin_aluno
 AND s.candidatura_id IS NOT DISTINCT FROM o.origin_candidatura
 AND s.professor_id IS NOT DISTINCT FROM o.origin_professor
 AND s.phone=o.destination AND o.automation_basis='school_policy');
$$;
CREATE OR REPLACE FUNCTION klasse_connect_private.automation_enqueue(p_school uuid,p_event text,p_sources uuid[])
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE m klasse_connect_private.school_modem%ROWTYPE; e klasse_connect_private.sms_event_catalog%ROWTYPE;
 s uuid; r record; j uuid;
 n timestamptz:=statement_timestamp(); d date:=(n AT TIME ZONE 'Africa/Luanda')::date;
 added integer:=0; skipped integer:=0; budget integer;
BEGIN
 IF p_school IS NULL OR p_event IS NULL OR p_sources IS NULL OR cardinality(p_sources) NOT BETWEEN 1 AND 100
 THEN RAISE EXCEPTION 'INVALID_BATCH' USING ERRCODE='22023'; END IF;
 SELECT * INTO m FROM klasse_connect_private.school_modem WHERE escola_id=p_school FOR UPDATE;
 IF NOT FOUND OR NOT m.automation_enabled THEN RETURN jsonb_build_object('queued',0,'skipped',cardinality(p_sources)); END IF;
 SELECT * INTO e FROM klasse_connect_private.sms_event_catalog WHERE key=p_event AND implemented;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM klasse_connect_private.sms_event_preferences WHERE escola_id=p_school AND event_key=p_event AND enabled)
 THEN RETURN jsonb_build_object('queued',0,'skipped',cardinality(p_sources)); END IF;
 budget:=klasse_connect_private.sms_event_budget(p_school,d,p_event);
 FOR s IN SELECT DISTINCT x FROM unnest(p_sources) x WHERE x IS NOT NULL ORDER BY x LOOP
   IF budget=0 THEN skipped:=skipped+1; CONTINUE; END IF;
   SELECT * INTO r FROM klasse_connect_private.automation_dispatch_recipient(p_school,p_event,s);
   IF NOT FOUND OR r.phone IS NULL THEN skipped:=skipped+1; CONTINUE; END IF;
   IF EXISTS(SELECT 1 FROM klasse_connect_private.sms_outbox o WHERE o.escola_id=p_school AND (
      (o.origin_kind='automation' AND o.automation_event=p_event AND (o.automation_source=s OR (o.destination=r.phone AND o.origin_day=d)))
      OR (p_event='tuition.overdue' AND o.origin_kind='finance_charge' AND o.origin_aluno=r.aluno_id AND o.origin_day=d)))
   THEN skipped:=skipped+1; CONTINUE; END IF;
   j:=public.klasse_sms_enqueue(p_school,gen_random_uuid(),r.phone,e.body,least(n+interval '6 hours',((d+1)::timestamp AT TIME ZONE 'Africa/Luanda')));
   UPDATE klasse_connect_private.sms_outbox SET origin_kind='automation',origin_aluno=r.aluno_id,origin_candidatura=r.candidatura_id,origin_professor=r.professor_id,origin_day=d,
      automation_event=p_event,automation_source=s,automation_basis='school_policy'
   WHERE escola_id=p_school AND id=j;
   added:=added+1;budget:=budget-1;
 END LOOP;
 RETURN jsonb_build_object('queued',added,'skipped',skipped);
END $$;


-- Candidate remains unavailable outside disposable tests until homologated.

-- SOURCE: observability.sql SHA256 dedc45a2d95efc0e132805c43e221238a44ef2fd91a945bca941a3444647589d
-- School-scoped operational diagnostics, after all source adapters.
CREATE INDEX sms_signal_school_recent_idx ON klasse_connect_private.sms_source_signals(escola_id,captured_at DESC);
CREATE FUNCTION klasse_connect_private.sms_school_health(p_school uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT jsonb_build_object(
 'school_id',e.id,'school_name',e.nome,
 'modem_status',CASE WHEN m.escola_id IS NULL THEN 'unbound'
 WHEN h.ready>0 THEN 'ready' WHEN h.online=0 THEN 'offline'
 WHEN h.wrong_fingerprint>0 THEN 'fingerprint_mismatch'
 WHEN h.absent>0 THEN 'modem_absent' ELSE 'modem_not_ready' END,
 'last_seen_at',h.last_seen,'hosts_online',h.online,'hosts_paired',h.paired,
 'automation_enabled',coalesce(m.automation_enabled,false),
 'daily_limit',m.automation_daily_limit,'priority_reserve_percent',m.automation_priority_reserve_percent,
 'normal_remaining',klasse_connect_private.sms_school_remaining(e.id,(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date),'daily_remaining',klasse_connect_private.sms_school_remaining(e.id,(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date),
 'queue_pending',q.pending+mb.pending,'oldest_pending_at',least(q.oldest_pending,mb.oldest_pending),
 'not_sent_24h',q.not_sent+mb.not_sent,'uncertain_24h',q.uncertain,'expired_24h',q.expired+mb.expired,
 'accepted_24h',q.accepted,'invalidated_24h',q.invalidated,
 'signal_failed_24h',s.failed,'signal_retrying_24h',s.retrying,'prequeue_failed_24h',f.total,
 'capture_recovery_pending',r.pending,'capture_recovery_exhausted',r.exhausted)
 FROM public.escolas e LEFT JOIN klasse_connect_private.school_modem m ON m.escola_id=e.id
 CROSS JOIN LATERAL (
 SELECT count(*) FILTER(WHERE g.paired_at IS NOT NULL) AS paired,
 count(*) FILTER(WHERE g.paired_at IS NOT NULL AND g.last_seen_at>statement_timestamp()-interval '90 seconds') AS online,
 count(*) FILTER(WHERE g.paired_at IS NOT NULL AND g.last_seen_at>statement_timestamp()-interval '90 seconds' AND g.modem_state='ready_for_test' AND g.modem_fingerprint=m.fingerprint) AS ready,
 count(*) FILTER(WHERE g.paired_at IS NOT NULL AND g.last_seen_at>statement_timestamp()-interval '90 seconds' AND g.modem_state='ready_for_test' AND g.modem_fingerprint IS DISTINCT FROM m.fingerprint) AS wrong_fingerprint,
 count(*) FILTER(WHERE g.paired_at IS NOT NULL AND g.last_seen_at>statement_timestamp()-interval '90 seconds' AND g.modem_state='absent') AS absent,
 max(g.last_seen_at) AS last_seen FROM klasse_connect_private.gateways g WHERE g.escola_id=e.id AND g.revoked_at IS NULL
 ) h
 CROSS JOIN LATERAL (
 SELECT count(*) FILTER(WHERE o.state IN ('queued','leased') AND o.expires_at>statement_timestamp() OR o.state='sending') AS pending,
 min(o.created_at) FILTER(WHERE o.state IN ('queued','leased') AND o.expires_at>statement_timestamp() OR o.state='sending') AS oldest_pending,
 count(*) FILTER(WHERE o.created_at>=statement_timestamp()-interval '24 hours' AND o.state='not_sent' AND o.failure_reason IS DISTINCT FROM 'business_invalidated') AS not_sent,
 count(*) FILTER(WHERE o.created_at>=statement_timestamp()-interval '24 hours' AND o.state='uncertain') AS uncertain,
 count(*) FILTER(WHERE o.created_at>=statement_timestamp()-interval '24 hours' AND o.state IN ('queued','leased') AND o.expires_at<=statement_timestamp()) AS expired,
 count(*) FILTER(WHERE o.created_at>=statement_timestamp()-interval '24 hours' AND o.state='accepted') AS accepted,
 count(*) FILTER(WHERE o.created_at>=statement_timestamp()-interval '24 hours' AND o.failure_reason='business_invalidated') AS invalidated
 FROM klasse_connect_private.sms_outbox o WHERE o.escola_id=e.id
 AND (o.created_at>=statement_timestamp()-interval '24 hours' OR o.state IN ('queued','leased','sending') AND (o.expires_at>statement_timestamp() OR o.state='sending'))
 ) q
 CROSS JOIN LATERAL klasse_connect_private.sms_manual_backlog(e.id) mb
 CROSS JOIN LATERAL (
 SELECT count(*) FILTER(WHERE outcome='failed') AS failed,count(*) FILTER(WHERE processed_at IS NULL AND attempts>0) AS retrying
 FROM klasse_connect_private.sms_source_signals WHERE escola_id=e.id AND captured_at>=statement_timestamp()-interval '24 hours'
 ) s
 CROSS JOIN LATERAL (SELECT count(*) AS total FROM klasse_connect_private.sms_prequeue_faults f WHERE f.escola_id=e.id AND f.occurred_at>=statement_timestamp()-interval '24 hours') f
 CROSS JOIN LATERAL (SELECT count(*) FILTER(WHERE attempts<5) AS pending,count(*) FILTER(WHERE attempts=5) AS exhausted
 FROM klasse_connect_private.sms_capture_recovery WHERE escola_id=e.id) r
 WHERE e.id=p_school AND (m.escola_id IS NOT NULL OR h.paired>0);
$$;
REVOKE ALL ON FUNCTION klasse_connect_private.sms_school_health(uuid) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION klasse_connect_private.sms_super_admin_diagnostics(p_school uuid,p_after uuid,p_limit integer)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE items jsonb; history jsonb; health jsonb; n timestamptz:=statement_timestamp();
BEGIN
 IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 25 OR (p_school IS NOT NULL AND p_after IS NOT NULL) THEN
 RAISE EXCEPTION 'INVALID_DIAGNOSTICS_FILTER' USING ERRCODE='22023'; END IF;
 IF p_school IS NULL THEN
   WITH candidates AS (
     SELECT escola_id FROM klasse_connect_private.school_modem WHERE p_after IS NULL OR escola_id>p_after
     UNION
     SELECT escola_id FROM klasse_connect_private.gateways WHERE paired_at IS NOT NULL AND revoked_at IS NULL AND (p_after IS NULL OR escola_id>p_after)
   ), page AS (SELECT escola_id FROM candidates ORDER BY escola_id LIMIT p_limit+1)
   SELECT jsonb_build_object('schools',coalesce(jsonb_agg(klasse_connect_private.sms_school_health(escola_id) ORDER BY escola_id) FILTER(WHERE rn<=p_limit),'[]'::jsonb),
   'next_cursor',CASE WHEN count(*)>p_limit THEN (array_agg(escola_id ORDER BY escola_id))[p_limit] END,'as_of',n)
   INTO items FROM (SELECT escola_id,row_number() OVER(ORDER BY escola_id) rn FROM page) x;
   RETURN items;
 END IF;
 health:=klasse_connect_private.sms_school_health(p_school);
 IF health IS NULL THEN RETURN NULL; END IF;
 -- Explicit projection: no destination, body, token, lease or student ID.
 WITH incidents AS (
 SELECT o.id::text AS id,coalesce(o.automation_event,CASE WHEN o.is_test THEN 'sms.test' WHEN o.origin_kind='finance_charge' THEN 'finance.charge' ELSE 'sms.manual' END) AS operation,
 CASE WHEN o.failure_reason='business_invalidated' THEN 'start'
 WHEN o.failure_reason='orphaned_sending' THEN 'reconciliation'
 WHEN o.state IN ('queued','leased') THEN 'queue' ELSE 'ack' END AS stage,
 coalesce(o.diagnostic_reason,o.failure_reason,CASE WHEN o.state IN ('queued','leased') THEN 'expired' ELSE 'unknown' END) AS reason,
 CASE WHEN o.state IN ('queued','leased') THEN 'expired' ELSE o.state END AS status,
 coalesce(o.finished_at,o.expires_at) AS occurred_at,NULL::text AS sqlstate,0::smallint AS attempts,o.modem_code
 FROM klasse_connect_private.sms_outbox o WHERE o.escola_id=p_school AND o.created_at>=n-interval '24 hours'
 AND (o.state IN ('not_sent','uncertain') OR o.state IN ('queued','leased') AND o.expires_at<=n)
 UNION ALL
 SELECT s.source_id::text,s.event_key,'enqueue',CASE WHEN s.outcome='failed' THEN 'signal_failed' ELSE 'signal_retrying' END,
 CASE WHEN s.outcome='failed' THEN 'failed' ELSE 'retrying' END,coalesce(s.processed_at,s.captured_at),s.last_sqlstate,s.attempts,NULL::text
 FROM klasse_connect_private.sms_source_signals s WHERE s.escola_id=p_school AND s.captured_at>=n-interval '24 hours'
 AND (s.outcome='failed' OR s.processed_at IS NULL AND s.attempts>0)
 UNION ALL
 SELECT f.id::text,f.operation,f.stage,'prequeue_fault','failed',f.occurred_at,f.sqlstate,0::smallint,NULL::text
 FROM klasse_connect_private.sms_prequeue_faults f WHERE f.escola_id=p_school AND f.occurred_at>=n-interval '24 hours'
 UNION ALL
 SELECT r.source_id::text,r.event_key,'capture',CASE WHEN r.attempts=5 THEN 'capture_recovery_exhausted' ELSE 'capture_recovery_pending' END,
 CASE WHEN r.attempts=5 THEN 'failed' ELSE 'retrying' END,r.captured_at,r.last_sqlstate,r.attempts,NULL::text
 FROM klasse_connect_private.sms_capture_recovery r WHERE r.escola_id=p_school AND r.captured_at>=n-interval '24 hours'
 )
 SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY occurred_at DESC,id,operation,stage,reason),'[]'::jsonb) INTO items FROM
 (SELECT * FROM incidents ORDER BY occurred_at DESC,id,operation,stage,reason LIMIT 50) x;
 -- Bounded recent transition history, independent of the current job state.
 SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY occurred_at DESC,transition_id DESC),'[]'::jsonb) INTO history
 FROM (
  SELECT t.id::text AS transition_id,t.job_id,t.gateway_id,t.lease_epoch::text AS epoch,
    coalesce(o.automation_event,CASE WHEN o.is_test THEN 'sms.test' WHEN o.origin_kind='finance_charge' THEN 'finance.charge' ELSE 'sms.manual' END) AS operation,
    t.previous_state,t.state,t.reason,t.modem_code,t.occurred_at
  FROM klasse_connect_private.sms_transitions t
  LEFT JOIN klasse_connect_private.sms_outbox o ON o.escola_id=t.escola_id AND o.id=t.job_id
  WHERE t.escola_id=p_school AND t.occurred_at>=n-interval '24 hours'
  ORDER BY t.occurred_at DESC,t.id DESC LIMIT 50
 ) x;
 RETURN jsonb_build_object('school',health,'incidents',items,'transitions',history,'as_of',n);
END $$;
REVOKE ALL ON FUNCTION klasse_connect_private.sms_super_admin_diagnostics(uuid,uuid,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_connect_private.sms_super_admin_diagnostics(uuid,uuid,integer) TO service_role;
CREATE FUNCTION public.klasse_sms_super_admin_diagnostics(p_school uuid DEFAULT NULL,p_after uuid DEFAULT NULL,p_limit integer DEFAULT 20)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT klasse_connect_private.sms_super_admin_diagnostics(p_school,p_after,p_limit);
$$;
REVOKE ALL ON FUNCTION public.klasse_sms_super_admin_diagnostics(uuid,uuid,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_sms_super_admin_diagnostics(uuid,uuid,integer) TO service_role;
-- Candidate retention for technical telemetry only; never delete business
-- idempotency, source signals, outbox payloads, or uncertain job evidence.
CREATE INDEX sms_transitions_retention_idx ON klasse_connect_private.sms_transitions(occurred_at,id);
CREATE INDEX sms_prequeue_fault_retention_idx ON klasse_connect_private.sms_prequeue_faults(occurred_at,id);
-- Singleton pause gate serializes cleanup and allows preservation for investigation.
CREATE TABLE klasse_connect_private.sms_retention_control (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 enabled boolean NOT NULL DEFAULT true,
 last_run_at timestamptz,
 last_result jsonb
);
INSERT INTO klasse_connect_private.sms_retention_control(singleton) VALUES(true);
ALTER TABLE klasse_connect_private.sms_retention_control ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE klasse_connect_private.sms_retention_control FROM PUBLIC,anon,authenticated,service_role;
CREATE INDEX sms_capture_recovery_retention_idx ON klasse_connect_private.sms_capture_recovery(captured_at,escola_id,event_key,source_id);

CREATE FUNCTION klasse_connect_private.cleanup_sms_telemetry()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE n timestamptz:=clock_timestamp(); a integer; b integer; c integer; d integer; result jsonb; active boolean;
BEGIN
 SELECT enabled INTO active FROM klasse_connect_private.sms_retention_control WHERE singleton FOR UPDATE SKIP LOCKED;
 IF NOT FOUND OR active IS DISTINCT FROM true THEN RETURN jsonb_build_object('skipped',true); END IF;
 WITH old AS (
  SELECT t.id FROM klasse_connect_private.sms_transitions t
  WHERE t.occurred_at<n-interval '90 days' AND NOT EXISTS(
   SELECT 1 FROM klasse_connect_private.sms_outbox o WHERE o.id=t.job_id AND o.escola_id=t.escola_id
   AND o.state IN ('queued','leased','sending','uncertain'))
  ORDER BY t.occurred_at,t.id LIMIT 500 FOR UPDATE OF t SKIP LOCKED
 ) DELETE FROM klasse_connect_private.sms_transitions t USING old WHERE t.id=old.id;
 GET DIAGNOSTICS a=ROW_COUNT;
 WITH old AS (
  SELECT id FROM klasse_connect_private.sms_prequeue_faults WHERE occurred_at<n-interval '90 days'
  ORDER BY occurred_at,id LIMIT 500 FOR UPDATE SKIP LOCKED
 ) DELETE FROM klasse_connect_private.sms_prequeue_faults f USING old WHERE f.id=old.id;
 GET DIAGNOSTICS b=ROW_COUNT;
 WITH old AS (
  SELECT escola_id,event_key,source_id FROM klasse_connect_private.sms_capture_recovery WHERE captured_at<n-interval '90 days'
  ORDER BY captured_at,escola_id,event_key,source_id LIMIT 500 FOR UPDATE SKIP LOCKED
 ) DELETE FROM klasse_connect_private.sms_capture_recovery r USING old
 WHERE r.escola_id=old.escola_id AND r.event_key=old.event_key AND r.source_id=old.source_id;
 GET DIAGNOSTICS c=ROW_COUNT;
 WITH old AS (
  SELECT scope,key FROM public.public_rate_limits WHERE scope IN ('klasse_connect_ip_ack','klasse_connect_ip_pair','klasse_connect_ip_work','klasse_connect_device_ack','klasse_connect_device_pair','klasse_connect_device_work')
  AND updated_at<n-interval '7 days' AND (blocked_until IS NULL OR blocked_until<n)
  ORDER BY updated_at,scope,key LIMIT 500 FOR UPDATE SKIP LOCKED
 ) DELETE FROM public.public_rate_limits r USING old WHERE r.scope=old.scope AND r.key=old.key;
 GET DIAGNOSTICS d=ROW_COUNT;
 result:=jsonb_build_object('transitions',a,'faults',b,'recoveries',c,'rate_limits',d);
 UPDATE klasse_connect_private.sms_retention_control SET last_run_at=clock_timestamp(),last_result=result WHERE singleton;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION klasse_connect_private.cleanup_sms_telemetry() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_connect_private.cleanup_sms_telemetry() TO service_role;
CREATE FUNCTION public.klasse_connect_cleanup_telemetry()
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT klasse_connect_private.cleanup_sms_telemetry();
$$;
REVOKE ALL ON FUNCTION public.klasse_connect_cleanup_telemetry() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_connect_cleanup_telemetry() TO service_role;
-- Platform-only pause; wait for a running batch to commit before acknowledging.
CREATE FUNCTION klasse_connect_private.set_sms_retention(p_enabled boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF p_enabled IS NULL THEN RAISE EXCEPTION 'INVALID_RETENTION_SWITCH' USING ERRCODE='22023'; END IF;
 UPDATE klasse_connect_private.sms_retention_control SET enabled=p_enabled WHERE singleton;
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION klasse_connect_private.set_sms_retention(boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_connect_private.set_sms_retention(boolean) TO service_role;
CREATE FUNCTION public.klasse_connect_set_retention(p_enabled boolean)
RETURNS boolean LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT klasse_connect_private.set_sms_retention(p_enabled);
$$;
REVOKE ALL ON FUNCTION public.klasse_connect_set_retention(boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_connect_set_retention(boolean) TO service_role;
-- Existing Supabase pg_cron, no extra Vercel cron or external service.
-- Installs only when the candidate migration is applied. Fixture has no pg_cron.
DO $$
BEGIN
 IF to_regprocedure('cron.schedule(text,text,text)') IS NOT NULL THEN
  EXECUTE $sql$SELECT cron.schedule('klasse-connect-telemetry-retention','17 * * * *','SELECT public.klasse_connect_cleanup_telemetry();')$sql$;
 END IF;
END $$;

-- SOURCE: renewal_raa_parity.sql SHA256 020da55b9415077e5af43846af5a6bc0005a5dcf4d6c37720c4c797ac90b56d2
-- Reviewed candidate: separate existing historical RAA data predicates from caller authorization.
-- Never remove historical locks, ratification, note evidence or tenant checks.
-- Fail closed if the installed definitions drifted since the read-only review.
DO $preflight$
BEGIN
 IF (SELECT md5(p.prosrc) FROM pg_proc p WHERE p.oid=to_regprocedure('public.balcao_origem_percurso_elegivel(uuid,uuid)')) IS DISTINCT FROM 'ae7708460adc46a141958115835aeaca' THEN
  RAISE EXCEPTION 'RAA_PARITY_BASELINE_CHANGED: balcao_origem_percurso_elegivel' USING ERRCODE='55000';
 END IF;
 IF (SELECT md5(p.prosrc) FROM pg_proc p WHERE p.oid=to_regprocedure('public.curtume_2025_notas_conferidas_validas(uuid,uuid)')) IS DISTINCT FROM '446b7fece4d50267e168bca50716d997' THEN
  RAISE EXCEPTION 'RAA_PARITY_BASELINE_CHANGED: curtume_2025_notas_conferidas_validas' USING ERRCODE='55000';
 END IF;
 IF (SELECT md5(p.prosrc) FROM pg_proc p WHERE p.oid=to_regprocedure('internal.klasse_raw_resolve_raa_progression_for_matricula(uuid,uuid)')) IS DISTINCT FROM '2dfd171b432424dabde326260edaba2a' THEN
  RAISE EXCEPTION 'RAA_PARITY_BASELINE_CHANGED: klasse_raw_resolve_raa_progression_for_matricula' USING ERRCODE='55000';
 END IF;
 IF (SELECT md5(p.prosrc) FROM pg_proc p WHERE p.oid=to_regprocedure('internal.klasse_grade_trusted()')) IS DISTINCT FROM 'eb85c4e17da5da22d65be037ada951b0' THEN
  RAISE EXCEPTION 'RAA_PARITY_BASELINE_CHANGED: klasse_grade_trusted' USING ERRCODE='55000';
 END IF;
 IF (SELECT md5(p.prosrc) FROM pg_proc p WHERE p.oid=to_regprocedure('internal.klasse_progression_allowed(uuid,uuid)')) IS DISTINCT FROM '97eb28d4b338f71b2a7c76216c00883d' THEN
  RAISE EXCEPTION 'RAA_PARITY_BASELINE_CHANGED: klasse_progression_allowed' USING ERRCODE='55000';
 END IF;
 IF (SELECT md5(p.prosrc) FROM pg_proc p WHERE p.oid=to_regprocedure('internal.klasse_progression_projection(uuid,uuid,jsonb)')) IS DISTINCT FROM '223d3adcac7980fbdf8367e77ddfcf77' THEN
  RAISE EXCEPTION 'RAA_PARITY_BASELINE_CHANGED: klasse_progression_projection' USING ERRCODE='55000';
 END IF;
 IF (SELECT md5(p.prosrc) FROM pg_proc p WHERE p.oid=to_regprocedure('public.resolve_raa_progression_for_matricula(uuid,uuid)')) IS DISTINCT FROM '88e0e6c8c761362c57f918ce9808f14d' THEN
  RAISE EXCEPTION 'RAA_PARITY_BASELINE_CHANGED: resolve_raa_progression_for_matricula' USING ERRCODE='55000';
 END IF;
 IF (SELECT md5(p.prosrc) FROM pg_proc p WHERE p.oid=to_regprocedure('public.curtume_2025_fontes_hash(uuid,uuid,uuid)')) IS DISTINCT FROM '7c4e87e98095ab61bacba87d3c387e97' THEN
  RAISE EXCEPTION 'RAA_PARITY_BASELINE_CHANGED: curtume_2025_fontes_hash' USING ERRCODE='55000';
 END IF;
END;
$preflight$;

CREATE FUNCTION internal.klasse_raa_historical_origin_data(p_escola_id uuid, p_matricula_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY INVOKER
 SET search_path TO ''
AS $function$
SELECT EXISTS(
 SELECT 1 FROM public.matriculas m JOIN public.anos_letivos y ON y.id=m.session_id AND y.escola_id=m.escola_id AND y.ano=m.ano_letivo
 WHERE m.id=p_matricula_id AND m.escola_id=p_escola_id AND m.turma_id IS NOT NULL AND y.ativo=false AND m.ativo=false
 AND (m.status='pendente' AND coalesce(m.status_fecho_origem,'manual')='manual' OR m.status='concluido' AND m.status_fecho_origem IN ('manual','override_admin'))
 AND (SELECT count(*) FROM public.anos_letivos a WHERE a.escola_id=p_escola_id AND a.ativo)=1
 AND EXISTS(SELECT 1 FROM public.anos_letivos a WHERE a.escola_id=p_escola_id AND a.ativo AND a.ano>y.ano)
 AND NOT EXISTS(SELECT 1 FROM public.matriculas other WHERE other.escola_id=m.escola_id AND other.aluno_id=m.aluno_id AND other.ano_letivo=m.ano_letivo AND other.id<>m.id));
$function$;
CREATE FUNCTION internal.klasse_raa_historical_review_data(p_escola_id uuid, p_matricula_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY INVOKER
 SET search_path TO ''
AS $function$
DECLARE v_h uuid; v_hash text;
BEGIN
  IF p_escola_id IS DISTINCT FROM '3744879f-2e19-4671-8995-78604302d8c5'::uuid
    OR p_matricula_id IS NULL THEN
    RETURN false;
  END IF;
  SELECT h.id INTO v_h
  FROM public.historico_anos h
  JOIN public.matriculas m ON m.id=h.matricula_id AND m.escola_id=h.escola_id
  WHERE h.escola_id=p_escola_id AND h.ano_letivo=2025
    AND h.matricula_id=p_matricula_id AND h.snapshot_status IN ('aberto','fechado')
    AND m.ano_letivo=2025 AND m.session_id=h.ano_letivo_id
    AND m.status='concluido' AND NOT m.ativo
    AND m.status_fecho_origem='override_admin';
  IF v_h IS NULL THEN RETURN false; END IF;
  SELECT r.fontes_hash INTO v_hash
    FROM public.curtume_2025_notas_conferidas r
   WHERE r.escola_id=p_escola_id AND r.matricula_id=p_matricula_id
     AND r.historico_ano_id=v_h;
  IF v_hash IS NULL THEN RETURN false; END IF;
  RETURN EXISTS(SELECT 1 FROM public.notas n
                 WHERE n.escola_id=p_escola_id AND n.matricula_id=p_matricula_id)
     AND v_hash=public.curtume_2025_fontes_hash(p_escola_id,p_matricula_id,v_h);
END;
$function$;
REVOKE ALL ON FUNCTION internal.klasse_raa_historical_origin_data(uuid,uuid), internal.klasse_raa_historical_review_data(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Existing public helpers retain their previous context guards and ACLs.
CREATE OR REPLACE FUNCTION public.balcao_origem_percurso_elegivel(p_escola_id uuid, p_matricula_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
SELECT public.safe_auth_uid() IS NOT NULL AND public.current_tenant_escola_id() IS NOT DISTINCT FROM p_escola_id
 AND internal.klasse_raa_historical_origin_data(p_escola_id,p_matricula_id);
$function$;
CREATE OR REPLACE FUNCTION public.curtume_2025_notas_conferidas_validas(p_escola_id uuid, p_matricula_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
 IF public.current_tenant_escola_id() IS DISTINCT FROM p_escola_id THEN RETURN false; END IF;
 RETURN internal.klasse_raa_historical_review_data(p_escola_id,p_matricula_id);
END;
$function$;

-- The existing public RAA RPC, authorization predicate and grade projection stay unchanged.
CREATE OR REPLACE FUNCTION internal.klasse_raw_resolve_raa_progression_for_matricula(p_escola_id uuid, p_matricula_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_legal jsonb;
  v_authorized record;
  v_historic record;
  v_regime jsonb;
  v_terminale boolean;
BEGIN
  -- The final legal snapshot is the authority only for a documented
  -- school decision in a valid, approved 2025->2026 historical cohort.
  -- This branch never changes grades or automatically decides an outcome.
  -- The public RAA boundary already authorizes this exact school/enrolment.
  -- Background service has its own existing trusted role, not a fabricated
  -- human context. Preserve the original human tenant check.
  IF (public.safe_auth_uid() IS NOT NULL
      AND public.current_tenant_escola_id() IS NOT DISTINCT FROM p_escola_id)
     OR (internal.klasse_grade_trusted() AND current_setting('role',true)='service_role'
         AND auth.uid() IS NULL)
  THEN
    SELECT m.id AS matricula_id, m.turma_id, h.id AS historico_id,
           h.resultado_final AS resultado
      INTO v_historic
    FROM public.matriculas m
    JOIN public.historico_anos h
      ON h.escola_id=m.escola_id AND h.aluno_id=m.aluno_id
      AND h.matricula_id=m.id AND h.ano_letivo=m.ano_letivo
      AND h.ano_letivo_id=m.session_id
    WHERE m.escola_id=p_escola_id AND m.id=p_matricula_id
      AND m.status='concluido' AND m.ativo=false
      AND m.status_fecho_origem='override_admin'
      AND h.snapshot_status='fechado'
      AND h.resultado_final IN ('aprovado','reprovado','concluido')
      AND EXISTS (
        SELECT 1 FROM public.historico_snapshot_locks sl
        WHERE sl.escola_id=p_escola_id AND sl.matricula_id=m.id
          AND sl.ano_letivo_id=m.session_id AND sl.status='fechado'
          AND sl.historico_ano_id=h.id
      )
      AND (internal.klasse_raa_historical_origin_data(p_escola_id,p_matricula_id) OR EXISTS (
        SELECT 1 FROM public.academic_transition_cohort_members cm
        JOIN public.academic_transition_cohorts c
          ON c.id=cm.cohort_id AND c.escola_id=cm.escola_id
        WHERE cm.escola_id=p_escola_id
          AND cm.matricula_origem_id=m.id
          AND cm.aluno_id=m.aluno_id AND cm.status='elegivel'
          AND c.ativo AND c.modo='virada_assistida_sem_notas'
          AND c.ano_origem=m.ano_letivo
          AND c.ano_destino=m.ano_letivo+1
          AND (c.expira_em IS NULL OR c.expira_em >= (now() AT TIME ZONE 'Africa/Luanda')::date)
      ))
      AND (NOT EXISTS (
        SELECT 1 FROM public.notas n
        WHERE n.escola_id=p_escola_id AND n.matricula_id=m.id
          AND NOT public.curtume_2025_mfd_mirror_valid(
            n.escola_id,n.matricula_id,n.avaliacao_id,n.valor,n.metadata)
      ) OR internal.klasse_raa_historical_review_data(p_escola_id,m.id))
      AND EXISTS (
        SELECT 1 FROM public.audit_logs a
        WHERE a.escola_id=p_escola_id
          AND a.entity_id=m.id::text
          AND a.actor_id IS NOT NULL
          AND a.action='MATRICULA_ORIGEM_RESULTADO_ACADEMICO_REGISTADO'
          AND a.details->>'fonte'='declaracao_administrativa_escola'
          AND a.details->>'ratificacao'='true'
          AND a.details->>'papel_autorizado' IN ('secretaria','admin_secretaria','admin_secretario','admin_financeiro','admin','admin_escola','staff_admin','diretor')
          AND a.details->>'historico_ano_id'=h.id::text
          AND a.details->>'resultado_final'=h.resultado_final
          AND length(btrim(coalesce(a.details->>'referencia_documental','')))>=8
          AND length(btrim(coalesce(a.details->>'motivo','')))>=12
      )
    LIMIT 1;
    IF v_historic.matricula_id IS NOT NULL THEN
      v_regime := public.resolve_regime_academico(v_historic.turma_id);
      -- Approved final-cycle learners have completed the cycle: do not
      -- reinterpret their ratified 9th-class approval as an ordinary move.
      v_terminale := v_historic.resultado = 'aprovado' AND (
        COALESCE((v_regime->>'eh_classe_exame')::boolean,false)
        OR (v_regime->>'nivel_ensino'='primario'
            AND (v_regime->>'classe_num')::integer=6)
        OR (v_regime->>'nivel_ensino'='secundario'
            AND (v_regime->>'classe_num')::integer=12)
        OR (v_regime->>'nivel_ensino'='eja'
            AND (COALESCE((v_regime->>'modulo_numero')::integer,0)=3
                 OR COALESCE((v_regime->>'ano_numero')::integer,0)=2))
      );
      -- Many schools mark 6ª as an exam class. The exam flag must not
      -- suppress an explicitly configured, open 7ª secondary continuation.
      IF v_historic.resultado='aprovado'
         AND v_regime->>'nivel_ensino'='primario'
         AND (v_regime->>'classe_num')::integer=6
         AND EXISTS (
           SELECT 1 FROM public.matriculas src
           JOIN public.anos_letivos ay ON ay.escola_id=src.escola_id
             AND ay.ano=src.ano_letivo+1 AND ay.ativo=true
           JOIN public.turmas dt ON dt.escola_id=src.escola_id
             AND dt.session_id=ay.id AND dt.ano_letivo=ay.ano
             AND dt.nivel_ensino='secundario'
             AND lower(coalesce(dt.status_fecho,'aberto'))='aberto'
           JOIN public.classes dc ON dc.id=dt.classe_id
             AND dc.escola_id=dt.escola_id AND dc.numero=7
           WHERE src.id=p_matricula_id AND src.escola_id=p_escola_id
         )
      THEN v_terminale := false; END IF;
      RETURN jsonb_build_object(
        'decision', CASE WHEN v_terminale THEN 'concluiu' ELSE
          CASE v_historic.resultado WHEN 'aprovado' THEN 'transitou'
               WHEN 'reprovado' THEN 'retido' ELSE 'concluiu' END END,
        'destino', CASE WHEN v_terminale THEN 'conclusao' ELSE
          CASE v_historic.resultado WHEN 'aprovado' THEN 'proxima_etapa'
               WHEN 'reprovado' THEN 'mesma_etapa' ELSE 'conclusao' END END,
        'motivo','historico_documental_ratificado',
        'fonte_decisao','historico_documental_ratificado',
        'historico_ano_id',v_historic.historico_id,
        'disciplina_ids_pendentes','[]'::jsonb,
        'regime',v_regime,
        'etapa_destino',null,
        'efetivacao_matricula_bloqueada',false
      );
    END IF;
  END IF;

  SELECT id, pendencias, motivo INTO v_authorized
  FROM public.promocoes_com_pendencias
  WHERE escola_id = p_escola_id
    AND matricula_origem_id = p_matricula_id
    AND status = 'autorizada'
  ORDER BY created_at DESC
  LIMIT 1;

  IF v_authorized.id IS NOT NULL THEN
    RETURN jsonb_build_object(
      'decision', 'transitou',
      'destino', 'proxima_etapa',
      'motivo', 'promovido_com_pendencias',
      'autorizacao_id', v_authorized.id,
      'disciplina_ids_pendentes', v_authorized.pendencias,
      'proximo_passo', 'Lançar e fechar as notas pendentes da matrícula de origem.'
    );
  END IF;

  v_legal := internal.klasse_raw_resolve_raa_decreto_for_matricula(p_escola_id, p_matricula_id);
  IF v_legal IS NOT NULL THEN
    RETURN v_legal;
  END IF;

  BEGIN
    RETURN internal.klasse_raw_resolve_raa_progression_for_matricula_generic(p_escola_id, p_matricula_id);
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE '%RAA_PROGRESSION_POLICY_NOT_CONFIGURED%' THEN
      RETURN jsonb_build_object(
        'decision', 'pendente', 'destino', 'aguardar_dados', 'motivo', 'dados_pendentes',
        'disciplina_ids_pendentes', '[]'::jsonb,
        'proximo_passo', 'Configurar a política de progressão e concluir as notas finais da matrícula.'
      );
    END IF;
    RAISE;
  END;
END;
$function$;

-- SOURCE: manual_communications.sql SHA256 97c2a43fbf997b17bf1d62a888c287531782cb097c7795096d34e7eb531693d4
-- Manual school communication. Candidate only; same queue, lock and daily budget.
ALTER TABLE klasse_connect_private.school_modem ADD COLUMN manual_sms_enabled boolean NOT NULL DEFAULT false;
CREATE TABLE klasse_connect_private.sms_manual_batches (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 escola_id uuid NOT NULL REFERENCES public.escolas(id) ON DELETE CASCADE,
 requested_by uuid NOT NULL, -- immutable audit actor; account deletion must not be blocked
 request_key uuid NOT NULL,
 scope_kind text NOT NULL CHECK(scope_kind IN ('student','classroom','class','course')),
 scope_id uuid NOT NULL,
 template_key text NOT NULL,
 preview_hash text NOT NULL CHECK(preview_hash ~ '^[0-9a-f]{64}$'),
 total integer NOT NULL CHECK(total>0),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(escola_id,requested_by,request_key), UNIQUE(escola_id,id)
);
ALTER TABLE klasse_connect_private.sms_manual_batches ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE klasse_connect_private.sms_manual_batches FROM PUBLIC,anon,authenticated,service_role;
ALTER TABLE klasse_connect_private.sms_outbox ADD COLUMN manual_batch_id uuid,
 ADD COLUMN manual_evidence_id uuid,
 ADD CONSTRAINT sms_manual_batch_fk FOREIGN KEY(escola_id,manual_batch_id) REFERENCES klasse_connect_private.sms_manual_batches(escola_id,id);
ALTER TABLE klasse_connect_private.sms_outbox DROP CONSTRAINT sms_outbox_origin_contract;
ALTER TABLE klasse_connect_private.sms_outbox ADD CONSTRAINT sms_outbox_origin_contract CHECK (
 CASE WHEN origin_kind='automation' THEN
 (origin_matricula IS NULL AND num_nonnulls(origin_aluno,origin_candidatura,origin_professor)=1 AND origin_day IS NOT NULL AND consent_at IS NULL AND NOT is_test) IS TRUE
 WHEN origin_kind IN ('finance_charge','manual') THEN
 (origin_matricula IS NOT NULL AND origin_aluno IS NOT NULL AND origin_candidatura IS NULL AND origin_professor IS NULL AND origin_day IS NOT NULL AND consent_at IS NOT NULL AND NOT is_test) IS TRUE
 WHEN origin_kind IS NULL THEN origin_matricula IS NULL AND origin_aluno IS NULL AND origin_candidatura IS NULL AND origin_professor IS NULL AND origin_day IS NULL AND consent_at IS NULL
 ELSE false END);
ALTER TABLE klasse_connect_private.sms_outbox ADD CONSTRAINT sms_manual_origin_contract CHECK (
 CASE WHEN origin_kind='manual' THEN
 (manual_batch_id IS NOT NULL AND manual_evidence_id IS NOT NULL) IS TRUE
 ELSE manual_batch_id IS NULL AND manual_evidence_id IS NULL END);
-- Durable reservation of the approved snapshot. A job is expanded once,
-- through the existing canonical enqueue, in bounded chunks under the same lock.
CREATE TABLE klasse_connect_private.sms_manual_pending (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 escola_id uuid NOT NULL,
 batch_id uuid NOT NULL,
 matricula_id uuid NOT NULL,
 aluno_id uuid NOT NULL,
 phone text NOT NULL,
 evidence_id uuid NOT NULL,
 origin_day date NOT NULL,
 expires_at timestamptz NOT NULL,
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','queued','not_sent')),
 FOREIGN KEY(escola_id,batch_id) REFERENCES klasse_connect_private.sms_manual_batches(escola_id,id) ON DELETE CASCADE,
 UNIQUE(escola_id,batch_id,phone)
);
ALTER TABLE klasse_connect_private.sms_manual_pending ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE klasse_connect_private.sms_manual_pending FROM PUBLIC,anon,authenticated,service_role;
CREATE INDEX sms_manual_pending_dispatch ON klasse_connect_private.sms_manual_pending(escola_id,batch_id,id) WHERE state='pending';
CREATE INDEX sms_manual_pending_day ON klasse_connect_private.sms_manual_pending(escola_id,origin_day) WHERE state<>'queued';
CREATE INDEX sms_manual_pending_phone ON klasse_connect_private.sms_manual_pending(escola_id,origin_day,phone);
CREATE INDEX sms_manual_backlog_school ON klasse_connect_private.sms_manual_pending(escola_id,expires_at) WHERE state<>'queued';
CREATE OR REPLACE FUNCTION klasse_connect_private.sms_manual_backlog(p_school uuid)
RETURNS TABLE(pending bigint,oldest_pending timestamptz,expired bigint,not_sent bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT count(*) FILTER(WHERE p.state='pending' AND p.expires_at>statement_timestamp()),
 min(b.created_at) FILTER(WHERE p.state='pending' AND p.expires_at>statement_timestamp()),
 count(*) FILTER(WHERE p.state='pending' AND p.expires_at<=statement_timestamp() AND b.created_at>=statement_timestamp()-interval '24 hours'),
 count(*) FILTER(WHERE p.state='not_sent' AND b.created_at>=statement_timestamp()-interval '24 hours')
 FROM klasse_connect_private.sms_manual_pending p JOIN klasse_connect_private.sms_manual_batches b ON b.escola_id=p.escola_id AND b.id=p.batch_id
 WHERE p.state<>'queued' AND (p_school IS NULL OR p.escola_id=p_school)
$$;
CREATE OR REPLACE FUNCTION klasse_connect_private.sms_used_on_day(p_school uuid,p_day date)
RETURNS bigint LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT (SELECT count(*) FROM klasse_connect_private.sms_outbox o WHERE o.escola_id=p_school AND o.origin_kind IN ('automation','manual','finance_charge') AND o.origin_day=p_day)
 + (SELECT count(*) FROM klasse_connect_private.sms_manual_pending x WHERE x.escola_id=p_school AND x.origin_day=p_day AND x.state<>'queued')
$$;
CREATE INDEX sms_manual_actor_recent ON klasse_connect_private.sms_manual_batches(escola_id,requested_by,created_at DESC,id);
CREATE UNIQUE INDEX sms_manual_batch_phone ON klasse_connect_private.sms_outbox(escola_id,manual_batch_id,destination) WHERE origin_kind='manual';
CREATE INDEX sms_manual_school_day ON klasse_connect_private.sms_outbox(escola_id,origin_day,destination) WHERE origin_kind='manual';

CREATE FUNCTION klasse_connect_private.manual_sms_actor(p_school uuid,p_actor uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT p_actor IS NOT NULL AND EXISTS(SELECT 1 FROM public.profiles p WHERE p.user_id=p_actor AND p.deleted_at IS NULL)
 AND EXISTS(SELECT 1 FROM public.escola_users e WHERE e.escola_id=p_school AND e.user_id=p_actor AND e.tenant_type='k12'
 AND lower(trim(coalesce(e.papel::text,e.role::text))) IN ('admin','admin_escola','staff_admin','diretor','secretaria','admin_secretaria','admin_financeiro','secretaria_financeiro'))
$$;
REVOKE ALL ON FUNCTION klasse_connect_private.manual_sms_actor(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION klasse_connect_private.manual_sms_template(p_key text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT CASE p_key WHEN 'notice' THEN 'KLASSE: novo comunicado da escola. Consulte o portal.'
 WHEN 'meeting' THEN 'KLASSE: consulte a convocatória de reunião no portal.'
 WHEN 'contact' THEN 'KLASSE: por favor contacte a secretaria da escola.'
 ELSE NULL END
$$;
REVOKE ALL ON FUNCTION klasse_connect_private.manual_sms_template(text) FROM PUBLIC,anon,authenticated,service_role;

-- Exact active session, live membership, approved guardian phone and evidence.
-- One deterministic representative per phone. No arbitrary recipient input.
CREATE FUNCTION klasse_connect_private.manual_sms_recipients(p_school uuid,p_kind text,p_scope uuid,p_at timestamptz)
RETURNS TABLE(matricula_id uuid,aluno_id uuid,phone text,evidence_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 WITH active AS (
 SELECT y.id FROM public.anos_letivos y WHERE y.escola_id=p_school AND y.ativo
 AND (SELECT count(*) FROM public.anos_letivos z WHERE z.escola_id=p_school AND z.ativo)=1
 )
 SELECT DISTINCT ON (c.phone) m.id,a.id,c.phone,c.evidence_id
 FROM active y JOIN public.matriculas m ON m.escola_id=p_school AND m.session_id=y.id AND m.status='ativo' AND m.ativo IS TRUE
 JOIN public.turmas t ON t.escola_id=m.escola_id AND t.id=m.turma_id AND t.session_id=y.id AND t.status_validacao='ativo'
 JOIN public.alunos a ON a.escola_id=m.escola_id AND a.id=m.aluno_id AND a.deleted_at IS NULL
 JOIN klasse_connect_private.sms_guardian_consent c ON c.escola_id=a.escola_id AND c.aluno_id=a.id
 AND c.phone=klasse_connect_private.angola_mobile(a.telefone_responsavel) AND c.revoked_at IS NULL AND c.expires_at>p_at
 WHERE CASE p_kind WHEN 'student' THEN a.id=p_scope WHEN 'classroom' THEN t.id=p_scope
 WHEN 'class' THEN t.classe_id=p_scope WHEN 'course' THEN t.curso_id=p_scope ELSE false END
 AND klasse_connect_private.student_sms_policy_allowed(p_school,a.id,c.phone)
 ORDER BY c.phone,m.id
$$;
REVOKE ALL ON FUNCTION klasse_connect_private.manual_sms_recipients(uuid,text,uuid,timestamptz) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION klasse_connect_private.manual_sms_still_valid(p_school uuid,p_job uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM klasse_connect_private.sms_outbox o
 JOIN klasse_connect_private.sms_manual_batches b ON b.escola_id=o.escola_id AND b.id=o.manual_batch_id
 JOIN klasse_connect_private.school_modem g ON g.escola_id=o.escola_id AND g.manual_sms_enabled AND g.automation_enabled
 JOIN public.matriculas m ON m.escola_id=o.escola_id AND m.id=o.origin_matricula AND m.aluno_id=o.origin_aluno AND m.status='ativo' AND m.ativo IS TRUE
 JOIN public.anos_letivos y ON y.escola_id=m.escola_id AND y.id=m.session_id AND y.ativo
 JOIN public.turmas t ON t.escola_id=m.escola_id AND t.id=m.turma_id AND t.session_id=y.id AND t.status_validacao='ativo'
 JOIN klasse_connect_private.sms_guardian_consent c ON c.escola_id=o.escola_id AND c.aluno_id=o.origin_aluno
 AND c.phone=o.destination AND c.evidence_id=o.manual_evidence_id AND c.revoked_at IS NULL AND c.expires_at>statement_timestamp()
 WHERE o.escola_id=p_school AND o.id=p_job AND o.origin_kind='manual'
 AND o.body=klasse_connect_private.manual_sms_template(b.template_key)
 AND (SELECT count(*) FROM public.anos_letivos z WHERE z.escola_id=p_school AND z.ativo)=1
 AND klasse_connect_private.manual_sms_actor(p_school,b.requested_by)
 AND klasse_connect_private.student_sms_policy_allowed(p_school,o.origin_aluno,o.destination)
 AND o.approved_by=b.requested_by
 AND CASE b.scope_kind WHEN 'student' THEN m.aluno_id=b.scope_id WHEN 'classroom' THEN t.id=b.scope_id WHEN 'class' THEN t.classe_id=b.scope_id WHEN 'course' THEN t.curso_id=b.scope_id ELSE false END)
$$;
REVOKE ALL ON FUNCTION klasse_connect_private.manual_sms_still_valid(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_connect_private.manual_sms_still_valid(uuid,uuid) TO service_role;

-- Called under the school lock by the authenticated reservation and worker claim.
-- An expired/revoked target is recorded without submitting anything. A transient
-- SQL exception rolls the entire chunk back, leaving the snapshot recoverable.
CREATE FUNCTION klasse_connect_private.expand_manual_sms(p_school uuid)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE n timestamptz:=clock_timestamp(); x record; j uuid; done_count integer:=0;
BEGIN
 PERFORM 1 FROM klasse_connect_private.school_modem WHERE escola_id=p_school AND manual_sms_enabled AND automation_enabled FOR UPDATE;
 IF NOT FOUND THEN RETURN 0; END IF;
 FOR x IN SELECT p.*,b.requested_by,b.template_key,b.created_at FROM klasse_connect_private.sms_manual_pending p
 JOIN klasse_connect_private.sms_manual_batches b ON b.escola_id=p.escola_id AND b.id=p.batch_id
 WHERE p.escola_id=p_school AND p.state='pending' ORDER BY b.created_at,b.id,p.id LIMIT 20 FOR UPDATE OF p SKIP LOCKED
 LOOP
  IF x.expires_at<=n OR NOT klasse_connect_private.manual_sms_actor(p_school,x.requested_by) THEN
   UPDATE klasse_connect_private.sms_manual_pending SET state='not_sent' WHERE id=x.id;
  ELSE
   j:=public.klasse_sms_enqueue(p_school,x.id,x.phone,klasse_connect_private.manual_sms_template(x.template_key),x.expires_at);
   UPDATE klasse_connect_private.sms_outbox SET origin_kind='manual',origin_matricula=x.matricula_id,origin_aluno=x.aluno_id,origin_day=x.origin_day,
    approved_by=x.requested_by,consent_at=x.created_at,manual_evidence_id=x.evidence_id,manual_batch_id=x.batch_id WHERE escola_id=p_school AND id=j;
   -- START remains the canonical live authorization barrier. Do not invent
   -- a gateway/lease or transition a queued job directly into a terminal state.
   UPDATE klasse_connect_private.sms_manual_pending SET state='queued' WHERE id=x.id;
  END IF;
  done_count:=done_count+1;
 END LOOP;
 RETURN done_count;
END $$;
REVOKE ALL ON FUNCTION klasse_connect_private.expand_manual_sms(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_connect_private.expand_manual_sms(uuid) TO service_role;

CREATE FUNCTION klasse_connect_private.manual_sms_request(p_school uuid,p_action text,p_kind text,p_scope uuid,p_template text,p_search text,p_key uuid,p_preview text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE u uuid:=auth.uid(); n timestamptz:=clock_timestamp(); d date; body_text text;
 modrow klasse_connect_private.school_modem%ROWTYPE; batch klasse_connect_private.sms_manual_batches%ROWTYPE;
 rows_json jsonb; total_count integer; budget integer; digest_value text;
BEGIN
 IF NOT klasse_connect_private.manual_sms_actor(p_school,u) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_action IS NULL OR p_action NOT IN ('status','history','search','preview','enqueue') OR p_kind IS NULL OR p_kind NOT IN ('student','classroom','class','course') THEN RAISE EXCEPTION 'INVALID_REQUEST' USING ERRCODE='22023'; END IF;
 -- All reservation paths serialize on the same school modem row. Search is read-only.
 IF p_action='enqueue' THEN
 SELECT * INTO modrow FROM klasse_connect_private.school_modem WHERE escola_id=p_school FOR UPDATE;
 ELSE SELECT * INTO modrow FROM klasse_connect_private.school_modem WHERE escola_id=p_school; END IF;
 IF p_action='status' THEN RETURN jsonb_build_object('enabled',coalesce(modrow.manual_sms_enabled AND modrow.automation_enabled,false)); END IF;
 -- Scoped readback remains available even if the school pauses future manual sends.
 IF p_action='history' THEN
 SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC,x.id),'[]'::jsonb) INTO rows_json FROM (
 SELECT b.id,b.template_key,b.total,b.created_at,
 count(o.id) FILTER(WHERE o.state='accepted')::int AS accepted,
 (count(o.id) FILTER(WHERE o.state IN ('queued','leased','sending') AND (o.state='sending' OR o.expires_at>statement_timestamp()))+(SELECT count(*) FROM klasse_connect_private.sms_manual_pending p WHERE p.escola_id=b.escola_id AND p.batch_id=b.id AND p.state='pending' AND p.expires_at>statement_timestamp()))::int AS pending,
 count(o.id) FILTER(WHERE o.state='uncertain')::int AS uncertain,
 (count(o.id) FILTER(WHERE o.state='not_sent' OR (o.state IN ('queued','leased') AND o.expires_at<=statement_timestamp()))+(SELECT count(*) FROM klasse_connect_private.sms_manual_pending p WHERE p.escola_id=b.escola_id AND p.batch_id=b.id AND (p.state='not_sent' OR (p.state='pending' AND p.expires_at<=statement_timestamp()))))::int AS not_sent
 FROM (SELECT * FROM klasse_connect_private.sms_manual_batches WHERE escola_id=p_school AND requested_by=u ORDER BY created_at DESC,id LIMIT 20) b
 LEFT JOIN klasse_connect_private.sms_outbox o ON o.escola_id=b.escola_id AND o.manual_batch_id=b.id
 GROUP BY b.escola_id,b.id,b.template_key,b.total,b.created_at) x;
 RETURN jsonb_build_object('items',rows_json);
 END IF;
 IF NOT FOUND OR NOT modrow.manual_sms_enabled OR NOT modrow.automation_enabled THEN RAISE EXCEPTION 'MANUAL_SMS_DISABLED' USING ERRCODE='42501'; END IF;
 n:=clock_timestamp(); d:=(n AT TIME ZONE 'Africa/Luanda')::date;
 IF p_action='search' THEN
 IF p_search IS NULL OR char_length(btrim(p_search)) NOT BETWEEN 2 AND 80 THEN RAISE EXCEPTION 'INVALID_SEARCH' USING ERRCODE='22023'; END IF;
 -- No phone or consent evidence leaves the database. Literal substring, no LIKE wildcards.
 WITH active AS (SELECT y.id FROM public.anos_letivos y WHERE y.escola_id=p_school AND y.ativo AND (SELECT count(*) FROM public.anos_letivos z WHERE z.escola_id=p_school AND z.ativo)=1),
 candidates AS (
 SELECT CASE p_kind WHEN 'student' THEN a.id WHEN 'classroom' THEN t.id WHEN 'class' THEN t.classe_id ELSE t.curso_id END AS id,
 CASE p_kind WHEN 'student' THEN coalesce(nullif(a.nome_completo,''),a.nome) WHEN 'classroom' THEN t.nome
 WHEN 'class' THEN concat_ws(' · ',cl.nome,coalesce(to_jsonb(cr)->>'nome',to_jsonb(cr)->>'nome_completo')) ELSE coalesce(to_jsonb(cr)->>'nome',to_jsonb(cr)->>'nome_completo') END AS label
 FROM active y JOIN public.matriculas m ON m.escola_id=p_school AND m.session_id=y.id AND m.status='ativo' AND m.ativo IS TRUE
 JOIN public.turmas t ON t.escola_id=p_school AND t.id=m.turma_id AND t.session_id=y.id AND t.status_validacao='ativo'
 JOIN public.alunos a ON a.escola_id=p_school AND a.id=m.aluno_id AND a.deleted_at IS NULL
 LEFT JOIN public.classes cl ON cl.escola_id=p_school AND cl.id=t.classe_id
 LEFT JOIN public.cursos cr ON cr.escola_id=p_school AND cr.id=t.curso_id
 )
 SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.label,x.id),'[]'::jsonb) INTO rows_json FROM
 (SELECT DISTINCT id,label FROM candidates WHERE id IS NOT NULL AND label IS NOT NULL AND strpos(lower(label),lower(btrim(p_search)))>0 ORDER BY label,id LIMIT 25) x;
 RETURN jsonb_build_object('items',rows_json);
 END IF;
 body_text:=klasse_connect_private.manual_sms_template(p_template);
 IF p_scope IS NULL OR body_text IS NULL THEN RAISE EXCEPTION 'INVALID_TEMPLATE_OR_SCOPE' USING ERRCODE='22023'; END IF;
 IF p_action='enqueue' THEN
 IF p_key IS NULL OR p_preview IS NULL OR p_preview !~ '^[0-9a-f]{64}$' THEN RAISE EXCEPTION 'INVALID_REQUEST' USING ERRCODE='22023'; END IF;
 SELECT * INTO batch FROM klasse_connect_private.sms_manual_batches WHERE escola_id=p_school AND requested_by=u AND request_key=p_key;
 IF FOUND THEN
 IF (batch.scope_kind,batch.scope_id,batch.template_key,batch.preview_hash) IS DISTINCT FROM (p_kind,p_scope,p_template,p_preview) THEN RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT' USING ERRCODE='22023'; END IF;
 RETURN jsonb_build_object('id',batch.id,'total',batch.total,'existing',true);
 END IF;
 END IF;
 -- Same phone + same template within Luanda day is suppressed, even after failure.
 WITH recipients AS MATERIALIZED (SELECT * FROM klasse_connect_private.manual_sms_recipients(p_school,p_kind,p_scope,n)),
 eligible AS (SELECT c.* FROM recipients c
 WHERE NOT EXISTS(SELECT 1 FROM klasse_connect_private.sms_manual_pending p JOIN klasse_connect_private.sms_manual_batches b ON b.escola_id=p.escola_id AND b.id=p.batch_id
 WHERE p.escola_id=p_school AND p.origin_day=d AND p.phone=c.phone AND b.template_key=p_template)
 AND NOT EXISTS(SELECT 1 FROM klasse_connect_private.sms_outbox o WHERE o.escola_id=p_school AND o.origin_kind='manual' AND o.origin_day=d AND o.destination=c.phone AND o.body=body_text))
 SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.phone),'[]'::jsonb),count(*)::int INTO rows_json,total_count FROM eligible x;
 budget:=klasse_connect_private.sms_school_remaining(p_school,d);
 digest_value:=encode(sha256(convert_to(jsonb_build_array(p_school,u,p_kind,p_scope,p_template,d,rows_json)::text,'UTF8')),'hex');
 IF p_action='preview' THEN RETURN jsonb_build_object('total',total_count,'remaining',budget,'preview',digest_value,'body',body_text,'can_send',total_count>0 AND (budget IS NULL OR total_count<=budget)); END IF;
 IF p_preview IS DISTINCT FROM digest_value THEN RAISE EXCEPTION 'AUDIENCE_CHANGED' USING ERRCODE='22023'; END IF;
 IF total_count=0 OR (budget IS NOT NULL AND total_count>budget) THEN RAISE EXCEPTION 'MANUAL_SMS_BUDGET' USING ERRCODE='22023'; END IF;
 INSERT INTO klasse_connect_private.sms_manual_batches(escola_id,requested_by,request_key,scope_kind,scope_id,template_key,preview_hash,total)
 VALUES(p_school,u,p_key,p_kind,p_scope,p_template,p_preview,total_count) RETURNING * INTO batch;
 INSERT INTO klasse_connect_private.sms_manual_pending(escola_id,batch_id,matricula_id,aluno_id,phone,evidence_id,origin_day,expires_at)
 SELECT p_school,batch.id,x.matricula_id,x.aluno_id,x.phone,x.evidence_id,d,n+interval '6 hours'
 FROM jsonb_to_recordset(rows_json) AS x(matricula_id uuid,aluno_id uuid,phone text,evidence_id uuid);
 -- Keep the individual/small-send experience fast. Larger groups continue
 -- on subsequent worker claims. No user-visible split or quota.
 PERFORM klasse_connect_private.expand_manual_sms(p_school);
 RETURN jsonb_build_object('id',batch.id,'total',total_count,'existing',false);
END $$;
REVOKE ALL ON FUNCTION klasse_connect_private.manual_sms_request(uuid,text,text,uuid,text,text,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_connect_private.manual_sms_request(uuid,text,text,uuid,text,text,uuid,text) TO authenticated;
CREATE FUNCTION public.klasse_sms_manual(p_school uuid,p_action text,p_kind text,p_scope uuid DEFAULT NULL,p_template text DEFAULT NULL,p_search text DEFAULT NULL,p_key uuid DEFAULT NULL,p_preview text DEFAULT NULL)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT klasse_connect_private.manual_sms_request(p_school,p_action,p_kind,p_scope,p_template,p_search,p_key,p_preview)
$$;
REVOKE ALL ON FUNCTION public.klasse_sms_manual(uuid,text,text,uuid,text,text,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_sms_manual(uuid,text,text,uuid,text,text,uuid,text) TO authenticated;
-- Reserve the campaign and its financial SMS jobs in one transaction.
CREATE FUNCTION public.klasse_sms_finance_campaign(
  p_school uuid, p_year uuid, p_key uuid, p_name text, p_targets jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $campaign$
DECLARE
  campaign record;
  target record;
  job jsonb;
  jobs uuid[] := '{}';
  phones text[] := '{}';
  phone text;
  signature text;
BEGIN
  IF auth.uid() IS NULL OR p_school IS NULL OR p_key IS NULL OR p_year IS NULL OR
     nullif(btrim(p_name),'') IS NULL OR jsonb_typeof(p_targets) IS DISTINCT FROM 'array'
  THEN RAISE EXCEPTION 'INVALID_CAMPAIGN' USING ERRCODE='22023'; END IF;
  IF jsonb_array_length(p_targets)=0 THEN RAISE EXCEPTION 'EMPTY_CAMPAIGN' USING ERRCODE='22023'; END IF;
  signature := encode(sha256(convert_to(jsonb_build_array(p_school,p_year,p_name,p_targets)::text,'UTF8')),'hex');
  INSERT INTO public.financeiro_campanhas_cobranca
    (id,escola_id,nome,canal,status,data_agendamento,criado_por,destinatarios_stats)
  VALUES (p_key,p_school,p_name,'sms','enviando',now(),auth.uid(),jsonb_build_object('signature',signature))
  ON CONFLICT (id) DO NOTHING RETURNING * INTO campaign;
  IF NOT FOUND THEN
    SELECT * INTO campaign FROM public.financeiro_campanhas_cobranca
    WHERE id=p_key AND escola_id=p_school AND criado_por=auth.uid() AND canal='sms'
      AND destinatarios_stats->>'signature'=signature;
    IF NOT FOUND THEN RAISE EXCEPTION 'CAMPAIGN_CONFLICT' USING ERRCODE='22023'; END IF;
    RETURN to_jsonb(campaign);
  END IF;
  FOR target IN SELECT * FROM jsonb_to_recordset(p_targets) AS t(matricula uuid,version text)
  LOOP
    SELECT regexp_replace(a.telefone_responsavel,'[ ()-]','','g') INTO phone
    FROM public.matriculas m JOIN public.alunos a ON a.id=m.aluno_id AND a.escola_id=m.escola_id
    WHERE m.escola_id=p_school AND m.session_id=p_year AND m.id=target.matricula;
    IF NOT FOUND OR phone IS NULL THEN RAISE EXCEPTION 'AUDIENCE_CHANGED' USING ERRCODE='22023'; END IF;
    -- The preview checks the live debt, authorisation, feature and contact.
    job := public.klasse_connect_finance(p_school,'preview',target.matricula);
    IF (job->>'contact_version') IS DISTINCT FROM target.version THEN
      RAISE EXCEPTION 'AUDIENCE_CHANGED' USING ERRCODE='22023';
    END IF;
    phone := right(phone,9);
    IF NOT phone=ANY(phones) THEN
      job := public.klasse_connect_finance(p_school,'enqueue',target.matricula,target.version,true);
      phones := array_append(phones,phone);
      jobs := array_append(jobs,(job->>'id')::uuid);
    END IF;
  END LOOP;
  UPDATE public.financeiro_campanhas_cobranca
  SET destinatarios_stats=jsonb_build_object('signature',signature,'tipo','selecionados','total',cardinality(jobs),'jobs',jobs)
  WHERE id=p_key AND escola_id=p_school RETURNING * INTO STRICT campaign;
  RETURN to_jsonb(campaign);
END $campaign$;
REVOKE ALL ON FUNCTION public.klasse_sms_finance_campaign(uuid,uuid,uuid,text,jsonb) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_sms_finance_campaign(uuid,uuid,uuid,text,jsonb) TO authenticated;

COMMIT;
