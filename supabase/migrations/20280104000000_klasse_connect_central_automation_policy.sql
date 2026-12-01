-- Forward-only Connect central policy; source SHA256 e620108e9e200d9112c69f4979810f5bb4edc168af7ba831f250c82f025e4043
-- Forward-only policy ownership. Existing producers continue using the same
-- materialized preferences and START checks; never enable a school's master flag.
BEGIN;
SET LOCAL lock_timeout='5s';
ALTER TABLE klasse_connect_private.sms_event_preferences ADD COLUMN inherited boolean NOT NULL DEFAULT false;
CREATE TABLE klasse_connect_private.sms_event_defaults (
 event_key text PRIMARY KEY REFERENCES klasse_connect_private.sms_event_catalog(key),
 enabled boolean NOT NULL,
 updated_by uuid,
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE klasse_connect_private.sms_event_defaults ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE klasse_connect_private.sms_event_defaults FROM PUBLIC,anon,authenticated,service_role;
CREATE TABLE klasse_connect_private.sms_policy_audit (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 escola_id uuid,
 actor_id uuid NOT NULL,
 action text NOT NULL CHECK(action IN ('event','limit')),
 event_key text,
 previous jsonb NOT NULL,
 current_value jsonb NOT NULL,
 occurred_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE klasse_connect_private.sms_policy_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE klasse_connect_private.sms_policy_audit FROM PUBLIC,anon,authenticated,service_role;
INSERT INTO klasse_connect_private.sms_event_defaults(event_key,enabled)
SELECT key,implemented FROM klasse_connect_private.sms_event_catalog;
-- Preserve explicit choices already made, including opt-outs. Missing rows
-- inherit the supported catalogue. No consent or message is created here.
INSERT INTO klasse_connect_private.sms_event_preferences(escola_id,event_key,enabled,inherited)
SELECT m.escola_id,d.event_key,d.enabled,true
FROM klasse_connect_private.school_modem m CROSS JOIN klasse_connect_private.sms_event_defaults d
ON CONFLICT(escola_id,event_key) DO NOTHING;

CREATE FUNCTION klasse_connect_private.sms_policy_bind_lock()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $bind_lock$
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('klasse-connect-automation-policy',0));
 RETURN NEW;
END $bind_lock$;
REVOKE ALL ON FUNCTION klasse_connect_private.sms_policy_bind_lock() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER zz_sms_policy_before_bind BEFORE INSERT ON klasse_connect_private.school_modem
FOR EACH ROW EXECUTE FUNCTION klasse_connect_private.sms_policy_bind_lock();

CREATE FUNCTION klasse_connect_private.sms_policy_seed()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $seed$
BEGIN
 INSERT INTO klasse_connect_private.sms_event_preferences AS pref(escola_id,event_key,enabled,inherited)
 SELECT NEW.escola_id,c.key,coalesce(d.enabled,false) AND c.implemented,true
 FROM klasse_connect_private.sms_event_catalog c LEFT JOIN klasse_connect_private.sms_event_defaults d ON d.event_key=c.key
 ON CONFLICT(escola_id,event_key) DO UPDATE SET enabled=excluded.enabled,updated_at=clock_timestamp(),updated_by=NULL WHERE pref.inherited;
 RETURN NEW;
END $seed$;
REVOKE ALL ON FUNCTION klasse_connect_private.sms_policy_seed() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER zz_sms_policy_after_bind AFTER INSERT ON klasse_connect_private.school_modem
FOR EACH ROW EXECUTE FUNCTION klasse_connect_private.sms_policy_seed();

-- Old browser versions and direct authenticated RPC callers can only read.
CREATE OR REPLACE FUNCTION klasse_connect_private.automation_settings(p_school uuid,p_event text DEFAULT NULL,p_enabled boolean DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $readonly$
DECLARE result jsonb; m klasse_connect_private.school_modem%ROWTYPE;
BEGIN
 IF p_event IS NOT NULL OR p_enabled IS NOT NULL THEN RAISE EXCEPTION 'CENTRAL_POLICY_ONLY' USING ERRCODE='42501'; END IF;
 PERFORM klasse_connect_private.manage(p_school,'list',NULL,NULL);
 SELECT coalesce(jsonb_agg(jsonb_build_object('key',c.key,'category',c.category,'label',c.label,'implemented',c.implemented,'enabled',coalesce(p.enabled,false) AND c.implemented) ORDER BY c.category,c.key),'[]'::jsonb)
 INTO result FROM klasse_connect_private.sms_event_catalog c LEFT JOIN klasse_connect_private.sms_event_preferences p ON p.event_key=c.key AND p.escola_id=p_school;
 SELECT * INTO m FROM klasse_connect_private.school_modem WHERE escola_id=p_school;
 RETURN jsonb_build_object('pilot_enabled',coalesce(m.automation_enabled,false),'events',result,
 'daily_limit',m.automation_daily_limit,'daily_ceiling',m.automation_daily_ceiling,
 'used_today',klasse_connect_private.sms_used_on_day(p_school,(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date));
END $readonly$;
REVOKE EXECUTE ON FUNCTION public.klasse_sms_set_daily_limit(uuid,integer) FROM PUBLIC,anon,authenticated,service_role;
REVOKE EXECUTE ON FUNCTION klasse_connect_private.set_automation_daily_limit(uuid,integer) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION klasse_connect_private.central_sms_policy(p_actor uuid,p_school uuid,p_action text,p_event text,p_expected jsonb,p_value jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' AS $policy$
DECLARE
 v_role text; v_before jsonb; v_after jsonb; v_default boolean; v_implemented boolean;
 v_override boolean; v_limit integer; v_bound boolean:=false; v_events jsonb;
BEGIN
 SELECT lower(btrim(role::text)) INTO v_role FROM public.profiles
 WHERE user_id=p_actor AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 1;
 IF p_actor IS NULL OR v_role IS NULL OR v_role NOT IN ('super_admin','global_admin','superadmin') THEN
  RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501';
 END IF;
 IF p_action IS NULL OR p_action NOT IN ('read','event','limit') THEN RAISE EXCEPTION 'INVALID_POLICY' USING ERRCODE='22023'; END IF;
 -- Pairing takes the same lock before inserting a binding. Policy writers
 -- serialize against one another and against START through school_modem locks.
 IF p_action<>'read' THEN PERFORM pg_advisory_xact_lock(hashtextextended('klasse-connect-automation-policy',0)); END IF;
 IF p_school IS NOT NULL THEN
  IF NOT EXISTS(SELECT 1 FROM public.escolas WHERE id=p_school) THEN RETURN NULL; END IF;
  IF p_action='read' THEN
   SELECT automation_daily_limit INTO v_limit FROM klasse_connect_private.school_modem WHERE escola_id=p_school;
  ELSE
   SELECT automation_daily_limit INTO v_limit FROM klasse_connect_private.school_modem WHERE escola_id=p_school FOR UPDATE;
  END IF;
  v_bound:=FOUND;
 END IF;
 IF p_action='event' THEN
  IF jsonb_typeof(p_value) IS DISTINCT FROM 'object' OR NOT (p_value ? 'enabled') OR p_value-'enabled'<>'{}'::jsonb
   OR jsonb_typeof(p_value->'enabled') NOT IN ('boolean','null') THEN RAISE EXCEPTION 'INVALID_POLICY' USING ERRCODE='22023'; END IF;
  SELECT c.implemented,coalesce(d.enabled,false) INTO v_implemented,v_default
   FROM klasse_connect_private.sms_event_catalog c LEFT JOIN klasse_connect_private.sms_event_defaults d ON d.event_key=c.key WHERE c.key=p_event;
  IF NOT FOUND OR NOT v_implemented THEN RAISE EXCEPTION 'EVENT_UNAVAILABLE' USING ERRCODE='22023'; END IF;
  v_override:=(p_value->>'enabled')::boolean;
  IF p_school IS NULL THEN
   IF v_override IS NULL THEN RAISE EXCEPTION 'INVALID_POLICY' USING ERRCODE='22023'; END IF;
   v_before:=jsonb_build_object('enabled',v_default);
  ELSE
   v_before:=jsonb_build_object('enabled',(SELECT enabled FROM klasse_connect_private.sms_event_preferences WHERE escola_id=p_school AND event_key=p_event AND NOT inherited));
  END IF;
  IF p_expected IS DISTINCT FROM v_before THEN RAISE EXCEPTION 'POLICY_CONFLICT' USING ERRCODE='40001'; END IF;
  v_after:=jsonb_build_object('enabled',v_override);
  IF v_before IS DISTINCT FROM v_after THEN
   IF p_school IS NULL THEN
    -- Deterministic row-lock order; a running START finishes first, subsequent
    -- STARTs see the new policy. Already authorized physical sends cannot be recalled.
    PERFORM 1 FROM klasse_connect_private.school_modem ORDER BY escola_id FOR UPDATE;
    INSERT INTO klasse_connect_private.sms_event_defaults(event_key,enabled,updated_by) VALUES(p_event,v_override,p_actor)
    ON CONFLICT(event_key) DO UPDATE SET enabled=excluded.enabled,updated_by=excluded.updated_by,updated_at=clock_timestamp();
    INSERT INTO klasse_connect_private.sms_event_preferences AS pref(escola_id,event_key,enabled,inherited,updated_by)
    SELECT escola_id,p_event,v_override,true,p_actor FROM klasse_connect_private.school_modem
    ON CONFLICT(escola_id,event_key) DO UPDATE SET enabled=excluded.enabled,updated_by=excluded.updated_by,updated_at=clock_timestamp()
    WHERE pref.inherited;
   ELSIF v_override IS NULL AND NOT v_bound THEN
    DELETE FROM klasse_connect_private.sms_event_preferences WHERE escola_id=p_school AND event_key=p_event;
   ELSE
    INSERT INTO klasse_connect_private.sms_event_preferences(escola_id,event_key,enabled,inherited,updated_by)
    VALUES(p_school,p_event,coalesce(v_override,v_default),v_override IS NULL,p_actor)
    ON CONFLICT(escola_id,event_key) DO UPDATE SET enabled=excluded.enabled,inherited=excluded.inherited,updated_by=excluded.updated_by,updated_at=clock_timestamp();
   END IF;
   INSERT INTO klasse_connect_private.sms_policy_audit(escola_id,actor_id,action,event_key,previous,current_value)
   VALUES(p_school,p_actor,p_action,p_event,v_before,v_after);
  END IF;
 ELSIF p_action='limit' THEN
  IF NOT v_bound OR jsonb_typeof(p_value) IS DISTINCT FROM 'object' OR NOT (p_value ? 'limit') OR p_value-'limit'<>'{}'::jsonb
   OR jsonb_typeof(p_value->'limit') NOT IN ('number','null') THEN RAISE EXCEPTION 'INVALID_POLICY' USING ERRCODE='22023'; END IF;
  IF p_value->>'limit' IS NOT NULL AND (p_value->>'limit' !~ '^[0-9]+$' OR (p_value->>'limit')::numeric NOT BETWEEN 1 AND 2147483647)
   THEN RAISE EXCEPTION 'INVALID_POLICY' USING ERRCODE='22023'; END IF;
  v_before:=jsonb_build_object('limit',v_limit);
  IF p_expected IS DISTINCT FROM v_before THEN RAISE EXCEPTION 'POLICY_CONFLICT' USING ERRCODE='40001'; END IF;
  v_limit:=(p_value->>'limit')::integer;
  v_after:=jsonb_build_object('limit',v_limit);
  IF v_before IS DISTINCT FROM v_after THEN
   UPDATE klasse_connect_private.school_modem SET automation_daily_limit=v_limit WHERE escola_id=p_school;
   INSERT INTO klasse_connect_private.sms_policy_audit(escola_id,actor_id,action,previous,current_value)
   VALUES(p_school,p_actor,p_action,v_before,v_after);
  END IF;
 ELSIF p_event IS NOT NULL OR p_expected IS NOT NULL OR p_value IS NOT NULL THEN
  RAISE EXCEPTION 'INVALID_POLICY' USING ERRCODE='22023';
 END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('key',c.key,'category',c.category,'label',c.label,'implemented',c.implemented,
  'default_enabled',coalesce(d.enabled,false) AND c.implemented,
  'override',CASE WHEN p.inherited IS FALSE THEN p.enabled ELSE NULL END,
  'enabled',coalesce(CASE WHEN p.inherited IS FALSE THEN p.enabled END,d.enabled,false) AND c.implemented)
  ORDER BY c.category,c.key),'[]'::jsonb) INTO v_events
 FROM klasse_connect_private.sms_event_catalog c LEFT JOIN klasse_connect_private.sms_event_defaults d ON d.event_key=c.key
 LEFT JOIN klasse_connect_private.sms_event_preferences p ON p.escola_id=p_school AND p.event_key=c.key;
 RETURN jsonb_build_object('school_id',p_school,'modem_bound',v_bound,'daily_limit',v_limit,'events',v_events);
END $policy$;
REVOKE ALL ON FUNCTION klasse_connect_private.central_sms_policy(uuid,uuid,text,text,jsonb,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_connect_private.central_sms_policy(uuid,uuid,text,text,jsonb,jsonb) TO service_role;
CREATE FUNCTION public.klasse_connect_central_policy(p_actor uuid,p_school uuid,p_action text DEFAULT 'read',p_event text DEFAULT NULL,p_expected jsonb DEFAULT NULL,p_value jsonb DEFAULT NULL)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $wrapper$
 SELECT klasse_connect_private.central_sms_policy(p_actor,p_school,p_action,p_event,p_expected,p_value)
$wrapper$;
REVOKE ALL ON FUNCTION public.klasse_connect_central_policy(uuid,uuid,text,text,jsonb,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_connect_central_policy(uuid,uuid,text,text,jsonb,jsonb) TO service_role;
COMMIT;
