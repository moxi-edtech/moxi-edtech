-- Narrow authenticated reservation and canonical document writers.
-- No Storage/RLS relaxation here. The explicit read-policy proposal is separate.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $preflight$ BEGIN
 IF to_regprocedure('public.klasse_pedagogical_document_job_v1(uuid,uuid,text,uuid,uuid[])') IS NOT NULL
 OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.klasse_pedagogical_job_metadata_v1(uuid,uuid,integer)')) IS DISTINCT FROM 'ca11954ae5fd03a9d8e6157a2342e40d'
 OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('internal.pauta_lote_scope_v1(uuid,uuid,uuid,uuid,text,uuid,boolean)')) IS DISTINCT FROM '8c93cef0ac72ea0985bcab8f43f67ecb'
 OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.documento_final_lote_item(uuid,uuid,uuid,text)')) IS DISTINCT FROM '4631d7c4db889eb3b11e454b64bdea2c'
 OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('klasse_private.pedagogical_academic_job_read(uuid,uuid)')) IS DISTINCT FROM '777b389ce2cb5135a32b76f99f83e74a'
 THEN RAISE EXCEPTION 'PEDAGOGICAL_DOCUMENT_BASELINE_CHANGED'; END IF;
END $preflight$;

CREATE FUNCTION klasse_private.pedagogical_document_turma_scope(p_school uuid,p_year uuid,p_turma uuid,p_cap text,p_active boolean)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $scope$
 SELECT coalesce(p_school=public.current_tenant_escola_id()
  AND p_cap IN ('documents.academic.read','documents.academic.issue')
  AND a->>'user_id'=auth.uid()::text AND a->>'school_id'=p_school::text
  AND a->>'membership_role'='diretor_pedagogico' AND a->'capabilities' ? p_cap
  AND EXISTS(SELECT 1 FROM public.turmas t JOIN public.anos_letivos y ON y.id=t.session_id AND y.escola_id=t.escola_id
   WHERE t.id=p_turma AND t.escola_id=p_school AND y.id=p_year AND t.ano_letivo_id=y.id AND t.ano_letivo=y.ano
    AND cc_security.allowed_turma(t.escola_id,t.id,t.ano_letivo)
    AND (NOT p_active OR (y.ativo AND y.arquivado_em IS NULL AND t.status_validacao='ativo'))),false)
 FROM (SELECT public.klasse_institutional_membership_authority(p_school) a) q
$scope$;
REVOKE ALL ON FUNCTION klasse_private.pedagogical_document_turma_scope(uuid,uuid,uuid,text,boolean) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION klasse_private.pedagogical_document_turma_scope(uuid,uuid,uuid,text,boolean) TO authenticated;

CREATE FUNCTION klasse_private.is_trusted_document_job(p_job uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $marker$
 SELECT EXISTS(SELECT 1 FROM public.pautas_lote_jobs WHERE id=p_job AND idempotency_key LIKE 'pedagogical-doc-v1:%')
$marker$;
REVOKE ALL ON FUNCTION klasse_private.is_trusted_document_job(uuid) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION klasse_private.is_trusted_document_job(uuid) TO authenticated;

CREATE FUNCTION klasse_private.guard_trusted_document_metadata()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $guard$
BEGIN
 IF current_user IN ('authenticated','anon') THEN
  IF TG_TABLE_NAME='pautas_lote_jobs' THEN
   IF TG_OP<>'INSERT' THEN
    IF OLD.idempotency_key LIKE 'pedagogical-doc-v1:%' THEN RAISE EXCEPTION 'DOCUMENT_METADATA_FORBIDDEN' USING ERRCODE='42501'; END IF;
   END IF;
   IF TG_OP<>'DELETE' THEN
    IF NEW.idempotency_key LIKE 'pedagogical-doc-v1:%' THEN RAISE EXCEPTION 'DOCUMENT_METADATA_FORBIDDEN' USING ERRCODE='42501'; END IF;
   END IF;
  ELSE
   IF TG_OP<>'INSERT' THEN
    IF klasse_private.is_trusted_document_job(OLD.job_id) THEN RAISE EXCEPTION 'DOCUMENT_METADATA_FORBIDDEN' USING ERRCODE='42501'; END IF;
   END IF;
   IF TG_OP<>'DELETE' THEN
    IF klasse_private.is_trusted_document_job(NEW.job_id) THEN RAISE EXCEPTION 'DOCUMENT_METADATA_FORBIDDEN' USING ERRCODE='42501'; END IF;
   END IF;
  END IF;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $guard$;
REVOKE ALL ON FUNCTION klasse_private.guard_trusted_document_metadata() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER trg_guard_trusted_document_metadata BEFORE INSERT OR UPDATE OR DELETE ON public.pautas_lote_jobs
 FOR EACH ROW EXECUTE FUNCTION klasse_private.guard_trusted_document_metadata();
CREATE TRIGGER trg_guard_trusted_document_metadata BEFORE INSERT OR UPDATE OR DELETE ON public.pautas_lote_itens
 FOR EACH ROW EXECUTE FUNCTION klasse_private.guard_trusted_document_metadata();

CREATE FUNCTION klasse_private.guard_trusted_document_concurrency()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $lock$
BEGIN
 IF NEW.status<>'PROCESSING' THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' AND OLD.status='PROCESSING' THEN RETURN NEW; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('academic_docs:'||NEW.escola_id::text,0));
 IF EXISTS(SELECT 1 FROM public.pautas_lote_jobs j WHERE j.escola_id=NEW.escola_id AND j.id<>NEW.id AND j.status='PROCESSING'
  AND (j.idempotency_key LIKE 'pedagogical-doc-v1:%' OR NEW.idempotency_key LIKE 'pedagogical-doc-v1:%'))
 THEN RAISE EXCEPTION 'DOCUMENT_ACTIVE_JOB' USING ERRCODE='23505'; END IF;
 RETURN NEW;
END $lock$;
REVOKE ALL ON FUNCTION klasse_private.guard_trusted_document_concurrency() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER trg_guard_trusted_document_concurrency BEFORE INSERT OR UPDATE OF status ON public.pautas_lote_jobs
 FOR EACH ROW EXECUTE FUNCTION klasse_private.guard_trusted_document_concurrency();

CREATE FUNCTION public.klasse_pedagogical_document_job_v1(p_school uuid,p_year uuid,p_tipo text,p_period uuid,p_turmas uuid[])
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $reserve$
DECLARE v_type text; v_period uuid:=p_period; v_ids uuid[]; v_turma uuid; j public.pautas_lote_jobs%ROWTYPE; y public.anos_letivos%ROWTYPE; v_key text;
BEGIN
 IF p_tipo IS NULL OR p_tipo NOT IN ('trimestral','anual','boletim_trimestral','certificado')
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
 v_key:='pedagogical-doc-v1:'||auth.uid()::text||':'||p_year::text||':'||p_tipo||':'||coalesce(v_period::text,'none')||':'||array_to_string(v_ids,',');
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
REVOKE ALL ON FUNCTION public.klasse_pedagogical_document_job_v1(uuid,uuid,text,uuid,uuid[]) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_pedagogical_document_job_v1(uuid,uuid,text,uuid,uuid[]) TO authenticated;

CREATE FUNCTION public.klasse_pedagogical_document_verify_v1(p_school uuid,p_job uuid,p_turma uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $verify$
 SELECT coalesce(EXISTS(SELECT 1 FROM public.pautas_lote_jobs j WHERE j.id=p_job AND j.escola_id=p_school
  AND j.created_by=auth.uid() AND j.idempotency_key LIKE 'pedagogical-doc-v1:%'
  AND j.status='PROCESSING' AND j.cancel_requested_at IS NULL
  AND j.tipo IN ('trimestral','anual','boletim_trimestral','certificado')
  AND EXISTS(SELECT 1 FROM public.pautas_lote_itens i WHERE i.job_id=j.id AND i.turma_id=p_turma)
  AND NOT EXISTS(SELECT 1 FROM public.pautas_lote_itens i WHERE i.job_id=j.id
    AND NOT klasse_private.pedagogical_document_turma_scope(j.escola_id,j.ano_letivo_id,i.turma_id,'documents.academic.issue',j.tipo<>'certificado'))
  AND klasse_private.pedagogical_document_turma_scope(j.escola_id,j.ano_letivo_id,p_turma,'documents.academic.issue',j.tipo<>'certificado')),false)
$verify$;
REVOKE ALL ON FUNCTION public.klasse_pedagogical_document_verify_v1(uuid,uuid,uuid) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_pedagogical_document_verify_v1(uuid,uuid,uuid) TO authenticated;

CREATE FUNCTION public.klasse_pedagogical_document_job_action_v1(p_school uuid,p_job uuid,p_action text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $action$
DECLARE j public.pautas_lote_jobs%ROWTYPE; v_turma uuid; v_ids uuid[];
BEGIN
 IF p_action IS NULL OR p_action NOT IN ('cancel','reprocess') THEN RAISE EXCEPTION 'DOCUMENT_ACTION_INVALID' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('academic_docs:'||p_school::text,0));
 SELECT * INTO j FROM public.pautas_lote_jobs WHERE id=p_job AND escola_id=p_school AND created_by=auth.uid()
   AND idempotency_key LIKE 'pedagogical-doc-v1:%' FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM public.pautas_lote_itens WHERE job_id=j.id) THEN RAISE EXCEPTION 'DOCUMENT_SCOPE_FORBIDDEN' USING ERRCODE='42501'; END IF;
 FOR v_turma IN SELECT turma_id FROM public.pautas_lote_itens WHERE job_id=j.id ORDER BY turma_id LOOP
  IF NOT klasse_private.pedagogical_document_turma_scope(j.escola_id,j.ano_letivo_id,v_turma,'documents.academic.issue',j.tipo<>'certificado') THEN
   RAISE EXCEPTION 'DOCUMENT_SCOPE_FORBIDDEN' USING ERRCODE='42501'; END IF;
 END LOOP;
 IF p_action='cancel' THEN
  IF j.status<>'PROCESSING' THEN RAISE EXCEPTION 'DOCUMENT_JOB_STATE_INVALID' USING ERRCODE='23514'; END IF;
  UPDATE public.pautas_lote_jobs SET cancel_requested_at=clock_timestamp(),updated_by=auth.uid() WHERE id=j.id;
 ELSE
  IF j.status<>'FAILED' THEN RAISE EXCEPTION 'DOCUMENT_JOB_STATE_INVALID' USING ERRCODE='23514'; END IF;
  SELECT array_agg(turma_id ORDER BY turma_id) INTO v_ids FROM public.pautas_lote_itens WHERE job_id=j.id AND status='FAILED';
  IF coalesce(cardinality(v_ids),0)=0 THEN RAISE EXCEPTION 'DOCUMENT_NO_FAILED_ITEMS' USING ERRCODE='23514'; END IF;
  UPDATE public.pautas_lote_itens SET status='QUEUED',error_message=NULL WHERE job_id=j.id AND turma_id=ANY(v_ids);
  UPDATE public.pautas_lote_jobs SET status='PROCESSING',cancel_requested_at=NULL,error_message=NULL,updated_by=auth.uid(),
   processed=(SELECT count(*) FROM public.pautas_lote_itens WHERE job_id=j.id AND status='SUCCESS'),
   success_count=(SELECT count(*) FROM public.pautas_lote_itens WHERE job_id=j.id AND status='SUCCESS'),failed_count=0 WHERE id=j.id;
 END IF;
 INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details)
 VALUES(p_school,auth.uid(),CASE p_action WHEN 'cancel' THEN 'DOCUMENT_BATCH_CANCEL_REQUESTED' ELSE 'DOCUMENT_BATCH_REPROCESS_REQUESTED' END,'pautas_lote_jobs',j.id::text,'direccao',jsonb_build_object('turma_ids',v_ids));
 RETURN jsonb_build_object('job_id',j.id,'tipo',j.tipo,'documento_tipo',j.documento_tipo,'periodo_letivo_id',j.periodo_letivo_id,
  'ano_letivo_id',j.ano_letivo_id,'turma_ids',coalesce(to_jsonb(v_ids),'[]'::jsonb),'dispatch',p_action='reprocess');
END $action$;
REVOKE ALL ON FUNCTION public.klasse_pedagogical_document_job_action_v1(uuid,uuid,text) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_pedagogical_document_job_action_v1(uuid,uuid,text) TO authenticated;

-- Reuse the canonical publication engine. Authenticated entry is strictly DP,
-- exact actor + protected reservation; legacy machine callers keep their guard.
CREATE OR REPLACE FUNCTION internal.pauta_lote_scope_v1(p_job uuid, p_school uuid, p_turma uuid, p_period uuid, p_tipo text, p_actor uuid, p_cleanup boolean DEFAULT false)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE j public.pautas_lote_jobs%ROWTYPE; i public.pautas_lote_itens%ROWTYPE; v_dp boolean;
BEGIN
 v_dp:=auth.role()='authenticated' AND auth.uid()=p_actor AND public.klasse_pedagogical_document_verify_v1(p_school,p_job,p_turma);
 IF auth.role() IS DISTINCT FROM 'service_role' AND NOT coalesce(v_dp,false) THEN
  RAISE EXCEPTION 'DOCUMENT_BATCH_ACTOR_FORBIDDEN' USING ERRCODE='42501'; END IF;
 -- Installation is inert until the coordinated cutover. Never use job authority with legacy direct writers enabled.
 IF NOT internal.matricula_curricular_enabled_v1() OR EXISTS (
  SELECT 1 FROM unnest(ARRAY['anon','authenticated','service_role']) AS r(role_name)
  WHERE has_table_privilege(r.role_name,'public.pautas_oficiais','INSERT,UPDATE,DELETE,TRUNCATE')
 ) THEN RAISE EXCEPTION 'DOCUMENT_BATCH_CUTOVER_REQUIRED' USING ERRCODE='55000'; END IF;
 IF p_actor IS NULL OR p_tipo IS NULL OR p_tipo NOT IN('anual','trimestral') THEN RAISE EXCEPTION 'DOCUMENT_BATCH_SCOPE' USING ERRCODE='42501'; END IF;
 SELECT * INTO j FROM public.pautas_lote_jobs WHERE id=p_job AND escola_id=p_school AND tipo=p_tipo AND periodo_letivo_id=p_period FOR UPDATE;
 IF NOT FOUND OR (NOT p_cleanup AND (j.status<>'PROCESSING' OR j.cancel_requested_at IS NOT NULL)) THEN RAISE EXCEPTION 'DOCUMENT_BATCH_SCOPE' USING ERRCODE='42501'; END IF;
 SELECT * INTO i FROM public.pautas_lote_itens WHERE job_id=j.id AND turma_id=p_turma FOR UPDATE;
 IF NOT FOUND OR (NOT p_cleanup AND i.status<>'PROCESSING') THEN RAISE EXCEPTION 'DOCUMENT_BATCH_SCOPE' USING ERRCODE='42501'; END IF;
 -- Actor comes from the signed server event, never job.created_by or client JSON.
 -- Revalidate authorization at every successful operation, not a cached role.
 IF NOT p_cleanup AND NOT coalesce(v_dp,false) AND NOT EXISTS(SELECT 1 FROM public.escola_users eu
 JOIN auth.users u ON u.id=eu.user_id
 JOIN public.profiles pr ON pr.user_id=u.id AND pr.deleted_at IS NULL
 WHERE eu.escola_id=p_school AND eu.user_id=p_actor AND (u.banned_until IS NULL OR u.banned_until<=now())
 AND eu.papel::text IN('admin','admin_escola','diretor','secretaria','admin_secretaria','secretaria_financeiro'))
 THEN RAISE EXCEPTION 'DOCUMENT_BATCH_ACTOR_REVOKED' USING ERRCODE='42501'; END IF;
 -- Exact year and canonical trimester, including annual closing period.
 PERFORM 1 FROM public.turmas t JOIN public.periodos_letivos p ON p.id=p_period AND p.escola_id=t.escola_id AND p.ano_letivo_id=t.session_id
 JOIN public.anos_letivos y ON y.id=t.session_id AND y.escola_id=t.escola_id
 WHERE t.id=p_turma AND t.escola_id=p_school AND (p_cleanup OR y.ativo)
 AND p.tipo::text='TRIMESTRE' AND p.numero BETWEEN 1 AND 3 AND (p_tipo<>'anual' OR p.numero=3)
 FOR UPDATE OF t NOWAIT FOR SHARE OF p,y NOWAIT;
 IF NOT FOUND THEN RAISE EXCEPTION 'DOCUMENT_BATCH_PERIOD_SCOPE' USING ERRCODE='23514'; END IF;
 RETURN i.id;
END $function$
;
GRANT EXECUTE ON FUNCTION public.pauta_lote_publicacao_v1(uuid,uuid,uuid,uuid,text,uuid,text,uuid),public.pauta_lote_curricular_v1(uuid,uuid,uuid,uuid,text,uuid,uuid[]) TO authenticated;
CREATE OR REPLACE FUNCTION public.documento_final_lote_item(p_job_id uuid, p_turma_id uuid, p_matricula_id uuid, p_tipo text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_job record; v_m record; v_dp boolean:=auth.role()='authenticated';
BEGIN
  IF NOT coalesce(v_dp,false) AND coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'role',current_setting('request.jwt.claim.role',true)) IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'AUTH_FORBIDDEN' USING ERRCODE='42501'; END IF;
  IF p_tipo IS NULL OR p_tipo NOT IN ('certificado','boletim_trimestral') THEN RAISE EXCEPTION 'DOCUMENT_TYPE_INVALID' USING ERRCODE='22023'; END IF;
  SELECT j.escola_id,j.created_by,j.ano_letivo_id INTO v_job FROM public.pautas_lote_jobs j
    JOIN public.pautas_lote_itens i ON i.job_id=j.id AND i.turma_id=p_turma_id
    WHERE j.id=p_job_id AND j.tipo=p_tipo AND j.status='PROCESSING' AND j.cancel_requested_at IS NULL;
  IF v_dp AND (auth.uid() IS DISTINCT FROM v_job.created_by OR NOT public.klasse_pedagogical_document_verify_v1(v_job.escola_id,p_job_id,p_turma_id)) THEN
   RAISE EXCEPTION 'BATCH_AUTH_FORBIDDEN' USING ERRCODE='42501'; END IF;
  IF v_job.created_by IS NULL OR (NOT coalesce(v_dp,false) AND NOT EXISTS (SELECT 1 FROM public.escola_users u WHERE u.escola_id=v_job.escola_id AND u.user_id=v_job.created_by
    AND u.papel IN ('secretaria','secretaria_financeiro','admin_financeiro','admin_secretaria','admin','admin_escola','staff_admin','diretor'))) THEN RAISE EXCEPTION 'BATCH_AUTH_FORBIDDEN' USING ERRCODE='42501'; END IF;
  SELECT m.aluno_id,m.session_id INTO v_m FROM public.matriculas m JOIN public.turmas t ON t.id=m.turma_id AND t.escola_id=m.escola_id AND t.session_id=m.session_id
    WHERE m.id=p_matricula_id AND m.escola_id=v_job.escola_id AND t.id=p_turma_id AND m.status IN ('concluido','reprovado');
  IF v_m.session_id IS NULL OR (v_dp AND v_m.session_id IS DISTINCT FROM v_job.ano_letivo_id) THEN RAISE EXCEPTION 'BATCH_ENROLLMENT_INVALID' USING ERRCODE='42501'; END IF;
  RETURN public._documento_final_persistir(v_job.escola_id,v_m.aluno_id,v_m.session_id,p_matricula_id,p_tipo,v_job.created_by,false);
END;
$function$
;
GRANT EXECUTE ON FUNCTION public.documento_final_lote_item(uuid,uuid,uuid,text) TO authenticated;

CREATE OR REPLACE FUNCTION klasse_private.pedagogical_academic_job_read(p_school uuid,p_job uuid)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $read$
BEGIN
 RETURN coalesce(EXISTS(SELECT 1 FROM public.pautas_lote_jobs j
  WHERE j.id=p_job AND j.escola_id=p_school
   AND j.documento_tipo=CASE j.tipo WHEN 'trimestral' THEN 'pauta_trimestral' WHEN 'anual' THEN 'pauta_anual'
    WHEN 'boletim_trimestral' THEN 'boletim_trimestral' WHEN 'certificado' THEN 'certificado' WHEN 'attendance' THEN 'mapa_frequencia' END
   AND (j.periodo_letivo_id IS NULL OR EXISTS(SELECT 1 FROM public.periodos_letivos p WHERE p.id=j.periodo_letivo_id AND p.escola_id=j.escola_id AND p.ano_letivo_id=j.ano_letivo_id))
   AND EXISTS(SELECT 1 FROM public.pautas_lote_itens i WHERE i.job_id=j.id)
   AND NOT EXISTS(SELECT 1 FROM public.pautas_lote_itens i WHERE i.job_id=j.id
    AND NOT klasse_private.pedagogical_document_turma_scope(j.escola_id,j.ano_letivo_id,i.turma_id,'documents.academic.read',false))),false);
END $read$;

-- Filenames are worker-owned metadata; return only a verified fixed ZIP path.
CREATE FUNCTION klasse_private.pedagogical_document_artifact_ready(p_school uuid,p_job uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $ready$
 SELECT EXISTS(SELECT 1 FROM public.pautas_lote_jobs j WHERE j.id=p_job AND j.escola_id=p_school
  AND j.idempotency_key LIKE 'pedagogical-doc-v1:%' AND j.status='SUCCESS'
  AND j.zip_path=p_school::text||'/'||p_job::text||'/documentos_oficiais_'||j.tipo||'.zip'
  AND j.manifest_path=p_school::text||'/'||p_job::text||'/manifest.json'
  AND j.zip_checksum_sha256 ~ '^[0-9a-f]{64}$')
$ready$;
REVOKE ALL ON FUNCTION klasse_private.pedagogical_document_artifact_ready(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.klasse_pedagogical_document_artifact_v1(p_school uuid,p_job uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $artifact$
DECLARE j public.pautas_lote_jobs%ROWTYPE;
BEGIN
 IF NOT klasse_private.pedagogical_academic_job_read(p_school,p_job) THEN
  RAISE EXCEPTION 'DOCUMENT_SCOPE_FORBIDDEN' USING ERRCODE='42501'; END IF;
 SELECT * INTO j FROM public.pautas_lote_jobs WHERE id=p_job AND escola_id=p_school;
 IF j.idempotency_key NOT LIKE 'pedagogical-doc-v1:%' OR j.status<>'SUCCESS'
  OR j.zip_path IS DISTINCT FROM p_school::text||'/'||p_job::text||'/documentos_oficiais_'||j.tipo||'.zip'
  OR j.manifest_path IS DISTINCT FROM p_school::text||'/'||p_job::text||'/manifest.json'
  OR j.zip_checksum_sha256 IS NULL OR j.zip_checksum_sha256 !~ '^[0-9a-f]{64}$' THEN
  RAISE EXCEPTION 'DOCUMENT_ARTIFACT_NOT_READY' USING ERRCODE='55000'; END IF;
 RETURN jsonb_build_object('id',j.id,'status',j.status,'zip_path',j.zip_path,'manifest_path',j.manifest_path,
  'zip_checksum_sha256',j.zip_checksum_sha256,'documento_tipo',j.documento_tipo);
END $artifact$;
REVOKE ALL ON FUNCTION public.klasse_pedagogical_document_artifact_v1(uuid,uuid) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_pedagogical_document_artifact_v1(uuid,uuid) TO authenticated;

-- Only this boolean enters the proposed Storage SELECT policies. It cannot
-- grant INSERT/UPDATE/DELETE or return personal data and is not a signed URL.
CREATE FUNCTION klasse_private.pedagogical_document_storage_scope(p_bucket text,p_name text)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $storage$
DECLARE j public.pautas_lote_jobs%ROWTYPE; v_school uuid:=public.current_tenant_escola_id();
BEGIN
 IF p_bucket NOT IN ('pautas_zip','pautas_oficiais_fechadas') OR v_school IS NULL OR p_name IS NULL
 OR split_part(p_name,'/',1)<>v_school::text THEN RETURN false; END IF;
 FOR j IN SELECT * FROM public.pautas_lote_jobs q WHERE q.escola_id=v_school
   AND q.idempotency_key LIKE 'pedagogical-doc-v1:%'
   AND (q.zip_path=p_name OR q.manifest_path=p_name OR EXISTS(SELECT 1 FROM public.pautas_lote_itens i WHERE i.job_id=q.id AND i.pdf_path=p_name))
 LOOP
  IF NOT klasse_private.pedagogical_academic_job_read(v_school,j.id) THEN CONTINUE; END IF;
  IF p_bucket='pautas_zip' AND j.status='SUCCESS' AND j.zip_checksum_sha256 ~ '^[0-9a-f]{64}$'
   AND j.zip_path=v_school::text||'/'||j.id::text||'/documentos_oficiais_'||j.tipo||'.zip'
   AND j.manifest_path=v_school::text||'/'||j.id::text||'/manifest.json'
   AND p_name IN (j.zip_path,j.manifest_path) THEN RETURN true; END IF;
  IF p_bucket='pautas_oficiais_fechadas' AND EXISTS(
   SELECT 1 FROM public.pautas_lote_itens i WHERE i.job_id=j.id AND i.pdf_path=p_name AND i.status='SUCCESS'
    AND i.checksum_sha256 ~ '^[0-9a-f]{64}$'
    AND ((j.tipo='certificado' AND p_name=v_school::text||'/'||j.id::text||'/'||i.turma_id::text||'/certificado.pdf')
     OR (j.tipo='boletim_trimestral' AND p_name=v_school::text||'/'||j.id::text||'/'||i.turma_id::text||'/boletim.pdf')
     OR (j.tipo IN ('trimestral','anual') AND EXISTS(SELECT 1 FROM public.pautas_oficiais po
       WHERE po.escola_id=j.escola_id AND po.turma_id=i.turma_id AND po.periodo_letivo_id=j.periodo_letivo_id
        AND po.tipo=j.tipo AND po.status='SUCCESS' AND po.pdf_path=p_name
        AND p_name LIKE v_school::text||'/'||i.turma_id::text||'/'||j.periodo_letivo_id::text||'/%')))
  ) THEN RETURN true; END IF;
 END LOOP;
 RETURN false;
END $storage$;
REVOKE ALL ON FUNCTION klasse_private.pedagogical_document_storage_scope(text,text) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION klasse_private.pedagogical_document_storage_scope(text,text) TO authenticated;
CREATE OR REPLACE FUNCTION public.klasse_pedagogical_job_metadata_v1(p_school uuid, p_job uuid DEFAULT NULL::uuid, p_offset integer DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE a jsonb; result jsonb; job jsonb; items jsonb; more boolean;
BEGIN
 a:=klasse_private.institutional_membership_authority(p_school);
 IF auth.uid() IS NULL OR p_school IS NULL OR p_school IS DISTINCT FROM public.current_tenant_escola_id()
 OR a->>'user_id' IS DISTINCT FROM auth.uid()::text OR a->>'school_id' IS DISTINCT FROM p_school::text
 OR a->>'membership_role' IS DISTINCT FROM 'diretor_pedagogico'
 OR NOT coalesce(a->'capabilities' ? 'documents.academic.read',false)
 THEN RAISE EXCEPTION 'PEDAGOGICAL_JOB_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 499950 OR (p_job IS NULL AND p_offset<>0)
 THEN RAISE EXCEPTION 'PEDAGOGICAL_JOB_FILTER_INVALID' USING ERRCODE='22023'; END IF;
 IF p_job IS NULL THEN
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',j.id,'tipo',j.tipo,'documento_tipo',j.documento_tipo,
   'ano_letivo_id',j.ano_letivo_id,'periodo_letivo_id',j.periodo_letivo_id,'status',j.status,
   'total_turmas',j.total_turmas,'processed',j.processed,'success_count',j.success_count,
   'failed_count',j.failed_count,'created_at',j.created_at,'download_available',klasse_private.pedagogical_document_artifact_ready(p_school,j.id),'itens',coalesce((
    SELECT jsonb_agg(jsonb_build_object('turma_id',i.turma_id,'status',i.status) ORDER BY i.id)
    FROM (SELECT id,turma_id,status FROM public.pautas_lote_itens WHERE job_id=j.id ORDER BY id LIMIT 50) i
   ),'[]'::jsonb)) ORDER BY j.created_at DESC,j.id),'[]'::jsonb) INTO result
   FROM (SELECT * FROM public.pautas_lote_jobs q WHERE q.escola_id=p_school
    AND klasse_private.pedagogical_academic_job_read(p_school,q.id) ORDER BY q.created_at DESC,q.id LIMIT 20) j;
  RETURN jsonb_build_object('items',result);
 END IF;
 SELECT jsonb_build_object('id',j.id,'tipo',j.tipo,'documento_tipo',j.documento_tipo,'ano_letivo_id',j.ano_letivo_id,
 'periodo_letivo_id',j.periodo_letivo_id,'status',j.status,'total_turmas',j.total_turmas,'processed',j.processed,
 'success_count',j.success_count,'failed_count',j.failed_count,'created_at',j.created_at,'updated_at',j.updated_at,'download_available',klasse_private.pedagogical_document_artifact_ready(p_school,j.id))
 INTO job FROM public.pautas_lote_jobs j WHERE j.id=p_job AND j.escola_id=p_school
 AND klasse_private.pedagogical_academic_job_read(p_school,j.id);
 IF job IS NULL THEN RETURN NULL; END IF;
 WITH rows AS (SELECT i.id,i.turma_id,i.status,i.retry_count,i.updated_at FROM public.pautas_lote_itens i
 WHERE i.job_id=p_job ORDER BY i.updated_at DESC,i.id LIMIT 51 OFFSET p_offset),
 numbered AS (SELECT *,row_number() OVER(ORDER BY updated_at DESC,id) rn FROM rows)
 SELECT coalesce(jsonb_agg(to_jsonb(n)-'rn' ORDER BY rn) FILTER(WHERE rn<=50),'[]'::jsonb),count(*)>50 INTO items,more FROM numbered n;
 RETURN jsonb_build_object('job',job||jsonb_build_object('itens',items),'page',jsonb_build_object('offset',p_offset,'limit',50,'nextOffset',CASE WHEN more THEN p_offset+50 END));
END $function$
;
NOTIFY pgrst,'reload schema';
COMMIT;
