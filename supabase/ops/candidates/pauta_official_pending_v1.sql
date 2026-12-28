-- Incremental, no historical replay. Official quarterly snapshots may contain
-- explicitly identified missing grades; definitive publication keeps its fence.
BEGIN;
SET LOCAL lock_timeout='3s';
DO $baseline$ BEGIN
 IF (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.pauta_lote_publicacao_v1(uuid,uuid,uuid,uuid,text,uuid,text,uuid)')) IS DISTINCT FROM '0bb3f15a3dff47fbe3b73384b5307b93'
 OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.klasse_pedagogical_document_job_v1(uuid,uuid,text,uuid,uuid[])')) IS DISTINCT FROM '46ee02bafe17cd3d2780d8da5d3210e7'
 OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('klasse_private.pauta_cells_v2(uuid,uuid,uuid[],uuid,uuid)')) IS DISTINCT FROM 'bbbbd813defbd2b615754e801526a36f'
 OR to_regprocedure('public.klasse_pedagogical_quarterly_job_v1(uuid,uuid,text,uuid,uuid[],uuid)') IS NOT NULL
 THEN RAISE EXCEPTION 'PAUTA_PARTIAL_BASELINE_CHANGED'; END IF;
END $baseline$;
CREATE FUNCTION public.klasse_pedagogical_quarterly_job_v1(p_school uuid,p_year uuid,p_tipo text,p_period uuid,p_turmas uuid[],p_request uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $reserve$
DECLARE v_type text; v_period uuid:=p_period; v_ids uuid[]; v_turma uuid; j public.pautas_lote_jobs%ROWTYPE; y public.anos_letivos%ROWTYPE; v_key text;
BEGIN
 IF p_tipo IS DISTINCT FROM 'trimestral' OR p_request IS NULL
 OR p_turmas IS NULL OR cardinality(p_turmas) NOT BETWEEN 1 AND 1000 OR array_position(p_turmas,NULL::uuid) IS NOT NULL
 OR cardinality(p_turmas)<>(SELECT count(DISTINCT x) FROM unnest(p_turmas) x)
 THEN RAISE EXCEPTION 'DOCUMENT_REQUEST_INVALID' USING ERRCODE='22023'; END IF;
 SELECT * INTO y FROM public.anos_letivos WHERE id=p_year AND escola_id=p_school FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'DOCUMENT_SCOPE_FORBIDDEN' USING ERRCODE='42501'; END IF;
 v_ids:=ARRAY(SELECT x FROM unnest(p_turmas) x ORDER BY x);
 FOREACH v_turma IN ARRAY v_ids LOOP
  IF NOT klasse_private.pedagogical_document_turma_scope(p_school,p_year,v_turma,'documents.academic.issue',p_tipo<>'certificado') THEN
   RAISE EXCEPTION 'DOCUMENT_SCOPE_FORBIDDEN' USING ERRCODE='42501'; END IF;
 END LOOP;
 -- Reuse the canonical MED-year validator, not a second calendar resolver.
 IF p_tipo<>'certificado' AND (internal.med_year_readiness(p_school,p_year)->>'ok')::boolean IS DISTINCT FROM true THEN
  RAISE EXCEPTION 'DOCUMENT_CALENDAR_NOT_READY' USING ERRCODE='23514'; END IF;
 IF p_tipo='anual' AND v_period IS NULL THEN
  SELECT id INTO v_period FROM public.periodos_letivos WHERE escola_id=p_school AND ano_letivo_id=p_year AND tipo::text='TRIMESTRE' AND numero=3 AND offering_id IS NULL;
 END IF;
 IF p_tipo IN ('trimestral','anual','boletim_trimestral') AND NOT EXISTS(SELECT 1 FROM public.periodos_letivos p
   WHERE p.id=v_period AND p.escola_id=p_school AND p.ano_letivo_id=p_year AND p.tipo::text='TRIMESTRE'
    AND p.numero BETWEEN 1 AND 3 AND p.offering_id IS NULL AND (p_tipo<>'anual' OR p.numero=3))
 OR (p_tipo='certificado' AND v_period IS NOT NULL) THEN
  RAISE EXCEPTION 'DOCUMENT_PERIOD_INVALID' USING ERRCODE='22023'; END IF;
 v_type:=CASE p_tipo WHEN 'trimestral' THEN 'pauta_trimestral' WHEN 'anual' THEN 'pauta_anual' ELSE p_tipo END;
 v_key:='pedagogical-doc-v1:'||auth.uid()::text||':'||p_year::text||':'||p_tipo||':'||coalesce(v_period::text,'none')||':'||array_to_string(v_ids,',')||':quarterly:'||p_request::text;
 PERFORM pg_advisory_xact_lock(hashtextextended('academic_docs:'||p_school::text,0));
 SELECT * INTO j FROM public.pautas_lote_jobs WHERE escola_id=p_school AND idempotency_key=v_key FOR UPDATE;
 IF FOUND THEN
  RETURN jsonb_build_object('job_id',j.id,'status',j.status,'dispatch',j.status='PROCESSING' AND j.cancel_requested_at IS NULL,'reused',true,
   'ano_letivo_id',p_year,'periodo_letivo_id',v_period,'tipo',p_tipo,'documento_tipo',v_type,'turma_ids',to_jsonb(v_ids));
 END IF;
 INSERT INTO public.pautas_lote_jobs(escola_id,created_by,tipo,documento_tipo,ano_letivo_id,periodo_letivo_id,status,total_turmas,idempotency_key)
 VALUES(p_school,auth.uid(),p_tipo,v_type,p_year,v_period,'PROCESSING',cardinality(v_ids),v_key) RETURNING * INTO j;
 INSERT INTO public.pautas_lote_itens(job_id,turma_id,status) SELECT j.id,x,'QUEUED' FROM unnest(v_ids) x;
 INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details)
 VALUES(p_school,auth.uid(),'DOCUMENTOS_OFICIAIS_LOTE_INICIADO','pautas_lote_jobs',j.id::text,'direccao',
  jsonb_build_object('ano_letivo_id',p_year,'documento_tipo',v_type,'turma_ids',to_jsonb(v_ids),'inclui_campos_sensiveis',false));
 RETURN jsonb_build_object('job_id',j.id,'status',j.status,'dispatch',true,'reused',false,
   'ano_letivo_id',p_year,'periodo_letivo_id',v_period,'tipo',p_tipo,'documento_tipo',v_type,'turma_ids',to_jsonb(v_ids));
END $reserve$;
REVOKE ALL ON FUNCTION public.klasse_pedagogical_quarterly_job_v1(uuid,uuid,text,uuid,uuid[],uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_pedagogical_quarterly_job_v1(uuid,uuid,text,uuid,uuid[],uuid) TO authenticated;
CREATE OR REPLACE FUNCTION public.pauta_lote_publicacao_v1(p_job uuid, p_school uuid, p_turma uuid, p_period uuid, p_tipo text, p_actor uuid, p_action text, p_token uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE item_id uuid; anchor uuid; p public.pautas_oficiais%ROWTYPE; op public.balcao_academic_operacoes%ROWTYPE; claim jsonb; token uuid; job_payload jsonb; v_year uuid; v_missing boolean; v_unresolved boolean;
BEGIN
 IF p_action IS NULL OR p_action NOT IN('reserve','confirm','confirm_partial','fail') THEN RAISE EXCEPTION 'DOCUMENT_BATCH_ACTION' USING ERRCODE='22023'; END IF;
 item_id:=internal.pauta_lote_scope_v1(p_job,p_school,p_turma,p_period,p_tipo,p_actor,p_action='fail');
 job_payload:=jsonb_build_object('job_id',p_job,'turma_id',p_turma,'periodo_id',p_period,'tipo',p_tipo);
 SELECT * INTO op FROM public.balcao_academic_operacoes WHERE actor_id=p_actor AND chave=item_id FOR UPDATE;
 IF FOUND AND (op.escola_id<>p_school OR op.acao<>'preparar_publicacao' OR op.payload IS DISTINCT FROM job_payload)
 THEN RAISE EXCEPTION 'DOCUMENT_BATCH_IDEMPOTENCY_CONFLICT' USING ERRCODE='23505'; END IF;
 IF op.resultado->>'status'='SUCCESS' AND op.resultado->>'partial'='true' THEN
   IF p_action='reserve' OR (p_action='confirm_partial' AND op.resultado->>'token'=p_token::text) THEN
     RETURN op.resultado;
   END IF;
   RAISE EXCEPTION 'DOCUMENT_BATCH_PUBLICATION_CLAIM_INVALID' USING ERRCODE='23514';
 END IF;
 IF p_action='reserve' THEN
   -- Reuse any immutable published artifact; never reissue it on a retry.
   INSERT INTO public.pautas_oficiais(escola_id,turma_id,periodo_letivo_id,tipo,status,pdf_path,hash)
   VALUES(p_school,p_turma,p_period,p_tipo,'PENDING','',gen_random_uuid()::text)
   ON CONFLICT(escola_id,turma_id,periodo_letivo_id,tipo) DO NOTHING;
 END IF;
 SELECT * INTO p FROM public.pautas_oficiais WHERE escola_id=p_school AND turma_id=p_turma AND periodo_letivo_id=p_period AND tipo=p_tipo FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'DOCUMENT_BATCH_PUBLICATION_MISSING' USING ERRCODE='23514'; END IF;
 IF p_action='reserve' THEN
   IF p.status='SUCCESS' AND length(coalesce(p.pdf_path,''))>0 THEN
     RETURN jsonb_build_object('id',p.id,'status','SUCCESS','pdf_path',p.pdf_path,'reused',true);
   END IF;
   IF p.status='PROCESSING' AND p.updated_at>now()-interval '15 minutes' THEN
     IF EXISTS(SELECT 1 FROM public.balcao_academic_operacoes x WHERE x.chave=item_id AND x.escola_id=p_school AND x.acao='preparar_publicacao'
       AND x.payload=job_payload AND x.resultado->>'token'=p.hash AND x.resultado->>'status'='PROCESSING')
     THEN RAISE EXCEPTION 'DOCUMENT_BATCH_ITEM_IN_PROGRESS' USING ERRCODE='55P03'; END IF;
     RAISE EXCEPTION 'DOCUMENT_BATCH_PUBLICATION_BUSY' USING ERRCODE='55P03';
   END IF;
   SELECT m.id INTO anchor FROM public.matriculas m JOIN public.turmas t ON t.id=m.turma_id AND t.escola_id=m.escola_id AND t.session_id=m.session_id
    WHERE m.escola_id=p_school AND m.turma_id=p_turma AND m.ativo AND m.status IN('ativo','ativa','active') ORDER BY m.id LIMIT 1;
   IF anchor IS NULL THEN RAISE EXCEPTION 'DOCUMENT_BATCH_EMPTY_CLASS' USING ERRCODE='23514'; END IF;
   token:=gen_random_uuid();
   claim:=jsonb_build_object('id',p.id,'status','PROCESSING','token',token,'previous',to_jsonb(p),
      'pdf_path',p_school::text||'/'||p_turma::text||'/'||p_period::text||'/balcao/'||item_id::text||'/'||token::text||'.pdf',
      'period_number',(SELECT numero FROM public.periodos_letivos WHERE id=p_period),
      'source_version',CASE WHEN internal.matricula_curricular_enabled_v1() THEN internal.pauta_publication_source_v1(p_tipo) END);
   UPDATE public.pautas_oficiais SET status='PROCESSING',hash=token::text,updated_at=now(),error_message=NULL WHERE id=p.id;
   IF op.id IS NULL THEN
     INSERT INTO public.balcao_academic_operacoes(escola_id,matricula_id,actor_id,chave,acao,payload,resultado)
     VALUES(p_school,anchor,p_actor,item_id,'preparar_publicacao',job_payload,claim);
   ELSE
     UPDATE public.balcao_academic_operacoes SET resultado=claim,matricula_id=anchor WHERE id=op.id;
   END IF;
   INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details)
    VALUES(p_school,p_actor,'PAUTA_LOTE_VERSION_RESERVED','pautas_oficiais',p.id::text,'secretaria',job_payload||jsonb_build_object('token',token));
   RETURN claim;
 END IF;
 IF op.id IS NULL OR p_token IS NULL OR op.resultado->>'token' IS DISTINCT FROM p_token::text OR op.resultado->>'id' IS DISTINCT FROM p.id::text OR p.hash IS DISTINCT FROM p_token::text THEN
   RAISE EXCEPTION 'DOCUMENT_BATCH_PUBLICATION_CLAIM_INVALID' USING ERRCODE='23514';
 END IF;
 IF p.status='SUCCESS' AND op.resultado->>'status'='SUCCESS' AND p.pdf_path=op.resultado->>'pdf_path' THEN RETURN op.resultado; END IF;
 IF p.status<>'PROCESSING' OR op.resultado->>'status'<>'PROCESSING' THEN RAISE EXCEPTION 'DOCUMENT_BATCH_PUBLICATION_CLAIM_INVALID' USING ERRCODE='23514'; END IF;
 IF p_action IN ('confirm','confirm_partial') THEN
   IF internal.matricula_curricular_enabled_v1() AND op.resultado->>'source_version' IS DISTINCT FROM internal.pauta_publication_source_v1(p_tipo) THEN
     RAISE EXCEPTION 'PAUTA_SOURCE_CHANGED' USING ERRCODE='40001';
   END IF;
   IF p_tipo='trimestral' THEN
     SELECT session_id INTO v_year FROM public.turmas WHERE escola_id=p_school AND id=p_turma;
     SELECT coalesce(bool_or(pendentes>0),false),coalesce(bool_or(tipo='MODELO_PENDENTE'),false)
       INTO v_missing,v_unresolved
       FROM klasse_private.pauta_cells_v2(p_school,v_year,ARRAY[p_turma],NULL,p_period);
     IF v_unresolved THEN RAISE EXCEPTION 'DOCUMENT_BATCH_MODEL_UNRESOLVED' USING ERRCODE='23514'; END IF;
     IF v_missing IS DISTINCT FROM (p_action='confirm_partial') THEN
       RAISE EXCEPTION 'DOCUMENT_BATCH_PENDING_MISMATCH' USING ERRCODE='23514';
     END IF;
   ELSIF p_action='confirm_partial' THEN
     RAISE EXCEPTION 'DOCUMENT_BATCH_PARTIAL_QUARTERLY_ONLY' USING ERRCODE='22023';
   END IF;
   IF NOT EXISTS(SELECT 1 FROM storage.objects o WHERE o.bucket_id='pautas_oficiais_fechadas' AND o.name=op.resultado->>'pdf_path'
    AND coalesce((o.metadata->>'size')::bigint,0)>=800 AND o.metadata->>'mimetype'='application/pdf')
   THEN RAISE EXCEPTION 'ACADEMIC_PUBLICATION_FILE_MISSING' USING ERRCODE='23514'; END IF;
 END IF;
 -- An official snapshot with pending grades is a successful audited
 -- batch item, NOT the definitive class publication. Release the canonical
 -- reservation so teachers can finish and a later job can publish normally.
 -- Previous bytes are never overwritten; this unique path stays in the job ledger.
 IF p_action='confirm_partial' THEN
   claim:=op.resultado||jsonb_build_object('status','SUCCESS','partial',true);
   UPDATE public.pautas_oficiais SET status='PENDING',hash=gen_random_uuid()::text,
    updated_at=now(),error_message=NULL WHERE id=p.id;
   UPDATE public.balcao_academic_operacoes SET resultado=claim WHERE id=op.id;
   INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details)
    VALUES(p_school,p_actor,'PAUTA_LOTE_OFFICIAL_WITH_PENDING','pautas_oficiais',p.id::text,'secretaria',
     job_payload||jsonb_build_object('token',p_token,'partial',true));
   RETURN claim;
 END IF;
 claim:=op.resultado||jsonb_build_object('status',CASE WHEN p_action='confirm' THEN 'SUCCESS' ELSE 'FAILED' END);
 UPDATE public.pautas_oficiais SET status=claim->>'status',updated_at=now(),
  pdf_path=CASE WHEN p_action='confirm' THEN claim->>'pdf_path' ELSE pdf_path END,
  generated_at=CASE WHEN p_action='confirm' THEN now() ELSE generated_at END,
  error_message=CASE WHEN p_action='confirm' THEN NULL ELSE 'Falha de emissão em lote' END
  WHERE id=p.id;
 UPDATE public.balcao_academic_operacoes SET resultado=claim WHERE id=op.id;
 INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details)
  VALUES(p_school,p_actor,'PAUTA_LOTE_'||(claim->>'status'),'pautas_oficiais',p.id::text,'secretaria',job_payload||jsonb_build_object('token',p_token));
 RETURN claim;
END $function$
;
-- Service archive reconstruction accepts only a completed, server-attested
-- partial path from this same immutable operation ledger, never client item
-- metadata alone. Authenticated callers have no access to this helper.
CREATE FUNCTION public.pauta_lote_partial_paths_v1(p_school uuid,p_job uuid)
RETURNS TABLE(turma_id uuid,pdf_path text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $paths$
 SELECT i.turma_id,i.pdf_path
 FROM public.pautas_lote_jobs j JOIN public.pautas_lote_itens i ON i.job_id=j.id
 JOIN public.balcao_academic_operacoes o ON o.chave=i.id AND o.actor_id=j.created_by
 WHERE auth.role()='service_role' AND j.id=p_job AND j.escola_id=p_school AND j.tipo='trimestral'
 AND i.status='SUCCESS' AND i.checksum_sha256 ~ '^[0-9a-f]{64}$'
 AND o.escola_id=j.escola_id AND o.acao='preparar_publicacao'
 AND o.payload=jsonb_build_object('job_id',j.id,'turma_id',i.turma_id,'periodo_id',j.periodo_letivo_id,'tipo',j.tipo)
 AND o.resultado->>'status'='SUCCESS' AND o.resultado->>'partial'='true'
 AND o.resultado->>'pdf_path'=i.pdf_path
 AND i.pdf_path=j.escola_id::text||'/'||i.turma_id::text||'/'||j.periodo_letivo_id::text||'/balcao/'||i.id::text||'/'||(o.resultado->>'token')||'.pdf'
$paths$;
REVOKE ALL ON FUNCTION public.pauta_lote_partial_paths_v1(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.pauta_lote_partial_paths_v1(uuid,uuid) TO service_role;
-- Partial reprint is a specific audited batch artifact. Never consult the
-- unrestricted service path helper on behalf of an unverified caller.
CREATE FUNCTION public.pauta_lote_pdf_read_v1(p_school uuid,p_job uuid,p_turma uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $read$
DECLARE j public.pautas_lote_jobs%ROWTYPE; result jsonb; a jsonb;
BEGIN
 IF auth.uid() IS NULL OR public.klasse_auth_session_live() IS NOT TRUE OR p_school IS DISTINCT FROM public.current_tenant_escola_id() THEN
  RAISE EXCEPTION 'DOCUMENT_SCOPE_FORBIDDEN' USING ERRCODE='42501'; END IF;
 SELECT * INTO j FROM public.pautas_lote_jobs WHERE id=p_job AND escola_id=p_school AND tipo IN ('trimestral','anual') AND status='SUCCESS' AND cancel_requested_at IS NULL;
 IF NOT FOUND THEN RETURN NULL; END IF;
 a:=public.klasse_institutional_membership_authority(p_school);
 IF a->>'user_id' IS DISTINCT FROM auth.uid()::text OR a->>'school_id' IS DISTINCT FROM p_school::text OR NOT coalesce(a->'capabilities' ? 'documents.academic.read',false) THEN
  RAISE EXCEPTION 'DOCUMENT_SCOPE_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF a->>'membership_role'='diretor_pedagogico' THEN
  IF NOT klasse_private.pedagogical_academic_job_read(p_school,p_job) OR NOT klasse_private.pedagogical_document_turma_scope(p_school,j.ano_letivo_id,p_turma,'documents.academic.read',false) THEN
   RAISE EXCEPTION 'DOCUMENT_SCOPE_FORBIDDEN' USING ERRCODE='42501'; END IF;
 ELSIF NOT coalesce(a->>'membership_role' IN ('admin','admin_escola','diretor','secretaria','admin_secretaria','secretaria_financeiro','admin_financeiro'),false)
 OR NOT EXISTS(SELECT 1 FROM public.turmas t WHERE t.id=p_turma AND t.escola_id=p_school AND t.session_id=j.ano_letivo_id AND cc_security.allowed_turma(p_school,p_turma,t.ano_letivo)) THEN
  RAISE EXCEPTION 'DOCUMENT_SCOPE_FORBIDDEN' USING ERRCODE='42501'; END IF;
 SELECT jsonb_build_object('pdf_path',i.pdf_path,'checksum',i.checksum_sha256,'partial',coalesce(o.resultado->>'partial'='true',false)) INTO result
 FROM public.pautas_lote_itens i LEFT JOIN public.balcao_academic_operacoes o ON o.chave=i.id AND o.actor_id=j.created_by
 WHERE i.job_id=j.id AND i.turma_id=p_turma AND i.status='SUCCESS' AND i.checksum_sha256 ~ '^[0-9a-f]{64}$'
 AND (EXISTS(SELECT 1 FROM public.pautas_oficiais p WHERE p.escola_id=p_school AND p.turma_id=i.turma_id AND p.periodo_letivo_id=j.periodo_letivo_id AND p.tipo=j.tipo AND p.status='SUCCESS' AND p.pdf_path=i.pdf_path)
 OR (j.tipo='trimestral' AND o.escola_id=p_school AND o.acao='preparar_publicacao'
 AND o.payload=jsonb_build_object('job_id',j.id,'turma_id',i.turma_id,'periodo_id',j.periodo_letivo_id,'tipo',j.tipo)
 AND o.resultado->>'status'='SUCCESS' AND o.resultado->>'partial'='true' AND o.resultado->>'pdf_path'=i.pdf_path
 AND i.pdf_path=p_school::text||'/'||i.turma_id::text||'/'||j.periodo_letivo_id::text||'/balcao/'||i.id::text||'/'||(o.resultado->>'token')||'.pdf'));

 RETURN result;
END $read$;
REVOKE ALL ON FUNCTION public.pauta_lote_pdf_read_v1(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.pauta_lote_pdf_read_v1(uuid,uuid,uuid) TO authenticated;
-- Existing publication RPC signature and grants retained.
COMMIT;
