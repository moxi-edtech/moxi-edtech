-- Emergency rollback only: exact patched state required. Existing jobs/artifacts remain untouched.
BEGIN;
SET LOCAL lock_timeout='3s';
DO $verify$ BEGIN
 IF (SELECT md5(pg_get_functiondef(oid)) = '196c022e4b1ed05073f6e135d8069877' AND proowner = 'postgres'::regrole AND proacl::text = '{postgres=X/postgres}' FROM pg_proc WHERE oid=to_regprocedure('internal.med_year_readiness(uuid,uuid)')) IS NOT TRUE
 OR (SELECT md5(pg_get_functiondef(oid)) = '33708005abf517a20b067f666724d708' AND proowner = 'postgres'::regrole AND proacl::text = '{postgres=X/postgres,authenticated=X/postgres}' FROM pg_proc WHERE oid=to_regprocedure('public.klasse_pedagogical_document_job_v1(uuid,uuid,text,uuid,uuid[])')) IS NOT TRUE
 OR (SELECT md5(pg_get_functiondef(oid)) = 'a2d1adcd0e2208910a3703e3d6d9aae4' AND proowner = 'postgres'::regrole AND proacl::text = '{postgres=X/postgres,authenticated=X/postgres}' FROM pg_proc WHERE oid=to_regprocedure('public.klasse_pedagogical_quarterly_job_v1(uuid,uuid,text,uuid,uuid[],uuid)')) IS NOT TRUE
 OR (SELECT md5(pg_get_functiondef(oid)) = '8975dfc2dbac9b8a3b368f4eeed3f8e7' AND proowner = 'postgres'::regrole AND proacl::text = '{postgres=X/postgres}' FROM pg_proc WHERE oid=to_regprocedure('internal.med_year_readiness_core_v1(uuid,uuid,boolean)')) IS NOT TRUE
 THEN RAISE EXCEPTION 'DOCUMENT_DEADLINE_ROLLBACK_BASELINE_CHANGED'; END IF;
END $verify$;
CREATE OR REPLACE FUNCTION internal.med_year_readiness(p_escola_id uuid, p_ano_letivo_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'internal', 'pg_temp'
AS $function$
DECLARE
  v_year public.anos_letivos%ROWTYPE;
  v_terms integer;
  v_missing_terms integer;
  v_offerings integer;
  v_courses_unmapped integer;
  v_links_missing integer;
  v_official_events integer;
BEGIN
  SELECT * INTO v_year FROM public.anos_letivos
  WHERE id=p_ano_letivo_id AND escola_id=p_escola_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok',false,'code','ACADEMIC_TARGET_YEAR_NOT_FOUND');
  END IF;
  IF v_year.ano<2026 THEN
    RETURN jsonb_build_object('ok',true,'legacy',true,'ano_base',v_year.ano);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.calendarios_oficiais_anos c
    WHERE c.ano_base=v_year.ano AND c.estado='PUBLICADO'
      AND c.data_inicio=v_year.data_inicio AND c.data_fim=v_year.data_fim
  ) THEN
    RETURN jsonb_build_object('ok',false,'code','OFFICIAL_CALENDAR_NOT_PUBLISHED_OR_YEAR_MISMATCH',
      'ano_base',v_year.ano);
  END IF;

  SELECT count(*),count(*) FILTER (
    WHERE p.offering_id IS NOT NULL OR p.tipo::text<>'TRIMESTRE'
      OR p.numero NOT BETWEEN 1 AND 3 OR p.trava_notas_em IS NOT NULL
      OR t.id IS NULL OR t.ano_base IS DISTINCT FROM v_year.ano
      OR t.calendario_canonico_ano IS DISTINCT FROM v_year.ano
      OR t.is_oficial IS DISTINCT FROM true OR t.estado IS DISTINCT FROM 'PUBLICADO'
      OR i.id IS NULL OR i.template_id IS DISTINCT FROM t.id
      OR i.tipo::text<>'PERIODO_LETIVO'
      OR i.numero IS DISTINCT FROM p.numero
      OR i.data_inicio IS DISTINCT FROM p.data_inicio
      OR i.data_fim IS DISTINCT FROM p.data_fim
      OR i.peso IS DISTINCT FROM p.peso
  ) INTO v_terms,v_missing_terms
  FROM public.periodos_letivos p
  LEFT JOIN public.calendario_templates t ON t.id=p.source_template_id
  LEFT JOIN public.calendario_template_items i ON i.id=p.source_item_id
  WHERE p.escola_id=p_escola_id AND p.ano_letivo_id=p_ano_letivo_id;
  IF v_terms<>3 OR v_missing_terms>0 OR
     (SELECT count(DISTINCT numero) FROM public.periodos_letivos
       WHERE escola_id=p_escola_id AND ano_letivo_id=p_ano_letivo_id)<>3
  THEN
    RETURN jsonb_build_object('ok',false,'code','OFFICIAL_TRIMESTERS_INCOMPLETE',
      'ano_base',v_year.ano,'terms',v_terms,'invalid_terms',v_missing_terms);
  END IF;

  SELECT count(*) INTO v_courses_unmapped
  FROM public.cursos c
  WHERE c.escola_id=p_escola_id
    AND NOT EXISTS (
      SELECT 1 FROM public.school_education_offerings o
      WHERE o.escola_id=p_escola_id AND o.course_id=c.id AND o.status='active'
    );
  IF v_courses_unmapped>0 THEN
    RETURN jsonb_build_object('ok',false,'code','COURSES_WITHOUT_ACTIVE_OFFERING',
      'missing_courses',v_courses_unmapped);
  END IF;

  SELECT count(*) INTO v_offerings FROM public.school_education_offerings
  WHERE escola_id=p_escola_id AND status='active';
  IF v_offerings>500 THEN
    RETURN jsonb_build_object('ok',false,'code','TOO_MANY_ACTIVE_OFFERINGS');
  END IF;

  SELECT count(*) INTO v_links_missing
  FROM public.school_education_offerings o
  LEFT JOIN public.school_offering_med_year_profiles m
    ON m.escola_id=o.escola_id AND m.offering_id=o.id
    AND m.ano_letivo_id=p_ano_letivo_id
  LEFT JOIN public.calendario_templates t ON t.id=m.calendar_profile_id
  WHERE o.escola_id=p_escola_id AND o.status='active'
    AND (m.offering_id IS NULL OR t.id IS NULL OR t.ano_base<>v_year.ano
      OR t.subsistema IS DISTINCT FROM o.education_subsystem
      OR t.calendario_canonico_ano IS DISTINCT FROM v_year.ano);
  IF v_links_missing>0 THEN
    RETURN jsonb_build_object('ok',false,'code','MED_YEAR_OFFERING_PROFILES_MISSING',
      'ano_base',v_year.ano,'missing_offerings',v_links_missing);
  END IF;

  SELECT count(*) INTO v_official_events
  FROM public.calendario_eventos e
  JOIN public.calendario_templates t ON t.id=e.source_template_id
  JOIN public.calendario_template_items i ON i.id=e.source_item_id
  WHERE e.escola_id=p_escola_id AND e.ano_letivo_id=p_ano_letivo_id
    AND t.ano_base=v_year.ano AND t.calendario_canonico_ano=v_year.ano
    AND t.is_oficial IS TRUE AND t.estado='PUBLICADO'
    AND i.template_id=t.id
    AND i.tipo::text=e.tipo::text AND i.nome=e.nome
    AND i.data_inicio=e.data_inicio AND i.data_fim=e.data_fim;

  IF v_offerings>0 AND v_official_events=0 THEN
    RETURN jsonb_build_object('ok',false,'code','OFFICIAL_CALENDAR_EVENTS_NOT_APPLIED',
      'ano_base',v_year.ano);
  END IF;

  RETURN jsonb_build_object(
    'ok',true,'code','READY','ano_base',v_year.ano,
    'offering_count',v_offerings,'profile_count',v_offerings,
    'terms',v_terms,'official_events',v_official_events
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.klasse_pedagogical_document_job_v1(p_school uuid, p_year uuid, p_tipo text, p_period uuid, p_turmas uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
END $function$;

CREATE OR REPLACE FUNCTION public.klasse_pedagogical_quarterly_job_v1(p_school uuid, p_year uuid, p_tipo text, p_period uuid, p_turmas uuid[], p_request uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
END $function$;
DROP FUNCTION internal.med_year_readiness_core_v1(uuid,uuid,boolean);
DO $verify$ BEGIN
 IF (SELECT md5(pg_get_functiondef(oid)) = 'fc18e4c1c757ed25162ae6187b884a56' AND proowner = 'postgres'::regrole AND proacl::text = '{postgres=X/postgres}' FROM pg_proc WHERE oid=to_regprocedure('internal.med_year_readiness(uuid,uuid)')) IS NOT TRUE
 OR (SELECT md5(pg_get_functiondef(oid)) = 'bbb5d00a503a69fc7c828e4b1bbff3b0' AND proowner = 'postgres'::regrole AND proacl::text = '{postgres=X/postgres,authenticated=X/postgres}' FROM pg_proc WHERE oid=to_regprocedure('public.klasse_pedagogical_document_job_v1(uuid,uuid,text,uuid,uuid[])')) IS NOT TRUE
 OR (SELECT md5(pg_get_functiondef(oid)) = '61bd28e9ece1a6a4ec62ceb4a895dd57' AND proowner = 'postgres'::regrole AND proacl::text = '{postgres=X/postgres,authenticated=X/postgres}' FROM pg_proc WHERE oid=to_regprocedure('public.klasse_pedagogical_quarterly_job_v1(uuid,uuid,text,uuid,uuid[],uuid)')) IS NOT TRUE
 THEN RAISE EXCEPTION 'DOCUMENT_DEADLINE_ROLLBACK_POSTCONDITION_FAILED'; END IF;
END $verify$;
COMMIT;
