\set ON_ERROR_STOP on
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000a14',false);
SELECT set_config('request.jwt.claims','{"escola_id":"00000000-0000-4000-8000-000000000a11"}',false);
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM vw_recebimentos_manuais_historico WHERE quantidade_itens=2 AND valor_declarado=300 AND estado='approved' AND enviado_em='2026-12-03T22:51:00Z'::timestamptz AND decidido_em IS NOT NULL) THEN RAISE EXCEPTION 'HISTORY_BATCH_OR_DATE'; END IF;
 IF EXISTS(SELECT 1 FROM vw_recebimentos_manuais_historico WHERE escola_id<>'00000000-0000-4000-8000-000000000a11') THEN RAISE EXCEPTION 'HISTORY_TENANT_LEAK'; END IF;
 IF (SELECT count(*) FROM storage.objects)<>3 THEN RAISE EXCEPTION 'STAFF_STORAGE_REGRESSION'; END IF;
 IF (SELECT count(*) FROM vw_recebimentos_manuais_datas)<>(SELECT count(*) FROM vw_recebimentos_manuais) THEN RAISE EXCEPTION 'QUEUE_DUPLICATION'; END IF;
END $$;
SELECT set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000a13',false);
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM vw_recebimentos_manuais_historico) OR EXISTS(SELECT 1 FROM vw_recebimentos_manuais_datas) THEN RAISE EXCEPTION 'STUDENT_STAFF_VIEW_LEAK'; END IF;
 IF (SELECT count(*) FROM storage.objects)<>1 OR NOT EXISTS(SELECT 1 FROM storage.objects WHERE name LIKE '%/own.pdf') THEN RAISE EXCEPTION 'STUDENT_PROOF_SCOPE'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pagamentos WHERE id='00000000-0000-4000-8000-000000000a18') THEN RAISE EXCEPTION 'OWN_PAYMENT_DENIED'; END IF;
END $$;
SELECT set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000a78',false);
DO $$ BEGIN
 IF (SELECT count(*) FROM storage.objects)<>1 OR NOT EXISTS(SELECT 1 FROM storage.objects WHERE name LIKE '%/other.pdf') THEN RAISE EXCEPTION 'SAME_SCHOOL_STORAGE_LEAK'; END IF;
 IF EXISTS(SELECT 1 FROM pagamentos WHERE evidence_url IS NOT NULL) OR EXISTS(SELECT 1 FROM pagamento_intents WHERE evidence_url IS NOT NULL) THEN RAISE EXCEPTION 'SAME_SCHOOL_EVIDENCE_LEAK'; END IF;
END $$;
SELECT set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000a79',false);
SELECT set_config('request.jwt.claims','{"escola_id":"00000000-0000-4000-8000-000000000a11","email":"guardian@fixture.invalid"}',false);
DO $$ BEGIN
 IF (SELECT count(*) FROM storage.objects)<>1 OR NOT EXISTS(SELECT 1 FROM storage.objects WHERE name LIKE '%/own.pdf') THEN RAISE EXCEPTION 'GUARDIAN_SCOPE'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pagamentos WHERE id='00000000-0000-4000-8000-000000000a18') THEN RAISE EXCEPTION 'GUARDIAN_PAYMENT_DENIED'; END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF has_table_privilege('anon','public.vw_recebimentos_manuais_historico','SELECT') OR has_table_privilege('anon','public.vw_recebimentos_manuais_datas','SELECT') THEN RAISE EXCEPTION 'ANON_ACCESS'; END IF;
END $$;
SELECT 'MANUAL_RECEIVING_HISTORY_RLS_PASS' AS result;
