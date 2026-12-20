-- Candidate, after gateway.sql and queue.sql.
BEGIN;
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
COMMIT;
