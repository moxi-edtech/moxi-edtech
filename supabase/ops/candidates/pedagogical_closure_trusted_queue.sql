-- Forward-only candidate. New narrow RPCs and triggers, no RLS/ACL changes
-- on existing tables. Requires the existing direct-write fence.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $preflight$ BEGIN
 IF to_regprocedure('klasse_private.guard_pedagogical_closure_queue_write()') IS NULL
 OR to_regprocedure('klasse_private.pedagogical_closure_scope(uuid,uuid,uuid[],uuid[])') IS NULL
 OR to_regprocedure('public.klasse_pedagogical_closure_reserve_v1(uuid,uuid,text,uuid,uuid[],text)') IS NOT NULL
 OR EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND policyname IN
 ('pedagogical_closure_jobs_insert','pedagogical_closure_jobs_update','pedagogical_closure_steps_insert'))
 THEN RAISE EXCEPTION 'TRUSTED_CLOSURE_QUEUE_BASELINE_CHANGED'; END IF;
END $preflight$;

CREATE FUNCTION klasse_private.is_trusted_closure_run(p_run uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $f$
 SELECT EXISTS(SELECT 1 FROM public.fechamento_academico_jobs
  WHERE run_id=p_run AND parametros->>'queue_authority'='pedagogical_worker_v1')
$f$;
REVOKE ALL ON FUNCTION klasse_private.is_trusted_closure_run(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_private.is_trusted_closure_run(uuid) TO authenticated;

-- The reservation marker can be set only by the checked RPC. Even a legacy
-- school administrator cannot forge state or step evidence of a trusted run.
CREATE FUNCTION klasse_private.guard_trusted_closure_metadata()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $f$
BEGIN
 IF current_user IN ('authenticated','anon') THEN
  IF TG_TABLE_NAME='fechamento_academico_jobs' THEN
   IF TG_OP<>'INSERT' THEN
    IF OLD.parametros->>'queue_authority'='pedagogical_worker_v1' THEN
     RAISE EXCEPTION 'TRUSTED_CLOSURE_METADATA_FORBIDDEN' USING ERRCODE='42501'; END IF;
   END IF;
   IF TG_OP<>'DELETE' THEN
    IF NEW.parametros->>'queue_authority'='pedagogical_worker_v1' THEN
     RAISE EXCEPTION 'TRUSTED_CLOSURE_METADATA_FORBIDDEN' USING ERRCODE='42501'; END IF;
   END IF;
  ELSE
   IF TG_OP<>'INSERT' THEN
    IF klasse_private.is_trusted_closure_run(OLD.run_id) THEN
     RAISE EXCEPTION 'TRUSTED_CLOSURE_METADATA_FORBIDDEN' USING ERRCODE='42501'; END IF;
   END IF;
   IF TG_OP<>'DELETE' THEN
    IF klasse_private.is_trusted_closure_run(NEW.run_id) THEN
     RAISE EXCEPTION 'TRUSTED_CLOSURE_METADATA_FORBIDDEN' USING ERRCODE='42501'; END IF;
   END IF;
  END IF;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $f$;
REVOKE ALL ON FUNCTION klasse_private.guard_trusted_closure_metadata() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER trg_01_guard_trusted_closure_metadata BEFORE INSERT OR UPDATE OR DELETE
 ON public.fechamento_academico_jobs FOR EACH ROW EXECUTE FUNCTION klasse_private.guard_trusted_closure_metadata();
CREATE TRIGGER trg_01_guard_trusted_closure_metadata BEFORE INSERT OR UPDATE OR DELETE
 ON public.fechamento_academico_job_steps FOR EACH ROW EXECUTE FUNCTION klasse_private.guard_trusted_closure_metadata();

-- Shared school lock on insert/reopen, including the existing legacy path.
-- SECURITY DEFINER so the competing job is visible regardless of caller RLS.
CREATE FUNCTION klasse_private.guard_trusted_closure_concurrency()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
BEGIN
 IF TG_OP='UPDATE' THEN
  IF NEW.estado<>'PENDING_VALIDATION' OR OLD.estado='PENDING_VALIDATION' THEN RETURN NEW; END IF;
 END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('academic_closure_queue:'||NEW.escola_id::text,0));
 IF EXISTS(SELECT 1 FROM public.fechamento_academico_jobs j
  WHERE j.escola_id=NEW.escola_id AND j.run_id<>NEW.run_id
   AND j.estado IN ('PENDING_VALIDATION','CLOSING_PERIOD','FINALIZING_ENROLLMENTS','GENERATING_HISTORY','OPENING_NEXT_PERIOD')
   AND (NEW.parametros->>'queue_authority'='pedagogical_worker_v1' OR j.parametros->>'queue_authority'='pedagogical_worker_v1'))
 THEN RAISE EXCEPTION 'TRUSTED_CLOSURE_ACTIVE_RUN' USING ERRCODE='23505'; END IF;
 RETURN NEW;
END $f$;
REVOKE ALL ON FUNCTION klasse_private.guard_trusted_closure_concurrency() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER trg_02_guard_trusted_closure_concurrency BEFORE INSERT OR UPDATE OF estado
 ON public.fechamento_academico_jobs FOR EACH ROW EXECUTE FUNCTION klasse_private.guard_trusted_closure_concurrency();

-- Authoritative class set, including rows hidden by caller RLS. A worker
-- cannot turn a partial visible projection into an entire-school result.
CREATE FUNCTION klasse_private.trusted_closure_classes(p_school uuid,p_year uuid)
RETURNS uuid[] LANGUAGE sql STABLE SET search_path='' AS $f$
 SELECT coalesce(array_agg(t.id ORDER BY t.id),'{}'::uuid[]) FROM public.turmas t
 WHERE t.escola_id=p_school AND t.session_id=p_year
$f$;
REVOKE ALL ON FUNCTION klasse_private.trusted_closure_classes(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
-- The existing unique key represents the entire school period, not a subset.
-- User may request the entire scope explicitly or omit turmas. No arbitrary
-- params, critical exceptions, actor, state, or matrícula list can be supplied.
CREATE FUNCTION public.klasse_pedagogical_closure_reserve_v1(
 p_school uuid,p_year uuid,p_kind text,p_period uuid,p_turmas uuid[],p_motivo text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE j public.fechamento_academico_jobs%ROWTYPE; a uuid:=auth.uid(); v_key text; v_classes uuid[];
BEGIN
 IF a IS NULL OR NOT klasse_private.pedagogical_closure_scope(p_school,p_year,NULL,NULL) THEN
  RAISE EXCEPTION 'TRUSTED_CLOSURE_SCOPE_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_kind IS NULL OR p_kind NOT IN ('fechar_trimestre','fechar_ano')
 OR (p_kind='fechar_ano' AND p_period IS NOT NULL)
 OR (p_kind='fechar_trimestre' AND NOT EXISTS(SELECT 1 FROM public.periodos_letivos p
  WHERE p.id=p_period AND p.escola_id=p_school AND p.ano_letivo_id=p_year AND p.tipo::text='TRIMESTRE' AND p.offering_id IS NULL))
 OR length(coalesce(p_motivo,''))>500 OR coalesce(cardinality(p_turmas),0)>1000
 OR array_position(p_turmas,NULL::uuid) IS NOT NULL
 THEN RAISE EXCEPTION 'TRUSTED_CLOSURE_REQUEST_INVALID' USING ERRCODE='22023'; END IF;
 IF coalesce(cardinality(p_turmas),0)>0 AND (
  EXISTS(SELECT 1 FROM public.turmas t WHERE t.escola_id=p_school AND t.session_id=p_year AND NOT(t.id=ANY(p_turmas)))
  OR EXISTS(SELECT 1 FROM unnest(p_turmas) v WHERE NOT EXISTS(SELECT 1 FROM public.turmas t WHERE t.id=v AND t.escola_id=p_school AND t.session_id=p_year))
 ) THEN RAISE EXCEPTION 'TRUSTED_CLOSURE_FULL_SCOPE_REQUIRED' USING ERRCODE='22023'; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('academic_closure_queue:'||p_school::text,0));
 v_classes:=klasse_private.trusted_closure_classes(p_school,p_year);
 IF cardinality(v_classes) NOT BETWEEN 1 AND 1000 OR EXISTS(SELECT 1 FROM public.matriculas m
   WHERE m.escola_id=p_school AND m.session_id=p_year AND (m.turma_id IS NULL OR NOT(m.turma_id=ANY(v_classes))))
 THEN RAISE EXCEPTION 'TRUSTED_CLOSURE_INCOMPLETE_SCOPE' USING ERRCODE='23514'; END IF;
 SELECT * INTO j FROM public.fechamento_academico_jobs WHERE escola_id=p_school AND ano_letivo_id=p_year
  AND fechamento_tipo=p_kind AND periodo_letivo_id IS NOT DISTINCT FROM p_period FOR UPDATE;
 IF FOUND THEN
  IF j.executor_user_id IS DISTINCT FROM a OR j.parametros->>'queue_authority' IS DISTINCT FROM 'pedagogical_worker_v1' THEN
   RAISE EXCEPTION 'TRUSTED_CLOSURE_EXISTING_RUN' USING ERRCODE='23505'; END IF;
  RETURN jsonb_build_object('run_id',j.run_id,'estado',j.estado,'dispatch',j.estado='PENDING_VALIDATION' AND j.started_at IS NULL);
 END IF;
 v_key:=p_year::text||':'||coalesce(p_period::text,'ano')||':'||p_kind;
 INSERT INTO public.fechamento_academico_jobs(escola_id,executor_user_id,fechamento_tipo,estado,ano_letivo_id,periodo_letivo_id,
  turma_ids,matricula_ids,parametros,idempotency_key,execution_mode)
 VALUES(p_school,a,p_kind,'PENDING_VALIDATION',p_year,p_period,v_classes,'{}',
  jsonb_build_object('queue_authority','pedagogical_worker_v1','motivo',p_motivo,'approved_critical_keys','[]'::jsonb,'permitir_reaberto_override',false),v_key,'async')
 RETURNING * INTO j;
 INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details)
 VALUES(p_school,a,'FECHAMENTO_ACADEMICO_RESERVED','fechamento_academico_jobs',j.run_id::text,'secretaria',jsonb_build_object('acao',p_kind,'ano_letivo_id',p_year,'periodo_letivo_id',p_period,'scope','school'));
 RETURN jsonb_build_object('run_id',j.run_id,'estado',j.estado,'dispatch',true);
END $f$;
REVOKE ALL ON FUNCTION public.klasse_pedagogical_closure_reserve_v1(uuid,uuid,text,uuid,uuid[],text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_pedagogical_closure_reserve_v1(uuid,uuid,text,uuid,uuid[],text) TO authenticated;

CREATE FUNCTION public.klasse_pedagogical_closure_retry_v1(p_school uuid,p_run uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE j public.fechamento_academico_jobs%ROWTYPE; a uuid:=auth.uid();
BEGIN
 IF NOT klasse_private.has_academic_capability(p_school,'academic.close') THEN
  RAISE EXCEPTION 'TRUSTED_CLOSURE_SCOPE_FORBIDDEN' USING ERRCODE='42501'; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('academic_closure_queue:'||p_school::text,0));
 SELECT * INTO j FROM public.fechamento_academico_jobs WHERE escola_id=p_school AND run_id=p_run AND executor_user_id=a
  AND parametros->>'queue_authority'='pedagogical_worker_v1' FOR UPDATE;
 IF NOT FOUND OR NOT klasse_private.pedagogical_closure_scope(p_school,j.ano_letivo_id,NULL,NULL)
 OR j.turma_ids IS DISTINCT FROM klasse_private.trusted_closure_classes(p_school,j.ano_letivo_id) THEN
  RAISE EXCEPTION 'TRUSTED_CLOSURE_SCOPE_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF j.estado='PENDING_VALIDATION' AND j.started_at IS NULL THEN
  RETURN jsonb_build_object('run_id',j.run_id,'estado',j.estado,'dispatch',true); END IF;
 -- STARTED is enough to block replay: a process may have crashed after a
 -- canonical writer committed but before its DONE audit was written.
 IF j.estado<>'FAILED' OR EXISTS(SELECT 1 FROM public.fechamento_academico_job_steps
   WHERE escola_id=p_school AND run_id=p_run)
 THEN RAISE EXCEPTION 'TRUSTED_CLOSURE_RECONCILIATION_REQUIRED' USING ERRCODE='23514'; END IF;
 UPDATE public.fechamento_academico_jobs SET estado='PENDING_VALIDATION',started_at=NULL,finished_at=NULL,errors='[]',counters='{}' WHERE run_id=p_run AND escola_id=p_school;
 INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details)
 VALUES(p_school,a,'FECHAMENTO_ACADEMICO_RETRY','fechamento_academico_jobs',p_run::text,'secretaria',jsonb_build_object('previous','FAILED'));
 RETURN jsonb_build_object('run_id',p_run,'estado','PENDING_VALIDATION','dispatch',true);
END $f$;
REVOKE ALL ON FUNCTION public.klasse_pedagogical_closure_retry_v1(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_pedagogical_closure_retry_v1(uuid,uuid) TO authenticated;

-- Authenticated worker-side verification before claim. No metadata mutation.
CREATE FUNCTION public.klasse_pedagogical_closure_verify_v1(p_school uuid,p_run uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $f$
 SELECT EXISTS(SELECT 1 FROM public.fechamento_academico_jobs j
 WHERE j.escola_id=p_school AND j.run_id=p_run AND j.executor_user_id=auth.uid()
  AND j.parametros->>'queue_authority'='pedagogical_worker_v1'
  AND j.estado='PENDING_VALIDATION' AND j.started_at IS NULL
  AND cardinality(j.turma_ids) BETWEEN 1 AND 1000 AND cardinality(j.matricula_ids)=0
  AND j.turma_ids=klasse_private.trusted_closure_classes(p_school,j.ano_letivo_id)
  AND NOT EXISTS(SELECT 1 FROM public.matriculas m WHERE m.escola_id=p_school AND m.session_id=j.ano_letivo_id
   AND (m.turma_id IS NULL OR NOT(m.turma_id=ANY(j.turma_ids))))
  AND klasse_private.pedagogical_closure_scope(p_school,j.ano_letivo_id,NULL,NULL))
$f$;
REVOKE ALL ON FUNCTION public.klasse_pedagogical_closure_verify_v1(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_pedagogical_closure_verify_v1(uuid,uuid) TO authenticated;

-- Claim by database clock, not the worker clock. A repeated delivery cannot
-- restart a claimed job, even if the first invocation has not written a step.
CREATE FUNCTION public.klasse_trusted_closure_claim_v1(p_school uuid,p_run uuid,p_actor uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
BEGIN
 UPDATE public.fechamento_academico_jobs j SET started_at=clock_timestamp()
 WHERE j.escola_id=p_school AND j.run_id=p_run AND j.executor_user_id=p_actor
  AND j.parametros->>'queue_authority'='pedagogical_worker_v1'
  AND j.estado='PENDING_VALIDATION' AND j.started_at IS NULL
  AND j.turma_ids=klasse_private.trusted_closure_classes(p_school,j.ano_letivo_id);
 RETURN FOUND;
END $f$;
REVOKE ALL ON FUNCTION public.klasse_trusted_closure_claim_v1(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_trusted_closure_claim_v1(uuid,uuid,uuid) TO service_role;

-- Service-only machine boundary. The trusted worker calls this after the
-- actor-scoped canonical RPCs, not from a human endpoint. Row/step/audit are
-- checked and committed together; never accept a client supplied actor.
CREATE FUNCTION public.klasse_trusted_closure_queue_write_v1(p_school uuid,p_run uuid,p_actor uuid,p_operation text,p_payload jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE j public.fechamento_academico_jobs%ROWTYPE; v_state text; v_stage text; v_status text; v_previous text; v_ids uuid[];
BEGIN
 SELECT * INTO j FROM public.fechamento_academico_jobs WHERE escola_id=p_school AND run_id=p_run AND executor_user_id=p_actor
  AND parametros->>'queue_authority'='pedagogical_worker_v1' FOR UPDATE;
 IF NOT FOUND OR j.started_at IS NULL OR j.estado IN ('DONE','FAILED') OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object'
 THEN RAISE EXCEPTION 'TRUSTED_CLOSURE_WRITE_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_operation='step' THEN
  v_stage:=p_payload->>'etapa'; v_status:=p_payload->>'status';
  IF v_stage IS DISTINCT FROM j.estado OR v_stage NOT IN ('CLOSING_PERIOD','FINALIZING_ENROLLMENTS','GENERATING_HISTORY','OPENING_NEXT_PERIOD')
   OR v_status IS NULL OR v_status NOT IN ('STARTED','DONE','FAILED')
   OR EXISTS(SELECT 1 FROM public.fechamento_academico_job_steps WHERE run_id=p_run AND escola_id=p_school AND etapa=v_stage AND status IN ('DONE','FAILED'))
   OR ((v_status='STARTED')=EXISTS(SELECT 1 FROM public.fechamento_academico_job_steps WHERE run_id=p_run AND escola_id=p_school AND etapa=v_stage AND status='STARTED'))
  THEN RAISE EXCEPTION 'TRUSTED_CLOSURE_STEP_INVALID' USING ERRCODE='23514'; END IF;
  INSERT INTO public.fechamento_academico_job_steps(run_id,escola_id,executor_user_id,etapa,status,contexto,error_message)
  VALUES(p_run,p_school,j.executor_user_id,v_stage,v_status,coalesce(p_payload->'contexto','{}'),p_payload->>'error_message');
  INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details)
  VALUES(p_school,j.executor_user_id,'FECHAMENTO_ACADEMICO_STEP','fechamento_academico_jobs',p_run::text,'secretaria',
   jsonb_build_object('etapa',v_stage,'status',v_status,'contexto',coalesce(p_payload->'contexto','{}'),'error',p_payload->>'error_message'));
 ELSIF p_operation='state' THEN
  v_state:=p_payload->>'estado';
  IF v_state IS NULL OR NOT(
    v_state='FAILED'
    OR (j.estado='PENDING_VALIDATION' AND v_state='CLOSING_PERIOD')
    OR (j.estado='CLOSING_PERIOD' AND ((j.fechamento_tipo='fechar_trimestre' AND v_state='DONE') OR (j.fechamento_tipo='fechar_ano' AND v_state='FINALIZING_ENROLLMENTS')))
    OR (j.fechamento_tipo='fechar_ano' AND ((j.estado='FINALIZING_ENROLLMENTS' AND v_state='GENERATING_HISTORY')
       OR (j.estado='GENERATING_HISTORY' AND v_state='OPENING_NEXT_PERIOD') OR (j.estado='OPENING_NEXT_PERIOD' AND v_state='DONE')))
  ) THEN RAISE EXCEPTION 'TRUSTED_CLOSURE_STATE_INVALID' USING ERRCODE='23514'; END IF;
  IF v_state<>'FAILED' AND j.turma_ids IS DISTINCT FROM klasse_private.trusted_closure_classes(p_school,j.ano_letivo_id)
  THEN RAISE EXCEPTION 'TRUSTED_CLOSURE_SCOPE_CHANGED' USING ERRCODE='23514'; END IF;
  IF v_state NOT IN ('FAILED','CLOSING_PERIOD') AND NOT EXISTS(SELECT 1 FROM public.fechamento_academico_job_steps
   WHERE run_id=p_run AND escola_id=p_school AND etapa=j.estado AND status='DONE')
  THEN RAISE EXCEPTION 'TRUSTED_CLOSURE_STEP_EVIDENCE_REQUIRED' USING ERRCODE='23514'; END IF;
  IF p_payload ? 'matricula_ids' THEN
   IF v_state<>'DONE' OR j.fechamento_tipo<>'fechar_ano' OR jsonb_typeof(p_payload->'matricula_ids') IS DISTINCT FROM 'array'
   THEN RAISE EXCEPTION 'TRUSTED_CLOSURE_ENROLLMENTS_INVALID' USING ERRCODE='23514'; END IF;
   SELECT coalesce(array_agg(v::uuid),'{}') INTO v_ids FROM jsonb_array_elements_text(p_payload->'matricula_ids') v;
   IF array_position(v_ids,NULL::uuid) IS NOT NULL OR cardinality(v_ids)>100000
    OR EXISTS(SELECT 1 FROM unnest(v_ids) v WHERE NOT EXISTS(SELECT 1 FROM public.matriculas m WHERE m.id=v AND m.escola_id=p_school AND m.session_id=j.ano_letivo_id))
   THEN RAISE EXCEPTION 'TRUSTED_CLOSURE_ENROLLMENTS_INVALID' USING ERRCODE='23514'; END IF;
  END IF;
  IF v_state='DONE' AND j.fechamento_tipo='fechar_trimestre' AND EXISTS(
   SELECT 1 FROM unnest(j.turma_ids) t WHERE NOT EXISTS(
    SELECT 1 FROM public.audit_logs l WHERE l.escola_id=p_school AND l.actor_id=j.executor_user_id
     AND l.action='FECHAMENTO_PERIODO' AND l.created_at>=j.started_at
     AND l.entity_id=j.periodo_letivo_id::text AND l.details->>'turma_id'=t::text))
  THEN RAISE EXCEPTION 'TRUSTED_CLOSURE_CANONICAL_PERIOD_EVIDENCE_REQUIRED' USING ERRCODE='23514'; END IF;
  IF v_state='DONE' AND j.fechamento_tipo='fechar_ano' THEN
   IF v_ids IS NULL OR EXISTS(SELECT 1 FROM public.matriculas m
    WHERE m.escola_id=p_school AND m.session_id=j.ano_letivo_id AND NOT(m.id=ANY(v_ids)))
    OR EXISTS(SELECT 1 FROM public.anos_letivos y WHERE y.escola_id=p_school AND y.id=j.ano_letivo_id AND y.ativo)
    OR NOT EXISTS(SELECT 1 FROM public.anos_letivos y JOIN public.anos_letivos src ON src.id=j.ano_letivo_id AND src.escola_id=p_school
      WHERE y.escola_id=p_school AND y.ano=src.ano+1 AND y.ativo)
    OR NOT EXISTS(SELECT 1 FROM public.audit_logs l WHERE l.escola_id=p_school AND l.actor_id=j.executor_user_id
      AND l.action='ANO_LETIVO_CUTOVER_V3' AND l.created_at>=j.started_at AND l.details->>'from_session_id'=j.ano_letivo_id::text)
   THEN RAISE EXCEPTION 'TRUSTED_CLOSURE_CANONICAL_ANNUAL_EVIDENCE_REQUIRED' USING ERRCODE='23514'; END IF;
  END IF;
  UPDATE public.fechamento_academico_jobs SET estado=v_state,
   finished_at=CASE WHEN v_state IN ('DONE','FAILED') THEN clock_timestamp() ELSE NULL END,
   counters=coalesce(p_payload->'counters',j.counters),errors=coalesce(p_payload->'errors',j.errors),
   matricula_ids=coalesce(v_ids,j.matricula_ids)
  WHERE escola_id=p_school AND run_id=p_run;
  INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details)
  VALUES(p_school,j.executor_user_id,CASE WHEN v_state IN ('DONE','FAILED') THEN 'FECHAMENTO_ACADEMICO_FINISHED' ELSE 'FECHAMENTO_ACADEMICO_STATE' END,
    'fechamento_academico_jobs',p_run::text,'secretaria',jsonb_build_object('before',j.estado,'estado_final',v_state,'acao',j.fechamento_tipo));
 ELSE RAISE EXCEPTION 'TRUSTED_CLOSURE_OPERATION_INVALID' USING ERRCODE='22023'; END IF;
END $f$;
REVOKE ALL ON FUNCTION public.klasse_trusted_closure_queue_write_v1(uuid,uuid,uuid,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_trusted_closure_queue_write_v1(uuid,uuid,uuid,text,jsonb) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
