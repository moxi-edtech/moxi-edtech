-- Disposable PostgreSQL only; never execute on a hosted database.
-- Worker lease/fencing contract in one transaction, rolled back at the end.
-- Lease expiry is simulated by the fixture superuser moving lease_expires_at or
-- next_attempt_at; every lifecycle call runs as service_role.
\set ON_ERROR_STOP 1
BEGIN;
INSERT INTO public.fiscal_empresas VALUES
 ('00000000-0000-4000-8000-000000000007'),
 ('00000000-0000-4000-8000-000000000008');
INSERT INTO public.fiscal_provider_connections(id,empresa_id,provider_code,environment,status) VALUES
 ('00000000-0000-4000-8000-00000000c007','00000000-0000-4000-8000-000000000007','mock','sandbox','active'),
 ('00000000-0000-4000-8000-00000000c008','00000000-0000-4000-8000-000000000008','mock','sandbox','active');

DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
    IF has_table_privilege(r,'public.fiscal_operation_processing','SELECT,INSERT,UPDATE,DELETE')
       OR has_table_privilege(r,'public.fiscal_operation_events','SELECT,INSERT,UPDATE,DELETE')
       OR has_function_privilege(r,'public.fiscal_provider_claim_sandbox(text,integer,integer)','EXECUTE')
       OR has_function_privilege(r,'public.fiscal_provider_complete_sandbox(uuid,bigint,text,text,text,text)','EXECUTE') THEN
      RAISE EXCEPTION 'worker client privileges leaked: %', r;
    END IF;
  END LOOP;
  IF has_table_privilege('service_role','public.fiscal_operation_events','UPDATE,DELETE,TRUNCATE')
     OR has_table_privilege('service_role','public.fiscal_operation_processing','DELETE,TRUNCATE') THEN
    RAISE EXCEPTION 'worker ledger mutable beyond contract';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_class
             WHERE oid IN ('public.fiscal_operation_processing'::regclass,'public.fiscal_operation_events'::regclass)
               AND NOT relrowsecurity) THEN
    RAISE EXCEPTION 'worker RLS missing';
  END IF;
END $$;

DO $$
DECLARE
  e7 constant uuid := '00000000-0000-4000-8000-000000000007';
  c7 constant uuid := '00000000-0000-4000-8000-00000000c007';
  e8 constant uuid := '00000000-0000-4000-8000-000000000008';
  c8 constant uuid := '00000000-0000-4000-8000-00000000c008';
  src uuid := gen_random_uuid();
  op uuid; op2 uuid; op3 uuid; op4 uuid; op5 uuid; op6 uuid;
  l record;
  n int;
  st text;
  trail text;
BEGIN
  PERFORM set_config('role','service_role',true);

  -- W1 Admission creates processing state and one enqueued event; replay adds nothing.
  op := public.fiscal_provider_enqueue_sandbox(e7,c7,'payment',src,'FR','w-1','{}');
  PERFORM public.fiscal_provider_enqueue_sandbox(e7,c7,'payment',src,'FR','w-1','{}');
  SELECT status INTO st FROM public.fiscal_operation_processing WHERE operation_id = op;
  IF st IS DISTINCT FROM 'queued' THEN RAISE EXCEPTION 'W1 processing state missing: %', st; END IF;
  SELECT count(*) INTO n FROM public.fiscal_operation_events WHERE operation_id = op;
  IF n <> 1 THEN RAISE EXCEPTION 'W1 expected 1 enqueued event, found %', n; END IF;

  -- W2 Claim arguments are bounded.
  BEGIN PERFORM 1 FROM public.fiscal_provider_claim_sandbox('worker-a',60,51); RAISE EXCEPTION 'W2 limit 51 accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN PERFORM 1 FROM public.fiscal_provider_claim_sandbox('worker-a',5,1); RAISE EXCEPTION 'W2 lease 5s accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN PERFORM 1 FROM public.fiscal_provider_claim_sandbox(' ',60,1); RAISE EXCEPTION 'W2 blank worker accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;

  -- W3 First claim issues with token 1; a live lease is not claimable again.
  SELECT * INTO l FROM public.fiscal_provider_claim_sandbox('worker-a',60,10) c WHERE c.operation_id = op;
  IF l.operation_id IS NULL OR l.mode <> 'issue' OR l.fencing_token <> 1 OR l.attempt <> 1 THEN
    RAISE EXCEPTION 'W3 unexpected first lease: %', l;
  END IF;
  SELECT count(*) INTO n FROM public.fiscal_provider_claim_sandbox('worker-b',60,10);
  IF n <> 0 THEN RAISE EXCEPTION 'W3 live lease claimed twice'; END IF;

  -- W4 Completion is fenced and validated.
  BEGIN PERFORM public.fiscal_provider_complete_sandbox(op,99,'issued','d','n'); RAISE EXCEPTION 'W4 wrong token accepted';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
  BEGIN PERFORM public.fiscal_provider_complete_sandbox(op,1,'issued',NULL,NULL); RAISE EXCEPTION 'W4 issued without document';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN PERFORM public.fiscal_provider_complete_sandbox(op,1,'not_found'); RAISE EXCEPTION 'W4 not_found in issue mode';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN PERFORM public.fiscal_provider_complete_sandbox(op,1,'rejected'); RAISE EXCEPTION 'W4 rejected without code';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;

  -- W5 Expired lease is reclaimed in reconcile mode; the stale holder is fenced out.
  PERFORM set_config('role','none',true);
  UPDATE public.fiscal_operation_processing SET lease_expires_at = now() - interval '1 second' WHERE operation_id = op;
  PERFORM set_config('role','service_role',true);
  SELECT * INTO l FROM public.fiscal_provider_claim_sandbox('worker-b',60,10) c WHERE c.operation_id = op;
  IF l.operation_id IS NULL OR l.mode <> 'reconcile' OR l.fencing_token <> 2 OR l.attempt <> 2 THEN
    RAISE EXCEPTION 'W5 expired lease not reclaimed for reconciliation: %', l;
  END IF;
  BEGIN PERFORM public.fiscal_provider_complete_sandbox(op,1,'issued','late-doc','late-number'); RAISE EXCEPTION 'W5 stale holder completed';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
  -- Proven non-issuance re-enables issue mode, only after backoff.
  st := public.fiscal_provider_complete_sandbox(op,2,'not_found');
  IF st <> 'retry' THEN RAISE EXCEPTION 'W5 not_found should schedule retry, got %', st; END IF;
  SELECT count(*) INTO n FROM public.fiscal_provider_claim_sandbox('worker-a',60,10);
  IF n <> 0 THEN RAISE EXCEPTION 'W5 retry claimed before backoff'; END IF;
  PERFORM set_config('role','none',true);
  UPDATE public.fiscal_operation_processing SET next_attempt_at = now() WHERE operation_id = op;
  PERFORM set_config('role','service_role',true);
  SELECT * INTO l FROM public.fiscal_provider_claim_sandbox('worker-a',60,10) c WHERE c.operation_id = op;
  IF l.mode <> 'issue' OR l.fencing_token <> 3 THEN RAISE EXCEPTION 'W5 retry not re-issued: %', l; END IF;
  st := public.fiscal_provider_complete_sandbox(op,3,'issued',' mock-doc ',' SIM/1 ');
  IF st <> 'succeeded' THEN RAISE EXCEPTION 'W5 expected succeeded, got %', st; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.fiscal_operation_processing
                 WHERE operation_id = op AND external_document_id = 'mock-doc' AND document_number = 'SIM/1'
                   AND lease_owner IS NULL AND last_error_code IS NULL) THEN
    RAISE EXCEPTION 'W5 document reference not recorded';
  END IF;
  BEGIN PERFORM public.fiscal_provider_complete_sandbox(op,3,'issued','again','again'); RAISE EXCEPTION 'W5 double completion';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
  SELECT count(*) INTO n FROM public.fiscal_provider_claim_sandbox('worker-a',60,10);
  IF n <> 0 THEN RAISE EXCEPTION 'W5 terminal operation claimed'; END IF;
  BEGIN UPDATE public.fiscal_operation_processing SET last_error_code = 'TAMPER' WHERE operation_id = op;
    RAISE EXCEPTION 'W5 terminal row mutated';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
  SELECT string_agg(event_type || ':' || fencing_token, ',' ORDER BY id) INTO trail
  FROM public.fiscal_operation_events WHERE operation_id = op;
  IF trail <> 'enqueued:0,claimed:1,reclaimed:2,retry_scheduled:2,claimed:3,succeeded:3' THEN
    RAISE EXCEPTION 'W5 unexpected audit trail: %', trail;
  END IF;

  -- W6 Unknown outcome is never retried blindly; reconcile stays reconcile; rejection is final.
  op2 := public.fiscal_provider_enqueue_sandbox(e7,c7,'payment',gen_random_uuid(),'FR','w-2','{}');
  SELECT * INTO l FROM public.fiscal_provider_claim_sandbox('worker-a',60,10) c WHERE c.operation_id = op2;
  st := public.fiscal_provider_complete_sandbox(op2,l.fencing_token,'unknown');
  IF st <> 'reconcile' THEN RAISE EXCEPTION 'W6 unknown should reconcile, got %', st; END IF;
  PERFORM set_config('role','none',true);
  UPDATE public.fiscal_operation_processing SET next_attempt_at = now() WHERE operation_id = op2;
  PERFORM set_config('role','service_role',true);
  SELECT * INTO l FROM public.fiscal_provider_claim_sandbox('worker-a',60,10) c WHERE c.operation_id = op2;
  IF l.mode <> 'reconcile' THEN RAISE EXCEPTION 'W6 unknown re-issued blindly: %', l; END IF;
  st := public.fiscal_provider_complete_sandbox(op2,l.fencing_token,'retryable',NULL,NULL,'PROVIDER_TIMEOUT');
  IF st <> 'reconcile' THEN RAISE EXCEPTION 'W6 transient reconcile failure left reconcile mode: %', st; END IF;
  PERFORM set_config('role','none',true);
  UPDATE public.fiscal_operation_processing SET next_attempt_at = now() WHERE operation_id = op2;
  PERFORM set_config('role','service_role',true);
  SELECT * INTO l FROM public.fiscal_provider_claim_sandbox('worker-a',60,10) c WHERE c.operation_id = op2;
  st := public.fiscal_provider_complete_sandbox(op2,l.fencing_token,'rejected',NULL,NULL,'PROVIDER_REJECTED');
  IF st <> 'failed' OR NOT EXISTS (SELECT 1 FROM public.fiscal_operation_processing
                                   WHERE operation_id = op2 AND last_error_code = 'PROVIDER_REJECTED') THEN
    RAISE EXCEPTION 'W6 rejection not final: %', st;
  END IF;

  -- W7 Attempts are bounded: exhausted expired lease and exhausted retry go to manual resolution.
  op3 := public.fiscal_provider_enqueue_sandbox(e7,c7,'payment',gen_random_uuid(),'FR','w-3','{}');
  PERFORM 1 FROM public.fiscal_provider_claim_sandbox('worker-a',60,10);
  PERFORM set_config('role','none',true);
  UPDATE public.fiscal_operation_processing
  SET attempts = 8, lease_expires_at = now() - interval '1 second' WHERE operation_id = op3;
  PERFORM set_config('role','service_role',true);
  SELECT count(*) INTO n FROM public.fiscal_provider_claim_sandbox('worker-b',60,10) c WHERE c.operation_id = op3;
  IF n <> 0 OR NOT EXISTS (SELECT 1 FROM public.fiscal_operation_processing
                           WHERE operation_id = op3 AND status = 'dead' AND last_error_code = 'LEASE_EXHAUSTED') THEN
    RAISE EXCEPTION 'W7 exhausted lease not sent to manual resolution';
  END IF;
  op4 := public.fiscal_provider_enqueue_sandbox(e7,c7,'payment',gen_random_uuid(),'FR','w-4','{}');
  SELECT * INTO l FROM public.fiscal_provider_claim_sandbox('worker-a',60,10) c WHERE c.operation_id = op4;
  PERFORM set_config('role','none',true);
  UPDATE public.fiscal_operation_processing SET attempts = 8 WHERE operation_id = op4;
  PERFORM set_config('role','service_role',true);
  st := public.fiscal_provider_complete_sandbox(op4,l.fencing_token,'retryable',NULL,NULL,'PROVIDER_UNAVAILABLE');
  IF st <> 'dead' THEN RAISE EXCEPTION 'W7 exhausted retry should be dead, got %', st; END IF;

  -- W8 A disabled connection is never claimed; its work stays queued.
  op5 := public.fiscal_provider_enqueue_sandbox(e8,c8,'payment',gen_random_uuid(),'FR','w-5','{}');
  UPDATE public.fiscal_provider_connections SET status = 'disabled' WHERE id = c8;
  SELECT count(*) INTO n FROM public.fiscal_provider_claim_sandbox('worker-a',60,10) c WHERE c.operation_id = op5;
  IF n <> 0 OR (SELECT status FROM public.fiscal_operation_processing WHERE operation_id = op5) <> 'queued' THEN
    RAISE EXCEPTION 'W8 disabled connection claimed';
  END IF;

  -- W9 Fencing and attempts never move backwards; rows cannot be forged.
  op6 := public.fiscal_provider_enqueue_sandbox(e7,c7,'payment',gen_random_uuid(),'FR','w-6','{}');
  PERFORM 1 FROM public.fiscal_provider_claim_sandbox('worker-a',60,10);
  BEGIN UPDATE public.fiscal_operation_processing SET fencing_token = 0 WHERE operation_id = op6;
    RAISE EXCEPTION 'W9 fencing regression accepted';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN INSERT INTO public.fiscal_operation_processing(operation_id,empresa_id,connection_id,status,external_document_id,document_number)
    VALUES (op6,e7,c7,'succeeded','forged','forged');
    RAISE EXCEPTION 'W9 forged processing row accepted';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN UPDATE public.fiscal_operation_events SET error_code = 'TAMPER' WHERE operation_id = op6;
    RAISE EXCEPTION 'W9 event rewritten';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;

  -- W10 School users cannot read processing state.
  PERFORM set_config('role','authenticated',true);
  BEGIN PERFORM 1 FROM public.fiscal_operation_processing; RAISE EXCEPTION 'W10 authenticated read accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM set_config('role','none',true);
  RAISE NOTICE 'fiscal provider worker contract: W1-W10 passed';
END $$;
ROLLBACK;
