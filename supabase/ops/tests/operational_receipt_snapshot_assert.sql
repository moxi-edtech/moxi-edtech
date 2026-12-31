-- Run against isolated synthetic fixture after the incremental candidate.
DO $$
DECLARE school uuid:='00000000-0000-0000-0000-000000000001';
 student uuid:='00000000-0000-0000-0000-000000000002';
 month_id uuid:='00000000-0000-0000-0000-000000000031';
 old_month uuid:='00000000-0000-0000-0000-000000000032';
 p1 uuid:='00000000-0000-0000-0000-000000000033';
 p2 uuid:='00000000-0000-0000-0000-000000000034';
 p3 uuid:='00000000-0000-0000-0000-000000000035';
 p4 uuid:='00000000-0000-0000-0000-000000000036';
 svc uuid:='00000000-0000-0000-0000-000000000037';
 stale uuid; doc uuid; fresh uuid; service_doc uuid; rr jsonb; snap jsonb; stale_snapshot jsonb;
BEGIN
 IF has_function_privilege('anon','public.emitir_recibo(uuid)','EXECUTE')
 OR has_function_privilege('authenticated','internal.operational_month_receipt_evidence_v1(uuid,uuid,uuid)','EXECUTE')
 OR has_function_privilege('authenticated','public._emitir_recibo_operacional_internal(uuid)','EXECUTE')
 OR NOT has_function_privilege('authenticated','public.emitir_recibo(uuid)','EXECUTE') THEN RAISE EXCEPTION 'ACL changed'; END IF;
 IF internal.operational_receipt_items_complete_v1('{"itens_pagamento":[{"descricao":"x","valor":10}],"valor_pago":11}')
 OR internal.operational_receipt_items_complete_v1('{"itens_pagamento":[{"descricao":"x","valor":"bad"}],"valor_pago":10}')
 OR internal.operational_receipt_items_complete_v1('{"valor_pago":10}')
 OR NOT internal.operational_receipt_items_complete_v1('{"itens_pagamento":[{"descricao":"x","valor":10}],"valor_pago":10}')
 THEN RAISE EXCEPTION 'snapshot validator'; END IF;

 INSERT INTO public.mensalidades(id,escola_id,aluno_id,status,valor_pago_total,ano_letivo,ano_referencia,mes_referencia)
 VALUES(month_id,school,student,'pago',3000,2026,2026,11),(old_month,school,student,'pago',3000,2026,2026,10);
 INSERT INTO public.pagamentos(id,escola_id,aluno_id,mensalidade_id,status,valor_pago,meta)
 VALUES(p1,school,student,month_id,'settled',1000,'{}'),(p2,school,student,month_id,'settled',2000,'{}'),
 (p3,school,student,old_month,'settled',3000,'{}'),(svc,school,student,NULL,'settled',500,'{}');
 -- Explicit allocations trump the direct monthly FK, even when both exist.
 INSERT INTO public.financeiro_pagamento_alocacoes(escola_id,pagamento_id,mensalidade_id,natureza,valor_bruto_aoa)
 VALUES(school,p2,month_id,'aplicacao',2000);
 rr:=public.emitir_recibo(month_id);
 IF rr->'snapshot_complete' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'monthly receipt failed %',rr; END IF;
 doc:=(rr->>'doc_id')::uuid;
 SELECT dados_snapshot INTO STRICT snap FROM public.documentos_emitidos WHERE id=doc;
 IF snap->'pagamentos_ids' IS DISTINCT FROM jsonb_build_array(p1,p2)
 OR (snap->'itens_pagamento'->0->>'valor')::numeric<>3000
 OR NOT EXISTS(SELECT 1 FROM public.documentos_emitidos WHERE id=doc AND numero_sequencial IS NOT NULL AND numero_sequencial=(snap->>'numero_sequencial')::integer)
 OR public.emitir_recibo(month_id)->>'doc_id' IS DISTINCT FROM doc::text
 OR public.emitir_recibo_system(month_id)->>'doc_id' IS DISTINCT FROM doc::text THEN RAISE EXCEPTION 'identity/items/link failure'; END IF;
 -- An unrelated authenticated user and an anonymous invocation cannot emit.
 PERFORM set_config('qa.receipt.actor','00000000-0000-0000-0000-000000000198',true);
 IF public.emitir_recibo(month_id)->>'erro'<>'FORBIDDEN' OR public.emitir_recibo_servicos(svc)->>'erro'<>'FORBIDDEN' THEN RAISE EXCEPTION 'cross-role access'; END IF;
 PERFORM set_config('qa.receipt.actor','none',true);
 IF public.emitir_recibo(month_id)->>'erro'<>'UNAUTHENTICATED' THEN RAISE EXCEPTION 'anonymous access'; END IF;
 PERFORM set_config('qa.receipt.actor','00000000-0000-0000-0000-000000000099',true);

 -- Reversing either contributing payment invalidates the receipt and leaves
 -- its original financial evidence and QR identity immutable.
 UPDATE public.pagamentos SET status='voided',meta='{"reversao":{"motivo":"fixture"}}' WHERE id=p1;
 UPDATE public.mensalidades SET status='pendente',valor_pago_total=2000 WHERE id=month_id;
 IF NOT EXISTS(SELECT 1 FROM public.documentos_emitidos WHERE id=doc AND revoked_at IS NOT NULL AND dados_snapshot=snap)
 OR public.emitir_recibo(month_id)->>'ok'<>'false' THEN RAISE EXCEPTION 'reversal failed'; END IF;
 INSERT INTO public.pagamentos(id,escola_id,aluno_id,mensalidade_id,status,valor_pago,meta)
 VALUES(p4,school,student,month_id,'settled',1000,'{}');
 UPDATE public.mensalidades SET status='pago',valor_pago_total=3000 WHERE id=month_id;
 rr:=public.emitir_recibo(month_id);fresh:=(rr->>'doc_id')::uuid;
 IF fresh IS NULL OR fresh=doc OR rr->'snapshot_complete' IS DISTINCT FROM 'true'::jsonb
 OR (SELECT count(*) FROM public.documentos_emitidos WHERE mensalidade_id=month_id AND revoked_at IS NULL)<>1 THEN RAISE EXCEPTION 'repayment identity'; END IF;

 -- Old receipt predates the current payment; do not rewrite, certify, or revoke it.
 INSERT INTO public.documentos_emitidos(escola_id,aluno_id,mensalidade_id,tipo,dados_snapshot,hash_validacao,created_at)
 VALUES(school,student,old_month,'recibo','{"valor_pago":3000}','historic-fixture',now()-interval '10 days') RETURNING id,dados_snapshot INTO stale,stale_snapshot;
 IF public.emitir_recibo(old_month)->>'erro'<>'RECIBO_HISTORICO_REQUER_REVISAO' THEN RAISE EXCEPTION 'historical receipt incorrectly accepted'; END IF;
 UPDATE public.pagamentos SET status='voided' WHERE id=p3;
 IF NOT EXISTS(SELECT 1 FROM public.documentos_emitidos WHERE id=stale AND dados_snapshot=stale_snapshot AND revoked_at IS NULL) THEN RAISE EXCEPTION 'historical snapshot touched'; END IF;

 rr:=public.emitir_recibo_servicos(svc);service_doc:=(rr->>'doc_id')::uuid;
 IF rr->'snapshot_complete' IS DISTINCT FROM 'true'::jsonb OR service_doc IS NULL
 OR public.emitir_recibo_servicos(svc)->>'doc_id' IS DISTINCT FROM service_doc::text THEN RAISE EXCEPTION 'service receipt'; END IF;
 UPDATE public.pagamentos SET status='voided' WHERE id=svc;
 IF NOT EXISTS(SELECT 1 FROM public.documentos_emitidos WHERE id=service_doc AND revoked_at IS NOT NULL) THEN RAISE EXCEPTION 'service reversal'; END IF;
 -- Existing batch proof remains valid without modifying its historical document.
 rr:=public.emitir_recibo_servicos('00000000-0000-0000-0000-000000000014');
 IF rr->'snapshot_complete' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'batch receipt: %',rr; END IF;
END
$$;
