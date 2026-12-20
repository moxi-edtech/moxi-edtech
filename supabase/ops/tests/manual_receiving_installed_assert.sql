\set ON_ERROR_STOP on
-- Begin with a genuine batch across two different obligations. The new triggers
-- run on the live validator + live allocator in this synthetic PostgreSQL 17 DB.
UPDATE pagamentos SET evidence_url='proof-a',meta=jsonb_build_object('lote_id','batch-a','proof_sha256',repeat('a',64)),metodo='transfer'
WHERE id IN ('00000000-0000-4000-8000-000000000a18','00000000-0000-4000-8000-000000000a19');
UPDATE pagamentos SET evidence_url='proof-b',meta=jsonb_build_object('lote_id','batch-a','proof_sha256',repeat('a',64))
WHERE id='00000000-0000-4000-8000-000000000b18';
UPDATE pagamento_intents SET evidence_url='proof-service' WHERE id='00000000-0000-4000-8000-000000000a31';
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000a14',false);
SELECT set_config('request.jwt.claims','{"escola_id":"00000000-0000-4000-8000-000000000a11"}',false);
DO $$ DECLARE r jsonb; BEGIN
 IF (SELECT count(*) FROM vw_recebimentos_manuais WHERE pagamento_id IN ('00000000-0000-4000-8000-000000000a18','00000000-0000-4000-8000-000000000a19'))<>1 THEN RAISE EXCEPTION 'BATCH_NOT_GROUPED'; END IF;
 IF NOT EXISTS(SELECT 1 FROM vw_recebimentos_manuais WHERE quantidade_itens=2 AND valor_enviado=300 AND cardinality(competencias)=2) THEN RAISE EXCEPTION 'BATCH_WRONG_AMOUNT'; END IF;
 IF EXISTS(SELECT 1 FROM vw_recebimentos_manuais WHERE escola_id='00000000-0000-4000-8000-000000000b11') THEN RAISE EXCEPTION 'RLS_CROSS_TENANT'; END IF;
 BEGIN
  PERFORM validar_lote_pagamentos('00000000-0000-4000-8000-000000000b18',true,NULL);
  RAISE EXCEPTION 'CROSS_TENANT_ALLOWED';
 EXCEPTION WHEN OTHERS THEN IF SQLERRM NOT LIKE 'DATA:%' THEN RAISE; END IF; END;
 BEGIN
  UPDATE pagamentos SET evidence_url='replacement' WHERE id='00000000-0000-4000-8000-000000000a18';
  RAISE EXCEPTION 'PROOF_REPLACEMENT_ALLOWED';
 EXCEPTION WHEN OTHERS THEN IF SQLERRM NOT LIKE 'STATE:%' THEN RAISE; END IF; END;
 r:=validar_lote_pagamentos('00000000-0000-4000-8000-000000000a19',true,NULL);
 IF r->>'quantidade'<>'2' THEN RAISE EXCEPTION 'BATCH_NOT_SETTLED'; END IF;
 r:=validar_lote_pagamentos('00000000-0000-4000-8000-000000000a18',true,NULL);
 IF r->>'quantidade'<>'2' THEN RAISE EXCEPTION 'BATCH_RETRY_FAILED'; END IF;
 PERFORM validar_lote_pagamentos('00000000-0000-4000-8000-000000000a31',true,NULL);
END $$;
RESET ROLE;
DO $$ BEGIN
 IF (SELECT count(*) FROM pagamentos WHERE id IN ('00000000-0000-4000-8000-000000000a18','00000000-0000-4000-8000-000000000a19') AND status='settled')<>2 THEN RAISE EXCEPTION 'PARTIAL_SETTLEMENT'; END IF;
 IF (SELECT sum(valor_pago_total) FROM mensalidades WHERE id IN ('00000000-0000-4000-8000-000000000a16','00000000-0000-4000-8000-000000000a17'))<>300 THEN RAISE EXCEPTION 'WRONG_SETTLEMENT'; END IF;
 IF (SELECT count(*) FROM financeiro_pagamento_alocacoes WHERE pagamento_id IN ('00000000-0000-4000-8000-000000000a18','00000000-0000-4000-8000-000000000a19'))<>2 THEN RAISE EXCEPTION 'DUPLICATE_ALLOCATION'; END IF;
 IF (SELECT count(*) FROM outbox_events WHERE event_type='financeiro_propina_validada_email')<>1 THEN RAISE EXCEPTION 'DUPLICATE_EMAIL'; END IF;
 IF (SELECT count(*) FROM admin_activity_events WHERE escola_id='00000000-0000-4000-8000-000000000a11' AND event_type='COMPROVATIVO_RECEBIDO')<>2 THEN RAISE EXCEPTION 'DUPLICATE_ACTIVITY'; END IF;
 IF (SELECT status FROM servico_pedidos WHERE id='00000000-0000-4000-8000-000000000a21') IS DISTINCT FROM 'granted' THEN RAISE EXCEPTION 'SERVICE_NOT_GRANTED'; END IF;
 IF (SELECT status FROM pagamento_intents WHERE id='00000000-0000-4000-8000-000000000a31') IS DISTINCT FROM 'settled' THEN RAISE EXCEPTION 'SERVICE_PAYMENT_NOT_SETTLED'; END IF;
 IF (SELECT status FROM pagamentos WHERE id='00000000-0000-4000-8000-000000000b18')<>'pending' THEN RAISE EXCEPTION 'TENANT_MUTATED'; END IF;
END $$;
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000a13',false);
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM vw_recebimentos_manuais) THEN RAISE EXCEPTION 'STUDENT_VIEW_LEAK'; END IF;
 BEGIN PERFORM validar_lote_pagamentos('00000000-0000-4000-8000-000000000a28',true,NULL); RAISE EXCEPTION 'STUDENT_APPROVAL_ALLOWED'; EXCEPTION WHEN OTHERS THEN IF SQLERRM NOT LIKE 'AUTH:%' THEN RAISE; END IF; END;
END $$;
RESET ROLE;
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000a99',false);
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM vw_recebimentos_manuais WHERE pagamento_id='00000000-0000-4000-8000-000000000a28') THEN RAISE EXCEPTION 'FINANCE_ROLE_MISSING'; END IF;
 PERFORM validar_lote_pagamentos('00000000-0000-4000-8000-000000000a28',false,'Comprovativo ilegível');
END $$;
RESET ROLE;
DO $$ BEGIN
 IF (SELECT status FROM pagamentos WHERE id='00000000-0000-4000-8000-000000000a28')<>'rejected' THEN RAISE EXCEPTION 'REJECTION_FAILED'; END IF;
 IF has_table_privilege('anon','public.vw_recebimentos_manuais','select') OR has_function_privilege('anon','public.validar_lote_pagamentos(uuid,boolean,text)','execute') THEN RAISE EXCEPTION 'ANON_ACCESS'; END IF;
 IF NOT ((SELECT reloptions FROM pg_class WHERE oid='public.vw_recebimentos_manuais'::regclass) @> ARRAY['security_invoker=true']) THEN RAISE EXCEPTION 'VIEW_NOT_INVOKER'; END IF;
END $$;
-- Both months of a single batch share a hash; a settled hash cannot be
-- reused by another batch in that student's account.
DO $$ BEGIN
 BEGIN
  UPDATE pagamentos SET evidence_url='duplicate',meta=jsonb_build_object('lote_id','other-batch','proof_sha256',repeat('a',64)) WHERE id='00000000-0000-4000-8000-000000000a37';
  RAISE EXCEPTION 'DUPLICATE_PROOF_ALLOWED';
 EXCEPTION WHEN OTHERS THEN IF SQLERRM NOT LIKE 'STATE:%já foi usado%' THEN RAISE; END IF; END;
END $$;
UPDATE pagamentos SET evidence_url='new-proof',meta=jsonb_build_object('lote_id','new-batch','proof_sha256',repeat('b',64)) WHERE id='00000000-0000-4000-8000-000000000a37';
DO $$ BEGIN
 BEGIN
  UPDATE pagamentos SET evidence_url='dup-pending',meta=jsonb_build_object('lote_id','other-batch','proof_sha256',repeat('b',64)) WHERE id='00000000-0000-4000-8000-000000000a38';
  RAISE EXCEPTION 'PENDING_DUPLICATE_ALLOWED';
 EXCEPTION WHEN OTHERS THEN IF SQLERRM NOT LIKE 'STATE:%já foi usado%' THEN RAISE; END IF; END;
END $$;
UPDATE pagamentos SET status='rejected' WHERE id='00000000-0000-4000-8000-000000000a37';
UPDATE pagamentos SET evidence_url='new-proof',meta=jsonb_build_object('lote_id','retry-batch','proof_sha256',repeat('b',64)) WHERE id='00000000-0000-4000-8000-000000000a38';
SELECT 'MANUAL_RECEIVING_INSTALLED_CONTRACT_PASS' AS result;
