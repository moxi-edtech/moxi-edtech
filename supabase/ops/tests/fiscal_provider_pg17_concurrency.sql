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
