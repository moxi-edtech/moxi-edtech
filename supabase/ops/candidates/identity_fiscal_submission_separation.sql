-- CANDIDATE ONLY: independent authorization to submit, NOT transmission.
-- Fiscal numbers, signatures, XML, series, accounting and AGT adapters untouched.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $$
DECLARE definition text;
BEGIN
 SELECT pg_get_constraintdef(oid) INTO definition FROM pg_constraint
 WHERE conrelid='public.fiscal_documentos_eventos'::regclass
   AND conname='fiscal_documentos_eventos_tipo_evento_check' AND contype='c';
 IF definition IS DISTINCT FROM
   'CHECK ((tipo_evento = ANY (ARRAY[''EMITIDO''::text, ''RECTIFICADO''::text, ''ANULADO''::text, ''PDF_GERADO''::text, ''REIMPRESSO''::text, ''SAFT_EXPORTADO''::text, ''SUBMETIDO''::text, ''CHAVE_ACTIVADA''::text, ''AGT_VALIDADO''::text, ''AGT_REJEITADO''::text])))'
 OR to_regprocedure('public.klasse_auth_session_live()') IS NULL
 OR to_regprocedure('public.user_has_role_in_empresa(uuid,text[])') IS NULL
 OR to_regclass('public.fiscal_agt_submissions') IS NULL
 OR to_regclass('public.fiscal_agt_submission_documentos') IS NULL
 OR (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('public.fiscal_agt_record_document_result(uuid,text,text,jsonb,text)')) IS DISTINCT FROM '41779d071d9f5a02e60d3616936a6857'
 THEN RAISE EXCEPTION 'SOD_FISCAL_BASELINE_DRIFT'; END IF;
END $$;
ALTER TABLE public.fiscal_documentos ADD COLUMN approval_issuer_id uuid;
ALTER TABLE public.fiscal_documentos_eventos ADD COLUMN submission_checker_id uuid;
COMMENT ON COLUMN public.fiscal_documentos.approval_issuer_id IS 'Verified authenticated issuer captured by the database; NULL = unknown or machine origin';
COMMENT ON COLUMN public.fiscal_documentos_eventos.submission_checker_id IS 'Independent authorization actor, never proof of transmission';
ALTER TABLE public.fiscal_documentos_eventos
 DROP CONSTRAINT fiscal_documentos_eventos_tipo_evento_check,
 ADD CONSTRAINT fiscal_documentos_eventos_tipo_evento_check CHECK(tipo_evento IN
 ('EMITIDO','RECTIFICADO','ANULADO','PDF_GERADO','REIMPRESSO','SAFT_EXPORTADO','SUBMETIDO','CHAVE_ACTIVADA','AGT_VALIDADO','AGT_REJEITADO','SUBMISSAO_AUTORIZADA'));
-- Unique index on the existing fiscal events table is created CONCURRENTLY by
-- identity_fiscal_submission_indexes.sql (outside this transaction).
-- Only the existing emission writer and other trusted platform writers may
-- insert documents. No new privilege, public writer or fiscal number generator.
REVOKE INSERT,DELETE ON public.fiscal_documentos FROM PUBLIC,anon,authenticated;
REVOKE INSERT,UPDATE,DELETE ON public.fiscal_documentos_eventos FROM PUBLIC,anon,authenticated;
DO $$ BEGIN
 IF has_any_column_privilege('authenticated','public.fiscal_documentos','INSERT')
 OR has_table_privilege('authenticated','public.fiscal_documentos','DELETE')
 OR has_any_column_privilege('anon','public.fiscal_documentos','INSERT')
 OR has_table_privilege('anon','public.fiscal_documentos','DELETE')
 OR has_any_column_privilege('authenticated','public.fiscal_documentos_eventos','INSERT')
 OR has_any_column_privilege('authenticated','public.fiscal_documentos_eventos','UPDATE')
 OR has_table_privilege('authenticated','public.fiscal_documentos_eventos','DELETE')
 OR has_any_column_privilege('anon','public.fiscal_documentos_eventos','INSERT')
 THEN RAISE EXCEPTION 'SOD_FISCAL_DIRECT_WRITE_GRANT_REMAINS'; END IF;
END $$;
CREATE FUNCTION internal.guard_fiscal_issuer() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE actor uuid:=auth.uid();
BEGIN
 IF TG_OP='INSERT' THEN
   IF NEW.approval_issuer_id IS NOT NULL THEN
     RAISE EXCEPTION 'AUTH: SOD_FISCAL_ISSUER_IMMUTABLE' USING ERRCODE='42501';
   END IF;
   IF actor IS NOT NULL AND public.klasse_auth_session_live() IS TRUE THEN
     IF NEW.created_by IS DISTINCT FROM actor THEN
       RAISE EXCEPTION 'AUTH: SOD_FISCAL_ISSUER_MISMATCH' USING ERRCODE='42501';
     END IF;
     IF NEW.status='emitido' THEN NEW.approval_issuer_id:=actor; END IF;
   END IF;
   RETURN NEW;
 END IF;
 IF TG_OP='DELETE' THEN
   RAISE EXCEPTION 'STATE: SOD_FISCAL_DOCUMENT_DELETE_DENIED' USING ERRCODE='23514';
 END IF;
 IF NEW.approval_issuer_id IS DISTINCT FROM OLD.approval_issuer_id OR
    NEW.created_by IS DISTINCT FROM OLD.created_by OR NEW.id IS DISTINCT FROM OLD.id OR
    NEW.empresa_id IS DISTINCT FROM OLD.empresa_id THEN
   RAISE EXCEPTION 'AUTH: SOD_FISCAL_ISSUER_IMMUTABLE' USING ERRCODE='42501';
 END IF;
 IF NEW.status IS DISTINCT FROM OLD.status THEN
   PERFORM pg_advisory_xact_lock(hashtextextended('klasse:fiscal-submission:'||OLD.id::text,0));
   IF NEW.status='emitido' AND OLD.approval_issuer_id IS NULL AND actor IS NOT NULL AND public.klasse_auth_session_live() IS TRUE THEN
     NEW.approval_issuer_id:=actor;
   END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE FUNCTION internal.guard_fiscal_submission() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE actor uuid:=auth.uid(); issuer uuid; creator uuid; doc_status text; motive text; queue_id uuid;
 protected constant text[]:=ARRAY['SUBMISSAO_AUTORIZADA','SUBMETIDO','AGT_VALIDADO','AGT_REJEITADO'];
BEGIN
 IF TG_OP='DELETE' THEN
   IF OLD.tipo_evento=ANY(protected) THEN
     RAISE EXCEPTION 'AUTH: SOD_FISCAL_EVENT_IMMUTABLE' USING ERRCODE='42501';
   END IF;
   RETURN OLD;
 END IF;
 IF TG_OP='UPDATE' THEN
   IF OLD.tipo_evento=ANY(protected) OR NEW.tipo_evento=ANY(protected)
      OR NEW.submission_checker_id IS DISTINCT FROM OLD.submission_checker_id THEN
     RAISE EXCEPTION 'AUTH: SOD_FISCAL_EVENT_IMMUTABLE' USING ERRCODE='42501';
   END IF;
   RETURN NEW;
 END IF;
 IF NEW.submission_checker_id IS NOT NULL THEN
   RAISE EXCEPTION 'AUTH: SOD_FISCAL_EVENT_IMMUTABLE' USING ERRCODE='42501';
 END IF;
 -- The installed AGT backend is service-only. Its result events are
 -- accepted only when linked to the persisted validation decision, not to
 -- client claims. Preserve autonomous transmission/response handling.
 IF NEW.tipo_evento IN ('AGT_VALIDADO','AGT_REJEITADO') THEN
   IF actor IS NOT NULL OR NEW.created_by IS NOT NULL OR current_user IS DISTINCT FROM
     (SELECT pg_get_userbyid(proowner) FROM pg_proc WHERE oid='public.fiscal_agt_record_document_result(uuid,text,text,jsonb,text)'::regprocedure)
     OR NOT EXISTS(SELECT 1 FROM public.fiscal_agt_submission_documentos l
       WHERE l.documento_id=NEW.documento_id AND l.empresa_id=NEW.empresa_id
       AND l.submission_id::text=NEW.payload->>'submission_id'
       AND l.document_no=NEW.payload->>'document_no' AND l.validated_at IS NOT NULL
       AND l.validation_status=CASE WHEN NEW.tipo_evento='AGT_VALIDADO' THEN 'valid' ELSE 'invalid' END
       AND l.validation_status=NEW.payload->>'validation_status')
   THEN RAISE EXCEPTION 'STATE: SOD_AGT_TRANSPORT_NOT_VERIFIED' USING ERRCODE='23514'; END IF;
   RETURN NEW;
 END IF;
 -- No installed writer of SUBMETIDO was identified. The actual transport
 -- remains represented by the existing submission queue and result RPC.
 IF NEW.tipo_evento='SUBMETIDO' THEN
   RAISE EXCEPTION 'STATE: SOD_AGT_TRANSPORT_NOT_VERIFIED' USING ERRCODE='23514';
 END IF;
 IF NEW.tipo_evento<>'SUBMISSAO_AUTORIZADA' THEN RETURN NEW; END IF;
 IF actor IS NULL OR public.klasse_auth_session_live() IS DISTINCT FROM true
 OR NOT EXISTS(SELECT 1 FROM public.fiscal_empresa_users u WHERE u.empresa_id=NEW.empresa_id AND u.user_id=actor AND u.role IN ('owner','admin','operator'))
 OR (public.current_tenant_escola_id() IS NOT NULL AND NOT EXISTS(
   SELECT 1 FROM public.fiscal_escola_bindings b WHERE b.escola_id=public.current_tenant_escola_id()
   AND b.empresa_id=NEW.empresa_id AND b.effective_to IS NULL AND b.effective_from<=CURRENT_DATE AND b.fiscal_enabled IS TRUE))
 THEN RAISE EXCEPTION 'AUTH: SOD_FISCAL_SUBMISSION_DENIED' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('klasse:fiscal-submission:'||NEW.documento_id::text,0));
 SELECT d.approval_issuer_id,d.created_by,d.status INTO issuer,creator,doc_status
 FROM public.fiscal_documentos d WHERE d.id=NEW.documento_id AND d.empresa_id=NEW.empresa_id;
 IF NOT FOUND OR issuer IS NULL THEN RAISE EXCEPTION 'AUTH: SOD_FISCAL_ISSUER_UNVERIFIED' USING ERRCODE='42501'; END IF;
 IF actor=issuer OR actor=creator THEN RAISE EXCEPTION 'AUTH: SOD_FISCAL_SELF_SUBMISSION' USING ERRCODE='42501'; END IF;
 IF doc_status IS DISTINCT FROM 'emitido' THEN RAISE EXCEPTION 'STATE: SOD_FISCAL_DOCUMENT_NOT_EMITTED' USING ERRCODE='23514'; END IF;
 IF EXISTS(SELECT 1 FROM public.fiscal_documentos_eventos e
  WHERE e.documento_id=NEW.documento_id AND e.empresa_id=NEW.empresa_id AND e.tipo_evento=ANY(protected))
 THEN RAISE EXCEPTION 'STATE: SOD_FISCAL_SUBMISSION_ALREADY_RECORDED' USING ERRCODE='23505'; END IF;
 -- The existing queue is the transport SSOT. Authorize only an existing
 -- prepared, not yet attempted document. Do not create a second queue.
 SELECT q.id INTO queue_id FROM public.fiscal_agt_submissions q
 JOIN public.fiscal_agt_submission_documentos l ON l.submission_id=q.id AND l.empresa_id=q.empresa_id
 WHERE l.documento_id=NEW.documento_id AND q.empresa_id=NEW.empresa_id
   AND q.status='prepared' AND q.request_id IS NULL AND q.submitted_at IS NULL
   AND q.attempt_count=0 AND l.validation_status='pending'
 FOR UPDATE OF q;
 IF NOT FOUND THEN RAISE EXCEPTION 'STATE: SOD_FISCAL_QUEUE_NOT_PREPARED' USING ERRCODE='23514'; END IF;
 motive:=nullif(btrim(NEW.payload->>'motivo'),'');
 IF motive IS NULL OR length(motive) NOT BETWEEN 3 AND 500 THEN
   RAISE EXCEPTION 'STATE: SOD_FISCAL_REASON_REQUIRED' USING ERRCODE='23514';
 END IF;
 NEW.created_by:=actor;
 NEW.submission_checker_id:=actor;
 NEW.payload:=jsonb_build_object('motivo',motive,'status_documento',doc_status,'transmission_status','not_confirmed','submission_id',queue_id);
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION internal.guard_fiscal_issuer(),internal.guard_fiscal_submission() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER zz_identity_fiscal_issuer BEFORE INSERT OR UPDATE OR DELETE ON public.fiscal_documentos
 FOR EACH ROW EXECUTE FUNCTION internal.guard_fiscal_issuer();
CREATE TRIGGER zz_identity_fiscal_submission BEFORE INSERT OR UPDATE OR DELETE ON public.fiscal_documentos_eventos
 FOR EACH ROW EXECUTE FUNCTION internal.guard_fiscal_submission();
-- Preserve existing revoked table privileges. This is the single narrow
-- human decision writer; the trigger independently validates identity,
-- company, school binding and locked queue. No service_role grant.
CREATE FUNCTION public.fiscal_autorizar_submissao_sod(p_documento_id uuid,p_empresa_id uuid,p_motivo text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE e public.fiscal_documentos_eventos%ROWTYPE;
BEGIN
 IF auth.uid() IS NULL OR public.klasse_auth_session_live() IS DISTINCT FROM true
 OR p_documento_id IS NULL OR p_empresa_id IS NULL THEN
   RAISE EXCEPTION 'AUTH: SOD_FISCAL_SUBMISSION_DENIED' USING ERRCODE='42501';
 END IF;
 INSERT INTO public.fiscal_documentos_eventos(empresa_id,documento_id,tipo_evento,payload,created_by)
 VALUES(p_empresa_id,p_documento_id,'SUBMISSAO_AUTORIZADA',jsonb_build_object('motivo',p_motivo),auth.uid())
 RETURNING * INTO e;
 RETURN jsonb_build_object('id',e.id,'documento_id',e.documento_id,'tipo_evento',e.tipo_evento,'transmission_status','not_confirmed');
END $$;
REVOKE ALL ON FUNCTION public.fiscal_autorizar_submissao_sod(uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.fiscal_autorizar_submissao_sod(uuid,uuid,text) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
