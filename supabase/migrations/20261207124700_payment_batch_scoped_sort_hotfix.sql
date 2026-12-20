DO $hotfix$
DECLARE v_def text; v_new text;
  v_old constant text := 'AND m.id = (x.value->>''id'')::uuid';
  v_scope constant text := E'AND m.id = (x.value->>''id'')::uuid\n     AND m.escola_id = p_escola_id\n     AND m.aluno_id = p_aluno_id';
BEGIN
  v_def := pg_get_functiondef('public.financeiro_registrar_pagamentos_secretaria_batch(uuid,uuid,jsonb,public.pagamento_metodo,text,text,text,text,jsonb)'::regprocedure);
  IF position(v_scope in v_def)>0 THEN RETURN; END IF;
  IF encode(sha256(convert_to(v_def,'UTF8')),'hex') <> '6b5e4e0adf7a2b6c6b679099e5403b81dc83d49ea0e70402bb78ca8b4a9dd042' THEN RAISE EXCEPTION 'UNEXPECTED_PAYMENT_BATCH_DEFINITION'; END IF;
  IF (length(v_def)-length(replace(v_def,v_old,'')))/length(v_old) <> 1 THEN RAISE EXCEPTION 'PAYMENT_BATCH_JOIN_NOT_UNIQUE'; END IF;
  v_new := replace(v_def,v_old,v_scope);
  EXECUTE v_new;
END $hotfix$;
