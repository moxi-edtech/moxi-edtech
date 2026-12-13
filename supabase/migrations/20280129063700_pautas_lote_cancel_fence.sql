-- PR #637: academic batch cancellation and item fence; no data migration.
BEGIN;
ALTER TABLE public.pautas_lote_itens ADD COLUMN worker_claim_id text;

-- Existing human routes still insert/requeue items. Protect the new worker
-- ownership column and running claims from direct authenticated REST updates.
CREATE FUNCTION public.pautas_lote_item_claim_guard_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
 IF current_user IN ('authenticated','anon') THEN
   IF TG_OP='INSERT' THEN
     IF NEW.worker_claim_id IS NOT NULL OR NEW.status='PROCESSING' THEN
       RAISE EXCEPTION 'DOCUMENT_BATCH_CLAIM_AUTHORITY' USING ERRCODE='42501';
     END IF;
   ELSE
     IF NEW.worker_claim_id IS DISTINCT FROM OLD.worker_claim_id
       OR (OLD.status='PROCESSING' AND NEW IS DISTINCT FROM OLD)
       OR (OLD.status<>'PROCESSING' AND NEW.status='PROCESSING') THEN
       RAISE EXCEPTION 'DOCUMENT_BATCH_CLAIM_AUTHORITY' USING ERRCODE='42501';
     END IF;
   END IF;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.pautas_lote_item_claim_guard_v1() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER pautas_lote_item_claim_guard_v1 BEFORE INSERT OR UPDATE ON public.pautas_lote_itens
FOR EACH ROW EXECUTE FUNCTION public.pautas_lote_item_claim_guard_v1();

-- A cancellation is monotonic. Even a legacy event cannot reopen or mark
-- a cancelled job successful. No historical artifact is deleted.
CREATE FUNCTION public.pautas_lote_cancel_guard_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
 IF OLD.cancel_requested_at IS NOT NULL AND
    (NEW.cancel_requested_at IS DISTINCT FROM OLD.cancel_requested_at OR NEW.status='SUCCESS' OR
     (OLD.status='FAILED' AND (NEW.status<>'FAILED' OR NEW.processed IS DISTINCT FROM OLD.processed
      OR NEW.success_count IS DISTINCT FROM OLD.success_count OR NEW.failed_count IS DISTINCT FROM OLD.failed_count))) THEN
   RAISE EXCEPTION 'DOCUMENT_BATCH_CANCELLED' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.pautas_lote_cancel_guard_v1() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER pautas_lote_cancel_guard_v1 BEFORE UPDATE ON public.pautas_lote_jobs
FOR EACH ROW EXECUTE FUNCTION public.pautas_lote_cancel_guard_v1();

CREATE FUNCTION public.pautas_lote_claim_item_v1(p_job_id uuid,p_escola_id uuid,p_turma_id uuid,p_tipo text,p_run text)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE j public.pautas_lote_jobs%ROWTYPE; i public.pautas_lote_itens%ROWTYPE;
BEGIN
 IF current_user <> 'service_role' OR p_run IS NULL OR length(p_run) NOT BETWEEN 1 AND 128 THEN
   RAISE EXCEPTION 'DOCUMENT_BATCH_CLAIM_AUTHORITY' USING ERRCODE='42501';
 END IF;
 SELECT * INTO j FROM public.pautas_lote_jobs WHERE id=p_job_id AND escola_id=p_escola_id AND tipo=p_tipo FOR UPDATE;
 IF NOT FOUND OR j.status<>'PROCESSING' OR j.cancel_requested_at IS NOT NULL THEN
   RETURN jsonb_build_object('status','SKIPPED');
 END IF;
 SELECT * INTO i FROM public.pautas_lote_itens WHERE job_id=j.id AND turma_id=p_turma_id FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM public.turmas t WHERE t.id=p_turma_id AND t.escola_id=p_escola_id) THEN
   RAISE EXCEPTION 'DOCUMENT_BATCH_SCOPE' USING ERRCODE='42501';
 END IF;
 IF i.status='PROCESSING' AND i.worker_claim_id IS DISTINCT FROM p_run THEN
   RETURN jsonb_build_object('status','BUSY');
 END IF;
 IF i.status NOT IN ('QUEUED','PROCESSING') THEN RETURN jsonb_build_object('status','SKIPPED'); END IF;
 IF i.status='QUEUED' THEN
   UPDATE public.pautas_lote_itens SET status='PROCESSING',worker_claim_id=p_run WHERE id=i.id;
 END IF;
 RETURN jsonb_build_object('status','CLAIMED','id',i.id,'retry_count',i.retry_count);
END $$;

CREATE FUNCTION public.pautas_lote_finish_item_v1(p_job_id uuid,p_escola_id uuid,p_turma_id uuid,p_run text,p_success boolean,p_pdf_path text,p_checksum text,p_expires_at timestamptz,p_error text)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE j public.pautas_lote_jobs%ROWTYPE; i public.pautas_lote_itens%ROWTYPE;
BEGIN
 IF current_user <> 'service_role' OR p_run IS NULL OR p_success IS NULL THEN
   RAISE EXCEPTION 'DOCUMENT_BATCH_CLAIM_AUTHORITY' USING ERRCODE='42501';
 END IF;
 SELECT * INTO j FROM public.pautas_lote_jobs WHERE id=p_job_id AND escola_id=p_escola_id FOR UPDATE;
 IF NOT FOUND OR j.status<>'PROCESSING' THEN RETURN false; END IF;
 SELECT * INTO i FROM public.pautas_lote_itens WHERE job_id=j.id AND turma_id=p_turma_id FOR UPDATE;
 IF NOT FOUND OR i.worker_claim_id IS DISTINCT FROM p_run OR i.status<>'PROCESSING' THEN RETURN false; END IF;
 IF p_success AND (p_pdf_path IS NULL OR NOT starts_with(p_pdf_path,p_escola_id::text||'/') OR p_checksum IS NULL OR p_checksum !~ '^[0-9a-f]{64}$' OR p_expires_at IS NULL) THEN
   RAISE EXCEPTION 'DOCUMENT_BATCH_ARTIFACT_SCOPE' USING ERRCODE='23514';
 END IF;
 UPDATE public.pautas_lote_itens SET status=CASE WHEN p_success THEN 'SUCCESS' ELSE 'FAILED' END,
   pdf_path=CASE WHEN p_success THEN p_pdf_path ELSE NULL END,
   checksum_sha256=CASE WHEN p_success THEN p_checksum ELSE NULL END,
   artifact_expires_at=CASE WHEN p_success THEN p_expires_at ELSE NULL END,
   error_message=CASE WHEN p_success THEN NULL ELSE CASE WHEN p_error='Emissão incompleta: regularize documentos pendentes da turma e reprocesse o lote.' THEN p_error ELSE 'Falha ao gerar o documento desta turma' END END,
   retry_count=retry_count+CASE WHEN p_success THEN 0 ELSE 1 END
 WHERE id=i.id;
 PERFORM public.increment_pautas_lote_job(j.id,p_success,NOT p_success);
 RETURN true;
END $$;

CREATE FUNCTION public.pautas_lote_cancel_v1(p_job_id uuid,p_escola_id uuid,p_request boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE j public.pautas_lote_jobs%ROWTYPE; s integer; f integer; actor uuid:=auth.uid();
BEGIN
 IF current_user='authenticated' THEN
   IF p_request IS DISTINCT FROM true OR actor IS NULL OR NOT public.klasse_auth_session_live()
      OR p_escola_id IS DISTINCT FROM public.current_tenant_escola_id()
      OR NOT public.user_has_role_in_school(p_escola_id,ARRAY['admin','admin_escola','admin_financeiro','admin_secretaria','secretaria','secretaria_financeiro']) THEN
     RAISE EXCEPTION 'DOCUMENT_BATCH_CANCEL_AUTHORITY' USING ERRCODE='42501';
   END IF;
 ELSIF current_user='service_role' THEN
   IF p_request IS DISTINCT FROM false THEN RAISE EXCEPTION 'DOCUMENT_BATCH_CANCEL_AUTHORITY' USING ERRCODE='42501'; END IF;
 ELSE RAISE EXCEPTION 'DOCUMENT_BATCH_CANCEL_AUTHORITY' USING ERRCODE='42501';
 END IF;
 SELECT * INTO j FROM public.pautas_lote_jobs WHERE id=p_job_id AND escola_id=p_escola_id FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','NOT_FOUND'); END IF;
 IF j.status='FAILED' AND j.cancel_requested_at IS NOT NULL THEN RETURN jsonb_build_object('status','CANCELLED'); END IF;
 IF j.status<>'PROCESSING' THEN RETURN jsonb_build_object('status','CONFLICT'); END IF;
 IF j.cancel_requested_at IS NULL THEN
   IF NOT p_request THEN RETURN jsonb_build_object('status','NOT_REQUESTED'); END IF;
   UPDATE public.pautas_lote_jobs SET cancel_requested_at=now(),error_message='Cancelamento solicitado pelo usuário' WHERE id=j.id;
   INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details)
     VALUES(p_escola_id,actor,'DOCUMENT_BATCH_CANCEL_REQUESTED','pautas_lote_jobs',j.id::text,'secretaria',jsonb_build_object('previous_status',j.status,'status','CANCEL_REQUESTED'));
 END IF;
 -- Never reclaim a running item solely because it is old.
 -- The claim and completion RPCs share this exact job row lock.
 IF EXISTS(SELECT 1 FROM public.pautas_lote_itens WHERE job_id=j.id AND status='PROCESSING') THEN
   RETURN jsonb_build_object('status','CANCEL_REQUESTED');
 END IF;
 UPDATE public.pautas_lote_itens SET status='FAILED',error_message='Cancelado pelo usuário' WHERE job_id=j.id AND status='QUEUED';
 SELECT count(*) FILTER(WHERE status='SUCCESS'),count(*) FILTER(WHERE status='FAILED') INTO s,f
   FROM public.pautas_lote_itens WHERE job_id=j.id;
 UPDATE public.pautas_lote_jobs SET status='FAILED',error_message='Cancelado pelo usuário',
   processed=s+f,success_count=s,failed_count=f WHERE id=j.id;
 INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details)
   VALUES(p_escola_id,actor,'DOCUMENT_BATCH_CANCELLED','pautas_lote_jobs',j.id::text,'secretaria',jsonb_build_object('previous_status','PROCESSING','status','FAILED','success_count',s,'failed_count',f));
 RETURN jsonb_build_object('status','CANCELLED');
END $$;

REVOKE ALL ON FUNCTION public.pautas_lote_claim_item_v1(uuid,uuid,uuid,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.pautas_lote_claim_item_v1(uuid,uuid,uuid,text,text) TO service_role;
REVOKE ALL ON FUNCTION public.pautas_lote_finish_item_v1(uuid,uuid,uuid,text,boolean,text,text,timestamptz,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.pautas_lote_finish_item_v1(uuid,uuid,uuid,text,boolean,text,text,timestamptz,text) TO service_role;
REVOKE ALL ON FUNCTION public.pautas_lote_cancel_v1(uuid,uuid,boolean) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.pautas_lote_cancel_v1(uuid,uuid,boolean) TO authenticated,service_role;
COMMIT;
