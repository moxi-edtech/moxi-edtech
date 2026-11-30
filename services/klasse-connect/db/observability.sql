-- School-scoped operational diagnostics, after all source adapters.
BEGIN;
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
COMMIT;
