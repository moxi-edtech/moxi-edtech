-- Incremental Connect role alignment; preserve original migration.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE OR REPLACE FUNCTION klasse_connect_private.manage(p_school uuid,p_action text,p_label text,p_gateway uuid)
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
        IN ('admin','admin_escola','staff_admin','diretor','admin_financeiro')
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

CREATE OR REPLACE FUNCTION klasse_connect_private.pair_setup(p_pair_hash text,p_token_hash text,p_fingerprint text)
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
  AND e.tenant_type='k12' AND lower(trim(coalesce(e.papel::text,e.role::text))) IN ('admin','admin_escola','staff_admin','diretor','admin_financeiro'))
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

COMMIT;
