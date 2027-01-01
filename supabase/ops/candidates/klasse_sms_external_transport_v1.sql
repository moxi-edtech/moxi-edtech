-- Candidate only; after every published KLASSE Connect migration.
-- One queue, one route per school: the school's own modem ("connect") or an external provider ("external").
-- The external route is a server-side gateway in the existing outbox. It reuses claim, START checks,
-- priority, limits, consent and audit. It never pretends to be a modem and never re-sends.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL search_path='';

ALTER TABLE klasse_connect_private.gateways
 ADD COLUMN kind text NOT NULL DEFAULT 'computer' CHECK(kind IN ('computer','provider')),
 ADD CONSTRAINT gateways_provider_has_no_modem CHECK(kind='computer' OR (modem_fingerprint IS NULL AND modem_state='unverified' AND pairing_hash IS NULL));
CREATE UNIQUE INDEX gateways_one_provider_idx ON klasse_connect_private.gateways(escola_id) WHERE kind='provider';

-- The row keeps the school's flags and limits; a modem is now optional.
ALTER TABLE klasse_connect_private.school_modem
 ALTER COLUMN fingerprint DROP NOT NULL,
 ADD COLUMN transport text NOT NULL DEFAULT 'connect' CHECK(transport IN ('connect','external'));

CREATE TABLE klasse_connect_private.sms_school_transport (
 escola_id uuid PRIMARY KEY REFERENCES public.escolas(id) ON DELETE CASCADE,
 provider_code text NOT NULL CHECK(provider_code ~ '^[a-z][a-z0-9_]{1,30}$'),
 account_ref text NOT NULL CHECK(account_ref ~ '^[A-Za-z0-9_-]{4,80}$'),
 sender text NOT NULL CHECK(sender ~ '^(\+[1-9][0-9]{6,14}|[A-Za-z0-9 ]{1,11}|MG[0-9a-f]{32})$'),
 sealed_secret text NOT NULL CHECK(sealed_secret ~ '^v1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]+$' AND length(sealed_secret) BETWEEN 44 AND 5600),
 revision integer NOT NULL CHECK(revision>0),
 verified_at timestamptz NOT NULL,
 refused_at timestamptz,
 updated_by uuid NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE klasse_connect_private.sms_transport_audit (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 escola_id uuid NOT NULL,
 actor_id uuid,
 action text NOT NULL CHECK(action IN ('configure','select','refused')),
 previous jsonb NOT NULL,
 current jsonb NOT NULL,
 occurred_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX sms_transport_audit_school_idx ON klasse_connect_private.sms_transport_audit(escola_id,id DESC);
-- What the provider was asked to do, and what it later confirmed. No recipient, text or credential.
CREATE TABLE klasse_connect_private.sms_provider_dispatches (
 job_id uuid PRIMARY KEY REFERENCES klasse_connect_private.sms_outbox(id) ON DELETE CASCADE,
 escola_id uuid NOT NULL,
 provider_code text NOT NULL,
 account_ref text NOT NULL,
 sender text NOT NULL,
 config_revision integer NOT NULL,
 message_id text CHECK(message_id ~ '^[A-Za-z0-9_-]{6,80}$'),
 delivery text NOT NULL DEFAULT 'pending' CHECK(delivery IN ('pending','delivered','failed','unknown')),
 cost numeric(12,6) CHECK(cost>=0),
 currency text CHECK(currency ~ '^[A-Z]{3}$'),
 checks smallint NOT NULL DEFAULT 0,
 next_check_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK((cost IS NULL)=(currency IS NULL)),
 UNIQUE(provider_code,message_id)
);
CREATE INDEX sms_provider_dispatches_check_idx ON klasse_connect_private.sms_provider_dispatches(next_check_at,job_id) WHERE next_check_at IS NOT NULL;
CREATE INDEX sms_provider_dispatches_school_idx ON klasse_connect_private.sms_provider_dispatches(escola_id,created_at DESC);
CREATE TABLE klasse_connect_private.sms_transport_baseline (fn text PRIMARY KEY,definition text NOT NULL);
ALTER TABLE klasse_connect_private.sms_school_transport ENABLE ROW LEVEL SECURITY;
ALTER TABLE klasse_connect_private.sms_transport_audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE klasse_connect_private.sms_provider_dispatches ENABLE ROW LEVEL SECURITY;
ALTER TABLE klasse_connect_private.sms_transport_baseline ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON klasse_connect_private.sms_school_transport,klasse_connect_private.sms_transport_audit,
 klasse_connect_private.sms_provider_dispatches,klasse_connect_private.sms_transport_baseline FROM PUBLIC,anon,authenticated,service_role;

-- Accepted needs the evidence of its own route: modem reference or provider message.
ALTER TABLE klasse_connect_private.sms_outbox ADD COLUMN provider_message_id text CHECK(provider_message_id ~ '^[A-Za-z0-9_-]{6,80}$');
DO $evidence$
DECLARE v_accepted text; v_reason text;
BEGIN
 SELECT max(conname) INTO STRICT v_accepted FROM pg_catalog.pg_constraint WHERE conrelid='klasse_connect_private.sms_outbox'::regclass
  AND contype='c' AND pg_get_constraintdef(oid)='CHECK (((state = ''accepted''::text) = (reference IS NOT NULL)))' HAVING count(*)=1;
 SELECT max(conname) INTO STRICT v_reason FROM pg_catalog.pg_constraint WHERE conrelid='klasse_connect_private.sms_outbox'::regclass
  AND contype='c' AND pg_get_constraintdef(oid) LIKE '%failure_reason = ANY%modem_uncertain%' HAVING count(*)=1;
 EXECUTE format('ALTER TABLE klasse_connect_private.sms_outbox DROP CONSTRAINT %I,DROP CONSTRAINT %I',v_accepted,v_reason);
 INSERT INTO klasse_connect_private.sms_transport_baseline VALUES('constraint:accepted',v_accepted),('constraint:reason',v_reason);
END $evidence$;
ALTER TABLE klasse_connect_private.sms_outbox
 ADD CONSTRAINT sms_outbox_accepted_evidence CHECK((state='accepted')=(num_nonnulls(reference,provider_message_id)=1) AND num_nonnulls(reference,provider_message_id)<2),
 ADD CONSTRAINT sms_outbox_failure_reason_v2 CHECK(failure_reason IN ('business_invalidated','orphaned_sending','modem_not_sent','modem_uncertain','provider_not_sent','provider_uncertain'));

-- The only definition of "this gateway may submit now". Evaluated under the school's row lock.
CREATE FUNCTION klasse_connect_private.sms_gateway_ready(p_gateway uuid,p_at timestamptz)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM klasse_connect_private.gateways g
  JOIN klasse_connect_private.school_modem m ON m.escola_id=g.escola_id
  WHERE g.id=p_gateway AND g.revoked_at IS NULL AND g.paired_at IS NOT NULL AND CASE m.transport
   WHEN 'connect' THEN g.kind='computer' AND g.modem_state='ready_for_test' AND g.modem_fingerprint=m.fingerprint
    AND g.last_seen_at>p_at-interval '90 seconds'
   ELSE g.kind='provider' AND EXISTS(SELECT 1 FROM klasse_connect_private.sms_school_transport t
    WHERE t.escola_id=m.escola_id AND t.refused_at IS NULL) END);
$$;
CREATE FUNCTION klasse_connect_private.sms_school_ready(p_school uuid,p_at timestamptz)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM klasse_connect_private.gateways g WHERE g.escola_id=p_school
  AND klasse_connect_private.sms_gateway_ready(g.id,p_at));
$$;
REVOKE ALL ON FUNCTION klasse_connect_private.sms_gateway_ready(uuid,timestamptz),klasse_connect_private.sms_school_ready(uuid,timestamptz) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_connect_private.sms_gateway_ready(uuid,timestamptz),klasse_connect_private.sms_school_ready(uuid,timestamptz) TO service_role;

-- Installed functions keep their text except for the reviewed points. Any drift aborts the whole install.
CREATE FUNCTION pg_temp.patch(p_fn text,p_from text,p_to text,p_times integer) RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_def text:=pg_catalog.pg_get_functiondef(p_fn::regprocedure); v_found integer;
BEGIN
 INSERT INTO klasse_connect_private.sms_transport_baseline VALUES(p_fn,v_def) ON CONFLICT DO NOTHING;
 SELECT count(*) INTO v_found FROM pg_catalog.regexp_matches(v_def,p_from,'g');
 IF v_found<>p_times THEN RAISE EXCEPTION 'SMS_TRANSPORT_BASELINE_DRIFT' USING DETAIL=p_fn||' '||p_from; END IF;
 EXECUTE pg_catalog.regexp_replace(v_def,p_from,p_to,'g');
END $$;

DO $worker$
DECLARE w text:='public.klasse_sms_worker(text,text,uuid,uuid,text,integer)';
BEGIN
 PERFORM pg_temp.patch(w,$a$IF g\.modem_state<>'ready_for_test' OR g\.modem_fingerprint IS DISTINCT FROM m\.fingerprint\s+OR g\.last_seen_at IS NULL OR g\.last_seen_at<=n-interval '90 seconds'\s+THEN$a$,
  'IF NOT klasse_connect_private.sms_gateway_ready(g.id,n) THEN',1);
 PERFORM pg_temp.patch(w,$a$EXISTS\(\s*SELECT 1 FROM klasse_connect_private\.gateways h WHERE h\.id=m\.active_gateway AND h\.escola_id=g\.escola_id\s+AND h\.revoked_at IS NULL AND h\.modem_state='ready_for_test' AND h\.modem_fingerprint=m\.fingerprint\s+AND h\.last_seen_at>n-interval '90 seconds'\)$a$,
  'klasse_connect_private.sms_gateway_ready(m.active_gateway,n)',1);
 PERFORM pg_temp.patch(w,$a$IF g\.last_seen_at<=n-interval '90 seconds' THEN$a$,'IF NOT klasse_connect_private.sms_gateway_ready(g.id,n) THEN',1);
 PERFORM pg_temp.patch(w,$a$AND g\.modem_fingerprint=m\.fingerprint\s+AND g\.modem_state='ready_for_test' AND g\.last_seen_at>n-interval '90 seconds'$a$,
  'AND klasse_connect_private.sms_gateway_ready(g.id,n)',2);
END $worker$;

DO $readers$
DECLARE c text:='klasse_connect_private.central(uuid,text,uuid,text,boolean)'; m text:='klasse_connect_private.manage(uuid,text,text,uuid)';
BEGIN
 PERFORM pg_temp.patch(c,$a$'modem_bound',m\.escola_id IS NOT NULL,$a$,
  $r$'modem_bound',m.fingerprint IS NOT NULL,'transport',coalesce(m.transport,'connect'),
     'provider_ready',coalesce(m.transport='external' AND klasse_connect_private.sms_school_ready(p_school,n),false),$r$,1);
 PERFORM pg_temp.patch(c,$a$g\.label AS host$a$,
  $r$CASE g.kind WHEN 'computer' THEN g.label END AS host,g.kind AS via,
     (SELECT d.delivery FROM klasse_connect_private.sms_provider_dispatches d WHERE d.job_id=o.id) AS delivery$r$,1);
 PERFORM pg_temp.patch(c,$a$EXISTS\(SELECT 1 FROM klasse_connect_private\.gateways g\s+WHERE g\.escola_id=p_school AND g\.revoked_at IS NULL AND g\.paired_at IS NOT NULL\s+AND g\.modem_state='ready_for_test' AND g\.modem_fingerprint=m\.fingerprint\s+AND g\.last_seen_at>n-interval '90 seconds'\)$a$,
  'klasse_connect_private.sms_school_ready(p_school,n)',1);
 -- The provider is managed in the Central de Configurações, never as a paired computer.
 PERFORM pg_temp.patch(m,$a$FROM klasse_connect_private\.gateways g WHERE g\.escola_id=p_school\s+ORDER BY$a$,
  'FROM klasse_connect_private.gateways g WHERE g.escola_id=p_school AND g.kind=''computer'' ORDER BY',1);
 PERFORM pg_temp.patch(m,$a$WHERE id=p_gateway AND escola_id=p_school AND revoked_at IS NULL$a$,
  'WHERE id=p_gateway AND escola_id=p_school AND kind=''computer'' AND revoked_at IS NULL',1);
 -- A school that started with a provider can still associate its first modem.
 PERFORM pg_temp.patch(m,$a$ON CONFLICT\(escola_id\) DO NOTHING$a$,
  'ON CONFLICT(escola_id) DO UPDATE SET fingerprint=excluded.fingerprint WHERE school_modem.fingerprint IS NULL',1);
 PERFORM pg_temp.patch('klasse_connect_private.pair_setup(text,text,text)',$a$ON CONFLICT DO NOTHING$a$,
  'ON CONFLICT(escola_id) DO UPDATE SET fingerprint=excluded.fingerprint WHERE school_modem.fingerprint IS NULL',1);
 PERFORM pg_temp.patch('klasse_connect_private.school_provisioning(uuid,uuid,jsonb,jsonb)',$a$'modem_bound',v_bound,$a$,
  '''modem_bound'',m.fingerprint IS NOT NULL,''transport'',coalesce(m.transport,''connect''),',1);
 IF to_regprocedure('klasse_connect_private.sms_school_health(uuid)') IS NOT NULL THEN
  PERFORM pg_temp.patch('klasse_connect_private.sms_school_health(uuid)',$a$CASE WHEN m\.escola_id IS NULL THEN 'unbound'$a$,
   $r$CASE WHEN m.transport='external' THEN CASE WHEN klasse_connect_private.sms_school_ready(e.id,statement_timestamp()) THEN 'provider_ready' ELSE 'provider_refused' END
 WHEN m.fingerprint IS NULL THEN 'unbound'$r$,1);
  PERFORM pg_temp.patch('klasse_connect_private.sms_school_health(uuid)',$a$WHERE g\.escola_id=e\.id AND g\.revoked_at IS NULL$a$,
   'WHERE g.escola_id=e.id AND g.revoked_at IS NULL AND g.kind=''computer''',1);
 END IF;
END $readers$;
DROP FUNCTION pg_temp.patch(text,text,text,integer);

-- Super Admin writer. The server route supplies the authenticated actor and has already verified the credentials.
CREATE FUNCTION klasse_connect_private.sms_transport(p_actor uuid,p_school uuid,p_action text,p_revision integer,p_value jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_role text; m klasse_connect_private.school_modem%ROWTYPE; t klasse_connect_private.sms_school_transport%ROWTYPE;
 n timestamptz; v_to text; v_busy boolean;
BEGIN
 SELECT lower(btrim(role::text)) INTO v_role FROM public.profiles
 WHERE user_id=p_actor AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 1;
 IF p_actor IS NULL OR v_role IS NULL OR v_role NOT IN ('super_admin','global_admin','superadmin') THEN
  RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_school IS NULL OR p_action IS NULL OR p_action NOT IN ('read','secret','configure','select') THEN RAISE EXCEPTION 'INVALID_TRANSPORT' USING ERRCODE='22023'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.escolas WHERE id=p_school) THEN RETURN NULL; END IF;
 IF p_action IN ('configure','select') THEN
  -- Same order as provisioning and the worker: school advisory lock, then the school row.
  PERFORM pg_advisory_xact_lock(hashtextextended('klasse-connect-provision:'||p_school::text,0));
  SELECT * INTO m FROM klasse_connect_private.school_modem WHERE escola_id=p_school FOR UPDATE;
  SELECT * INTO t FROM klasse_connect_private.sms_school_transport WHERE escola_id=p_school FOR UPDATE;
  n:=clock_timestamp();
  IF p_revision IS DISTINCT FROM coalesce(t.revision,0) THEN RAISE EXCEPTION 'TRANSPORT_CONFLICT' USING ERRCODE='40001'; END IF;
 ELSE
  SELECT * INTO m FROM klasse_connect_private.school_modem WHERE escola_id=p_school;
  SELECT * INTO t FROM klasse_connect_private.sms_school_transport WHERE escola_id=p_school;
 END IF;
 IF p_action='secret' THEN
  RETURN jsonb_build_object('provider',t.provider_code,'account',t.account_ref,'sender',t.sender,'sealed',t.sealed_secret,'revision',coalesce(t.revision,0));
 ELSIF p_action='configure' THEN
  IF jsonb_typeof(p_value) IS DISTINCT FROM 'object' OR p_value-ARRAY['provider','account','sender','sealed']<>'{}'::jsonb
   OR num_nonnulls(p_value->>'provider',p_value->>'account',p_value->>'sender',p_value->>'sealed')<>4 THEN RAISE EXCEPTION 'INVALID_TRANSPORT' USING ERRCODE='22023'; END IF;
  INSERT INTO klasse_connect_private.sms_school_transport AS x(escola_id,provider_code,account_ref,sender,sealed_secret,revision,verified_at,updated_by)
  VALUES(p_school,p_value->>'provider',p_value->>'account',p_value->>'sender',p_value->>'sealed',1,n,p_actor)
  ON CONFLICT(escola_id) DO UPDATE SET provider_code=excluded.provider_code,account_ref=excluded.account_ref,sender=excluded.sender,
   sealed_secret=excluded.sealed_secret,revision=x.revision+1,verified_at=n,refused_at=NULL,updated_by=p_actor,updated_at=n;
  INSERT INTO klasse_connect_private.sms_transport_audit(escola_id,actor_id,action,previous,current)
  VALUES(p_school,p_actor,'configure',jsonb_build_object('provider',t.provider_code,'account',t.account_ref,'sender',t.sender),p_value-'sealed');
  -- Anything reserved with the previous connection has to be reserved again before START.
  UPDATE klasse_connect_private.school_modem SET epoch=epoch+1 WHERE escola_id=p_school AND transport='external';
 ELSIF p_action='select' THEN
  v_to:=p_value->>'transport';
  IF v_to IS NULL OR v_to NOT IN ('connect','external') THEN RAISE EXCEPTION 'INVALID_TRANSPORT' USING ERRCODE='22023'; END IF;
  IF v_to='external' AND (t.escola_id IS NULL OR t.refused_at IS NOT NULL) THEN RAISE EXCEPTION 'TRANSPORT_NOT_VERIFIED' USING ERRCODE='22023'; END IF;
  IF v_to IS DISTINCT FROM coalesce(m.transport,'connect') THEN
   -- A message already handed to one route is never offered to the other.
   SELECT EXISTS(SELECT 1 FROM klasse_connect_private.sms_outbox WHERE escola_id=p_school AND state='sending' AND started_at>n-interval '5 minutes') INTO v_busy;
   IF v_busy THEN RAISE EXCEPTION 'SMS_IN_FLIGHT' USING ERRCODE='55006'; END IF;
   UPDATE klasse_connect_private.sms_outbox SET state='uncertain',finished_at=n,failure_reason='orphaned_sending' WHERE escola_id=p_school AND state='sending';
   UPDATE klasse_connect_private.sms_outbox SET state='queued',gateway_id=NULL,lease_id=NULL,lease_epoch=NULL,lease_until=NULL WHERE escola_id=p_school AND state='leased';
   INSERT INTO klasse_connect_private.school_modem(escola_id,transport,epoch) VALUES(p_school,v_to,1)
   ON CONFLICT(escola_id) DO UPDATE SET transport=excluded.transport,active_gateway=NULL,epoch=school_modem.epoch+1;
   IF v_to='external' THEN
    -- Random digest without a known preimage: no device can ever authenticate as this gateway.
    INSERT INTO klasse_connect_private.gateways(escola_id,label,created_by,pairing_expires_at,token_hash,paired_at,kind)
    VALUES(p_school,'Fornecedor externo',p_actor,n,encode(sha256(convert_to(gen_random_uuid()::text||gen_random_uuid()::text,'UTF8')),'hex'),n,'provider')
    ON CONFLICT(escola_id) WHERE kind='provider' DO NOTHING;
   END IF;
   UPDATE klasse_connect_private.sms_school_transport SET revision=revision+1,updated_by=p_actor,updated_at=n WHERE escola_id=p_school;
   INSERT INTO klasse_connect_private.sms_transport_audit(escola_id,actor_id,action,previous,current)
   VALUES(p_school,p_actor,'select',jsonb_build_object('transport',coalesce(m.transport,'connect')),jsonb_build_object('transport',v_to));
  END IF;
 END IF;
 SELECT * INTO m FROM klasse_connect_private.school_modem WHERE escola_id=p_school;
 SELECT * INTO t FROM klasse_connect_private.sms_school_transport WHERE escola_id=p_school;
 RETURN jsonb_build_object('school_id',p_school,'transport',coalesce(m.transport,'connect'),'modem_bound',m.fingerprint IS NOT NULL,
  'revision',coalesce(t.revision,0),
  'external',CASE WHEN t.escola_id IS NOT NULL THEN jsonb_build_object('provider',t.provider_code,'account',t.account_ref,'sender',t.sender,
   'verified_at',t.verified_at,'refused',t.refused_at IS NOT NULL) END,
  'usage',(SELECT jsonb_build_object('sent',count(*) FILTER(WHERE d.message_id IS NOT NULL),'delivered',count(*) FILTER(WHERE d.delivery='delivered'),
    'failed',count(*) FILTER(WHERE d.delivery='failed'),'without_cost',count(*) FILTER(WHERE d.message_id IS NOT NULL AND d.cost IS NULL),
    'costs',coalesce((SELECT jsonb_agg(jsonb_build_object('currency',c.currency,'total',c.total) ORDER BY c.currency) FROM
     (SELECT x.currency,sum(x.cost) AS total FROM klasse_connect_private.sms_provider_dispatches x
      WHERE x.escola_id=p_school AND x.created_at>=statement_timestamp()-interval '30 days' AND x.cost IS NOT NULL GROUP BY x.currency) c),'[]'::jsonb))
   FROM klasse_connect_private.sms_provider_dispatches d WHERE d.escola_id=p_school AND d.created_at>=statement_timestamp()-interval '30 days'));
END $$;
REVOKE ALL ON FUNCTION klasse_connect_private.sms_transport(uuid,uuid,text,integer,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_connect_private.sms_transport(uuid,uuid,text,integer,jsonb) TO service_role;
CREATE FUNCTION public.klasse_sms_transport(p_actor uuid,p_school uuid,p_action text DEFAULT 'read',p_revision integer DEFAULT NULL,p_value jsonb DEFAULT NULL)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT klasse_connect_private.sms_transport(p_actor,p_school,p_action,p_revision,p_value) $$;
REVOKE ALL ON FUNCTION public.klasse_sms_transport(uuid,uuid,text,integer,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_sms_transport(uuid,uuid,text,integer,jsonb) TO service_role;

-- Hosted executor. It only adds what a provider needs around the existing worker.
CREATE FUNCTION klasse_connect_private.sms_provider_worker(p_action text,p_gateway uuid,p_job uuid,p_lease uuid,p_value jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE g klasse_connect_private.gateways%ROWTYPE; t klasse_connect_private.sms_school_transport%ROWTYPE;
 d klasse_connect_private.sms_provider_dispatches%ROWTYPE; j klasse_connect_private.sms_outbox%ROWTYPE;
 n timestamptz:=clock_timestamp(); r jsonb; v_result text; v_message text; v_delivery text;
BEGIN
 IF p_action='due' THEN
  -- The connection comes first: an executor that cannot open it must not reserve anything.
  SELECT coalesce(jsonb_agg(jsonb_build_object('gateway',x.id,'connection',x.connection) ORDER BY x.last_seen_at NULLS FIRST,x.id),'[]'::jsonb) INTO r FROM (
   SELECT q.id,q.last_seen_at,jsonb_build_object('school',c.escola_id,'provider',c.provider_code,'account',c.account_ref,'sender',c.sender,'sealed',c.sealed_secret) AS connection
   FROM klasse_connect_private.gateways q JOIN klasse_connect_private.sms_school_transport c ON c.escola_id=q.escola_id
   WHERE q.kind='provider' AND q.revoked_at IS NULL
    AND (klasse_connect_private.sms_gateway_ready(q.id,n) OR EXISTS(SELECT 1 FROM klasse_connect_private.sms_outbox o WHERE o.escola_id=q.escola_id AND o.gateway_id=q.id
     AND (o.state='sending' OR (o.state='uncertain' AND o.failure_reason='orphaned_sending' AND o.reconciled_at IS NULL))))
   ORDER BY q.last_seen_at NULLS FIRST,q.id LIMIT 50) x;
  RETURN jsonb_build_object('ok',true,'gateways',r);
 ELSIF p_action='deliveries' THEN
  SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) INTO r FROM (
   SELECT q.job_id AS job,q.message_id AS message,q.escola_id AS school,q.provider_code AS provider,q.account_ref AS account,q.sender,c.sealed_secret AS sealed
   FROM klasse_connect_private.sms_provider_dispatches q
   LEFT JOIN klasse_connect_private.sms_school_transport c ON c.escola_id=q.escola_id AND c.provider_code=q.provider_code
    AND c.account_ref=q.account_ref AND c.sender=q.sender AND c.refused_at IS NULL
   WHERE q.next_check_at<=n ORDER BY q.next_check_at,q.job_id LIMIT 50) x;
  RETURN jsonb_build_object('ok',true,'items',r);
 ELSIF p_action='delivery' THEN
  v_delivery:=p_value->>'state';
  IF v_delivery IS NULL OR v_delivery NOT IN ('pending','delivered','failed') THEN RETURN jsonb_build_object('ok',false,'code','invalid'); END IF;
  -- Evidence only moves forward. A failed delivery is shown, never sent again.
  UPDATE klasse_connect_private.sms_provider_dispatches SET
   delivery=CASE WHEN delivery IN ('delivered','failed') THEN delivery WHEN v_delivery='pending' AND checks>=4 THEN 'unknown' ELSE v_delivery END,
   cost=coalesce(cost,(p_value->>'cost')::numeric),currency=coalesce(currency,p_value->>'currency'),checks=checks+1,
   next_check_at=CASE WHEN checks>=4 OR (coalesce(cost,(p_value->>'cost')::numeric) IS NOT NULL AND (delivery IN ('delivered','failed') OR v_delivery<>'pending')) THEN NULL
    ELSE n+(ARRAY[interval '5 minutes',interval '30 minutes',interval '3 hours',interval '24 hours'])[checks+1] END
  WHERE job_id=p_job AND next_check_at IS NOT NULL;
  RETURN jsonb_build_object('ok',FOUND);
 END IF;

 SELECT * INTO g FROM klasse_connect_private.gateways WHERE id=p_gateway AND kind='provider' AND revoked_at IS NULL FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','unauthorized'); END IF;
 IF p_action='claim' THEN
  UPDATE klasse_connect_private.gateways SET last_seen_at=n WHERE id=g.id;
  RETURN public.klasse_sms_worker(g.token_hash,'claim');
 ELSIF p_action='start' THEN
  r:=public.klasse_sms_worker(g.token_hash,'start',p_job,p_lease);
  IF r->>'ok' IS DISTINCT FROM 'true' THEN RETURN r; END IF;
  SELECT * INTO STRICT t FROM klasse_connect_private.sms_school_transport WHERE escola_id=g.escola_id;
  INSERT INTO klasse_connect_private.sms_provider_dispatches(job_id,escola_id,provider_code,account_ref,sender,config_revision)
  VALUES(p_job,g.escola_id,t.provider_code,t.account_ref,t.sender,t.revision);
  RETURN r||jsonb_build_object('connection',jsonb_build_object('school',g.escola_id,'provider',t.provider_code,'account',t.account_ref,'sender',t.sender,'sealed',t.sealed_secret));
 ELSIF p_action='inspect' THEN
  -- Everything needed to ask the provider about a message whose answer was lost.
  SELECT * INTO j FROM klasse_connect_private.sms_outbox WHERE id=p_job AND escola_id=g.escola_id AND gateway_id=g.id AND lease_id=p_lease
   AND (state='sending' OR (state='uncertain' AND failure_reason='orphaned_sending' AND reconciled_at IS NULL));
  SELECT * INTO d FROM klasse_connect_private.sms_provider_dispatches WHERE job_id=p_job;
  IF j.id IS NULL OR d.job_id IS NULL THEN RETURN jsonb_build_object('ok',false,'code','conflict'); END IF;
  SELECT * INTO t FROM klasse_connect_private.sms_school_transport WHERE escola_id=g.escola_id AND provider_code=d.provider_code AND account_ref=d.account_ref AND sender=d.sender;
  RETURN jsonb_build_object('ok',true,'job',jsonb_build_object('destination',j.destination,'body',j.body,'started_at',j.started_at),
   'connection',CASE WHEN t.escola_id IS NOT NULL THEN jsonb_build_object('school',g.escola_id,'provider',t.provider_code,'account',t.account_ref,'sender',t.sender,'sealed',t.sealed_secret) END);
 ELSIF p_action='ack' THEN
  v_result:=p_value->>'result'; v_message:=p_value->>'message';
  IF v_result IS NULL OR v_result NOT IN ('accepted','not_sent','uncertain') OR (v_result='accepted')<>(v_message IS NOT NULL)
   OR v_message !~ '^[A-Za-z0-9_-]{6,80}$' THEN RETURN jsonb_build_object('ok',false,'code','invalid'); END IF;
  PERFORM 1 FROM klasse_connect_private.school_modem WHERE escola_id=g.escola_id FOR UPDATE;
  BEGIN
   UPDATE klasse_connect_private.sms_outbox SET state=v_result,provider_message_id=v_message,
    finished_at=CASE WHEN state='sending' THEN n ELSE finished_at END,reconciled_at=CASE WHEN state='uncertain' THEN n END,
    failure_reason=CASE v_result WHEN 'accepted' THEN NULL WHEN 'not_sent' THEN 'provider_not_sent'
     ELSE CASE WHEN state='uncertain' THEN 'orphaned_sending' ELSE 'provider_uncertain' END END
   WHERE id=p_job AND escola_id=g.escola_id AND gateway_id=g.id AND lease_id=p_lease
    AND (state='sending' OR (state='uncertain' AND failure_reason='orphaned_sending' AND reconciled_at IS NULL));
   IF FOUND THEN
    UPDATE klasse_connect_private.sms_provider_dispatches SET message_id=v_message,
     delivery=CASE v_result WHEN 'accepted' THEN 'pending' WHEN 'not_sent' THEN 'failed' ELSE 'unknown' END,
     next_check_at=CASE WHEN v_result='accepted' THEN n+interval '1 minute' END WHERE job_id=p_job;
   ELSIF NOT EXISTS(SELECT 1 FROM klasse_connect_private.sms_outbox WHERE id=p_job AND gateway_id=g.id AND lease_id=p_lease
     AND state=v_result AND provider_message_id IS NOT DISTINCT FROM v_message) THEN RETURN jsonb_build_object('ok',false,'code','conflict');
   END IF;
  EXCEPTION WHEN unique_violation THEN
   -- This provider message already proves another send.
   RETURN jsonb_build_object('ok',false,'code','conflict');
  END;
  -- Refused credentials stop the route at once; the queue waits for a new key.
  IF v_result='not_sent' AND p_value->>'refused'='true' THEN
   UPDATE klasse_connect_private.sms_school_transport c SET refused_at=n FROM klasse_connect_private.sms_provider_dispatches x
   WHERE c.escola_id=g.escola_id AND x.job_id=p_job AND x.config_revision=c.revision AND c.refused_at IS NULL;
   IF FOUND THEN INSERT INTO klasse_connect_private.sms_transport_audit(escola_id,action,previous,current)
    VALUES(g.escola_id,'refused','{"refused":false}','{"refused":true}'); END IF;
  END IF;
  RETURN jsonb_build_object('ok',true);
 END IF;
 RETURN jsonb_build_object('ok',false,'code','invalid');
END $$;
REVOKE ALL ON FUNCTION klasse_connect_private.sms_provider_worker(text,uuid,uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_connect_private.sms_provider_worker(text,uuid,uuid,uuid,jsonb) TO service_role;
CREATE FUNCTION public.klasse_sms_provider_worker(p_action text,p_gateway uuid DEFAULT NULL,p_job uuid DEFAULT NULL,p_lease uuid DEFAULT NULL,p_value jsonb DEFAULT NULL)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT klasse_connect_private.sms_provider_worker(p_action,p_gateway,p_job,p_lease,p_value) $$;
REVOKE ALL ON FUNCTION public.klasse_sms_provider_worker(text,uuid,uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_sms_provider_worker(text,uuid,uuid,uuid,jsonb) TO service_role;
COMMIT;
