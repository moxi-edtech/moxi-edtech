BEGIN;
-- Shared, transactional review for CRM and activation queue.
CREATE FUNCTION klasse_private.crm_review_school_document(
 p_upload_id uuid,p_onboarding_id uuid,p_expected timestamptz,p_status text,p_reason text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 u public.onboarding_uploads%ROWTYPE;
 r public.onboarding_requests%ROWTYPE;
 s public.onboarding_steps%ROWTYPE;
 linked_id uuid;
 stamp timestamptz;
 next_status text;
 done_at timestamptz;
 has_open boolean;
BEGIN
 IF klasse_private.crm_admin() IS DISTINCT FROM true THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
 IF p_upload_id IS NULL OR p_onboarding_id IS NULL OR p_status IS NULL OR p_status NOT IN ('aprovado','rejeitado')
 OR length(coalesce(p_reason,''))>500 OR (p_status='rejeitado' AND length(btrim(coalesce(p_reason,'')))<2)
 THEN RAISE EXCEPTION 'invalid review' USING ERRCODE='22023'; END IF;
 -- Lock in import order: upload, then linked lead, then request.
 SELECT * INTO u FROM public.onboarding_uploads WHERE id=p_upload_id AND onboarding_id=p_onboarding_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'document unavailable' USING ERRCODE='P0002'; END IF;
 SELECT crm_lead_id INTO linked_id FROM public.onboarding_requests WHERE id=u.onboarding_id;
 IF linked_id IS NOT NULL THEN
  PERFORM 1 FROM public.crm_leads WHERE id=linked_id AND onboarding_request_id=u.onboarding_id AND archived_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'CRM link unavailable' USING ERRCODE='40001'; END IF;
 END IF;
 SELECT * INTO r FROM public.onboarding_requests WHERE id=u.onboarding_id AND status IN ('pendente','em_configuracao','activo') FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'request unavailable' USING ERRCODE='P0002'; END IF;
 IF r.crm_lead_id IS DISTINCT FROM linked_id THEN RAISE EXCEPTION 'CRM link changed' USING ERRCODE='40001'; END IF;
 IF u.status=p_status AND (p_status='aprovado' OR u.rejection_reason IS NOT DISTINCT FROM btrim(p_reason)) THEN
  RETURN jsonb_build_object('ok',true,'status',u.status,'idempotent',true);
 END IF;
 IF u.updated_at IS DISTINCT FROM p_expected THEN RAISE EXCEPTION 'document changed' USING ERRCODE='40001'; END IF;
 -- Do not revoke a document already used for import; corrections create new uploads.
 IF u.status IN ('aprovado','rejeitado') OR (r.status='activo' AND p_status='rejeitado')
 THEN RAISE EXCEPTION 'document already decided or request closed' USING ERRCODE='40001'; END IF;
 SELECT * INTO s FROM public.onboarding_steps WHERE onboarding_id=r.id AND step_code=u.step_code FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'step unavailable' USING ERRCODE='P0002'; END IF;
 stamp:=clock_timestamp();
 UPDATE public.onboarding_uploads SET status=p_status,rejection_reason=CASE WHEN p_status='rejeitado' THEN btrim(p_reason) ELSE NULL END,
  updated_at=stamp,updated_by=auth.uid() WHERE id=u.id AND onboarding_id=r.id;
 WITH files AS (
  SELECT f.*,row_number() OVER(PARTITION BY
   CASE WHEN f.created_by='escola' AND f.step_code='planilhas' AND f.intake_category IS NOT NULL THEN f.intake_category
        WHEN f.created_by='escola' AND f.step_code='docs_legais' THEN 'legal'
        ELSE f.id::text END ORDER BY f.created_at DESC NULLS LAST,f.id DESC) AS version_rank
  FROM public.onboarding_uploads f WHERE f.onboarding_id=r.id AND f.step_code=u.step_code
 )
 SELECT coalesce(bool_or(status IN ('pendente','processando','em_revisao_parceiro','pronto_para_klasse')
       OR (status IN ('pendencia_cliente','rejeitado') AND version_rank=1)),false),
       max(coalesce(updated_at,created_at)) FILTER(WHERE status='aprovado')
 INTO has_open,done_at FROM files;
 next_status:=CASE WHEN has_open THEN 'em_progresso' WHEN done_at IS NOT NULL THEN 'concluido' ELSE 'pendente' END;
 UPDATE public.onboarding_steps SET status=next_status,started_at=coalesce(started_at,CASE WHEN next_status<>'pendente' THEN coalesce(u.created_at,stamp) END),
  completed_at=CASE WHEN next_status='concluido' THEN done_at ELSE NULL END,updated_at=stamp,updated_by=auth.uid()
 WHERE id=s.id;
 PERFORM public.sync_onboarding_workflow_state(r.id);
 INSERT INTO public.audit_logs(user_id,acao,entity,entity_id,details)
 VALUES(auth.uid(),'CRM_SCHOOL_DOCUMENT_REVIEW','onboarding_uploads',u.id::text,
  jsonb_build_object('onboarding_id',r.id,'previous_status',u.status,'status',p_status,'step_code',u.step_code));
 RETURN jsonb_build_object('ok',true,'status',p_status,'step_status',next_status);
END; $$;
REVOKE ALL ON FUNCTION klasse_private.crm_review_school_document(uuid,uuid,timestamptz,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION klasse_private.crm_review_school_document(uuid,uuid,timestamptz,text,text) TO authenticated;
CREATE FUNCTION public.crm_review_school_document(p_upload_id uuid,p_onboarding_id uuid,p_expected timestamptz,p_status text,p_reason text)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT klasse_private.crm_review_school_document(p_upload_id,p_onboarding_id,p_expected,p_status,p_reason)
$$;
REVOKE ALL ON FUNCTION public.crm_review_school_document(uuid,uuid,timestamptz,text,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.crm_review_school_document(uuid,uuid,timestamptz,text,text) TO authenticated;

CREATE FUNCTION public.crm_pending_school_document_counts(p_lead_ids uuid[])
RETURNS TABLE(lead_id uuid,pending_documents bigint) LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $$
BEGIN
 IF klasse_private.crm_admin() IS DISTINCT FROM true THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
 IF coalesce(cardinality(p_lead_ids),0)>50 THEN RAISE EXCEPTION 'page too large' USING ERRCODE='22023'; END IF;
 RETURN QUERY SELECT l.id,count(u.id) FROM public.crm_leads l
 JOIN public.onboarding_requests r ON r.id=l.onboarding_request_id AND r.crm_lead_id=l.id
 LEFT JOIN public.onboarding_uploads u ON u.onboarding_id=r.id AND u.created_by='escola'
  AND u.status IN ('pendente','processando','em_revisao_parceiro','pronto_para_klasse')
 WHERE l.id=ANY(p_lead_ids) AND l.archived_at IS NULL AND r.status IN ('pendente','em_configuracao','activo')
 GROUP BY l.id;
END; $$;
REVOKE ALL ON FUNCTION public.crm_pending_school_document_counts(uuid[]) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.crm_pending_school_document_counts(uuid[]) TO authenticated;
COMMIT;
