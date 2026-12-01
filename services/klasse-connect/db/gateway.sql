-- Candidate migration; apply only in disposable DB until registered in ledger.
BEGIN;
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
COMMIT;
