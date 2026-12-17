-- No hosted connection, no historical data. Check actual migration against
-- baseline transition bodies and downstream doubles with explicit failure injection.
BEGIN;
SELECT set_config('fixture.actor','10000000-0000-0000-0000-000000000001',true);
SELECT set_config('fixture.school','20000000-0000-0000-0000-000000000001',true);
SELECT set_config('fixture.live','yes',true);
SELECT set_config('fixture.operator','yes',true);
INSERT INTO public.escolas VALUES('20000000-0000-0000-0000-000000000001','{}');
INSERT INTO public.anos_letivos VALUES('20000000-0000-0000-0000-000000000001',2026,true);
INSERT INTO public.turmas(id,escola_id,curso_id,classe_id,ano_letivo,turno,capacidade_maxima) VALUES('30000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001',gen_random_uuid(),gen_random_uuid(),2026,'M',40);
DO $$DECLARE f text:='public.admissao_checkout_financeiro_v1(uuid,uuid,uuid,jsonb,text,text,boolean,text,uuid[],text[],timestamptz,boolean)';BEGIN
 IF has_function_privilege('anon',f,'EXECUTE') OR NOT has_function_privilege('authenticated',f,'EXECUTE') OR (SELECT prosecdef FROM pg_proc WHERE oid=f::regprocedure) THEN RAISE EXCEPTION 'BAD_RPC_ACL'; END IF;
 IF has_table_privilege('anon','public.vw_recebimentos_historico_unificado_v1','SELECT') THEN RAISE EXCEPTION 'BAD_VIEW_ACL'; END IF;
END$$;
DO $test$
DECLARE a uuid:='20000000-0000-0000-0000-000000000001'; b uuid:='20000000-0000-0000-0000-000000000002'; t uuid:='30000000-0000-0000-0000-000000000001';
 cid uuid; rev timestamptz; method text; proof text; ref text; payload jsonb; snap jsonb; result jsonb; expected text; i int;
BEGIN
 FOR i IN 1..8 LOOP
  cid:=gen_random_uuid(); method:=(ARRAY['CASH','TPA','TRANSFERENCIA','CASH','TPA','CASH','CASH','CASH'])[i];
  proof:=CASE WHEN method='TRANSFERENCIA' THEN a||'/'||cid||'/proof.pdf' END;
  ref:=CASE WHEN method='TPA' THEN 'FIXTURE' END;
  snap:=jsonb_strip_nulls(jsonb_build_object('metodo',method,'valor_esperado',CASE WHEN i=4 THEN 3999 ELSE 4000 END,'valor_declarado',CASE WHEN i=4 THEN 3999 ELSE 4000 END,'comprovativo_path',proof,'referencia',ref));
  INSERT INTO public.candidaturas(id,escola_id,status,dados_candidato,turma_preferencial_id,nome_candidato) VALUES(cid,a,'aguardando_compensacao',jsonb_build_object('pagamento',snap),t,'Fixture');
  SELECT updated_at INTO rev FROM public.candidaturas WHERE id=cid;
  IF proof IS NOT NULL THEN INSERT INTO storage.objects VALUES('candidaturas',proof); END IF;
  payload:=jsonb_strip_nulls(jsonb_build_object('metodo_pagamento',method,'amount',CASE WHEN i=4 THEN 3999 ELSE 4000 END,'comprovativo_path',proof,'comprovativo_url',proof,'referencia',ref,'parcial',false));
  EXECUTE 'SET LOCAL ROLE authenticated';
  IF i<=3 THEN
   result:=public.admissao_checkout_financeiro_v1(a,cid,t,payload,'fixture-'||cid,NULL,false,NULL,ARRAY[]::uuid[],ARRAY[]::text[],rev,true);
   IF result->>'payment_status' IS DISTINCT FROM 'settled' OR NOT EXISTS(SELECT 1 FROM public.vw_recebimentos_historico_unificado_v1 h WHERE h.candidatura_id=cid AND h.estado='approved' AND h.valor_declarado=4000) THEN RAISE EXCEPTION 'CHECKOUT_HISTORY_FAILED'; END IF;
   BEGIN PERFORM public.admissao_checkout_financeiro_v1(a,cid,t,payload,'retry-'||cid,NULL,false,NULL,ARRAY[]::uuid[],ARRAY[]::text[],rev,true); RAISE EXCEPTION 'RETRY_ALLOWED'; EXCEPTION WHEN SQLSTATE '40001' THEN NULL; END;
  ELSIF i BETWEEN 4 AND 6 THEN
   expected:=CASE i WHEN 4 THEN 'ADMISSION_CHECKOUT_AMOUNT_MISMATCH' WHEN 5 THEN 'FIXTURE_SETTLE_FAILURE' ELSE 'FIXTURE_LEDGER_FAILURE' END;
   PERFORM set_config('fixture.fail_settle',CASE WHEN i=5 THEN 'yes' ELSE 'no' END,true);
   PERFORM set_config('fixture.fail_ledger',CASE WHEN i=6 THEN 'yes' ELSE 'no' END,true);
   BEGIN
    PERFORM public.admissao_checkout_financeiro_v1(a,cid,t,payload,'fixture-'||cid,NULL,false,NULL,ARRAY[]::uuid[],ARRAY[]::text[],rev,true);
    RAISE EXCEPTION 'FAILURE_ACCEPTED';
   EXCEPTION WHEN others THEN IF SQLERRM NOT LIKE '%'||expected||'%' THEN RAISE; END IF; END;
   IF EXISTS(SELECT 1 FROM public.candidaturas WHERE id=cid AND (status<>'aguardando_compensacao' OR matricula_id IS NOT NULL))
     OR EXISTS(SELECT 1 FROM public.pagamentos WHERE meta->>'admission_checkout_v1'=cid::text)
     OR EXISTS(SELECT 1 FROM public.idempotency_keys WHERE key='fixture-'||cid) THEN RAISE EXCEPTION 'ATOMIC_ROLLBACK_FAILED'; END IF;
   PERFORM set_config('fixture.fail_settle','no',true); PERFORM set_config('fixture.fail_ledger','no',true);
  ELSIF i=7 THEN
   BEGIN PERFORM public.admissao_checkout_financeiro_v1(a,cid,t,payload,'fixture-'||cid,NULL,false,NULL,ARRAY[]::uuid[],ARRAY[]::text[],rev-interval '1 second',true); RAISE EXCEPTION 'STALE_ALLOWED'; EXCEPTION WHEN SQLSTATE '40001' THEN NULL; END;
   BEGIN PERFORM public.admissao_checkout_financeiro_v1(b,cid,t,payload,'fixture-'||cid,NULL,false,NULL,ARRAY[]::uuid[],ARRAY[]::text[],rev,true); RAISE EXCEPTION 'CROSS_TENANT_ALLOWED'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
   PERFORM set_config('fixture.live','no',true);
   BEGIN PERFORM public.admissao_checkout_financeiro_v1(a,cid,t,payload,'fixture-'||cid,NULL,false,NULL,ARRAY[]::uuid[],ARRAY[]::text[],rev,true); RAISE EXCEPTION 'DEAD_SESSION_ALLOWED'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
   PERFORM set_config('fixture.live','yes',true);
  ELSE
   BEGIN PERFORM public.admissao_reject(a,cid,'Rejeição teste',jsonb_build_object('origem','financeiro_candidaturas_rejeitar','receiving_revision',rev-interval '1 second')); RAISE EXCEPTION 'STALE_REJECTION_ALLOWED'; EXCEPTION WHEN SQLSTATE '40001' THEN NULL; END;
   PERFORM public.admissao_reject(a,cid,'Rejeição teste',jsonb_build_object('origem','financeiro_candidaturas_rejeitar','receiving_revision',rev));
   IF NOT EXISTS(SELECT 1 FROM public.vw_recebimentos_historico_unificado_v1 h WHERE h.candidatura_id=cid AND h.estado='rejected' AND h.valor_declarado IS NULL) THEN RAISE EXCEPTION 'REJECTION_HISTORY_MISSING'; END IF;
  END IF;
  EXECUTE 'RESET ROLE';
 END LOOP;
 EXECUTE 'SET LOCAL ROLE authenticated';
 PERFORM set_config('fixture.school',b::text,true);
 IF EXISTS(SELECT 1 FROM public.vw_recebimentos_historico_unificado_v1) THEN RAISE EXCEPTION 'HISTORY_TENANT_LEAK'; END IF;
 EXECUTE 'RESET ROLE';
END $test$;
ROLLBACK;
SELECT 'PASS: incremental checkout orchestration, ACL, rollback, rejection and history (synthetic dependencies)' AS result;
