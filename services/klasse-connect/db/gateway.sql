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
  pairing_expires_at timestamptz NOT NULL,
  token_hash text UNIQUE,
  paired_at timestamptz,
  revoked_at timestamptz,
  last_seen_at timestamptz,
  modem_fingerprint text CHECK(modem_fingerprint ~ '^[a-f0-9]{64}
  modem_state text NOT NULL DEFAULT 'unverified'
    CHECK (modem_state IN ('absent','unverified','not_ready','ready_for_test')),
  CHECK (pairing_hash IS NULL OR pairing_hash ~ '^[a-f0-9]{64}$'),
  CHECK (token_hash IS NULL OR token_hash ~ '^[a-f0-9]{64}$')
);
ALTER TABLE klasse_connect_private.gateways ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE klasse_connect_private.gateways FROM PUBLIC, anon, authenticated;
GRANT SELECT, UPDATE ON TABLE klasse_connect_private.gateways TO service_role;
CREATE INDEX gateways_school_idx ON klasse_connect_private.gateways(escola_id,created_at DESC,id);

-- One physical modem registration per school. Fingerprint is a hardware hint,
-- not an authentication credential. Each computer still has its own token.
ALTER TABLE klasse_connect_private.gateways ADD CONSTRAINT connect_gateway_school_unique UNIQUE(escola_id,id);
CREATE TABLE klasse_connect_private.school_modem (
 escola_id uuid PRIMARY KEY REFERENCES public.escolas(id) ON DELETE CASCADE,
 fingerprint text NOT NULL UNIQUE CHECK(fingerprint ~ '^[a-f0-9]{64}, no user metadata or cached profile school.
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
    IF p_label IS NULL OR p_label !~ '^[a-f0-9]{64}
    IF p_label IS NULL OR char_length(btrim(p_label)) NOT BETWEEN 1 AND 80
      THEN RAISE EXCEPTION 'INVALID_LABEL' USING ERRCODE='22023'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('klasse-connect:'||p_school::text,0));
    IF (SELECT count(*) FROM klasse_connect_private.gateways g
        WHERE g.escola_id=p_school AND g.revoked_at IS NULL
          AND (g.paired_at IS NOT NULL OR g.pairing_expires_at>v_now))>=10
      THEN RAISE EXCEPTION 'GATEWAY_LIMIT' USING ERRCODE='22023'; END IF;
    -- Two independent random UUIDs: 244 bits of entropy, never stored raw.
    v_code := replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
    INSERT INTO klasse_connect_private.gateways(escola_id,label,created_by,pairing_hash,pairing_expires_at)
      VALUES(p_school,btrim(p_label),v_user,encode(sha256(convert_to(v_code,'UTF8')),'hex'),v_now+interval '10 minutes')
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
      AND paired_at IS NULL AND revoked_at IS NULL
    RETURNING id INTO v_id;
  RETURN v_id IS NOT NULL;
EXCEPTION WHEN unique_violation THEN RETURN false;
END; $$;

CREATE FUNCTION public.klasse_connect_heartbeat(p_token_hash text,p_state text,p_fingerprint text DEFAULT NULL)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE v_id uuid; v_last timestamptz; v_old text; v_old_fingerprint text; v_now timestamptz:=statement_timestamp();
BEGIN
  IF p_token_hash IS NULL OR p_token_hash !~ '^[a-f0-9]{64}$' OR p_state IS NULL
     OR p_state NOT IN ('absent','unverified','not_ready','ready_for_test') OR (p_fingerprint IS NOT NULL AND p_fingerprint !~ '^[a-f0-9]{64}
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
COMMIT;
),
  modem_state text NOT NULL DEFAULT 'unverified'
    CHECK (modem_state IN ('absent','unverified','not_ready','ready_for_test')),
  CHECK (pairing_hash IS NULL OR pairing_hash ~ '^[a-f0-9]{64}$'),
  CHECK (token_hash IS NULL OR token_hash ~ '^[a-f0-9]{64}$')
);
ALTER TABLE klasse_connect_private.gateways ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE klasse_connect_private.gateways FROM PUBLIC, anon, authenticated;
GRANT SELECT, UPDATE ON TABLE klasse_connect_private.gateways TO service_role;
CREATE INDEX gateways_school_idx ON klasse_connect_private.gateways(escola_id,created_at DESC,id);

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

  IF p_action='issue' THEN
    IF p_label IS NULL OR char_length(btrim(p_label)) NOT BETWEEN 1 AND 80
      THEN RAISE EXCEPTION 'INVALID_LABEL' USING ERRCODE='22023'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('klasse-connect:'||p_school::text,0));
    IF (SELECT count(*) FROM klasse_connect_private.gateways g
        WHERE g.escola_id=p_school AND g.revoked_at IS NULL
          AND (g.paired_at IS NOT NULL OR g.pairing_expires_at>v_now))>=10
      THEN RAISE EXCEPTION 'GATEWAY_LIMIT' USING ERRCODE='22023'; END IF;
    -- Two independent random UUIDs: 244 bits of entropy, never stored raw.
    v_code := replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
    INSERT INTO klasse_connect_private.gateways(escola_id,label,created_by,pairing_hash,pairing_expires_at)
      VALUES(p_school,btrim(p_label),v_user,encode(sha256(convert_to(v_code,'UTF8')),'hex'),v_now+interval '10 minutes')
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
      AND paired_at IS NULL AND revoked_at IS NULL
    RETURNING id INTO v_id;
  RETURN v_id IS NOT NULL;
EXCEPTION WHEN unique_violation THEN RETURN false;
END; $$;

CREATE FUNCTION public.klasse_connect_heartbeat(p_token_hash text,p_state text)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE v_id uuid; v_last timestamptz; v_old text; v_now timestamptz:=statement_timestamp();
BEGIN
  IF p_token_hash IS NULL OR p_token_hash !~ '^[a-f0-9]{64}$' OR p_state IS NULL
     OR p_state NOT IN ('absent','unverified','not_ready','ready_for_test') THEN RETURN false; END IF;
  SELECT id,last_seen_at,modem_state INTO v_id,v_last,v_old
    FROM klasse_connect_private.gateways WHERE token_hash=p_token_hash
      AND revoked_at IS NULL AND paired_at IS NOT NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF v_last IS NULL OR v_last<=v_now-interval '30 seconds' THEN
    UPDATE klasse_connect_private.gateways SET last_seen_at=v_now,modem_state=p_state WHERE id=v_id;
  END IF;
  RETURN true;
END; $$;
REVOKE ALL ON FUNCTION public.klasse_connect_pair(text,text) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.klasse_connect_heartbeat(text,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_connect_pair(text,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.klasse_connect_heartbeat(text,text,text) TO service_role;
COMMIT;
),
 active_gateway uuid,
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

  IF p_action='issue' THEN
    IF p_label IS NULL OR char_length(btrim(p_label)) NOT BETWEEN 1 AND 80
      THEN RAISE EXCEPTION 'INVALID_LABEL' USING ERRCODE='22023'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('klasse-connect:'||p_school::text,0));
    IF (SELECT count(*) FROM klasse_connect_private.gateways g
        WHERE g.escola_id=p_school AND g.revoked_at IS NULL
          AND (g.paired_at IS NOT NULL OR g.pairing_expires_at>v_now))>=10
      THEN RAISE EXCEPTION 'GATEWAY_LIMIT' USING ERRCODE='22023'; END IF;
    -- Two independent random UUIDs: 244 bits of entropy, never stored raw.
    v_code := replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
    INSERT INTO klasse_connect_private.gateways(escola_id,label,created_by,pairing_hash,pairing_expires_at)
      VALUES(p_school,btrim(p_label),v_user,encode(sha256(convert_to(v_code,'UTF8')),'hex'),v_now+interval '10 minutes')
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
      AND paired_at IS NULL AND revoked_at IS NULL
    RETURNING id INTO v_id;
  RETURN v_id IS NOT NULL;
EXCEPTION WHEN unique_violation THEN RETURN false;
END; $$;

CREATE FUNCTION public.klasse_connect_heartbeat(p_token_hash text,p_state text)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE v_id uuid; v_last timestamptz; v_old text; v_now timestamptz:=statement_timestamp();
BEGIN
  IF p_token_hash IS NULL OR p_token_hash !~ '^[a-f0-9]{64}$' OR p_state IS NULL
     OR p_state NOT IN ('absent','unverified','not_ready','ready_for_test') THEN RETURN false; END IF;
  SELECT id,last_seen_at,modem_state INTO v_id,v_last,v_old
    FROM klasse_connect_private.gateways WHERE token_hash=p_token_hash
      AND revoked_at IS NULL AND paired_at IS NOT NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF v_last IS NULL OR v_last<=v_now-interval '30 seconds' THEN
    UPDATE klasse_connect_private.gateways SET last_seen_at=v_now,modem_state=p_state WHERE id=v_id;
  END IF;
  RETURN true;
END; $$;
REVOKE ALL ON FUNCTION public.klasse_connect_pair(text,text) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.klasse_connect_heartbeat(text,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_connect_pair(text,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.klasse_connect_heartbeat(text,text,text) TO service_role;
COMMIT;
),
  modem_state text NOT NULL DEFAULT 'unverified'
    CHECK (modem_state IN ('absent','unverified','not_ready','ready_for_test')),
  CHECK (pairing_hash IS NULL OR pairing_hash ~ '^[a-f0-9]{64}$'),
  CHECK (token_hash IS NULL OR token_hash ~ '^[a-f0-9]{64}$')
);
ALTER TABLE klasse_connect_private.gateways ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE klasse_connect_private.gateways FROM PUBLIC, anon, authenticated;
GRANT SELECT, UPDATE ON TABLE klasse_connect_private.gateways TO service_role;
CREATE INDEX gateways_school_idx ON klasse_connect_private.gateways(escola_id,created_at DESC,id);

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

  IF p_action='issue' THEN
    IF p_label IS NULL OR char_length(btrim(p_label)) NOT BETWEEN 1 AND 80
      THEN RAISE EXCEPTION 'INVALID_LABEL' USING ERRCODE='22023'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('klasse-connect:'||p_school::text,0));
    IF (SELECT count(*) FROM klasse_connect_private.gateways g
        WHERE g.escola_id=p_school AND g.revoked_at IS NULL
          AND (g.paired_at IS NOT NULL OR g.pairing_expires_at>v_now))>=10
      THEN RAISE EXCEPTION 'GATEWAY_LIMIT' USING ERRCODE='22023'; END IF;
    -- Two independent random UUIDs: 244 bits of entropy, never stored raw.
    v_code := replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
    INSERT INTO klasse_connect_private.gateways(escola_id,label,created_by,pairing_hash,pairing_expires_at)
      VALUES(p_school,btrim(p_label),v_user,encode(sha256(convert_to(v_code,'UTF8')),'hex'),v_now+interval '10 minutes')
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
      AND paired_at IS NULL AND revoked_at IS NULL
    RETURNING id INTO v_id;
  RETURN v_id IS NOT NULL;
EXCEPTION WHEN unique_violation THEN RETURN false;
END; $$;

CREATE FUNCTION public.klasse_connect_heartbeat(p_token_hash text,p_state text)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE v_id uuid; v_last timestamptz; v_old text; v_now timestamptz:=statement_timestamp();
BEGIN
  IF p_token_hash IS NULL OR p_token_hash !~ '^[a-f0-9]{64}$' OR p_state IS NULL
     OR p_state NOT IN ('absent','unverified','not_ready','ready_for_test') THEN RETURN false; END IF;
  SELECT id,last_seen_at,modem_state INTO v_id,v_last,v_old
    FROM klasse_connect_private.gateways WHERE token_hash=p_token_hash
      AND revoked_at IS NULL AND paired_at IS NOT NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF v_last IS NULL OR v_last<=v_now-interval '30 seconds' THEN
    UPDATE klasse_connect_private.gateways SET last_seen_at=v_now,modem_state=p_state WHERE id=v_id;
  END IF;
  RETURN true;
END; $$;
REVOKE ALL ON FUNCTION public.klasse_connect_pair(text,text) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.klasse_connect_heartbeat(text,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_connect_pair(text,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.klasse_connect_heartbeat(text,text,text) TO service_role;
COMMIT;
 THEN
      RAISE EXCEPTION 'INVALID_MODEM' USING ERRCODE='22023'; END IF;
    INSERT INTO klasse_connect_private.school_modem(escola_id,fingerprint)
    VALUES(p_school,p_label) ON CONFLICT(escola_id) DO NOTHING;
    IF NOT EXISTS(SELECT 1 FROM klasse_connect_private.school_modem WHERE escola_id=p_school AND fingerprint=p_label)
      THEN RAISE EXCEPTION 'MODEM_ALREADY_BOUND' USING ERRCODE='22023'; END IF;
    RETURN jsonb_build_object('bound',true);
  ELSIF p_action='issue' THEN
    IF p_label IS NULL OR char_length(btrim(p_label)) NOT BETWEEN 1 AND 80
      THEN RAISE EXCEPTION 'INVALID_LABEL' USING ERRCODE='22023'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('klasse-connect:'||p_school::text,0));
    IF (SELECT count(*) FROM klasse_connect_private.gateways g
        WHERE g.escola_id=p_school AND g.revoked_at IS NULL
          AND (g.paired_at IS NOT NULL OR g.pairing_expires_at>v_now))>=10
      THEN RAISE EXCEPTION 'GATEWAY_LIMIT' USING ERRCODE='22023'; END IF;
    -- Two independent random UUIDs: 244 bits of entropy, never stored raw.
    v_code := replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
    INSERT INTO klasse_connect_private.gateways(escola_id,label,created_by,pairing_hash,pairing_expires_at)
      VALUES(p_school,btrim(p_label),v_user,encode(sha256(convert_to(v_code,'UTF8')),'hex'),v_now+interval '10 minutes')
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
      AND paired_at IS NULL AND revoked_at IS NULL
    RETURNING id INTO v_id;
  RETURN v_id IS NOT NULL;
EXCEPTION WHEN unique_violation THEN RETURN false;
END; $$;

CREATE FUNCTION public.klasse_connect_heartbeat(p_token_hash text,p_state text)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE v_id uuid; v_last timestamptz; v_old text; v_now timestamptz:=statement_timestamp();
BEGIN
  IF p_token_hash IS NULL OR p_token_hash !~ '^[a-f0-9]{64}$' OR p_state IS NULL
     OR p_state NOT IN ('absent','unverified','not_ready','ready_for_test') THEN RETURN false; END IF;
  SELECT id,last_seen_at,modem_state INTO v_id,v_last,v_old
    FROM klasse_connect_private.gateways WHERE token_hash=p_token_hash
      AND revoked_at IS NULL AND paired_at IS NOT NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF v_last IS NULL OR v_last<=v_now-interval '30 seconds' THEN
    UPDATE klasse_connect_private.gateways SET last_seen_at=v_now,modem_state=p_state WHERE id=v_id;
  END IF;
  RETURN true;
END; $$;
REVOKE ALL ON FUNCTION public.klasse_connect_pair(text,text) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.klasse_connect_heartbeat(text,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_connect_pair(text,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.klasse_connect_heartbeat(text,text,text) TO service_role;
COMMIT;
),
  modem_state text NOT NULL DEFAULT 'unverified'
    CHECK (modem_state IN ('absent','unverified','not_ready','ready_for_test')),
  CHECK (pairing_hash IS NULL OR pairing_hash ~ '^[a-f0-9]{64}$'),
  CHECK (token_hash IS NULL OR token_hash ~ '^[a-f0-9]{64}$')
);
ALTER TABLE klasse_connect_private.gateways ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE klasse_connect_private.gateways FROM PUBLIC, anon, authenticated;
GRANT SELECT, UPDATE ON TABLE klasse_connect_private.gateways TO service_role;
CREATE INDEX gateways_school_idx ON klasse_connect_private.gateways(escola_id,created_at DESC,id);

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

  IF p_action='issue' THEN
    IF p_label IS NULL OR char_length(btrim(p_label)) NOT BETWEEN 1 AND 80
      THEN RAISE EXCEPTION 'INVALID_LABEL' USING ERRCODE='22023'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('klasse-connect:'||p_school::text,0));
    IF (SELECT count(*) FROM klasse_connect_private.gateways g
        WHERE g.escola_id=p_school AND g.revoked_at IS NULL
          AND (g.paired_at IS NOT NULL OR g.pairing_expires_at>v_now))>=10
      THEN RAISE EXCEPTION 'GATEWAY_LIMIT' USING ERRCODE='22023'; END IF;
    -- Two independent random UUIDs: 244 bits of entropy, never stored raw.
    v_code := replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
    INSERT INTO klasse_connect_private.gateways(escola_id,label,created_by,pairing_hash,pairing_expires_at)
      VALUES(p_school,btrim(p_label),v_user,encode(sha256(convert_to(v_code,'UTF8')),'hex'),v_now+interval '10 minutes')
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
      AND paired_at IS NULL AND revoked_at IS NULL
    RETURNING id INTO v_id;
  RETURN v_id IS NOT NULL;
EXCEPTION WHEN unique_violation THEN RETURN false;
END; $$;

CREATE FUNCTION public.klasse_connect_heartbeat(p_token_hash text,p_state text)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE v_id uuid; v_last timestamptz; v_old text; v_now timestamptz:=statement_timestamp();
BEGIN
  IF p_token_hash IS NULL OR p_token_hash !~ '^[a-f0-9]{64}$' OR p_state IS NULL
     OR p_state NOT IN ('absent','unverified','not_ready','ready_for_test') THEN RETURN false; END IF;
  SELECT id,last_seen_at,modem_state INTO v_id,v_last,v_old
    FROM klasse_connect_private.gateways WHERE token_hash=p_token_hash
      AND revoked_at IS NULL AND paired_at IS NOT NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF v_last IS NULL OR v_last<=v_now-interval '30 seconds' THEN
    UPDATE klasse_connect_private.gateways SET last_seen_at=v_now,modem_state=p_state WHERE id=v_id;
  END IF;
  RETURN true;
END; $$;
REVOKE ALL ON FUNCTION public.klasse_connect_pair(text,text) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.klasse_connect_heartbeat(text,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_connect_pair(text,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.klasse_connect_heartbeat(text,text,text) TO service_role;
COMMIT;
),
 active_gateway uuid,
 FOREIGN KEY(active_gateway) REFERENCES klasse_connect_private.gateways(id) ON DELETE SET NULL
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

  IF p_action='issue' THEN
    IF p_label IS NULL OR char_length(btrim(p_label)) NOT BETWEEN 1 AND 80
      THEN RAISE EXCEPTION 'INVALID_LABEL' USING ERRCODE='22023'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('klasse-connect:'||p_school::text,0));
    IF (SELECT count(*) FROM klasse_connect_private.gateways g
        WHERE g.escola_id=p_school AND g.revoked_at IS NULL
          AND (g.paired_at IS NOT NULL OR g.pairing_expires_at>v_now))>=10
      THEN RAISE EXCEPTION 'GATEWAY_LIMIT' USING ERRCODE='22023'; END IF;
    -- Two independent random UUIDs: 244 bits of entropy, never stored raw.
    v_code := replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
    INSERT INTO klasse_connect_private.gateways(escola_id,label,created_by,pairing_hash,pairing_expires_at)
      VALUES(p_school,btrim(p_label),v_user,encode(sha256(convert_to(v_code,'UTF8')),'hex'),v_now+interval '10 minutes')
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
      AND paired_at IS NULL AND revoked_at IS NULL
    RETURNING id INTO v_id;
  RETURN v_id IS NOT NULL;
EXCEPTION WHEN unique_violation THEN RETURN false;
END; $$;

CREATE FUNCTION public.klasse_connect_heartbeat(p_token_hash text,p_state text)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE v_id uuid; v_last timestamptz; v_old text; v_now timestamptz:=statement_timestamp();
BEGIN
  IF p_token_hash IS NULL OR p_token_hash !~ '^[a-f0-9]{64}$' OR p_state IS NULL
     OR p_state NOT IN ('absent','unverified','not_ready','ready_for_test') THEN RETURN false; END IF;
  SELECT id,last_seen_at,modem_state INTO v_id,v_last,v_old
    FROM klasse_connect_private.gateways WHERE token_hash=p_token_hash
      AND revoked_at IS NULL AND paired_at IS NOT NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF v_last IS NULL OR v_last<=v_now-interval '30 seconds' THEN
    UPDATE klasse_connect_private.gateways SET last_seen_at=v_now,modem_state=p_state WHERE id=v_id;
  END IF;
  RETURN true;
END; $$;
REVOKE ALL ON FUNCTION public.klasse_connect_pair(text,text) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.klasse_connect_heartbeat(text,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_connect_pair(text,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.klasse_connect_heartbeat(text,text,text) TO service_role;
COMMIT;
),
  modem_state text NOT NULL DEFAULT 'unverified'
    CHECK (modem_state IN ('absent','unverified','not_ready','ready_for_test')),
  CHECK (pairing_hash IS NULL OR pairing_hash ~ '^[a-f0-9]{64}$'),
  CHECK (token_hash IS NULL OR token_hash ~ '^[a-f0-9]{64}$')
);
ALTER TABLE klasse_connect_private.gateways ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE klasse_connect_private.gateways FROM PUBLIC, anon, authenticated;
GRANT SELECT, UPDATE ON TABLE klasse_connect_private.gateways TO service_role;
CREATE INDEX gateways_school_idx ON klasse_connect_private.gateways(escola_id,created_at DESC,id);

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

  IF p_action='issue' THEN
    IF p_label IS NULL OR char_length(btrim(p_label)) NOT BETWEEN 1 AND 80
      THEN RAISE EXCEPTION 'INVALID_LABEL' USING ERRCODE='22023'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('klasse-connect:'||p_school::text,0));
    IF (SELECT count(*) FROM klasse_connect_private.gateways g
        WHERE g.escola_id=p_school AND g.revoked_at IS NULL
          AND (g.paired_at IS NOT NULL OR g.pairing_expires_at>v_now))>=10
      THEN RAISE EXCEPTION 'GATEWAY_LIMIT' USING ERRCODE='22023'; END IF;
    -- Two independent random UUIDs: 244 bits of entropy, never stored raw.
    v_code := replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
    INSERT INTO klasse_connect_private.gateways(escola_id,label,created_by,pairing_hash,pairing_expires_at)
      VALUES(p_school,btrim(p_label),v_user,encode(sha256(convert_to(v_code,'UTF8')),'hex'),v_now+interval '10 minutes')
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
      AND paired_at IS NULL AND revoked_at IS NULL
    RETURNING id INTO v_id;
  RETURN v_id IS NOT NULL;
EXCEPTION WHEN unique_violation THEN RETURN false;
END; $$;

CREATE FUNCTION public.klasse_connect_heartbeat(p_token_hash text,p_state text)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE v_id uuid; v_last timestamptz; v_old text; v_now timestamptz:=statement_timestamp();
BEGIN
  IF p_token_hash IS NULL OR p_token_hash !~ '^[a-f0-9]{64}$' OR p_state IS NULL
     OR p_state NOT IN ('absent','unverified','not_ready','ready_for_test') THEN RETURN false; END IF;
  SELECT id,last_seen_at,modem_state INTO v_id,v_last,v_old
    FROM klasse_connect_private.gateways WHERE token_hash=p_token_hash
      AND revoked_at IS NULL AND paired_at IS NOT NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF v_last IS NULL OR v_last<=v_now-interval '30 seconds' THEN
    UPDATE klasse_connect_private.gateways SET last_seen_at=v_now,modem_state=p_state WHERE id=v_id;
  END IF;
  RETURN true;
END; $$;
REVOKE ALL ON FUNCTION public.klasse_connect_pair(text,text) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.klasse_connect_heartbeat(text,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_connect_pair(text,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.klasse_connect_heartbeat(text,text,text) TO service_role;
COMMIT;
) THEN RETURN false; END IF;
  IF p_state='ready_for_test' AND p_fingerprint IS NULL THEN p_state:='unverified'; END IF;
  IF p_state='absent' THEN p_fingerprint:=NULL; END IF;
  SELECT id,last_seen_at,modem_state INTO v_id,v_last,v_old
    FROM klasse_connect_private.gateways WHERE token_hash=p_token_hash
      AND revoked_at IS NULL AND paired_at IS NOT NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF v_last IS NULL OR v_last<=v_now-interval '30 seconds' THEN
    UPDATE klasse_connect_private.gateways SET last_seen_at=v_now,modem_state=p_state WHERE id=v_id;
  END IF;
  RETURN true;
END; $$;
REVOKE ALL ON FUNCTION public.klasse_connect_pair(text,text) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.klasse_connect_heartbeat(text,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_connect_pair(text,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.klasse_connect_heartbeat(text,text,text) TO service_role;
COMMIT;
),
  modem_state text NOT NULL DEFAULT 'unverified'
    CHECK (modem_state IN ('absent','unverified','not_ready','ready_for_test')),
  CHECK (pairing_hash IS NULL OR pairing_hash ~ '^[a-f0-9]{64}$'),
  CHECK (token_hash IS NULL OR token_hash ~ '^[a-f0-9]{64}$')
);
ALTER TABLE klasse_connect_private.gateways ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE klasse_connect_private.gateways FROM PUBLIC, anon, authenticated;
GRANT SELECT, UPDATE ON TABLE klasse_connect_private.gateways TO service_role;
CREATE INDEX gateways_school_idx ON klasse_connect_private.gateways(escola_id,created_at DESC,id);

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

  IF p_action='issue' THEN
    IF p_label IS NULL OR char_length(btrim(p_label)) NOT BETWEEN 1 AND 80
      THEN RAISE EXCEPTION 'INVALID_LABEL' USING ERRCODE='22023'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('klasse-connect:'||p_school::text,0));
    IF (SELECT count(*) FROM klasse_connect_private.gateways g
        WHERE g.escola_id=p_school AND g.revoked_at IS NULL
          AND (g.paired_at IS NOT NULL OR g.pairing_expires_at>v_now))>=10
      THEN RAISE EXCEPTION 'GATEWAY_LIMIT' USING ERRCODE='22023'; END IF;
    -- Two independent random UUIDs: 244 bits of entropy, never stored raw.
    v_code := replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
    INSERT INTO klasse_connect_private.gateways(escola_id,label,created_by,pairing_hash,pairing_expires_at)
      VALUES(p_school,btrim(p_label),v_user,encode(sha256(convert_to(v_code,'UTF8')),'hex'),v_now+interval '10 minutes')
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
      AND paired_at IS NULL AND revoked_at IS NULL
    RETURNING id INTO v_id;
  RETURN v_id IS NOT NULL;
EXCEPTION WHEN unique_violation THEN RETURN false;
END; $$;

CREATE FUNCTION public.klasse_connect_heartbeat(p_token_hash text,p_state text)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE v_id uuid; v_last timestamptz; v_old text; v_now timestamptz:=statement_timestamp();
BEGIN
  IF p_token_hash IS NULL OR p_token_hash !~ '^[a-f0-9]{64}$' OR p_state IS NULL
     OR p_state NOT IN ('absent','unverified','not_ready','ready_for_test') THEN RETURN false; END IF;
  SELECT id,last_seen_at,modem_state INTO v_id,v_last,v_old
    FROM klasse_connect_private.gateways WHERE token_hash=p_token_hash
      AND revoked_at IS NULL AND paired_at IS NOT NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF v_last IS NULL OR v_last<=v_now-interval '30 seconds' THEN
    UPDATE klasse_connect_private.gateways SET last_seen_at=v_now,modem_state=p_state WHERE id=v_id;
  END IF;
  RETURN true;
END; $$;
REVOKE ALL ON FUNCTION public.klasse_connect_pair(text,text) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.klasse_connect_heartbeat(text,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_connect_pair(text,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.klasse_connect_heartbeat(text,text,text) TO service_role;
COMMIT;
),
 active_gateway uuid,
 FOREIGN KEY(active_gateway) REFERENCES klasse_connect_private.gateways(id) ON DELETE SET NULL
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

  IF p_action='issue' THEN
    IF p_label IS NULL OR char_length(btrim(p_label)) NOT BETWEEN 1 AND 80
      THEN RAISE EXCEPTION 'INVALID_LABEL' USING ERRCODE='22023'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('klasse-connect:'||p_school::text,0));
    IF (SELECT count(*) FROM klasse_connect_private.gateways g
        WHERE g.escola_id=p_school AND g.revoked_at IS NULL
          AND (g.paired_at IS NOT NULL OR g.pairing_expires_at>v_now))>=10
      THEN RAISE EXCEPTION 'GATEWAY_LIMIT' USING ERRCODE='22023'; END IF;
    -- Two independent random UUIDs: 244 bits of entropy, never stored raw.
    v_code := replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
    INSERT INTO klasse_connect_private.gateways(escola_id,label,created_by,pairing_hash,pairing_expires_at)
      VALUES(p_school,btrim(p_label),v_user,encode(sha256(convert_to(v_code,'UTF8')),'hex'),v_now+interval '10 minutes')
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
      AND paired_at IS NULL AND revoked_at IS NULL
    RETURNING id INTO v_id;
  RETURN v_id IS NOT NULL;
EXCEPTION WHEN unique_violation THEN RETURN false;
END; $$;

CREATE FUNCTION public.klasse_connect_heartbeat(p_token_hash text,p_state text)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE v_id uuid; v_last timestamptz; v_old text; v_now timestamptz:=statement_timestamp();
BEGIN
  IF p_token_hash IS NULL OR p_token_hash !~ '^[a-f0-9]{64}$' OR p_state IS NULL
     OR p_state NOT IN ('absent','unverified','not_ready','ready_for_test') THEN RETURN false; END IF;
  SELECT id,last_seen_at,modem_state INTO v_id,v_last,v_old
    FROM klasse_connect_private.gateways WHERE token_hash=p_token_hash
      AND revoked_at IS NULL AND paired_at IS NOT NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF v_last IS NULL OR v_last<=v_now-interval '30 seconds' THEN
    UPDATE klasse_connect_private.gateways SET last_seen_at=v_now,modem_state=p_state WHERE id=v_id;
  END IF;
  RETURN true;
END; $$;
REVOKE ALL ON FUNCTION public.klasse_connect_pair(text,text) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.klasse_connect_heartbeat(text,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_connect_pair(text,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.klasse_connect_heartbeat(text,text,text) TO service_role;
COMMIT;
),
  modem_state text NOT NULL DEFAULT 'unverified'
    CHECK (modem_state IN ('absent','unverified','not_ready','ready_for_test')),
  CHECK (pairing_hash IS NULL OR pairing_hash ~ '^[a-f0-9]{64}$'),
  CHECK (token_hash IS NULL OR token_hash ~ '^[a-f0-9]{64}$')
);
ALTER TABLE klasse_connect_private.gateways ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE klasse_connect_private.gateways FROM PUBLIC, anon, authenticated;
GRANT SELECT, UPDATE ON TABLE klasse_connect_private.gateways TO service_role;
CREATE INDEX gateways_school_idx ON klasse_connect_private.gateways(escola_id,created_at DESC,id);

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

  IF p_action='issue' THEN
    IF p_label IS NULL OR char_length(btrim(p_label)) NOT BETWEEN 1 AND 80
      THEN RAISE EXCEPTION 'INVALID_LABEL' USING ERRCODE='22023'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('klasse-connect:'||p_school::text,0));
    IF (SELECT count(*) FROM klasse_connect_private.gateways g
        WHERE g.escola_id=p_school AND g.revoked_at IS NULL
          AND (g.paired_at IS NOT NULL OR g.pairing_expires_at>v_now))>=10
      THEN RAISE EXCEPTION 'GATEWAY_LIMIT' USING ERRCODE='22023'; END IF;
    -- Two independent random UUIDs: 244 bits of entropy, never stored raw.
    v_code := replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
    INSERT INTO klasse_connect_private.gateways(escola_id,label,created_by,pairing_hash,pairing_expires_at)
      VALUES(p_school,btrim(p_label),v_user,encode(sha256(convert_to(v_code,'UTF8')),'hex'),v_now+interval '10 minutes')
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
      AND paired_at IS NULL AND revoked_at IS NULL
    RETURNING id INTO v_id;
  RETURN v_id IS NOT NULL;
EXCEPTION WHEN unique_violation THEN RETURN false;
END; $$;

CREATE FUNCTION public.klasse_connect_heartbeat(p_token_hash text,p_state text)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE v_id uuid; v_last timestamptz; v_old text; v_now timestamptz:=statement_timestamp();
BEGIN
  IF p_token_hash IS NULL OR p_token_hash !~ '^[a-f0-9]{64}$' OR p_state IS NULL
     OR p_state NOT IN ('absent','unverified','not_ready','ready_for_test') THEN RETURN false; END IF;
  SELECT id,last_seen_at,modem_state INTO v_id,v_last,v_old
    FROM klasse_connect_private.gateways WHERE token_hash=p_token_hash
      AND revoked_at IS NULL AND paired_at IS NOT NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF v_last IS NULL OR v_last<=v_now-interval '30 seconds' THEN
    UPDATE klasse_connect_private.gateways SET last_seen_at=v_now,modem_state=p_state WHERE id=v_id;
  END IF;
  RETURN true;
END; $$;
REVOKE ALL ON FUNCTION public.klasse_connect_pair(text,text) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.klasse_connect_heartbeat(text,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_connect_pair(text,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.klasse_connect_heartbeat(text,text,text) TO service_role;
COMMIT;
 THEN
      RAISE EXCEPTION 'INVALID_MODEM' USING ERRCODE='22023'; END IF;
    INSERT INTO klasse_connect_private.school_modem(escola_id,fingerprint)
    VALUES(p_school,p_label) ON CONFLICT(escola_id) DO NOTHING;
    IF NOT EXISTS(SELECT 1 FROM klasse_connect_private.school_modem WHERE escola_id=p_school AND fingerprint=p_label)
      THEN RAISE EXCEPTION 'MODEM_ALREADY_BOUND' USING ERRCODE='22023'; END IF;
    RETURN jsonb_build_object('bound',true);
  ELSIF p_action='issue' THEN
    IF p_label IS NULL OR char_length(btrim(p_label)) NOT BETWEEN 1 AND 80
      THEN RAISE EXCEPTION 'INVALID_LABEL' USING ERRCODE='22023'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('klasse-connect:'||p_school::text,0));
    IF (SELECT count(*) FROM klasse_connect_private.gateways g
        WHERE g.escola_id=p_school AND g.revoked_at IS NULL
          AND (g.paired_at IS NOT NULL OR g.pairing_expires_at>v_now))>=10
      THEN RAISE EXCEPTION 'GATEWAY_LIMIT' USING ERRCODE='22023'; END IF;
    -- Two independent random UUIDs: 244 bits of entropy, never stored raw.
    v_code := replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
    INSERT INTO klasse_connect_private.gateways(escola_id,label,created_by,pairing_hash,pairing_expires_at)
      VALUES(p_school,btrim(p_label),v_user,encode(sha256(convert_to(v_code,'UTF8')),'hex'),v_now+interval '10 minutes')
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
      AND paired_at IS NULL AND revoked_at IS NULL
    RETURNING id INTO v_id;
  RETURN v_id IS NOT NULL;
EXCEPTION WHEN unique_violation THEN RETURN false;
END; $$;

CREATE FUNCTION public.klasse_connect_heartbeat(p_token_hash text,p_state text)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE v_id uuid; v_last timestamptz; v_old text; v_now timestamptz:=statement_timestamp();
BEGIN
  IF p_token_hash IS NULL OR p_token_hash !~ '^[a-f0-9]{64}$' OR p_state IS NULL
     OR p_state NOT IN ('absent','unverified','not_ready','ready_for_test') THEN RETURN false; END IF;
  SELECT id,last_seen_at,modem_state INTO v_id,v_last,v_old
    FROM klasse_connect_private.gateways WHERE token_hash=p_token_hash
      AND revoked_at IS NULL AND paired_at IS NOT NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF v_last IS NULL OR v_last<=v_now-interval '30 seconds' THEN
    UPDATE klasse_connect_private.gateways SET last_seen_at=v_now,modem_state=p_state WHERE id=v_id;
  END IF;
  RETURN true;
END; $$;
REVOKE ALL ON FUNCTION public.klasse_connect_pair(text,text) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.klasse_connect_heartbeat(text,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_connect_pair(text,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.klasse_connect_heartbeat(text,text,text) TO service_role;
COMMIT;
),
  modem_state text NOT NULL DEFAULT 'unverified'
    CHECK (modem_state IN ('absent','unverified','not_ready','ready_for_test')),
  CHECK (pairing_hash IS NULL OR pairing_hash ~ '^[a-f0-9]{64}$'),
  CHECK (token_hash IS NULL OR token_hash ~ '^[a-f0-9]{64}$')
);
ALTER TABLE klasse_connect_private.gateways ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE klasse_connect_private.gateways FROM PUBLIC, anon, authenticated;
GRANT SELECT, UPDATE ON TABLE klasse_connect_private.gateways TO service_role;
CREATE INDEX gateways_school_idx ON klasse_connect_private.gateways(escola_id,created_at DESC,id);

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

  IF p_action='issue' THEN
    IF p_label IS NULL OR char_length(btrim(p_label)) NOT BETWEEN 1 AND 80
      THEN RAISE EXCEPTION 'INVALID_LABEL' USING ERRCODE='22023'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('klasse-connect:'||p_school::text,0));
    IF (SELECT count(*) FROM klasse_connect_private.gateways g
        WHERE g.escola_id=p_school AND g.revoked_at IS NULL
          AND (g.paired_at IS NOT NULL OR g.pairing_expires_at>v_now))>=10
      THEN RAISE EXCEPTION 'GATEWAY_LIMIT' USING ERRCODE='22023'; END IF;
    -- Two independent random UUIDs: 244 bits of entropy, never stored raw.
    v_code := replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
    INSERT INTO klasse_connect_private.gateways(escola_id,label,created_by,pairing_hash,pairing_expires_at)
      VALUES(p_school,btrim(p_label),v_user,encode(sha256(convert_to(v_code,'UTF8')),'hex'),v_now+interval '10 minutes')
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
      AND paired_at IS NULL AND revoked_at IS NULL
    RETURNING id INTO v_id;
  RETURN v_id IS NOT NULL;
EXCEPTION WHEN unique_violation THEN RETURN false;
END; $$;

CREATE FUNCTION public.klasse_connect_heartbeat(p_token_hash text,p_state text)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE v_id uuid; v_last timestamptz; v_old text; v_now timestamptz:=statement_timestamp();
BEGIN
  IF p_token_hash IS NULL OR p_token_hash !~ '^[a-f0-9]{64}$' OR p_state IS NULL
     OR p_state NOT IN ('absent','unverified','not_ready','ready_for_test') THEN RETURN false; END IF;
  SELECT id,last_seen_at,modem_state INTO v_id,v_last,v_old
    FROM klasse_connect_private.gateways WHERE token_hash=p_token_hash
      AND revoked_at IS NULL AND paired_at IS NOT NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF v_last IS NULL OR v_last<=v_now-interval '30 seconds' THEN
    UPDATE klasse_connect_private.gateways SET last_seen_at=v_now,modem_state=p_state WHERE id=v_id;
  END IF;
  RETURN true;
END; $$;
REVOKE ALL ON FUNCTION public.klasse_connect_pair(text,text) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.klasse_connect_heartbeat(text,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_connect_pair(text,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.klasse_connect_heartbeat(text,text,text) TO service_role;
COMMIT;
),
 active_gateway uuid,
 FOREIGN KEY(active_gateway) REFERENCES klasse_connect_private.gateways(id) ON DELETE SET NULL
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

  IF p_action='issue' THEN
    IF p_label IS NULL OR char_length(btrim(p_label)) NOT BETWEEN 1 AND 80
      THEN RAISE EXCEPTION 'INVALID_LABEL' USING ERRCODE='22023'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('klasse-connect:'||p_school::text,0));
    IF (SELECT count(*) FROM klasse_connect_private.gateways g
        WHERE g.escola_id=p_school AND g.revoked_at IS NULL
          AND (g.paired_at IS NOT NULL OR g.pairing_expires_at>v_now))>=10
      THEN RAISE EXCEPTION 'GATEWAY_LIMIT' USING ERRCODE='22023'; END IF;
    -- Two independent random UUIDs: 244 bits of entropy, never stored raw.
    v_code := replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
    INSERT INTO klasse_connect_private.gateways(escola_id,label,created_by,pairing_hash,pairing_expires_at)
      VALUES(p_school,btrim(p_label),v_user,encode(sha256(convert_to(v_code,'UTF8')),'hex'),v_now+interval '10 minutes')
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
      AND paired_at IS NULL AND revoked_at IS NULL
    RETURNING id INTO v_id;
  RETURN v_id IS NOT NULL;
EXCEPTION WHEN unique_violation THEN RETURN false;
END; $$;

CREATE FUNCTION public.klasse_connect_heartbeat(p_token_hash text,p_state text)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE v_id uuid; v_last timestamptz; v_old text; v_now timestamptz:=statement_timestamp();
BEGIN
  IF p_token_hash IS NULL OR p_token_hash !~ '^[a-f0-9]{64}$' OR p_state IS NULL
     OR p_state NOT IN ('absent','unverified','not_ready','ready_for_test') THEN RETURN false; END IF;
  SELECT id,last_seen_at,modem_state INTO v_id,v_last,v_old
    FROM klasse_connect_private.gateways WHERE token_hash=p_token_hash
      AND revoked_at IS NULL AND paired_at IS NOT NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF v_last IS NULL OR v_last<=v_now-interval '30 seconds' THEN
    UPDATE klasse_connect_private.gateways SET last_seen_at=v_now,modem_state=p_state WHERE id=v_id;
  END IF;
  RETURN true;
END; $$;
REVOKE ALL ON FUNCTION public.klasse_connect_pair(text,text) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.klasse_connect_heartbeat(text,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_connect_pair(text,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.klasse_connect_heartbeat(text,text,text) TO service_role;
COMMIT;
),
  modem_state text NOT NULL DEFAULT 'unverified'
    CHECK (modem_state IN ('absent','unverified','not_ready','ready_for_test')),
  CHECK (pairing_hash IS NULL OR pairing_hash ~ '^[a-f0-9]{64}$'),
  CHECK (token_hash IS NULL OR token_hash ~ '^[a-f0-9]{64}$')
);
ALTER TABLE klasse_connect_private.gateways ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE klasse_connect_private.gateways FROM PUBLIC, anon, authenticated;
GRANT SELECT, UPDATE ON TABLE klasse_connect_private.gateways TO service_role;
CREATE INDEX gateways_school_idx ON klasse_connect_private.gateways(escola_id,created_at DESC,id);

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

  IF p_action='issue' THEN
    IF p_label IS NULL OR char_length(btrim(p_label)) NOT BETWEEN 1 AND 80
      THEN RAISE EXCEPTION 'INVALID_LABEL' USING ERRCODE='22023'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('klasse-connect:'||p_school::text,0));
    IF (SELECT count(*) FROM klasse_connect_private.gateways g
        WHERE g.escola_id=p_school AND g.revoked_at IS NULL
          AND (g.paired_at IS NOT NULL OR g.pairing_expires_at>v_now))>=10
      THEN RAISE EXCEPTION 'GATEWAY_LIMIT' USING ERRCODE='22023'; END IF;
    -- Two independent random UUIDs: 244 bits of entropy, never stored raw.
    v_code := replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
    INSERT INTO klasse_connect_private.gateways(escola_id,label,created_by,pairing_hash,pairing_expires_at)
      VALUES(p_school,btrim(p_label),v_user,encode(sha256(convert_to(v_code,'UTF8')),'hex'),v_now+interval '10 minutes')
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
      AND paired_at IS NULL AND revoked_at IS NULL
    RETURNING id INTO v_id;
  RETURN v_id IS NOT NULL;
EXCEPTION WHEN unique_violation THEN RETURN false;
END; $$;

CREATE FUNCTION public.klasse_connect_heartbeat(p_token_hash text,p_state text)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE v_id uuid; v_last timestamptz; v_old text; v_now timestamptz:=statement_timestamp();
BEGIN
  IF p_token_hash IS NULL OR p_token_hash !~ '^[a-f0-9]{64}$' OR p_state IS NULL
     OR p_state NOT IN ('absent','unverified','not_ready','ready_for_test') THEN RETURN false; END IF;
  SELECT id,last_seen_at,modem_state INTO v_id,v_last,v_old
    FROM klasse_connect_private.gateways WHERE token_hash=p_token_hash
      AND revoked_at IS NULL AND paired_at IS NOT NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF v_last IS NULL OR v_last<=v_now-interval '30 seconds' THEN
    UPDATE klasse_connect_private.gateways SET last_seen_at=v_now,modem_state=p_state WHERE id=v_id;
  END IF;
  RETURN true;
END; $$;
REVOKE ALL ON FUNCTION public.klasse_connect_pair(text,text) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.klasse_connect_heartbeat(text,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_connect_pair(text,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.klasse_connect_heartbeat(text,text,text) TO service_role;
COMMIT;
