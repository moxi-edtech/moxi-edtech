-- Incremental candidate: reserve and dispatch welcome emails through existing outbox.
-- The three-argument overload opts in atomically; old two-argument clients remain compatible.
BEGIN;
CREATE INDEX IF NOT EXISTS idx_outbox_school_welcome_pending ON public.outbox_events(next_attempt_at,created_at) WHERE event_type='school_welcome_email' AND status IN ('pending','failed');
CREATE POLICY school_welcome_outbox_direct_guard ON public.outbox_events AS RESTRICTIVE FOR INSERT TO anon,authenticated
 WITH CHECK(event_type<>'school_welcome_email' AND dedupe_key NOT LIKE 'school-welcome:%' AND idempotency_key NOT LIKE 'school-welcome:%');
DO $guards$
DECLARE d text; changed text; fn text; topicarg text;
BEGIN
 FOREACH fn IN ARRAY ARRAY['public.enqueue_outbox_event(uuid,text,jsonb,uuid,text)','public.enqueue_outbox_event_professor(uuid,text,jsonb,text)'] LOOP
  d:=pg_get_functiondef(fn::regprocedure);
  topicarg:=CASE WHEN fn LIKE '%professor%' THEN 'p_event_type' ELSE 'p_topic' END;
  changed:=regexp_replace(d,'\mbegin\M','begin if '||topicarg||' = ''school_welcome_email'' or coalesce(p_idempotency_key,'''') like ''school-welcome:%'' then raise exception ''WELCOME_RESERVED_TOPIC'' using errcode=''42501''; end if;','i');
  IF changed=d THEN RAISE EXCEPTION 'WELCOME_ENQUEUE_GUARD_MISSING'; END IF; EXECUTE changed;
 END LOOP;
 FOREACH fn IN ARRAY ARRAY['public.mark_outbox_event_processed(uuid)','public.mark_outbox_event_failed(uuid,text)','public.retry_outbox_event(uuid)'] LOOP
  d:=pg_get_functiondef(fn::regprocedure);
  changed:=regexp_replace(d,'\mbegin\M','begin if exists(select 1 from public.outbox_events where id=p_event_id and event_type=''school_welcome_email'') then raise exception ''WELCOME_RESERVED_TOPIC'' using errcode=''42501''; end if;','i');
  IF changed=d THEN RAISE EXCEPTION 'WELCOME_MUTATION_GUARD_MISSING'; END IF; EXECUTE changed;
 END LOOP;
 d:=pg_get_functiondef('public.claim_outbox_events(text,integer)'::regprocedure);
 changed:=replace(d,'AND (p_topic IS NULL OR event_type = p_topic)','AND event_type <> ''school_welcome_email'' AND (p_topic IS NULL OR event_type = p_topic)');
 IF changed=d THEN RAISE EXCEPTION 'WELCOME_CLAIM_GUARD_MISSING'; END IF; EXECUTE changed;
 d:=pg_get_functiondef('public.outbox_claim(integer,text)'::regprocedure);
 changed:=replace(d,'and next_attempt_at <= now()','and event_type <> ''school_welcome_email'' and next_attempt_at <= now()');
 IF changed=d THEN RAISE EXCEPTION 'WELCOME_LEGACY_CLAIM_GUARD_MISSING'; END IF; EXECUTE changed;
 d:=pg_get_functiondef('public.outbox_requeue_stuck()'::regprocedure);
 changed:=replace(d,'where status = ''processing''','where event_type <> ''school_welcome_email'' and status = ''processing''');
 IF changed=d THEN RAISE EXCEPTION 'WELCOME_REQUEUE_GUARD_MISSING'; END IF; EXECUTE changed;
END $guards$;
CREATE OR REPLACE FUNCTION klasse_private.school_welcome_enqueue(p_operation uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE op public.idempotency_keys%ROWTYPE; v_id uuid; v_key text:='school-welcome:'||p_operation::text; v_name text;
BEGIN
 SELECT * INTO STRICT op FROM public.idempotency_keys WHERE scope='school_provisioning_v1' AND key=p_operation::text AND result->>'status'='complete' FOR UPDATE;
 SELECT nome INTO STRICT v_name FROM public.escolas WHERE id=op.escola_id AND tenant_type='k12';
 IF op.result->>'user_id' IS NULL OR nullif(op.result->'input'->>'email','') IS NULL THEN RAISE EXCEPTION 'WELCOME_IDENTITY_MISSING'; END IF;
 INSERT INTO public.outbox_events(escola_id,event_type,dedupe_key,idempotency_key,payload,max_attempts)
 VALUES(op.escola_id,'school_welcome_email',v_key,v_key,jsonb_build_object('operation_id',p_operation,'user_id',op.result->>'user_id','recipient',lower(op.result->'input'->>'email'),'school_name',v_name,'version',1),5)
 ON CONFLICT(escola_id,dedupe_key) DO NOTHING RETURNING id INTO v_id;
 IF v_id IS NULL THEN SELECT id INTO STRICT v_id FROM public.outbox_events WHERE escola_id=op.escola_id AND dedupe_key=v_key AND event_type='school_welcome_email' AND idempotency_key=v_key; END IF;
 RETURN v_id;
END $$;
REVOKE ALL ON FUNCTION klasse_private.school_welcome_enqueue(uuid) FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION public.school_provisioning_admin_step(p_operation_id uuid,p_finalize boolean,p_queue_welcome boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE r jsonb; v_id uuid; v_school uuid;
BEGIN
 IF p_queue_welcome IS DISTINCT FROM true THEN RAISE EXCEPTION 'WELCOME_OPT_IN_REQUIRED' USING ERRCODE='22023'; END IF;
 r:=public.school_provisioning_admin_step(p_operation_id,false);
 IF NOT coalesce((r->>'complete')::boolean,false) AND p_finalize THEN
  r:=public.school_provisioning_admin_step(p_operation_id,true);
  IF coalesce((r->>'complete')::boolean,false) THEN
   -- Enqueue through privileged wrapper after the canonical identity checks.
   v_id:=klasse_private.school_welcome_enqueue(p_operation_id);
  END IF;
 END IF;
 v_school:=(r->>'escolaId')::uuid;
 RETURN r||jsonb_build_object('welcomeQueued',v_id IS NOT NULL OR EXISTS(SELECT 1 FROM public.outbox_events WHERE escola_id=v_school AND event_type='school_welcome_email' AND dedupe_key='school-welcome:'||p_operation_id::text));
END $$;
-- The wrapper must access reserved ledger/outbox; the canonical nested RPC enforces
-- real authenticated Super Admin and validates identity on each call.
ALTER FUNCTION public.school_provisioning_admin_step(uuid,boolean,boolean) SECURITY DEFINER;
REVOKE ALL ON FUNCTION public.school_provisioning_admin_step(uuid,boolean,boolean) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.school_provisioning_admin_step(uuid,boolean,boolean) TO authenticated;
CREATE OR REPLACE FUNCTION klasse_private.school_welcome_retryable(p_status public.outbox_status,p_error text,p_payload jsonb)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT coalesce(p_status IN ('failed','dead') AND coalesce(p_error,'')='WELCOME_DELIVERY_UNCONFIRMED'
 AND (p_payload->>'first_attempt_at')::timestamptz>now()-interval '23 hours',false)
$$;
REVOKE ALL ON FUNCTION klasse_private.school_welcome_retryable(public.outbox_status,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION public.school_welcome_claim(p_limit integer DEFAULT 10)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE e public.outbox_events%ROWTYPE; v_lease text; v_first timestamptz; result jsonb:='[]'::jsonb;
BEGIN
 -- Expired leases may be recovered only with the same provider key and within its window.
 FOR e IN SELECT * FROM public.outbox_events
 WHERE event_type='school_welcome_email' AND ((status IN ('pending','failed') AND next_attempt_at<=now()) OR (status='processing' AND locked_at<now()-interval '15 minutes'))
 ORDER BY created_at LIMIT greatest(1,least(coalesce(p_limit,10),20)) FOR UPDATE SKIP LOCKED LOOP
  v_first:=coalesce((e.payload->>'first_attempt_at')::timestamptz,now());
  IF v_first<=now()-interval '23 hours' OR e.attempts>=e.max_attempts THEN
   UPDATE public.outbox_events SET status='dead',last_error=CASE WHEN v_first<=now()-interval '23 hours' THEN 'WELCOME_RECONCILIATION_REQUIRED' ELSE 'WELCOME_DELIVERY_UNCONFIRMED' END,locked_at=NULL,locked_by=NULL WHERE id=e.id;
   CONTINUE;
  END IF;
  IF e.idempotency_key IS DISTINCT FROM 'school-welcome:'||(e.payload->>'operation_id') OR e.dedupe_key IS DISTINCT FROM e.idempotency_key
   OR NOT EXISTS(SELECT 1 FROM public.idempotency_keys op JOIN auth.users u ON u.id::text=op.result->>'user_id'
    JOIN public.profiles p ON p.user_id=u.id AND p.escola_id=op.escola_id AND p.deleted_at IS NULL
    JOIN public.escolas s ON s.id=op.escola_id AND s.status='ativa' AND s.tenant_type='k12'
    JOIN public.escola_users eu ON eu.escola_id=s.id AND eu.user_id=u.id
    JOIN public.escola_administradores ea ON ea.escola_id=s.id AND ea.user_id=u.id
    WHERE op.scope='school_provisioning_v1' AND op.key=e.payload->>'operation_id' AND op.escola_id=e.escola_id
     AND op.result->>'status'='complete' AND u.id::text=e.payload->>'user_id'
     AND eu.papel=op.result->'input'->>'papel' AND p.role::text IN ('admin','admin_financeiro')
     AND u.raw_app_meta_data->>'escola_id'=s.id::text AND u.raw_app_meta_data->>'role'=p.role::text
     AND lower(u.email)=e.payload->>'recipient' AND lower(u.email)=op.result->'input'->>'email'
     AND u.email_confirmed_at IS NOT NULL AND (u.banned_until IS NULL OR u.banned_until<=now())
     AND lower(u.email) !~ '@(example\.(com|org|net)|[^@]+\.(test|invalid|localhost))$') THEN
   UPDATE public.outbox_events SET status='dead',last_error='WELCOME_IDENTITY_REVIEW',locked_at=NULL,locked_by=NULL WHERE id=e.id;
   CONTINUE;
  END IF;
  v_lease:='school-welcome:'||gen_random_uuid()::text;
  UPDATE public.outbox_events SET status='processing',attempts=attempts+1,locked_at=now(),locked_by=v_lease,payload=payload||jsonb_build_object('first_attempt_at',v_first) WHERE id=e.id;
  result:=result||jsonb_build_array(jsonb_build_object('id',e.id,'lease',v_lease,'key',e.idempotency_key,'recipient',e.payload->>'recipient','school_name',e.payload->>'school_name','first_attempt_at',v_first));
 END LOOP;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.school_welcome_claim(integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.school_welcome_claim(integer) TO service_role;
CREATE OR REPLACE FUNCTION public.school_welcome_finish(p_event uuid,p_lease text,p_accepted boolean,p_provider_id text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 UPDATE public.outbox_events SET status=CASE WHEN p_accepted THEN 'sent'::public.outbox_status WHEN attempts>=max_attempts THEN 'dead'::public.outbox_status ELSE 'failed'::public.outbox_status END,
  processed_at=CASE WHEN p_accepted THEN now() ELSE NULL END, last_error=CASE WHEN p_accepted THEN NULL ELSE 'WELCOME_DELIVERY_UNCONFIRMED' END,
  next_attempt_at=now()+make_interval(mins=>least(60,5*greatest(attempts,1))),locked_at=NULL,locked_by=NULL,
  payload=CASE WHEN p_accepted THEN payload||jsonb_build_object('provider_id',left(p_provider_id,128)) ELSE payload END
 WHERE id=p_event AND event_type='school_welcome_email' AND status='processing' AND locked_by=p_lease AND p_lease LIKE 'school-welcome:%';
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.school_welcome_finish(uuid,text,boolean,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.school_welcome_finish(uuid,text,boolean,text) TO service_role;
CREATE OR REPLACE FUNCTION public.school_welcome_status(p_school uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb;
BEGIN
 IF NOT coalesce(klasse_private.crm_admin(),false) THEN RAISE EXCEPTION 'WELCOME_FORBIDDEN' USING ERRCODE='42501'; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',e.id,'recipient',e.payload->>'recipient','status',e.status,'attempts',e.attempts,'created_at',e.created_at,'processed_at',e.processed_at,'next_attempt_at',e.next_attempt_at,'retryable',klasse_private.school_welcome_retryable(e.status,e.last_error,e.payload),'needs_review',(e.status='dead' OR (e.status='failed' AND (e.payload->>'first_attempt_at')::timestamptz<=now()-interval '23 hours')) AND NOT klasse_private.school_welcome_retryable(e.status,e.last_error,e.payload)) ORDER BY e.created_at DESC),'[]'::jsonb) INTO result
 FROM (SELECT * FROM public.outbox_events WHERE escola_id=p_school AND event_type='school_welcome_email' ORDER BY created_at DESC LIMIT 10) e;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.school_welcome_status(uuid) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.school_welcome_status(uuid) TO authenticated;
CREATE OR REPLACE FUNCTION public.school_welcome_retry(p_school uuid,p_event uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NOT coalesce(klasse_private.crm_admin(),false) THEN RAISE EXCEPTION 'WELCOME_FORBIDDEN' USING ERRCODE='42501'; END IF;
 UPDATE public.outbox_events SET status='pending',next_attempt_at=now(),max_attempts=greatest(max_attempts,attempts+1),last_error=NULL,
 payload=payload||jsonb_build_object('last_manual_retry_at',now(),'last_manual_retry_by',auth.uid())
 WHERE id=p_event AND escola_id=p_school AND event_type='school_welcome_email' AND klasse_private.school_welcome_retryable(status,last_error,payload)
 AND coalesce((payload->>'last_manual_retry_at')::timestamptz,'-infinity'::timestamptz)<=now()-interval '1 minute';
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.school_welcome_retry(uuid,uuid) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.school_welcome_retry(uuid,uuid) TO authenticated;
COMMIT;
