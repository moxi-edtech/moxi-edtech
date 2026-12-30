-- Emergency, opt-in, authenticated academic batch transport. No historical replay.
BEGIN;
DO $$ BEGIN
 IF md5(pg_get_functiondef('public.pautas_lote_claim_item_v1(uuid,uuid,uuid,text,text)'::regprocedure)) IS DISTINCT FROM '61091ede79c49ab82cdd2a55248e441f'
 THEN RAISE EXCEPTION 'DOCUMENT_BATCH_CLAIM_CONTRACT_CHANGED'; END IF;
 IF md5(pg_get_functiondef('public.klasse_pedagogical_document_verify_v1(uuid,uuid,uuid)'::regprocedure)) IS DISTINCT FROM '2698074a284736e8252dcc1c4dc7edc5'
 THEN RAISE EXCEPTION 'DOCUMENT_BATCH_VERIFY_CONTRACT_CHANGED'; END IF;
END $$;
CREATE TABLE internal.pautas_lote_http_exec_v1 (
 job_id uuid PRIMARY KEY REFERENCES public.pautas_lote_jobs(id) ON DELETE CASCADE,
 lease uuid,
 lease_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK ((lease IS NULL)=(lease_at IS NULL))
);
ALTER TABLE internal.pautas_lote_http_exec_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON internal.pautas_lote_http_exec_v1 FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.pautas_lote_http_mode_v1(p_job uuid,p_school uuid)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
 SELECT EXISTS(SELECT 1 FROM internal.pautas_lote_http_exec_v1 e JOIN public.pautas_lote_jobs j ON j.id=e.job_id WHERE j.id=p_job AND j.escola_id=p_school)
$$;
REVOKE ALL ON FUNCTION public.pautas_lote_http_mode_v1(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.pautas_lote_http_mode_v1(uuid,uuid) TO service_role;

CREATE FUNCTION public.pautas_lote_http_claim_v1(p_job uuid,p_school uuid,p_actor uuid,p_lease uuid)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE j public.pautas_lote_jobs%ROWTYPE; e internal.pautas_lote_http_exec_v1%ROWTYPE; v_items jsonb;
BEGIN
 IF current_setting('role',true) IS DISTINCT FROM 'service_role' OR p_lease IS NULL THEN RAISE EXCEPTION 'DOCUMENT_BATCH_CLAIM_AUTHORITY' USING ERRCODE='42501'; END IF;
 SELECT * INTO j FROM public.pautas_lote_jobs WHERE id=p_job AND escola_id=p_school AND created_by=p_actor FOR UPDATE;
 IF NOT FOUND OR j.tipo<>'trimestral' OR j.ano_letivo_id IS NULL OR j.periodo_letivo_id IS NULL
 THEN RAISE EXCEPTION 'DOCUMENT_BATCH_SCOPE' USING ERRCODE='42501'; END IF;
 IF j.status<>'PROCESSING' OR j.cancel_requested_at IS NOT NULL THEN RETURN jsonb_build_object('status',j.status,'terminal',true); END IF;
 SELECT * INTO e FROM internal.pautas_lote_http_exec_v1 WHERE job_id=j.id FOR UPDATE;
 IF NOT FOUND THEN
   -- Never steal an Inngest run that has begun, or reconstruct old artifacts.
   IF j.zip_path IS NOT NULL OR EXISTS(SELECT 1 FROM public.pautas_lote_itens WHERE job_id=j.id AND (status<>'QUEUED' OR worker_claim_id IS NOT NULL))
   THEN RETURN jsonb_build_object('status','BUSY','reason','OTHER_TRANSPORT'); END IF;
   INSERT INTO internal.pautas_lote_http_exec_v1(job_id) VALUES(j.id) RETURNING * INTO e;
 END IF;
 IF e.lease IS NOT NULL AND e.lease_at>now()-interval '20 minutes'
 THEN RETURN jsonb_build_object('status','BUSY','reason','ACTIVE_LEASE'); END IF;
 IF EXISTS(SELECT 1 FROM public.pautas_lote_itens WHERE job_id=j.id AND status='PROCESSING' AND
   (worker_claim_id IS NULL OR worker_claim_id NOT LIKE 'http-doc:%' OR updated_at>now()-interval '20 minutes'))
 THEN RETURN jsonb_build_object('status','BUSY','reason','ITEM_LEASE'); END IF;
 -- The original official publication token expires after 15 minutes. Requeue
 -- only an expired HTTP-owned item; old finish calls lose their item fence.
 UPDATE public.pautas_lote_itens SET status='QUEUED',worker_claim_id=NULL,updated_at=now()
 WHERE job_id=j.id AND status='PROCESSING' AND worker_claim_id LIKE 'http-doc:%' AND updated_at<=now()-interval '20 minutes';
 UPDATE internal.pautas_lote_http_exec_v1 SET lease=p_lease,lease_at=now() WHERE job_id=j.id;
 SELECT coalesce(jsonb_agg(turma_id ORDER BY turma_id),'[]'::jsonb) INTO v_items FROM public.pautas_lote_itens WHERE job_id=j.id;
 IF jsonb_array_length(v_items)<>j.total_turmas OR j.total_turmas NOT BETWEEN 1 AND 1000
 THEN RAISE EXCEPTION 'DOCUMENT_DISPATCH_INCOMPLETE' USING ERRCODE='23514'; END IF;
 RETURN jsonb_build_object('status','CLAIMED','job_id',j.id,'tipo',j.tipo,'periodo_letivo_id',j.periodo_letivo_id,
   'turma_ids',v_items,'ano_letivo_id',j.ano_letivo_id,'created_at',j.created_at);
END $$;
REVOKE ALL ON FUNCTION public.pautas_lote_http_claim_v1(uuid,uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.pautas_lote_http_claim_v1(uuid,uuid,uuid,uuid) TO service_role;

CREATE FUNCTION public.pautas_lote_http_release_v1(p_job uuid,p_school uuid,p_lease uuid)
 RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
BEGIN
 IF current_setting('role',true) IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'DOCUMENT_BATCH_CLAIM_AUTHORITY' USING ERRCODE='42501'; END IF;
 UPDATE internal.pautas_lote_http_exec_v1 e SET lease=NULL,lease_at=NULL FROM public.pautas_lote_jobs j
 WHERE e.job_id=j.id AND j.id=p_job AND j.escola_id=p_school AND e.lease=p_lease;
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.pautas_lote_http_release_v1(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.pautas_lote_http_release_v1(uuid,uuid,uuid) TO service_role;

CREATE FUNCTION public.pautas_lote_http_owns_v1(p_job uuid,p_school uuid,p_run text)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
 SELECT EXISTS(SELECT 1 FROM internal.pautas_lote_http_exec_v1 e JOIN public.pautas_lote_jobs j ON j.id=e.job_id
 WHERE j.id=p_job AND j.escola_id=p_school AND e.lease IS NOT NULL AND p_run='http-doc:'||e.lease::text AND e.lease_at>now()-interval '20 minutes')
$$;
REVOKE ALL ON FUNCTION public.pautas_lote_http_owns_v1(uuid,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.pautas_lote_http_owns_v1(uuid,uuid,text) TO service_role;

CREATE OR REPLACE FUNCTION public.pautas_lote_claim_item_v1(p_job_id uuid,p_escola_id uuid,p_turma_id uuid,p_tipo text,p_run text)
 RETURNS jsonb LANGUAGE plpgsql SET search_path TO ''
AS $$
DECLARE j public.pautas_lote_jobs%ROWTYPE; i public.pautas_lote_itens%ROWTYPE;
BEGIN
 IF current_user<>'service_role' OR p_run IS NULL OR length(p_run) NOT BETWEEN 1 AND 128 THEN
   RAISE EXCEPTION 'DOCUMENT_BATCH_CLAIM_AUTHORITY' USING ERRCODE='42501';
 END IF;
 SELECT * INTO j FROM public.pautas_lote_jobs WHERE id=p_job_id AND escola_id=p_escola_id AND tipo=p_tipo FOR UPDATE;
 IF NOT FOUND OR j.status<>'PROCESSING' OR j.cancel_requested_at IS NOT NULL THEN RETURN jsonb_build_object('status','SKIPPED'); END IF;
 -- Serialize transport cutover with the same job row lock.
 IF public.pautas_lote_http_mode_v1(p_job_id,p_escola_id) THEN
   IF NOT public.pautas_lote_http_owns_v1(p_job_id,p_escola_id,p_run) THEN RETURN jsonb_build_object('status','BUSY'); END IF;
 ELSIF p_run LIKE 'http-doc:%' THEN RETURN jsonb_build_object('status','BUSY'); END IF;
 SELECT * INTO i FROM public.pautas_lote_itens WHERE job_id=j.id AND turma_id=p_turma_id FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM public.turmas t WHERE t.id=p_turma_id AND t.escola_id=p_escola_id) THEN
   RAISE EXCEPTION 'DOCUMENT_BATCH_SCOPE' USING ERRCODE='42501';
 END IF;
 IF i.status='PROCESSING' AND i.worker_claim_id IS DISTINCT FROM p_run THEN RETURN jsonb_build_object('status','BUSY'); END IF;
 IF i.status NOT IN ('QUEUED','PROCESSING') THEN RETURN jsonb_build_object('status','SKIPPED'); END IF;
 IF i.status='QUEUED' THEN UPDATE public.pautas_lote_itens SET status='PROCESSING',worker_claim_id=p_run,updated_at=now() WHERE id=i.id; END IF;
 RETURN jsonb_build_object('status','CLAIMED','id',i.id,'retry_count',i.retry_count);
END $$;

-- Only the live lease can complete the fixed immutable ZIP path. Verify all
-- items are terminal and derive counters from the ledger, never the browser.
CREATE FUNCTION public.pautas_lote_http_finish_v1(p_job uuid,p_school uuid,p_lease uuid,p_checksum text)
 RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE j public.pautas_lote_jobs%ROWTYPE; v_success int; v_failed int; v_all int; v_zip text; v_manifest text;
BEGIN
 IF current_setting('role',true) IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'DOCUMENT_BATCH_CLAIM_AUTHORITY' USING ERRCODE='42501'; END IF;
 SELECT * INTO j FROM public.pautas_lote_jobs WHERE id=p_job AND escola_id=p_school FOR UPDATE;
 IF NOT FOUND OR j.status<>'PROCESSING' OR j.cancel_requested_at IS NOT NULL OR NOT public.pautas_lote_http_owns_v1(p_job,p_school,'http-doc:'||p_lease::text) THEN RETURN false; END IF;
 SELECT count(*) FILTER(WHERE status='SUCCESS'),count(*) FILTER(WHERE status='FAILED'),count(*) INTO v_success,v_failed,v_all FROM public.pautas_lote_itens WHERE job_id=j.id;
 IF v_success+v_failed<>v_all OR v_all<>j.total_turmas THEN RETURN false; END IF;
 IF v_success=0 THEN
  UPDATE public.pautas_lote_jobs SET status='FAILED',error_message='Nenhum ficheiro válido gerado',processed=v_all,success_count=0,failed_count=v_failed WHERE id=j.id;
 ELSE
  v_zip:=p_school::text||'/'||p_job::text||'/documentos_oficiais_trimestral.zip'; v_manifest:=p_school::text||'/'||p_job::text||'/manifest.json';
  IF p_checksum IS NULL OR p_checksum !~ '^[0-9a-f]{64}$' OR (SELECT count(*) FROM storage.objects WHERE bucket_id='pautas_zip' AND name IN(v_zip,v_manifest))<>2
  THEN RAISE EXCEPTION 'DOCUMENT_BATCH_ARTIFACT_SCOPE' USING ERRCODE='23514'; END IF;
  UPDATE public.pautas_lote_jobs SET status='SUCCESS',error_message=CASE WHEN v_failed>0 THEN 'Lote parcial: consulte as turmas que falharam' END,
   processed=v_all,success_count=v_success,failed_count=v_failed,zip_path=v_zip,manifest_path=v_manifest,zip_checksum_sha256=p_checksum WHERE id=j.id;
 END IF;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.pautas_lote_http_finish_v1(uuid,uuid,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.pautas_lote_http_finish_v1(uuid,uuid,uuid,text) TO service_role;
COMMIT;
