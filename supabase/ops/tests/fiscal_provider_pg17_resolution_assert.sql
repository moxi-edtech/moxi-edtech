-- Disposable PostgreSQL only; never execute on a hosted database.
-- Manual resolution of dead operations, in one transaction rolled back at the end.
-- Dead operations are produced through the real worker path (claim, exhausted lease);
-- decisions run as `authenticated` with a JWT subject, like a Super Admin session.
\set ON_ERROR_STOP 1
BEGIN;
INSERT INTO public.fiscal_empresas VALUES ('00000000-0000-4000-8000-000000000011');
INSERT INTO public.fiscal_provider_connections(id,empresa_id,provider_code,environment,status) VALUES
 ('00000000-0000-4000-8000-00000000c011','00000000-0000-4000-8000-000000000011','mock','sandbox','active');
-- Earlier suites may leave queued work on other connections; keep claims scoped to this one.
UPDATE public.fiscal_provider_connections SET status = 'disabled'
WHERE status = 'active' AND empresa_id <> '00000000-0000-4000-8000-000000000011';

DO $$
DECLARE r text;
BEGIN
  IF has_function_privilege('anon','public.fiscal_provider_resolve_dead_sandbox(uuid,text,text,text,text,text,text)','EXECUTE')
     OR has_function_privilege('anon','public.fiscal_provider_dead_operations_sandbox(integer,timestamptz,uuid)','EXECUTE')
     OR has_function_privilege('service_role','public.fiscal_provider_resolve_dead_sandbox(uuid,text,text,text,text,text,text)','EXECUTE')
     OR NOT has_function_privilege('authenticated','public.fiscal_provider_resolve_dead_sandbox(uuid,text,text,text,text,text,text)','EXECUTE') THEN
    RAISE EXCEPTION 'D1 resolution function privileges wrong';
  END IF;
  FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
    IF has_table_privilege(r,'public.fiscal_operation_resolutions','SELECT,INSERT,UPDATE,DELETE') THEN
      RAISE EXCEPTION 'D1 resolutions table exposed to %', r;
    END IF;
  END LOOP;
  IF has_table_privilege('service_role','public.fiscal_operation_resolutions','INSERT,UPDATE,DELETE,TRUNCATE')
     OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.fiscal_operation_resolutions'::regclass) THEN
    RAISE EXCEPTION 'D1 resolutions ledger is not append-only for the backend or lacks RLS';
  END IF;
END $$;

DO $$
DECLARE
  e constant uuid := '00000000-0000-4000-8000-000000000011';
  c constant uuid := '00000000-0000-4000-8000-00000000c011';
  admin constant uuid := '00000000-0000-4000-8000-0000000000a1';
  admin2 constant uuid := '00000000-0000-4000-8000-0000000000a2';
  staff constant uuid := '00000000-0000-4000-8000-0000000000b1';
  removed constant uuid := '00000000-0000-4000-8000-0000000000a9';
  op_requeue uuid; op_issued uuid; op_not_issued uuid; op_abandon uuid; op_live uuid;
  res jsonb; res2 jsonb;
  l record;
  n int;
  st text;
  trail text;
  page_a uuid[]; page_b uuid[];
  last_since timestamptz; last_op uuid;
BEGIN
  -- Produce four dead operations through the worker path.
  PERFORM set_config('role','service_role',true);
  op_requeue    := public.fiscal_provider_enqueue_sandbox(e,c,'payment',gen_random_uuid(),'FR','d-requeue','{}');
  op_issued     := public.fiscal_provider_enqueue_sandbox(e,c,'payment',gen_random_uuid(),'FR','d-issued','{}');
  op_not_issued := public.fiscal_provider_enqueue_sandbox(e,c,'payment',gen_random_uuid(),'FR','d-not-issued','{}');
  op_abandon    := public.fiscal_provider_enqueue_sandbox(e,c,'payment',gen_random_uuid(),'FR','d-abandon','{}');
  SELECT count(*) INTO n FROM public.fiscal_provider_claim_sandbox('worker-a',60,50);
  IF n <> 4 THEN RAISE EXCEPTION 'setup expected 4 claims, got %', n; END IF;
  PERFORM set_config('role','none',true);
  UPDATE public.fiscal_operation_processing SET attempts = 8, lease_expires_at = now() - interval '1 second'
  WHERE empresa_id = e;
  PERFORM set_config('role','service_role',true);
  PERFORM 1 FROM public.fiscal_provider_claim_sandbox('worker-b',60,50);
  SELECT count(*) INTO n FROM public.fiscal_operation_processing WHERE empresa_id = e AND status = 'dead';
  IF n <> 4 THEN RAISE EXCEPTION 'setup expected 4 dead operations, got %', n; END IF;
  op_live := public.fiscal_provider_enqueue_sandbox(e,c,'payment',gen_random_uuid(),'FR','d-live','{}');

  -- D2 Only an active Super Admin session can list or decide; the backend role cannot.
  BEGIN
    PERFORM public.fiscal_provider_resolve_dead_sandbox(op_requeue,'abandon','backend tries alone','k-0');
    RAISE EXCEPTION 'D2 service_role resolved a dead operation';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM set_config('role','authenticated',true);
  PERFORM set_config('request.jwt.claim.sub','',true);
  BEGIN
    PERFORM 1 FROM public.fiscal_provider_dead_operations_sandbox(20,NULL,NULL);
    RAISE EXCEPTION 'D2 anonymous session listed dead operations';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM set_config('request.jwt.claim.sub',staff::text,true);
  BEGIN
    PERFORM public.fiscal_provider_resolve_dead_sandbox(op_requeue,'abandon','school staff tries this','k-1');
    RAISE EXCEPTION 'D2 school staff resolved a dead operation';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM set_config('request.jwt.claim.sub',removed::text,true);
  BEGIN
    PERFORM public.fiscal_provider_resolve_dead_sandbox(op_requeue,'abandon','revoked admin tries this','k-1');
    RAISE EXCEPTION 'D2 revoked Super Admin resolved a dead operation';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM 1 FROM public.fiscal_operation_resolutions;
    RAISE EXCEPTION 'D2 authenticated read the resolutions ledger';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;

  -- D3 Dead queue: bounded, keyset-paginated, live work excluded.
  PERFORM set_config('request.jwt.claim.sub',admin::text,true);
  BEGIN PERFORM 1 FROM public.fiscal_provider_dead_operations_sandbox(51,NULL,NULL); RAISE EXCEPTION 'D3 limit 51 accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN PERFORM 1 FROM public.fiscal_provider_dead_operations_sandbox(10,now(),NULL); RAISE EXCEPTION 'D3 half cursor accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  SELECT array_agg(d.operation_id ORDER BY d.dead_since, d.operation_id), max(d.dead_since)
  INTO page_a, last_since FROM public.fiscal_provider_dead_operations_sandbox(2,NULL,NULL) d;
  last_op := page_a[2];
  SELECT array_agg(d.operation_id ORDER BY d.dead_since, d.operation_id)
  INTO page_b FROM public.fiscal_provider_dead_operations_sandbox(50,last_since,last_op) d;
  IF cardinality(page_a) <> 2 OR cardinality(page_b) <> 2 OR page_a && page_b
     OR NOT (page_a || page_b) @> ARRAY[op_requeue,op_issued,op_not_issued,op_abandon]
     OR op_live = ANY (page_a || page_b) THEN
    RAISE EXCEPTION 'D3 dead queue pagination wrong: % / %', page_a, page_b;
  END IF;

  -- D4 Decisions are validated before anything is written.
  BEGIN PERFORM public.fiscal_provider_resolve_dead_sandbox(op_requeue,'requeue_reconcile','curto','k-2');
    RAISE EXCEPTION 'D4 short reason accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN PERFORM public.fiscal_provider_resolve_dead_sandbox(op_issued,'confirm_issued','partner portal shows it','k-2');
    RAISE EXCEPTION 'D4 confirm_issued without evidence accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN PERFORM public.fiscal_provider_resolve_dead_sandbox(op_issued,'confirm_issued','partner portal shows it','k-2','ticket-1');
    RAISE EXCEPTION 'D4 confirm_issued without document accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN PERFORM public.fiscal_provider_resolve_dead_sandbox(op_abandon,'abandon','not needed anymore','k-2',NULL,'doc-1','N/1');
    RAISE EXCEPTION 'D4 document on abandon accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN PERFORM public.fiscal_provider_resolve_dead_sandbox(op_abandon,'delete','not needed anymore','k-2');
    RAISE EXCEPTION 'D4 unknown action accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN PERFORM public.fiscal_provider_resolve_dead_sandbox(op_live,'abandon','operation is still live','k-2');
    RAISE EXCEPTION 'D4 live operation resolved';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
  PERFORM set_config('role','none',true);
  SELECT count(*) INTO n FROM public.fiscal_operation_resolutions WHERE empresa_id = e;
  IF n <> 0 THEN RAISE EXCEPTION 'D4 rejected decisions left % rows', n; END IF;

  -- D5 Requeue for reconciliation: decision, pointer and event in one transaction; replay is idempotent.
  PERFORM set_config('role','authenticated',true);
  res := public.fiscal_provider_resolve_dead_sandbox(op_requeue,'requeue_reconcile','partner was offline, verify again','k-requeue');
  res2 := public.fiscal_provider_resolve_dead_sandbox(op_requeue,'requeue_reconcile','partner was offline, verify again','k-requeue');
  IF res->>'status' <> 'reconcile' OR (res->>'replayed')::boolean OR NOT (res2->>'replayed')::boolean
     OR res->>'resolution_id' <> res2->>'resolution_id' THEN
    RAISE EXCEPTION 'D5 requeue or replay wrong: % / %', res, res2;
  END IF;
  BEGIN PERFORM public.fiscal_provider_resolve_dead_sandbox(op_requeue,'abandon','partner was offline, verify again','k-requeue');
    RAISE EXCEPTION 'D5 conflicting replay accepted';
  EXCEPTION WHEN unique_violation THEN NULL; END;
  PERFORM set_config('request.jwt.claim.sub',admin2::text,true);
  BEGIN PERFORM public.fiscal_provider_resolve_dead_sandbox(op_requeue,'requeue_reconcile','partner was offline, verify again','k-requeue');
    RAISE EXCEPTION 'D5 another admin replayed a foreign decision';
  EXCEPTION WHEN unique_violation THEN NULL; END;
  PERFORM set_config('role','none',true);
  IF NOT EXISTS (SELECT 1 FROM public.fiscal_operation_resolutions r JOIN public.fiscal_operation_processing p
                   ON p.resolution_id = r.id
                 WHERE r.operation_id = op_requeue AND r.actor_user_id = admin AND r.actor_role = 'super_admin'
                   AND r.empresa_id = e AND r.previous_status = 'dead' AND r.previous_error_code = 'LEASE_EXHAUSTED'
                   AND r.reason = 'partner was offline, verify again' AND p.status = 'reconcile') THEN
    RAISE EXCEPTION 'D5 decision not recorded with actor, reason and before/after';
  END IF;
  SELECT count(*) INTO n FROM public.fiscal_operation_resolutions WHERE operation_id = op_requeue;
  IF n <> 1 THEN RAISE EXCEPTION 'D5 replay duplicated the decision: %', n; END IF;

  -- D6 The requeued operation gets one supervised reconcile attempt, then needs a new decision.
  PERFORM set_config('role','service_role',true);
  SELECT * INTO l FROM public.fiscal_provider_claim_sandbox('worker-c',60,50) x WHERE x.operation_id = op_requeue;
  IF l.mode <> 'reconcile' OR l.attempt <> 9 THEN RAISE EXCEPTION 'D6 requeue claimed as % attempt %', l.mode, l.attempt; END IF;
  st := public.fiscal_provider_complete_sandbox(op_requeue,l.fencing_token,'not_found');
  IF st <> 'dead' THEN RAISE EXCEPTION 'D6 supervised attempt should return to dead, got %', st; END IF;
  SELECT string_agg(event_type || ':' || fencing_token, ',' ORDER BY id) INTO trail
  FROM public.fiscal_operation_events WHERE operation_id = op_requeue;
  IF trail <> 'enqueued:0,claimed:1,dead:1,resolved:1,claimed:2,dead:2' THEN
    RAISE EXCEPTION 'D6 audit trail wrong: %', trail;
  END IF;

  -- D7 The backend cannot leave dead by itself, nor replay an older decision.
  BEGIN
    UPDATE public.fiscal_operation_processing SET status = 'retry', last_error_code = 'X' WHERE operation_id = op_requeue;
    RAISE EXCEPTION 'D7 service_role revived a dead operation';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
  -- The pointer still names the decision already used: re-pointing it is not a new decision.
  BEGIN
    UPDATE public.fiscal_operation_processing p SET status = 'reconcile', resolution_id = r.id
    FROM public.fiscal_operation_resolutions r
    WHERE r.operation_id = op_requeue AND p.operation_id = op_requeue;
    RAISE EXCEPTION 'D7 used resolution replayed';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
  -- Second death after a second decision: the first decision (older token) cannot be replayed.
  PERFORM set_config('role','authenticated',true);
  PERFORM set_config('request.jwt.claim.sub',admin::text,true);
  res := public.fiscal_provider_resolve_dead_sandbox(op_requeue,'requeue_reconcile','still unknown, verify once more','k-requeue-2');
  PERFORM set_config('role','service_role',true);
  SELECT * INTO l FROM public.fiscal_provider_claim_sandbox('worker-c',60,50) x WHERE x.operation_id = op_requeue;
  st := public.fiscal_provider_complete_sandbox(op_requeue,l.fencing_token,'unknown');
  IF st <> 'dead' OR l.fencing_token <> 3 THEN RAISE EXCEPTION 'D7 second supervised attempt: % token %', st, l.fencing_token; END IF;
  BEGIN
    UPDATE public.fiscal_operation_processing p SET status = 'reconcile', resolution_id = r.id
    FROM public.fiscal_operation_resolutions r
    WHERE r.operation_id = op_requeue AND r.idempotency_key = 'k-requeue' AND p.operation_id = op_requeue;
    RAISE EXCEPTION 'D7 stale resolution replayed';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    INSERT INTO public.fiscal_operation_resolutions(operation_id,empresa_id,action,actor_user_id,actor_role,reason,
      idempotency_key,previous_status,next_status,fencing_token,attempts)
    VALUES (op_requeue,e,'abandon',admin,'super_admin','forged by backend','k-forged','dead','failed',2,9);
    RAISE EXCEPTION 'D7 backend forged a decision';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;

  -- D8 Confirm issued with evidence: final success with the provider reference.
  PERFORM set_config('role','authenticated',true);
  PERFORM set_config('request.jwt.claim.sub',admin::text,true);
  res := public.fiscal_provider_resolve_dead_sandbox(op_issued,'confirm_issued','partner portal shows the document',
                                                     'k-issued','ticket-77',' mock-abc ',' SIMULATION/abc ');
  IF res->>'status' <> 'succeeded' THEN RAISE EXCEPTION 'D8 confirm_issued wrong: %', res; END IF;
  BEGIN PERFORM public.fiscal_provider_resolve_dead_sandbox(op_issued,'abandon','second thoughts now','k-issued-2');
    RAISE EXCEPTION 'D8 succeeded operation resolved again';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;

  -- D9 Confirm not issued: the worker may issue again (issue mode). Abandon is final.
  res := public.fiscal_provider_resolve_dead_sandbox(op_not_issued,'confirm_not_issued','partner confirmed no document',
                                                     'k-not-issued','ticket-78');
  res2 := public.fiscal_provider_resolve_dead_sandbox(op_abandon,'abandon','source payment was cancelled','k-abandon');
  IF res->>'status' <> 'retry' OR res2->>'status' <> 'failed' THEN RAISE EXCEPTION 'D9 wrong: % / %', res, res2; END IF;
  PERFORM set_config('role','service_role',true);
  SELECT * INTO l FROM public.fiscal_provider_claim_sandbox('worker-d',60,50) x WHERE x.operation_id = op_not_issued;
  IF l.mode <> 'issue' THEN RAISE EXCEPTION 'D9 confirm_not_issued claimed as %', l.mode; END IF;
  SELECT count(*) INTO n FROM public.fiscal_provider_claim_sandbox('worker-d',60,50) x
  WHERE x.operation_id IN (op_issued, op_abandon);
  IF n <> 0 THEN RAISE EXCEPTION 'D9 final operations were claimed'; END IF;
  PERFORM set_config('role','none',true);
  IF NOT EXISTS (SELECT 1 FROM public.fiscal_operation_processing WHERE operation_id = op_issued
                   AND status = 'succeeded' AND external_document_id = 'mock-abc' AND document_number = 'SIMULATION/abc')
     OR NOT EXISTS (SELECT 1 FROM public.fiscal_operation_processing WHERE operation_id = op_abandon
                   AND status = 'failed' AND last_error_code = 'MANUAL_ABANDONED') THEN
    RAISE EXCEPTION 'D9 final states wrong';
  END IF;
  SELECT count(*) INTO n FROM public.fiscal_operation_events e2
  JOIN public.fiscal_operation_resolutions r ON r.id = e2.resolution_id
  WHERE e2.event_type = 'resolved' AND r.empresa_id = e;
  IF n <> 5 THEN RAISE EXCEPTION 'D9 expected 5 resolved events, got %', n; END IF;

  RAISE NOTICE 'fiscal provider dead resolution: D1-D9 passed';
END $$;
ROLLBACK;
