-- Disposable extension of prior fixture; exact two canonical writer definitions.
CREATE TYPE public.pagamento_metodo AS ENUM ('cash','tpa','transfer','mcx','kwik');
CREATE TYPE public.pagamento_status AS ENUM ('settled','pending');
ALTER TABLE public.pagamentos ADD COLUMN aluno_id uuid, ADD COLUMN metodo public.pagamento_metodo,
 ADD COLUMN metodo_pagamento text, ADD COLUMN reference text, ADD COLUMN evidence_url text,
 ADD COLUMN gateway_ref text, ADD COLUMN created_by uuid, ADD COLUMN settled_by uuid,
 ADD COLUMN meta jsonb DEFAULT '{}'::jsonb, ADD COLUMN idempotency_key text;
CREATE UNIQUE INDEX fixture_payment_key ON public.pagamentos(escola_id,idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE TABLE public.mensalidades(id uuid PRIMARY KEY, escola_id uuid, aluno_id uuid, matricula_id uuid,
 ano_letivo text, ano_referencia int, mes_referencia int, turma_id uuid, data_vencimento date);
CREATE TABLE public.matriculas(id uuid PRIMARY KEY, escola_id uuid, aluno_id uuid, ano_letivo int, turma_id uuid);
CREATE TABLE public.anos_letivos(id uuid PRIMARY KEY, escola_id uuid, ano int, ativo bool, data_inicio date);
CREATE FUNCTION public.safe_auth_uid() RETURNS uuid LANGUAGE sql AS $$ SELECT auth.uid() $$;
CREATE FUNCTION public.financeiro_validar_ordem_pagamento_mensalidade(uuid,uuid,uuid) RETURNS jsonb LANGUAGE sql AS $$ SELECT '{"ok":true}'::jsonb $$;
CREATE FUNCTION public.financeiro_aplicar_pagamento_existente(uuid,uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM public.pagamentos WHERE id=$1 AND valor_pago=13) THEN RAISE EXCEPTION 'fixture settlement failure'; END IF;
END $$;
CREATE FUNCTION public.resolve_turma_janela_cobranca(uuid,uuid) RETURNS TABLE(data_inicio date,data_fim date,is_classe_exame bool)
 LANGUAGE sql AS $$ SELECT '2027-01-01'::date,'2027-12-31'::date,true $$;
\ir ../../migrations/20261007113531_serialize_secretaria_payments_per_student.sql
\ir ../../migrations/20261007193000_fix_batch_payment_academic_year_type.sql
-- The exact scoped-sort hotfix is hash-pinned to the installed definition.
\ir ../../migrations/20261207124700_payment_batch_scoped_sort_hotfix.sql
\ir ../candidates/fiscal_acquirer_checkout_sandbox.sql

INSERT INTO public.matriculas VALUES ('40000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001',2027,NULL);
INSERT INTO public.anos_letivos VALUES ('50000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001',2027,true,'2027-01-01');
INSERT INTO public.mensalidades VALUES
 ('60000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001','2027',2027,1,NULL,'2027-01-05'),
 ('60000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001','2027',2027,2,NULL,'2027-02-05');
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-4000-8000-0000000000b1',false);
DO $$
DECLARE s uuid:='10000000-0000-4000-8000-000000000001'; a uuid:='20000000-0000-4000-8000-000000000001';
 k uuid:='70000000-0000-4000-8000-000000000001'; b uuid:='70000000-0000-4000-8000-000000000002'; fail uuid:='70000000-0000-4000-8000-000000000003';
 buyer jsonb:='{"role":"sponsor","kind":"organization","name":"Checkout QA","nif":"1234567895","save_default":false}';
 p public.pagamentos; replay public.pagamentos; items jsonb; r jsonb;
BEGIN
 SELECT * INTO p FROM public.financeiro_registrar_pagamento_fiscal_sandbox(s,a,NULL,100,'cash',k,buyer,k::text);
 SELECT * INTO replay FROM public.financeiro_registrar_pagamento_fiscal_sandbox(s,a,NULL,100,'cash',k,buyer,k::text);
 IF p.id IS NULL OR p.id IS DISTINCT FROM replay.id THEN RAISE EXCEPTION 'single replay mismatch'; END IF;
 BEGIN
  PERFORM public.financeiro_registrar_pagamento_fiscal_sandbox(s,a,NULL,100,'cash',k,buyer||'{"nif":"1234567896"}',k::text);
  RAISE EXCEPTION 'changed buyer accepted';
 EXCEPTION WHEN unique_violation THEN NULL; END;
 BEGIN
  PERFORM public.financeiro_registrar_pagamento_fiscal_sandbox(s,a,NULL,101,'cash',k,buyer,k::text);
  RAISE EXCEPTION 'changed amount accepted';
 EXCEPTION WHEN unique_violation THEN NULL; END;
 items:='[{"id":"60000000-0000-4000-8000-000000000001","tipo":"mensalidade","preco":50},{"id":"60000000-0000-4000-8000-000000000002","tipo":"mensalidade","preco":60}]';
 r:=public.financeiro_registrar_pagamentos_fiscal_batch_sandbox(s,a,items,'cash',b::text,b,buyer);
 IF r->>'ok' IS DISTINCT FROM 'true' OR jsonb_array_length(r->'pagamentos')<>2 THEN RAISE EXCEPTION 'batch failed: %',r; END IF;
 r:=public.financeiro_registrar_pagamentos_fiscal_batch_sandbox(s,a,items,'cash',b::text,b,buyer);
 IF r->>'idempotent' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'batch replay failed'; END IF;
 BEGIN
  PERFORM public.financeiro_registrar_pagamentos_fiscal_batch_sandbox(s,a,items,'cash',b::text,b,buyer||'{"nif":"1234567896"}');
  RAISE EXCEPTION 'batch buyer changed';
 EXCEPTION WHEN unique_violation THEN NULL; END;
 BEGIN
  PERFORM public.financeiro_registrar_pagamentos_fiscal_batch_sandbox(s,a,jsonb_set(items,'{1,preco}','13'),'cash',fail::text,fail,buyer);
  RAISE EXCEPTION 'fixture second settlement did not fail';
 EXCEPTION WHEN raise_exception THEN
  IF SQLERRM<>'fixture settlement failure' THEN RAISE; END IF;
 END;
 IF EXISTS(SELECT 1 FROM public.pagamentos WHERE escola_id=s AND idempotency_key LIKE fail::text||':%') THEN RAISE EXCEPTION 'partial batch'; END IF;
 BEGIN
  PERFORM public.financeiro_registrar_pagamento_fiscal_sandbox(s,'20000000-0000-4000-8000-000000000003',NULL,100,'cash',gen_random_uuid(),buyer,k::text);
  RAISE EXCEPTION 'cross-tenant accepted';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
DO $$
DECLARE n integer;
BEGIN
 SELECT count(*) INTO n FROM public.fiscal_payment_acquirer_sandbox l
 JOIN public.pagamentos p ON p.id=l.payment_id JOIN public.fiscal_operations o ON o.source_id=p.id
 WHERE o.source_kind='payment' AND o.request_payload->'customer'->>'nif'='1234567895';
 IF n<>3 THEN RAISE EXCEPTION 'expected 3 atomic identified mock outboxes, got %',n; END IF;
 IF EXISTS(SELECT 1 FROM public.fiscal_acquirer_intents_sandbox WHERE checkout_key='70000000-0000-4000-8000-000000000003') THEN RAISE EXCEPTION 'orphan fiscal reservation'; END IF;
END $$;

-- Two real transactions contend for the same checkout key, for each writer.
-- The first is held open until pg_blocking_pids proves the second is waiting.
CREATE EXTENSION IF NOT EXISTS dblink;
\getenv dbhost PGHOST
\getenv dbport PGPORT
\getenv dbuser PGUSER
\getenv dbpass PGPASSWORD
SELECT set_config('fixture.checkout_conn',format('host=%s port=%s dbname=%s user=%s password=%s',:'dbhost',:'dbport',current_database(),:'dbuser',:'dbpass'),false);
DO $$
DECLARE
 s uuid:='10000000-0000-4000-8000-000000000001'; a uuid:='20000000-0000-4000-8000-000000000001';
 buyer jsonb:='{"role":"sponsor","kind":"organization","name":"Race QA","nif":"1234567895","save_default":false}';
 items jsonb:='[{"id":"60000000-0000-4000-8000-000000000001","tipo":"mensalidade","preco":50},{"id":"60000000-0000-4000-8000-000000000002","tipo":"mensalidade","preco":60}]';
 mode text; changed boolean; k uuid; q1 text; q2 text; v1 jsonb; v2 jsonb; pid int; deadline timestamptz; n int; expected int;
BEGIN
 FOREACH mode IN ARRAY ARRAY['single','batch'] LOOP
  FOREACH changed IN ARRAY ARRAY[false,true] LOOP
   k:=gen_random_uuid();
   IF mode='single' THEN
    q1:=format('SELECT to_jsonb(p.id) FROM public.financeiro_registrar_pagamento_fiscal_sandbox(%L,%L,NULL,100,''cash'',%L,%L,%L) p',s,a,k,buyer,k);
    expected:=1;
   ELSE
    q1:=format('SELECT public.financeiro_registrar_pagamentos_fiscal_batch_sandbox(%L,%L,%L,''cash'',%L,%L,%L)->''pagamentos''',s,a,items,k,k,buyer);
    expected:=2;
   END IF;
   q2:=CASE WHEN changed THEN replace(q1,'1234567895','1234567896') ELSE q1 END;
   PERFORM dblink_connect('checkout_a',current_setting('fixture.checkout_conn'));
   PERFORM dblink_connect('checkout_b',current_setting('fixture.checkout_conn'));
   PERFORM dblink_exec('checkout_a','SET ROLE authenticated');
   PERFORM dblink_exec('checkout_b','SET ROLE authenticated');
   PERFORM dblink_exec('checkout_a','SET request.jwt.claim.sub = ''00000000-0000-4000-8000-0000000000b1''');
   PERFORM dblink_exec('checkout_b','SET request.jwt.claim.sub = ''00000000-0000-4000-8000-0000000000b1''');
   PERFORM dblink_exec('checkout_b','SET statement_timeout = ''15s''');
   SELECT x.pid INTO pid FROM dblink('checkout_b','SELECT pg_backend_pid()') AS x(pid int);
   PERFORM dblink_exec('checkout_a','BEGIN');
   SELECT x.value INTO v1 FROM dblink('checkout_a',q1) AS x(value jsonb);
   IF v1 IS NULL THEN RAISE EXCEPTION 'first checkout failed: %',mode; END IF;
   IF dblink_send_query('checkout_b',q2)<>1 THEN RAISE EXCEPTION 'could not start contender'; END IF;
   deadline:=clock_timestamp()+interval '5 seconds';
   LOOP
    EXIT WHEN cardinality(pg_blocking_pids(pid))>0;
    IF clock_timestamp()>deadline THEN RAISE EXCEPTION 'contender did not block: %, %',mode,changed; END IF;
    PERFORM pg_sleep(0.025);
   END LOOP;
   PERFORM dblink_exec('checkout_a','COMMIT');
   SELECT x.value INTO v2 FROM dblink_get_result('checkout_b',NOT changed) AS x(value jsonb);
   IF changed THEN
    IF v2 IS NOT NULL OR dblink_error_message('checkout_b') NOT ILIKE '%REPLAY%CONFLICT%' THEN
      RAISE EXCEPTION 'conflicting concurrent declaration was not rejected: %, %',mode,dblink_error_message('checkout_b');
    END IF;
   ELSE
    IF mode='single' AND v2 IS DISTINCT FROM v1 THEN RAISE EXCEPTION 'single concurrent replay differs'; END IF;
    IF mode='batch' AND (v2 IS NULL OR (SELECT array_agg(x->>'id' ORDER BY x->>'id') FROM jsonb_array_elements(v2) x)
         IS DISTINCT FROM (SELECT array_agg(x->>'id' ORDER BY x->>'id') FROM jsonb_array_elements(v1) x)) THEN
      RAISE EXCEPTION 'batch concurrent replay differs';
    END IF;
   END IF;
   PERFORM dblink_disconnect('checkout_a');
   PERFORM dblink_disconnect('checkout_b');
   SELECT count(*) INTO n FROM public.fiscal_acquirer_intents_sandbox i
    JOIN public.fiscal_payment_acquirer_sandbox l ON l.intent_id=i.id
    JOIN public.fiscal_operations o ON o.source_id=l.payment_id
    WHERE i.checkout_key=k AND o.source_kind='payment' AND o.request_payload->'customer'->>'nif'='1234567895';
   IF n<>expected THEN RAISE EXCEPTION 'concurrent checkout linkage/outbox mismatch: %, %',mode,n; END IF;
   SELECT count(*) INTO n FROM public.pagamentos WHERE escola_id=s AND (idempotency_key=k::text OR idempotency_key LIKE k::text||':%');
   IF n<>expected THEN RAISE EXCEPTION 'duplicate payment in concurrent checkout: %, %',mode,n; END IF;
  END LOOP;
 END LOOP;
END $$;
