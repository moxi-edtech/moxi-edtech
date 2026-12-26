-- Disposable PostgreSQL only; never execute on a hosted database.
-- Real concurrent transactions: two independent backend sessions (dblink) race on the
-- sandbox outbox. Every race first proves the second session is actually blocked by the
-- first (pg_blocking_pids), so a test can never pass by running sequentially.
-- Requires: psql -v conn='<libpq connection string to this same database as a superuser>'.
\set ON_ERROR_STOP 1
CREATE EXTENSION IF NOT EXISTS dblink;
SELECT set_config('fiscal_test.conn', :'conn', false);

-- Committed fixture data: remote sessions cannot see uncommitted rows of this session.
INSERT INTO public.fiscal_empresas VALUES
 ('00000000-0000-4000-8000-000000000003'),
 ('00000000-0000-4000-8000-000000000004'),
 ('00000000-0000-4000-8000-000000000005'),
 ('00000000-0000-4000-8000-000000000006');
INSERT INTO public.fiscal_provider_connections(id,empresa_id,provider_code,environment,status) VALUES
 ('00000000-0000-4000-8000-00000000c003','00000000-0000-4000-8000-000000000003','mock','sandbox','active'),
 ('00000000-0000-4000-8000-00000000c004','00000000-0000-4000-8000-000000000004','mock','sandbox','active'),
 ('00000000-0000-4000-8000-00000000c005','00000000-0000-4000-8000-000000000005','mock','sandbox','active');

-- Opens a remote session acting as the backend (service_role) and returns its backend pid.
CREATE FUNCTION pg_temp.open_session(p_conn text) RETURNS int LANGUAGE plpgsql AS $$
DECLARE v_pid int;
BEGIN
  PERFORM dblink_connect(p_conn, current_setting('fiscal_test.conn'));
  PERFORM dblink_exec(p_conn, 'SET ROLE service_role');
  SELECT pid INTO v_pid FROM dblink(p_conn, 'SELECT pg_backend_pid()') AS t(pid int);
  RETURN v_pid;
END $$;

-- Synchronous single-value query in a remote session.
CREATE FUNCTION pg_temp.run(p_conn text, p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v text;
BEGIN
  SELECT r INTO v FROM dblink(p_conn, p_sql) AS t(r text);
  RETURN v;
END $$;

-- Starts a query without waiting for it.
CREATE FUNCTION pg_temp.send(p_conn text, p_sql text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF dblink_send_query(p_conn, p_sql) <> 1 THEN
    RAISE EXCEPTION 'could not dispatch async query on %', p_conn;
  END IF;
END $$;

-- Fails unless p_pid is waiting on a lock held by p_blocker_pid within ~5s.
CREATE FUNCTION pg_temp.await_blocked(p_pid int, p_blocker_pid int, p_label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  FOR i IN 1..100 LOOP
    IF p_blocker_pid = ANY (pg_blocking_pids(p_pid)) THEN RETURN; END IF;
    PERFORM pg_sleep(0.05);
  END LOOP;
  RAISE EXCEPTION '%: second session never blocked on the first; race not exercised', p_label;
END $$;

-- Collects an async result as text, or 'ERROR:<sqlstate>:<message>'; drains the connection.
CREATE FUNCTION pg_temp.collect(p_conn text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v text;
BEGIN
  BEGIN
    SELECT r INTO v FROM dblink_get_result(p_conn) AS t(r text);
  EXCEPTION WHEN OTHERS THEN
    v := 'ERROR:' || SQLSTATE || ':' || SQLERRM;
  END;
  PERFORM 1 FROM dblink_get_result(p_conn, false) AS t(r text);
  RETURN v;
END $$;

CREATE FUNCTION pg_temp.enqueue_sql(p_empresa text, p_connection text, p_source text, p_key text, p_payload text)
RETURNS text LANGUAGE sql AS $$
  SELECT format(
    'SELECT public.fiscal_provider_enqueue_sandbox(%L::uuid,%L::uuid,''payment'',%L::uuid,''FR'',%L,%L::jsonb)::text',
    p_empresa, p_connection, p_source, p_key, p_payload)
$$;

DO $$
DECLARE
  e3 constant text := '00000000-0000-4000-8000-000000000003';
  c3 constant text := '00000000-0000-4000-8000-00000000c003';
  e4 constant text := '00000000-0000-4000-8000-000000000004';
  c4 constant text := '00000000-0000-4000-8000-00000000c004';
  e5 constant text := '00000000-0000-4000-8000-000000000005';
  c5 constant text := '00000000-0000-4000-8000-00000000c005';
  e6 constant text := '00000000-0000-4000-8000-000000000006';
  pid_a int := pg_temp.open_session('a');
  pid_b int := pg_temp.open_session('b');
  src text;
  id_a text;
  res text;
  n int;
BEGIN
  -- R1 Double submit: same key and snapshot converge on one operation.
  src := gen_random_uuid()::text;
  PERFORM dblink_exec('a','BEGIN');
  id_a := pg_temp.run('a', pg_temp.enqueue_sql(e3,c3,src,'race-same','{"expectedTotal":"100.00"}'));
  PERFORM dblink_exec('b','BEGIN');
  PERFORM pg_temp.send('b', pg_temp.enqueue_sql(e3,c3,src,'race-same','{"expectedTotal":"100.00"}'));
  PERFORM pg_temp.await_blocked(pid_b, pid_a, 'R1');
  PERFORM dblink_exec('a','COMMIT');
  res := pg_temp.collect('b');
  PERFORM dblink_exec('b','COMMIT');
  IF res IS DISTINCT FROM id_a THEN RAISE EXCEPTION 'R1 replay diverged: % vs %', res, id_a; END IF;
  SELECT count(*) INTO n FROM public.fiscal_operations WHERE empresa_id = e3::uuid AND idempotency_key = 'race-same';
  IF n <> 1 THEN RAISE EXCEPTION 'R1 expected 1 operation, found %', n; END IF;

  -- R2 Same key, different snapshot: the loser is rejected, never overwrites.
  src := gen_random_uuid()::text;
  PERFORM dblink_exec('a','BEGIN');
  id_a := pg_temp.run('a', pg_temp.enqueue_sql(e3,c3,src,'race-snapshot','{"expectedTotal":"100.00"}'));
  PERFORM dblink_exec('b','BEGIN');
  PERFORM pg_temp.send('b', pg_temp.enqueue_sql(e3,c3,src,'race-snapshot','{"expectedTotal":"999.00"}'));
  PERFORM pg_temp.await_blocked(pid_b, pid_a, 'R2');
  PERFORM dblink_exec('a','COMMIT');
  res := pg_temp.collect('b');
  PERFORM dblink_exec('b','ROLLBACK');
  IF res NOT LIKE 'ERROR:23505:%FISCAL_IDEMPOTENCY_CONFLICT%' THEN RAISE EXCEPTION 'R2 expected idempotency conflict, got %', res; END IF;
  IF (SELECT request_payload FROM public.fiscal_operations WHERE id = id_a::uuid) IS DISTINCT FROM '{"expectedTotal":"100.00"}'::jsonb THEN
    RAISE EXCEPTION 'R2 winning snapshot changed';
  END IF;

  -- R3 Winner rolls back: the waiting retry takes over with its own operation.
  src := gen_random_uuid()::text;
  PERFORM dblink_exec('a','BEGIN');
  id_a := pg_temp.run('a', pg_temp.enqueue_sql(e3,c3,src,'race-rollback','{}'));
  PERFORM dblink_exec('b','BEGIN');
  PERFORM pg_temp.send('b', pg_temp.enqueue_sql(e3,c3,src,'race-rollback','{}'));
  PERFORM pg_temp.await_blocked(pid_b, pid_a, 'R3');
  PERFORM dblink_exec('a','ROLLBACK');
  res := pg_temp.collect('b');
  PERFORM dblink_exec('b','COMMIT');
  IF res IS NULL OR res LIKE 'ERROR:%' OR res = id_a THEN RAISE EXCEPTION 'R3 expected a new operation, got %', res; END IF;
  SELECT count(*) INTO n FROM public.fiscal_operations WHERE empresa_id = e3::uuid AND idempotency_key = 'race-rollback';
  IF n <> 1 THEN RAISE EXCEPTION 'R3 expected 1 operation, found %', n; END IF;

  -- R4 Same business source under two keys (two tabs): exactly one wins.
  src := gen_random_uuid()::text;
  PERFORM dblink_exec('a','BEGIN');
  id_a := pg_temp.run('a', pg_temp.enqueue_sql(e3,c3,src,'race-source-a','{}'));
  PERFORM dblink_exec('b','BEGIN');
  PERFORM pg_temp.send('b', pg_temp.enqueue_sql(e3,c3,src,'race-source-b','{}'));
  PERFORM pg_temp.await_blocked(pid_b, pid_a, 'R4');
  PERFORM dblink_exec('a','COMMIT');
  res := pg_temp.collect('b');
  PERFORM dblink_exec('b','ROLLBACK');
  IF res NOT LIKE 'ERROR:23505:%FISCAL_SOURCE_CONFLICT%' THEN RAISE EXCEPTION 'R4 expected source conflict, got %', res; END IF;
  SELECT count(*) INTO n FROM public.fiscal_operations WHERE empresa_id = e3::uuid AND source_id = src::uuid;
  IF n <> 1 THEN RAISE EXCEPTION 'R4 expected 1 operation for source, found %', n; END IF;

  -- R5 Enqueue in flight, then disable: disable waits; the admitted operation survives.
  src := gen_random_uuid()::text;
  PERFORM dblink_exec('a','BEGIN');
  id_a := pg_temp.run('a', pg_temp.enqueue_sql(e4,c4,src,'race-disable-after','{}'));
  PERFORM dblink_exec('b','BEGIN');
  PERFORM pg_temp.send('b', format('UPDATE public.fiscal_provider_connections SET status = %L WHERE id = %L::uuid', 'disabled', c4));
  PERFORM pg_temp.await_blocked(pid_b, pid_a, 'R5');
  PERFORM dblink_exec('a','COMMIT');
  res := pg_temp.collect('b');
  PERFORM dblink_exec('b','COMMIT');
  IF res IS DISTINCT FROM 'UPDATE 1' THEN RAISE EXCEPTION 'R5 disable failed: %', res; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.fiscal_operations WHERE id = id_a::uuid AND connection_id = c4::uuid) THEN
    RAISE EXCEPTION 'R5 admitted operation lost';
  END IF;

  -- R6 Disable in flight, then enqueue: admission waits and is refused after commit.
  src := gen_random_uuid()::text;
  PERFORM dblink_exec('b','BEGIN');
  res := pg_temp.run('b', format('WITH u AS (UPDATE public.fiscal_provider_connections SET status = %L WHERE id = %L::uuid RETURNING 1) SELECT count(*)::text FROM u', 'disabled', c5));
  IF res IS DISTINCT FROM '1' THEN RAISE EXCEPTION 'R6 disable setup failed: %', res; END IF;
  PERFORM dblink_exec('a','BEGIN');
  PERFORM pg_temp.send('a', pg_temp.enqueue_sql(e5,c5,src,'race-disable-before','{}'));
  PERFORM pg_temp.await_blocked(pid_a, pid_b, 'R6');
  PERFORM dblink_exec('b','COMMIT');
  res := pg_temp.collect('a');
  PERFORM dblink_exec('a','ROLLBACK');
  IF res NOT LIKE 'ERROR:23514:%FISCAL_SANDBOX_CONNECTION_REQUIRED%' THEN RAISE EXCEPTION 'R6 expected admission refusal, got %', res; END IF;
  IF EXISTS (SELECT 1 FROM public.fiscal_operations WHERE connection_id = c5::uuid) THEN
    RAISE EXCEPTION 'R6 operation admitted on disabled connection';
  END IF;

  -- R7 Concurrent activation: one active connection per company and environment.
  PERFORM dblink_exec('a','BEGIN');
  PERFORM dblink_exec('a', format('INSERT INTO public.fiscal_provider_connections(empresa_id,provider_code,environment,status) VALUES (%L::uuid,''mock'',''sandbox'',''active'')', e6));
  PERFORM dblink_exec('b','BEGIN');
  PERFORM pg_temp.send('b', format('INSERT INTO public.fiscal_provider_connections(empresa_id,provider_code,environment,status) VALUES (%L::uuid,''mock'',''sandbox'',''active'')', e6));
  PERFORM pg_temp.await_blocked(pid_b, pid_a, 'R7');
  PERFORM dblink_exec('a','COMMIT');
  res := pg_temp.collect('b');
  PERFORM dblink_exec('b','ROLLBACK');
  IF res NOT LIKE 'ERROR:23505:%' THEN RAISE EXCEPTION 'R7 expected unique violation, got %', res; END IF;
  SELECT count(*) INTO n FROM public.fiscal_provider_connections WHERE empresa_id = e6::uuid AND status = 'active';
  IF n <> 1 THEN RAISE EXCEPTION 'R7 expected 1 active connection, found %', n; END IF;

  PERFORM dblink_disconnect('a');
  PERFORM dblink_disconnect('b');
  RAISE NOTICE 'fiscal provider concurrency: 7/7 races passed';
END $$;

-- Worker leases and fencing under real concurrency (migration 20280326000200).
INSERT INTO public.fiscal_empresas VALUES
 ('00000000-0000-4000-8000-000000000009'),
 ('00000000-0000-4000-8000-000000000010');
INSERT INTO public.fiscal_provider_connections(id,empresa_id,provider_code,environment,status) VALUES
 ('00000000-0000-4000-8000-00000000c009','00000000-0000-4000-8000-000000000009','mock','sandbox','active'),
 ('00000000-0000-4000-8000-00000000c010','00000000-0000-4000-8000-000000000010','mock','sandbox','active');

-- Work left queued by the outbox races above must not be claimed by the worker races.
UPDATE public.fiscal_provider_connections SET status = 'disabled'
WHERE status = 'active'
  AND empresa_id NOT IN ('00000000-0000-4000-8000-000000000009','00000000-0000-4000-8000-000000000010');

-- Superuser session for committed setup (lease expiry simulation), outside the races.
CREATE FUNCTION pg_temp.open_admin(p_conn text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM dblink_connect(p_conn, current_setting('fiscal_test.conn'));
END $$;

DO $$
DECLARE
  e9 constant text := '00000000-0000-4000-8000-000000000009';
  c9 constant text := '00000000-0000-4000-8000-00000000c009';
  e10 constant text := '00000000-0000-4000-8000-000000000010';
  c10 constant text := '00000000-0000-4000-8000-00000000c010';
  pid_a int := pg_temp.open_session('a');
  pid_b int := pg_temp.open_session('b');
  op91 text; op92 text; op93 text; op94 text; op101 text;
  got_a text; got_b text;
  res text;
  n int;
BEGIN
  PERFORM pg_temp.open_admin('adm');
  -- Claims that must never wait fail fast instead of hanging the suite.
  PERFORM dblink_exec('a', 'SET statement_timeout = ''5s''');
  PERFORM dblink_exec('b', 'SET statement_timeout = ''5s''');
  op91 := pg_temp.run('adm', pg_temp.enqueue_sql(e9,c9,gen_random_uuid()::text,'k-91','{}'));
  op92 := pg_temp.run('adm', pg_temp.enqueue_sql(e9,c9,gen_random_uuid()::text,'k-92','{}'));

  -- K1 Two workers claim at once: SKIP LOCKED hands out distinct operations, nobody waits.
  PERFORM dblink_exec('a','BEGIN');
  got_a := pg_temp.run('a', 'SELECT string_agg(operation_id::text || '':'' || fencing_token, '','') FROM public.fiscal_provider_claim_sandbox(''worker-a'',60,1)');
  PERFORM dblink_exec('b','BEGIN');
  got_b := pg_temp.run('b', 'SELECT string_agg(operation_id::text || '':'' || fencing_token, '','') FROM public.fiscal_provider_claim_sandbox(''worker-b'',60,1)');
  PERFORM dblink_exec('a','COMMIT');
  PERFORM dblink_exec('b','COMMIT');
  IF got_a IS NULL OR got_b IS NULL OR got_a = got_b
     OR NOT (got_a || ',' || got_b IN (op91 || ':1,' || op92 || ':1', op92 || ':1,' || op91 || ':1')) THEN
    RAISE EXCEPTION 'K1 concurrent claims overlapped or missed work: % / %', got_a, got_b;
  END IF;

  -- K2 Stale holder races the reclaimer: it waits for the reclaim, then is fenced out.
  op93 := pg_temp.run('adm', pg_temp.enqueue_sql(e9,c9,gen_random_uuid()::text,'k-93','{}'));
  res := pg_temp.run('a', 'SELECT count(*)::text FROM public.fiscal_provider_claim_sandbox(''worker-a'',60,1)');
  IF res <> '1' THEN RAISE EXCEPTION 'K2 setup claim failed: %', res; END IF;
  PERFORM dblink_exec('adm', format('UPDATE public.fiscal_operation_processing SET lease_expires_at = now() - interval ''1 second'' WHERE operation_id = %L', op93));
  PERFORM dblink_exec('b','BEGIN');
  res := pg_temp.run('b', format('SELECT mode || '':'' || fencing_token FROM public.fiscal_provider_claim_sandbox(''worker-b'',60,1) WHERE operation_id = %L', op93));
  IF res IS DISTINCT FROM 'reconcile:2' THEN RAISE EXCEPTION 'K2 reclaim expected reconcile:2, got %', res; END IF;
  PERFORM dblink_exec('a','SET statement_timeout = 0');
  PERFORM dblink_exec('a','BEGIN');
  PERFORM pg_temp.send('a', format('SELECT public.fiscal_provider_complete_sandbox(%L::uuid,1,''issued'',''stale-doc'',''stale-number'')', op93));
  PERFORM pg_temp.await_blocked(pid_a, pid_b, 'K2');
  PERFORM dblink_exec('b','COMMIT');
  res := pg_temp.collect('a');
  PERFORM dblink_exec('a','ROLLBACK');
  PERFORM dblink_exec('a','SET statement_timeout = ''5s''');
  IF res NOT LIKE 'ERROR:55000:%FISCAL_LEASE_FENCED%' THEN RAISE EXCEPTION 'K2 stale completion not fenced: %', res; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.fiscal_operation_processing
                 WHERE operation_id = op93::uuid AND status = 'leased' AND fencing_token = 2
                   AND lease_owner = 'worker-b' AND external_document_id IS NULL) THEN
    RAISE EXCEPTION 'K2 stale holder changed state';
  END IF;

  -- K3 Current holder completing after expiry beats a reclaimer, which skips without waiting.
  op94 := pg_temp.run('adm', pg_temp.enqueue_sql(e9,c9,gen_random_uuid()::text,'k-94','{}'));
  res := pg_temp.run('a', 'SELECT count(*)::text FROM public.fiscal_provider_claim_sandbox(''worker-a'',60,1)');
  IF res <> '1' THEN RAISE EXCEPTION 'K3 setup claim failed: %', res; END IF;
  PERFORM dblink_exec('adm', format('UPDATE public.fiscal_operation_processing SET lease_expires_at = now() - interval ''1 second'' WHERE operation_id = %L', op94));
  PERFORM dblink_exec('a','BEGIN');
  res := pg_temp.run('a', format('SELECT public.fiscal_provider_complete_sandbox(%L::uuid,1,''issued'',''doc-94'',''SIM/94'')', op94));
  IF res <> 'succeeded' THEN RAISE EXCEPTION 'K3 holder completion failed: %', res; END IF;
  res := pg_temp.run('b', format('SELECT count(*)::text FROM public.fiscal_provider_claim_sandbox(''worker-b'',60,10) WHERE operation_id = %L', op94));
  IF res <> '0' THEN RAISE EXCEPTION 'K3 locked operation reclaimed: %', res; END IF;
  PERFORM dblink_exec('a','COMMIT');
  res := pg_temp.run('b', format('SELECT count(*)::text FROM public.fiscal_provider_claim_sandbox(''worker-b'',60,10) WHERE operation_id = %L', op94));
  IF res <> '0' THEN RAISE EXCEPTION 'K3 completed operation reclaimed: %', res; END IF;
  SELECT count(*) INTO n FROM public.fiscal_operation_events WHERE operation_id = op94::uuid AND event_type = 'reclaimed';
  IF n <> 0 OR NOT EXISTS (SELECT 1 FROM public.fiscal_operation_processing
                           WHERE operation_id = op94::uuid AND status = 'succeeded' AND fencing_token = 1) THEN
    RAISE EXCEPTION 'K3 completion lost to reclaim';
  END IF;

  -- K4 Disable in flight: the claim waits on the connection and then claims nothing.
  op101 := pg_temp.run('adm', pg_temp.enqueue_sql(e10,c10,gen_random_uuid()::text,'k-101','{}'));
  PERFORM dblink_exec('b','BEGIN');
  PERFORM dblink_exec('b', format('UPDATE public.fiscal_provider_connections SET status = ''disabled'' WHERE id = %L', c10));
  PERFORM dblink_exec('a','SET statement_timeout = 0');
  PERFORM dblink_exec('a','BEGIN');
  PERFORM pg_temp.send('a', format('SELECT count(*)::text FROM public.fiscal_provider_claim_sandbox(''worker-a'',60,10) WHERE operation_id = %L', op101));
  PERFORM pg_temp.await_blocked(pid_a, pid_b, 'K4');
  PERFORM dblink_exec('b','COMMIT');
  res := pg_temp.collect('a');
  PERFORM dblink_exec('a','COMMIT');
  IF res IS DISTINCT FROM '0' THEN RAISE EXCEPTION 'K4 claim on disabled connection: %', res; END IF;
  IF (SELECT status FROM public.fiscal_operation_processing WHERE operation_id = op101::uuid) <> 'queued' THEN
    RAISE EXCEPTION 'K4 queued work changed on disabled connection';
  END IF;

  PERFORM dblink_disconnect('a');
  PERFORM dblink_disconnect('b');
  PERFORM dblink_disconnect('adm');
  RAISE NOTICE 'fiscal provider worker concurrency: 4/4 races passed';
END $$;

-- Manual resolution of dead work under real concurrency (migration 20280326000300).
INSERT INTO public.fiscal_empresas VALUES ('00000000-0000-4000-8000-000000000012');
INSERT INTO public.fiscal_provider_connections(id,empresa_id,provider_code,environment,status) VALUES
 ('00000000-0000-4000-8000-00000000c012','00000000-0000-4000-8000-000000000012','mock','sandbox','active');
UPDATE public.fiscal_provider_connections SET status = 'disabled'
WHERE status = 'active' AND empresa_id <> '00000000-0000-4000-8000-000000000012';

-- Remote session acting as a signed-in Super Admin (authenticated role + JWT subject).
CREATE FUNCTION pg_temp.open_super_admin(p_conn text, p_user uuid) RETURNS int LANGUAGE plpgsql AS $$
DECLARE v_pid int;
BEGIN
  PERFORM dblink_connect(p_conn, current_setting('fiscal_test.conn'));
  PERFORM dblink_exec(p_conn, format('SET request.jwt.claim.sub = %L', p_user));
  PERFORM dblink_exec(p_conn, 'SET ROLE authenticated');
  PERFORM dblink_exec(p_conn, 'SET statement_timeout = 0');
  SELECT pid INTO v_pid FROM dblink(p_conn, 'SELECT pg_backend_pid()') AS t(pid int);
  RETURN v_pid;
END $$;

-- Committed dead operation through the worker path, as the fixture superuser.
CREATE FUNCTION pg_temp.make_dead(p_key text) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v uuid;
BEGIN
  v := public.fiscal_provider_enqueue_sandbox('00000000-0000-4000-8000-000000000012','00000000-0000-4000-8000-00000000c012',
                                              'payment',gen_random_uuid(),'FR',p_key,'{}');
  PERFORM 1 FROM public.fiscal_provider_claim_sandbox('setup',60,50);
  UPDATE public.fiscal_operation_processing SET attempts = 8, lease_expires_at = now() - interval '1 second'
  WHERE operation_id = v;
  RETURN v;
END $$;

SELECT pg_temp.make_dead('k-121') AS op121 \gset
SELECT pg_temp.make_dead('k-122') AS op122 \gset
SELECT count(*) FROM public.fiscal_provider_claim_sandbox('setup',60,50);
SELECT set_config('fiscal_test.op121', :'op121', false), set_config('fiscal_test.op122', :'op122', false);

DO $$
DECLARE
  op121 constant uuid := current_setting('fiscal_test.op121')::uuid;
  op122 constant uuid := current_setting('fiscal_test.op122')::uuid;
  pid_x int := pg_temp.open_super_admin('x','00000000-0000-4000-8000-0000000000a1');
  pid_y int := pg_temp.open_super_admin('y','00000000-0000-4000-8000-0000000000a2');
  res text;
  n int;
BEGIN
  IF (SELECT count(*) FROM public.fiscal_operation_processing WHERE operation_id IN (op121,op122) AND status = 'dead') <> 2 THEN
    RAISE EXCEPTION 'K5 setup: dead operations missing';
  END IF;

  -- K5 Two Super Admins decide the same dead operation at once: the second waits, then is refused.
  PERFORM dblink_exec('x','BEGIN');
  res := pg_temp.run('x', format('SELECT public.fiscal_provider_resolve_dead_sandbox(%L::uuid,''abandon'',''source payment was cancelled'',''k-x'')->>''status''', op121));
  IF res <> 'failed' THEN RAISE EXCEPTION 'K5 first decision failed: %', res; END IF;
  PERFORM dblink_exec('y','BEGIN');
  PERFORM pg_temp.send('y', format('SELECT public.fiscal_provider_resolve_dead_sandbox(%L::uuid,''requeue_reconcile'',''partner was offline, verify'',''k-y'')->>''status''', op121));
  PERFORM pg_temp.await_blocked(pid_y, pid_x, 'K5');
  PERFORM dblink_exec('x','COMMIT');
  res := pg_temp.collect('y');
  PERFORM dblink_exec('y','ROLLBACK');
  IF res NOT LIKE 'ERROR:55000:%FISCAL_OPERATION_NOT_DEAD%' THEN RAISE EXCEPTION 'K5 second decision not refused: %', res; END IF;
  SELECT count(*) INTO n FROM public.fiscal_operation_resolutions WHERE operation_id = op121;
  IF n <> 1 OR (SELECT status FROM public.fiscal_operation_processing WHERE operation_id = op121) <> 'failed' THEN
    RAISE EXCEPTION 'K5 concurrent decisions both applied';
  END IF;

  -- K6 A double-submitted decision (same key) waits and returns the first decision.
  PERFORM dblink_exec('x','BEGIN');
  res := pg_temp.run('x', format('SELECT public.fiscal_provider_resolve_dead_sandbox(%L::uuid,''requeue_reconcile'',''partner was offline, verify'',''k-dup'')->>''resolution_id''', op122));
  PERFORM dblink_exec('y','BEGIN');
  PERFORM dblink_exec('y', format('SET LOCAL request.jwt.claim.sub = %L', '00000000-0000-4000-8000-0000000000a1'));
  PERFORM pg_temp.send('y', format('SELECT (public.fiscal_provider_resolve_dead_sandbox(%L::uuid,''requeue_reconcile'',''partner was offline, verify'',''k-dup''))::text', op122));
  PERFORM pg_temp.await_blocked(pid_y, pid_x, 'K6');
  PERFORM dblink_exec('x','COMMIT');
  res := res || '|' || pg_temp.collect('y');
  PERFORM dblink_exec('y','COMMIT');
  IF res NOT LIKE '%|%"replayed": true%' OR split_part(res,'|',2)::jsonb->>'resolution_id' <> split_part(res,'|',1) THEN
    RAISE EXCEPTION 'K6 double submit not idempotent: %', res;
  END IF;
  SELECT count(*) INTO n FROM public.fiscal_operation_resolutions WHERE operation_id = op122;
  IF n <> 1 THEN RAISE EXCEPTION 'K6 double submit wrote % decisions', n; END IF;

  PERFORM dblink_disconnect('x');
  PERFORM dblink_disconnect('y');
  RAISE NOTICE 'fiscal provider dead resolution concurrency: 2/2 races passed';
END $$;

-- Payment settlement vs connection disable under real concurrency (migration 20280326000400).
INSERT INTO public.fiscal_empresas VALUES ('00000000-0000-4000-8000-000000000015');
INSERT INTO public.fiscal_provider_connections(id,empresa_id,provider_code,environment,status) VALUES
 ('00000000-0000-4000-8000-00000000c015','00000000-0000-4000-8000-000000000015','mock','sandbox','active');
INSERT INTO public.fiscal_escola_bindings(escola_id,empresa_id) VALUES
 ('00000000-0000-4000-8000-0000000005c6','00000000-0000-4000-8000-000000000015');

DO $$
DECLARE
  school constant text := '00000000-0000-4000-8000-0000000005c6';
  c15 constant text := '00000000-0000-4000-8000-00000000c015';
  pid_a int := pg_temp.open_session('a');
  pid_b int := pg_temp.open_session('b');
  pay text;
  res text;
BEGIN
  PERFORM pg_temp.open_admin('adm');
  PERFORM dblink_exec('a','SET statement_timeout = 0');
  PERFORM dblink_exec('b','SET statement_timeout = 0');

  -- K7 Disable in flight: the settlement waits for it, then commits without a fiscal request.
  PERFORM dblink_exec('b','BEGIN');
  PERFORM dblink_exec('b', format('UPDATE public.fiscal_provider_connections SET status = ''disabled'' WHERE id = %L', c15));
  PERFORM dblink_exec('a','BEGIN');
  PERFORM pg_temp.send('a', format('INSERT INTO public.pagamentos(escola_id,valor_pago,status,settled_at) VALUES (%L,100,''settled'',now()) RETURNING id::text', school));
  PERFORM pg_temp.await_blocked(pid_a, pid_b, 'K7');
  PERFORM dblink_exec('b','COMMIT');
  pay := pg_temp.collect('a');
  PERFORM dblink_exec('a','COMMIT');
  IF pay IS NULL OR pay LIKE 'ERROR:%' THEN RAISE EXCEPTION 'K7 settlement failed: %', pay; END IF;
  IF EXISTS (SELECT 1 FROM public.fiscal_operations WHERE source_id = pay::uuid) THEN
    RAISE EXCEPTION 'K7 payment enqueued on a connection disabled before it committed';
  END IF;

  -- K8 Settlement in flight: the disable waits for it; the request commits with the payment.
  PERFORM dblink_exec('adm', format('UPDATE public.fiscal_provider_connections SET status = ''active'' WHERE id = %L', c15));
  PERFORM dblink_exec('a','BEGIN');
  pay := pg_temp.run('a', format('INSERT INTO public.pagamentos(escola_id,valor_pago,status,settled_at) VALUES (%L,200,''settled'',now()) RETURNING id::text', school));
  PERFORM dblink_exec('b','BEGIN');
  PERFORM pg_temp.send('b', format('UPDATE public.fiscal_provider_connections SET status = ''disabled'' WHERE id = %L RETURNING status', c15));
  PERFORM pg_temp.await_blocked(pid_b, pid_a, 'K8');
  PERFORM dblink_exec('a','COMMIT');
  res := pg_temp.collect('b');
  PERFORM dblink_exec('b','COMMIT');
  IF res IS DISTINCT FROM 'disabled' THEN RAISE EXCEPTION 'K8 disable failed: %', res; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.fiscal_operations o JOIN public.fiscal_operation_processing p ON p.operation_id = o.id
                 WHERE o.source_id = pay::uuid AND o.connection_id = c15::uuid AND p.status = 'queued') THEN
    RAISE EXCEPTION 'K8 settled payment lost its fiscal request';
  END IF;

  PERFORM dblink_disconnect('a');
  PERFORM dblink_disconnect('b');
  PERFORM dblink_disconnect('adm');
  RAISE NOTICE 'fiscal provider payment outbox concurrency: 2/2 races passed';
END $$;
