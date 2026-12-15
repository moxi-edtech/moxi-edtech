-- Candidate only. Requires finance_writer_convergence.sql and the
-- checkout capability fence. No transition row is created or activated.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
DO $patch$
DECLARE r record; d text; anchor text; inject text; n integer;
BEGIN
 IF to_regprocedure('klasse_identity.checkout_capability_allowed(uuid,text)') IS NULL THEN
   RAISE EXCEPTION 'IDENTITY_CHECKOUT_GATE_MISSING';
 END IF;
 FOR r IN SELECT * FROM (VALUES
 ('public.financeiro_registrar_pagamento_secretaria(uuid,uuid,uuid,numeric,public.pagamento_metodo,text,text,text,jsonb)','3ff266da67bec433fc2bcef3a8e67dda','  IF p_aluno_id IS NULL OR NOT EXISTS (','p_escola_id','payments.receive'),
 ('public.financeiro_registrar_pagamentos_secretaria_batch(uuid,uuid,jsonb,public.pagamento_metodo,text,text,text,text,jsonb)','1b306282db4b83ac92a5d09c015d14f2','  IF COALESCE(btrim(p_idempotency_key), '''') = '''' THEN','p_escola_id','payments.receive'),
 ('klasse_private.financeiro_settle_pagamento_core(uuid,uuid,jsonb,uuid)','bf2ef121201bcf8ec0fa296230fa5599','  IF NOT coalesce(klasse_private.finance_radar_view_allowed(p_escola_id),false) THEN','p_escola_id','payments.validate'),
 ('public.validar_pagamento(uuid,boolean,text)','42c4fe637df9acd56737e139eef6ed2d','  IF p_aprovado IS NULL THEN','v_escola_id','payments.validate'),
 ('public.validar_lote_pagamentos(uuid,boolean,text)','279125be6e11adb9a80002cc1148b7b9','  SELECT aluno_id,NULLIF(meta->>''lote_id'',''''),evidence_url,','v_school','payments.validate'),
 ('public.reverter_pagamento_realizado(uuid,text,text)','fac8c27976741713112adecf11f0a2db','  IF NOT coalesce(klasse_private.finance_radar_view_allowed(v_escola_id),false) THEN','v_escola_id','payments.validate'),
 ('public.confirmar_conciliacao_transacao(uuid,uuid,uuid,uuid,uuid)','d7184402b9761fc23ac3275955f3b4fb','  SELECT * INTO v_tx FROM public.financeiro_transacoes_importadas','p_escola_id','payments.validate')
 ) AS t(signature,fingerprint,anchor,school_arg,capability)
 LOOP
  d:=pg_get_functiondef(to_regprocedure(r.signature));
  IF md5(d) IS DISTINCT FROM r.fingerprint THEN RAISE EXCEPTION 'IDENTITY_CHECKOUT_WRITER_DRIFT: %',r.signature; END IF;
  n:=(length(d)-length(replace(d,r.anchor,'')))/length(r.anchor);
  IF n<>1 THEN RAISE EXCEPTION 'IDENTITY_CHECKOUT_ANCHOR_DRIFT: %',r.signature; END IF;
  inject:=format(E'  IF NOT klasse_identity.checkout_capability_allowed(%s,%L) THEN\n    RAISE EXCEPTION ''IDENTITY_CHECKOUT_CAPABILITY_REQUIRED'' USING ERRCODE=''42501'';\n  END IF;\n',r.school_arg,r.capability);
  -- The service-only, provider-verified machine branch is outside the
  -- human gate. The settlement anchor lies inside its NOT v_machine block.
  EXECUTE replace(d,r.anchor,inject||r.anchor);
 END LOOP;
 -- Obsolete writer never has a reference/evidence or idempotency argument.
 -- Do not let it directly settle non-cash or enter a pilot checkout.
 d:=pg_get_functiondef('public.registrar_pagamento(uuid,text,text,numeric,date)'::regprocedure);
 IF md5(d) IS DISTINCT FROM 'a7b89cb0ce93dca8e232c1159dfe399e'
 THEN RAISE EXCEPTION 'IDENTITY_CHECKOUT_LEGACY_DRIFT'; END IF;
 anchor:='  IF v_metodo IS NULL THEN';
 IF (length(d)-length(replace(d,anchor,'')))/length(anchor)<>1 THEN RAISE EXCEPTION 'IDENTITY_CHECKOUT_LEGACY_ANCHOR'; END IF;
 d:=replace(d,anchor,'  IF v_metodo IS DISTINCT FROM ''cash'' THEN');
 anchor:='  v_outstanding := GREATEST(';
 IF (length(d)-length(replace(d,anchor,'')))/length(anchor)<>1 THEN RAISE EXCEPTION 'IDENTITY_CHECKOUT_LEGACY_ANCHOR'; END IF;
 EXECUTE replace(d,anchor,E'  IF klasse_identity.checkout_enforced(v_m.escola_id) THEN\n    RAISE EXCEPTION ''IDENTITY_CHECKOUT_CANONICAL_REQUIRED'' USING ERRCODE=''42501'';\n  END IF;\n'||anchor);
END $patch$;
COMMIT;
