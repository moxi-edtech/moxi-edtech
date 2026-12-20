BEGIN;
REVOKE EXECUTE ON FUNCTION public.increment_documento_print(uuid, uuid, text) FROM PUBLIC, anon, authenticated, service_role;
CREATE TABLE public.receipt_print_attempts (
  doc_id uuid NOT NULL REFERENCES public.documentos_emitidos(id) ON DELETE CASCADE,
  actor_id uuid NOT NULL,
  attempt_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  PRIMARY KEY (doc_id, actor_id, attempt_id)
);
ALTER TABLE public.receipt_print_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.receipt_print_attempts FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.receipt_print_attempts TO service_role;

CREATE FUNCTION public.record_receipt_print_attempt_v1(
  p_doc_id uuid, p_escola_id uuid, p_actor_id uuid, p_attempt_id uuid
) RETURNS TABLE(print_count integer)
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $function$
DECLARE
  v_count integer;
BEGIN
  IF p_actor_id IS NULL OR p_attempt_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_PRINT_ATTEMPT' USING ERRCODE = '22023';
  END IF;
  SELECT d.print_count INTO v_count FROM public.documentos_emitidos d
    WHERE d.id = p_doc_id AND d.escola_id = p_escola_id
      AND d.tipo::text = 'recibo' AND d.revoked_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'DOCUMENTO_NOT_FOUND'; END IF;
  INSERT INTO public.receipt_print_attempts(doc_id, actor_id, attempt_id)
    VALUES(p_doc_id, p_actor_id, p_attempt_id) ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN
    RETURN QUERY SELECT v_count;
    RETURN;
  END IF;
  UPDATE public.documentos_emitidos d
    SET print_count = COALESCE(d.print_count, 0) + 1, last_printed_at = pg_catalog.now()
    WHERE d.id = p_doc_id RETURNING d.print_count INTO v_count;
  INSERT INTO public.audit_logs(escola_id,user_id,portal,acao,tabela,entity,entity_id,details)
  VALUES(p_escola_id,p_actor_id,'secretaria','documento_recibo_reprint','documentos_emitidos',
    'documentos_emitidos',p_doc_id::text,pg_catalog.jsonb_build_object(
      'doc_id',p_doc_id,'attempt_id',p_attempt_id,'print_count',v_count,'via',v_count,
      'timestamp',pg_catalog.now(),'kind','print_requested'));
  RETURN QUERY SELECT v_count;
END;
$function$;
REVOKE ALL ON FUNCTION public.record_receipt_print_attempt_v1(uuid,uuid,uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_receipt_print_attempt_v1(uuid,uuid,uuid,uuid) TO service_role;
COMMIT;
