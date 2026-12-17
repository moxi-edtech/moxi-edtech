-- Forward-only Connect provisioning; source SHA256 448c0490d718476f66f9a48bf318b4b28f5691c1a5bc400ef42d4a4c296f8d25
-- Candidate: school-level authorization, independent of hardware association.
-- Install after all Connect queue/automation components in a disposable database first.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE TABLE klasse_connect_private.school_provisioning_pending (
 escola_id uuid PRIMARY KEY REFERENCES public.escolas(id) ON DELETE CASCADE,
 pilot_test_enabled boolean NOT NULL,
 manual_sms_enabled boolean NOT NULL,
 finance_sms_enabled boolean NOT NULL,
 automation_enabled boolean NOT NULL,
 updated_by uuid NOT NULL
);
ALTER TABLE klasse_connect_private.school_provisioning_pending ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE klasse_connect_private.school_provisioning_pending FROM PUBLIC,anon,authenticated,service_role;

CREATE TABLE klasse_connect_private.school_provisioning_audit (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 escola_id uuid NOT NULL,
 actor_id uuid NOT NULL,
 action text NOT NULL CHECK(action IN ('configure','association_applied')),
 previous jsonb NOT NULL,
 current_flags jsonb NOT NULL,
 occurred_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE klasse_connect_private.school_provisioning_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE klasse_connect_private.school_provisioning_audit FROM PUBLIC,anon,authenticated,service_role;
CREATE INDEX school_provisioning_audit_school_idx ON klasse_connect_private.school_provisioning_audit(escola_id,id DESC);

CREATE FUNCTION klasse_connect_private.provisioning_flags(p_test boolean,p_manual boolean,p_finance boolean,p_automation boolean)
RETURNS jsonb LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT jsonb_build_object('test',p_test,'manual',p_manual,'finance',p_finance,'automation',p_automation)
$$;
REVOKE ALL ON FUNCTION klasse_connect_private.provisioning_flags(boolean,boolean,boolean,boolean) FROM PUBLIC,anon,authenticated,service_role;

-- Same per-school lock for configuration and first real modem INSERT.
-- Existing bindings remain the effective source of truth; no fake fingerprint.
CREATE FUNCTION klasse_connect_private.provisioning_before_bind()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE p klasse_connect_private.school_provisioning_pending%ROWTYPE;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('klasse-connect-provision:'||NEW.escola_id::text,0));
 SELECT * INTO p FROM klasse_connect_private.school_provisioning_pending WHERE escola_id=NEW.escola_id;
 IF FOUND THEN
  NEW.pilot_test_enabled:=p.pilot_test_enabled;
  NEW.manual_sms_enabled:=p.manual_sms_enabled;
  NEW.finance_sms_enabled:=p.finance_sms_enabled;
  NEW.automation_enabled:=p.automation_enabled;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION klasse_connect_private.provisioning_before_bind() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER provisioning_before_bind BEFORE INSERT ON klasse_connect_private.school_modem
FOR EACH ROW EXECUTE FUNCTION klasse_connect_private.provisioning_before_bind();

CREATE FUNCTION klasse_connect_private.provisioning_after_bind()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE p klasse_connect_private.school_provisioning_pending%ROWTYPE;
BEGIN
 -- Only an actual INSERT consumes pending authorization, not ON CONFLICT DO NOTHING.
 DELETE FROM klasse_connect_private.school_provisioning_pending WHERE escola_id=NEW.escola_id RETURNING * INTO p;
 IF FOUND THEN
  INSERT INTO klasse_connect_private.school_provisioning_audit(escola_id,actor_id,action,previous,current_flags)
  VALUES(NEW.escola_id,p.updated_by,'association_applied',
    klasse_connect_private.provisioning_flags(false,false,false,false),
    klasse_connect_private.provisioning_flags(NEW.pilot_test_enabled,NEW.manual_sms_enabled,NEW.finance_sms_enabled,NEW.automation_enabled));
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION klasse_connect_private.provisioning_after_bind() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER provisioning_after_bind AFTER INSERT ON klasse_connect_private.school_modem
FOR EACH ROW EXECUTE FUNCTION klasse_connect_private.provisioning_after_bind();

-- The service route supplies the authenticated actor, never a client-selected actor.
-- Recheck active global role here, including on read. Reject stale writes atomically.
CREATE FUNCTION klasse_connect_private.school_provisioning(p_school uuid,p_actor uuid,p_expected jsonb,p_flags jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 v_role text;
 m klasse_connect_private.school_modem%ROWTYPE;
 p klasse_connect_private.school_provisioning_pending%ROWTYPE;
 v_before jsonb;
 v_bound boolean;
 v_test boolean;
 v_manual boolean;
 v_finance boolean;
 v_automation boolean;
BEGIN
 SELECT lower(btrim(role::text)) INTO v_role FROM public.profiles
 WHERE user_id=p_actor AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 1;
 IF p_actor IS NULL OR v_role IS NULL OR v_role NOT IN ('super_admin','global_admin','superadmin') THEN
  RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501';
 END IF;
 IF p_school IS NULL THEN RAISE EXCEPTION 'INVALID_SCHOOL' USING ERRCODE='22023'; END IF;
 IF (p_expected IS NULL) <> (p_flags IS NULL) THEN RAISE EXCEPTION 'INVALID_FLAGS' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('klasse-connect-provision:'||p_school::text,0));
 IF NOT EXISTS(SELECT 1 FROM public.escolas WHERE id=p_school) THEN RETURN NULL; END IF;
 SELECT * INTO m FROM klasse_connect_private.school_modem WHERE escola_id=p_school FOR UPDATE;
 v_bound:=FOUND;
 IF v_bound THEN
  v_before:=klasse_connect_private.provisioning_flags(m.pilot_test_enabled,m.manual_sms_enabled,m.finance_sms_enabled,m.automation_enabled);
 ELSE
  SELECT * INTO p FROM klasse_connect_private.school_provisioning_pending WHERE escola_id=p_school;
  v_before:=klasse_connect_private.provisioning_flags(coalesce(p.pilot_test_enabled,false),coalesce(p.manual_sms_enabled,false),coalesce(p.finance_sms_enabled,false),coalesce(p.automation_enabled,false));
 END IF;
 IF p_flags IS NOT NULL THEN
  IF jsonb_typeof(p_flags) IS DISTINCT FROM 'object' OR jsonb_typeof(p_expected) IS DISTINCT FROM 'object' THEN
   RAISE EXCEPTION 'INVALID_FLAGS' USING ERRCODE='22023';
  END IF;
  IF jsonb_typeof(p_flags->'test') IS DISTINCT FROM 'boolean' OR jsonb_typeof(p_flags->'manual') IS DISTINCT FROM 'boolean'
   OR jsonb_typeof(p_flags->'finance') IS DISTINCT FROM 'boolean' OR jsonb_typeof(p_flags->'automation') IS DISTINCT FROM 'boolean'
   OR p_flags - ARRAY['test','manual','finance','automation'] <> '{}'::jsonb THEN
   RAISE EXCEPTION 'INVALID_FLAGS' USING ERRCODE='22023';
  END IF;
  IF p_expected IS DISTINCT FROM v_before THEN RAISE EXCEPTION 'PROVISIONING_CONFLICT' USING ERRCODE='40001'; END IF;
  IF p_flags IS DISTINCT FROM v_before THEN
   v_test:=(p_flags->>'test')::boolean; v_manual:=(p_flags->>'manual')::boolean;
   v_finance:=(p_flags->>'finance')::boolean; v_automation:=(p_flags->>'automation')::boolean;
   IF v_bound THEN
    UPDATE klasse_connect_private.school_modem SET pilot_test_enabled=v_test,manual_sms_enabled=v_manual,finance_sms_enabled=v_finance,automation_enabled=v_automation WHERE escola_id=p_school;
   ELSE
    INSERT INTO klasse_connect_private.school_provisioning_pending(escola_id,pilot_test_enabled,manual_sms_enabled,finance_sms_enabled,automation_enabled,updated_by)
    VALUES(p_school,v_test,v_manual,v_finance,v_automation,p_actor)
    ON CONFLICT(escola_id) DO UPDATE SET pilot_test_enabled=excluded.pilot_test_enabled,manual_sms_enabled=excluded.manual_sms_enabled,finance_sms_enabled=excluded.finance_sms_enabled,automation_enabled=excluded.automation_enabled,updated_by=excluded.updated_by;
   END IF;
   INSERT INTO klasse_connect_private.school_provisioning_audit(escola_id,actor_id,action,previous,current_flags)
   VALUES(p_school,p_actor,'configure',v_before,p_flags);
   v_before:=p_flags;
  END IF;
 END IF;
 RETURN jsonb_build_object('school_id',p_school,'modem_bound',v_bound,'flags',v_before);
END $$;
REVOKE ALL ON FUNCTION klasse_connect_private.school_provisioning(uuid,uuid,jsonb,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_connect_private.school_provisioning(uuid,uuid,jsonb,jsonb) TO service_role;
CREATE FUNCTION public.klasse_connect_school_provisioning(p_school uuid,p_actor uuid,p_expected jsonb DEFAULT NULL,p_flags jsonb DEFAULT NULL)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT klasse_connect_private.school_provisioning(p_school,p_actor,p_expected,p_flags)
$$;
REVOKE ALL ON FUNCTION public.klasse_connect_school_provisioning(uuid,uuid,jsonb,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_connect_school_provisioning(uuid,uuid,jsonb,jsonb) TO service_role;
-- Check the same permission set as the school Central, at START, under the
-- school_modem row lock already held by the worker. Do not expose test data.
CREATE FUNCTION klasse_connect_private.test_sms_actor_valid(p_school uuid,p_actor uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $test_actor$
 SELECT p_actor IS NOT NULL
 AND EXISTS(SELECT 1 FROM public.profiles p WHERE p.user_id=p_actor AND p.deleted_at IS NULL)
 AND EXISTS(SELECT 1 FROM public.escola_users e WHERE e.escola_id=p_school AND e.user_id=p_actor
 AND e.tenant_type='k12' AND lower(btrim(coalesce(e.papel::text,e.role::text)))
 IN ('admin','admin_escola','staff_admin','diretor','admin_financeiro'))
$test_actor$;
REVOKE ALL ON FUNCTION klasse_connect_private.test_sms_actor_valid(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_connect_private.test_sms_actor_valid(uuid,uuid) TO service_role;

-- Preserve the published worker verbatim except for the new START barrier.
-- Fail the migration if the reviewed anchor has drifted; never silently patch
-- a different worker. Its existing lock order, live origin checks and ACK
-- contract remain intact.
DO $migration$
DECLARE v_def text; v_anchor text:=$anchor$   IF j.origin_kind='finance_charge' THEN$anchor$;
 v_patch text:=$patch$   IF (j.is_test AND (m.pilot_test_enabled IS DISTINCT FROM true OR
       klasse_connect_private.test_sms_actor_valid(g.escola_id,j.test_requested_by) IS DISTINCT FROM true))
      OR (j.origin_kind='finance_charge' AND m.finance_sms_enabled IS DISTINCT FROM true)
      OR (j.origin_kind='manual' AND m.manual_sms_enabled IS DISTINCT FROM true)
      OR (j.origin_kind='automation' AND m.automation_enabled IS DISTINCT FROM true) THEN
     UPDATE klasse_connect_private.sms_outbox SET state='not_sent',lease_until=NULL,
       started_at=n,finished_at=n,failure_reason='business_invalidated'
       WHERE id=j.id AND escola_id=g.escola_id;
     RETURN jsonb_build_object('ok',false,'code','conflict');
   END IF;
   IF j.origin_kind='finance_charge' THEN$patch$;
BEGIN
 SELECT pg_get_functiondef('public.klasse_sms_worker(text,text,uuid,uuid,text,integer)'::regprocedure) INTO v_def;
 IF v_def IS NULL OR (length(v_def)-length(replace(v_def,v_anchor,'')))/length(v_anchor)<>1
 OR strpos(v_def,'SELECT * INTO m FROM klasse_connect_private.school_modem WHERE escola_id=g.escola_id FOR UPDATE;')=0
 OR strpos(v_def,'klasse_connect_private.manual_sms_still_valid(g.escola_id,j.id)')=0
 OR strpos(v_def,'test_sms_actor_valid')<>0
 THEN RAISE EXCEPTION 'CONNECT_WORKER_START_BASELINE_DRIFT'; END IF;
 EXECUTE replace(v_def,v_anchor,v_patch);
END $migration$;
REVOKE ALL ON FUNCTION public.klasse_sms_worker(text,text,uuid,uuid,text,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_sms_worker(text,text,uuid,uuid,text,integer) TO service_role;
COMMIT;
