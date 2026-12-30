DO $$
DECLARE
  m uuid:='00000000-0000-0000-0000-000000000006';
  p uuid:='00000000-0000-0000-0000-000000000021';
  school uuid:='00000000-0000-0000-0000-000000000001';
  student uuid:='00000000-0000-0000-0000-000000000002';
  first_result jsonb; second_result jsonb; old_doc uuid; new_doc uuid; batch_doc uuid; foreign_doc uuid; snapshot jsonb; public_key uuid; token text;
BEGIN
  -- No real bank transactions are used: simulate the canonical settled-to-voided
  -- transition while the actual trigger and actual monthly issuer run in PG17.
  first_result:=public._emitir_recibo_operacional_internal(m);
  old_doc:=(first_result->>'doc_id')::uuid;
  second_result:=public.emitir_recibo_system(m);
  IF old_doc IS NULL OR (second_result->>'doc_id')::uuid IS DISTINCT FROM old_doc THEN RAISE EXCEPTION 'manual / system identity mismatch: % / %',first_result,second_result; END IF;
  SELECT dados_snapshot,public_id,hash_validacao INTO STRICT snapshot,public_key,token FROM public.documentos_emitidos WHERE id=old_doc;
  IF (SELECT count(*) FROM public.public_get_documento_by_token(public_key,token))<>1 THEN RAISE EXCEPTION 'valid QR not accepted'; END IF;
  IF snapshot->>'escola_nome' IS DISTINCT FROM 'QA Alfa' THEN RAISE EXCEPTION 'school snapshot missing'; END IF;
  INSERT INTO public.documentos_emitidos(escola_id,aluno_id,tipo,dados_snapshot,hash_validacao)
    VALUES ('00000000-0000-0000-0000-000000000101',student,'recibo',jsonb_build_object('pagamento_id',p),'FOREIGN_TEST')
    RETURNING id INTO foreign_doc;
  UPDATE public.mensalidades SET status='pendente',valor_pago_total=0 WHERE id=m;
  UPDATE public.pagamentos SET status='voided',meta='{"reversao":{"motivo":"QA"}}' WHERE id=p;
  IF NOT EXISTS(SELECT 1 FROM public.documentos_emitidos WHERE id=old_doc AND revoked_at IS NOT NULL AND revoked_by=auth.uid()
    AND dados_snapshot=snapshot AND public_id=public_key) THEN RAISE EXCEPTION 'receipt not revoked or evidence rewritten'; END IF;
  IF EXISTS(SELECT 1 FROM public.public_get_documento_by_token(public_key,token)) THEN RAISE EXCEPTION 'revoked QR still accepted'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.documentos_emitidos WHERE id=foreign_doc AND revoked_at IS NULL) THEN RAISE EXCEPTION 'cross-school revocation'; END IF;
  IF public.emitir_recibo_system(m)->>'ok'<>'false' THEN RAISE EXCEPTION 'unpaid document must not be emitted'; END IF;
  UPDATE public.pagamentos SET status='voided' WHERE id=p;
  IF (SELECT count(*) FROM public.audit_logs WHERE entity_id=old_doc::text AND action='RECIBO_OPERACIONAL_REVOGADO')<>1 THEN RAISE EXCEPTION 'revocation audit repeated'; END IF;
  INSERT INTO public.pagamentos(id,escola_id,aluno_id,mensalidade_id,status,valor_pago,meta)
    VALUES ('00000000-0000-0000-0000-000000000022',school,student,m,'settled',3000,'{}');
  UPDATE public.mensalidades SET status='pago',valor_pago_total=3000 WHERE id=m;
  new_doc:=(public.emitir_recibo_system(m)->>'doc_id')::uuid;
  IF new_doc IS NULL OR new_doc=old_doc OR (public._emitir_recibo_operacional_internal(m)->>'doc_id')::uuid IS DISTINCT FROM new_doc
    OR (SELECT count(*) FROM public.documentos_emitidos WHERE mensalidade_id=m AND revoked_at IS NULL)<>1
    OR (SELECT count(*) FROM public.documentos_emitidos WHERE mensalidade_id=m)<>2 THEN RAISE EXCEPTION 'fresh receipt after repayment not issued once'; END IF;
  batch_doc:=(internal.issue_operational_batch_receipt('00000000-0000-0000-0000-000000000014',auth.uid())->>'doc_id')::uuid;
  UPDATE public.pagamentos SET status='voided',meta=meta||'{"reversao":{"motivo":"QA batch"}}'
    WHERE id='00000000-0000-0000-0000-000000000011';
  IF NOT EXISTS(SELECT 1 FROM public.documentos_emitidos WHERE id=batch_doc AND revoked_at IS NOT NULL) THEN RAISE EXCEPTION 'nonterminal batch reversal did not revoke issuer receipt'; END IF;
  IF has_function_privilege('authenticated','internal.revoke_operational_receipts_on_reversal()','EXECUTE') THEN RAISE EXCEPTION 'trigger exposed'; END IF;
END
$$;
