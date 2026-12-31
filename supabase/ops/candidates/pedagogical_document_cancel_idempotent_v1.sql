-- Incremental patch only: preserve the existing SECURITY DEFINER actor,
-- tenant, live session, item and polo scope; retain the original body/grants.
-- The existing canonical service-only p_request=false routine finalizes the
-- already authenticated request, retaining the active-item/job row fence.
BEGIN;
DO $patch$
DECLARE d text; old_fragment text; new_fragment text;
BEGIN
 SELECT pg_get_functiondef('public.klasse_pedagogical_document_job_action_v1(uuid,uuid,text)'::regprocedure) INTO d;
 IF md5(d) IS DISTINCT FROM '01e74ad6b12157769d427a0ab7031272' THEN RAISE EXCEPTION 'DP_DOCUMENT_CANCEL_BASELINE_CHANGED'; END IF;
 old_fragment:=$old$ IF p_action='cancel' THEN
  IF j.status<>'PROCESSING' THEN RAISE EXCEPTION 'DOCUMENT_JOB_STATE_INVALID' USING ERRCODE='23514'; END IF;
  UPDATE public.pautas_lote_jobs SET cancel_requested_at=clock_timestamp(),updated_by=auth.uid() WHERE id=j.id;
 ELSE$old$;
 new_fragment:=$new$ IF p_action='cancel' THEN
  -- An already requested or terminal cancelled job is an idempotent success
  -- only after the original creator and every exact class were revalidated.
  -- Do not change the first timestamp, counters, item claims or audit trail.
  IF j.cancel_requested_at IS NOT NULL AND j.status IN ('PROCESSING','FAILED') THEN
   RETURN jsonb_build_object('job_id',j.id,'tipo',j.tipo,'documento_tipo',j.documento_tipo,
    'periodo_letivo_id',j.periodo_letivo_id,'ano_letivo_id',j.ano_letivo_id,
    'turma_ids','[]'::jsonb,'dispatch',false);
  END IF;
  IF j.status<>'PROCESSING' THEN RAISE EXCEPTION 'DOCUMENT_JOB_STATE_INVALID' USING ERRCODE='23514'; END IF;
  UPDATE public.pautas_lote_jobs SET cancel_requested_at=clock_timestamp(),error_message='Cancelamento solicitado pelo usuário',updated_by=auth.uid() WHERE id=j.id;
 ELSE$new$;
 IF strpos(d,old_fragment)=0 OR strpos(d,'created_by=auth.uid()')=0
  OR strpos(d,'pedagogical_document_turma_scope')=0
 THEN RAISE EXCEPTION 'DP_DOCUMENT_CANCEL_BASELINE_CHANGED'; END IF;
 EXECUTE replace(d,old_fragment,new_fragment);
END $patch$;
COMMIT;
