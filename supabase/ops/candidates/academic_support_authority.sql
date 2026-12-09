-- Forward-only authority boundary. Never replay historical migrations.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- Retire the legacy maintenance writers. No school or service client can
-- perform the old unbounded inference or delete financial conflicts.
REVOKE ALL ON FUNCTION public.fix_academic_session_ids(uuid) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.remediate_cutover_gaps(uuid,text,boolean) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.klasse_admin_academic_integrity_v1(
  p_escola_id uuid, p_ano_letivo_id uuid DEFAULT NULL,
  p_apply boolean DEFAULT false, p_reason text DEFAULT NULL,
  p_expected_turmas integer DEFAULT NULL, p_expected_matriculas integer DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_year public.anos_letivos%ROWTYPE;
  v_turmas integer; v_matriculas integer;
  v_fixed_turmas integer:=0; v_fixed_matriculas integer:=0;
  v_missing_turmas integer; v_missing_matriculas integer;
  v_orphans integer; v_outside integer;
  v_closure_failed integer; v_documents_failed integer;
BEGIN
  IF v_actor IS NULL OR public.klasse_auth_session_live() IS DISTINCT FROM true
     OR public.check_super_admin_role() IS DISTINCT FROM true
  THEN RAISE EXCEPTION 'ACADEMIC_SUPPORT_FORBIDDEN' USING ERRCODE='42501'; END IF;
  IF p_apply IS NULL OR p_escola_id IS NULL OR NOT EXISTS(SELECT 1 FROM public.escolas e WHERE e.id=p_escola_id)
  THEN RAISE EXCEPTION 'ACADEMIC_SUPPORT_INVALID_SCOPE' USING ERRCODE='22023'; END IF;
  -- The repair scope is deliberately limited to an explicitly confirmed active year.
  SELECT y.* INTO STRICT v_year FROM public.anos_letivos y
  WHERE y.escola_id=p_escola_id AND y.ativo AND (p_ano_letivo_id IS NULL OR y.id=p_ano_letivo_id)
  ;
  IF p_apply THEN
    IF p_ano_letivo_id IS NULL OR length(btrim(coalesce(p_reason,''))) NOT BETWEEN 10 AND 500
       OR p_expected_turmas IS NULL OR p_expected_matriculas IS NULL
       OR p_expected_turmas<0 OR p_expected_matriculas<0
       OR p_expected_turmas+p_expected_matriculas NOT BETWEEN 1 AND 100
    THEN RAISE EXCEPTION 'ACADEMIC_SUPPORT_CONFIRMATION_REQUIRED' USING ERRCODE='22023'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('academic-support:'||p_escola_id::text,0));
    PERFORM 1 FROM public.anos_letivos y WHERE y.escola_id=p_escola_id AND y.id=v_year.id AND y.ativo FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'ACADEMIC_SUPPORT_PREVIEW_CHANGED' USING ERRCODE='40001'; END IF;
  END IF;

  SELECT count(*)::integer INTO v_turmas FROM public.turmas t
    WHERE t.escola_id=p_escola_id AND t.ano_letivo=v_year.ano
      AND t.ano_letivo_id=v_year.id AND t.session_id IS NULL;
  SELECT count(*)::integer INTO v_matriculas FROM public.matriculas m
    JOIN public.turmas t ON t.id=m.turma_id AND t.escola_id=m.escola_id
    WHERE m.escola_id=p_escola_id AND m.ano_letivo=v_year.ano AND m.session_id IS NULL
      AND m.ativo IS TRUE AND m.status::text IN ('ativa','ativo','active','matriculado')
      AND t.ano_letivo=v_year.ano AND t.ano_letivo_id=v_year.id AND t.session_id=v_year.id
      AND NOT EXISTS(SELECT 1 FROM public.historico_snapshot_locks h WHERE h.escola_id=m.escola_id AND h.matricula_id=m.id);
  IF p_apply THEN
    IF v_turmas<>p_expected_turmas OR v_matriculas<>p_expected_matriculas
    THEN RAISE EXCEPTION 'ACADEMIC_SUPPORT_PREVIEW_CHANGED' USING ERRCODE='40001'; END IF;
    -- First repair enrolments whose class was already linked at preview time.
    -- Never infer links from names, other schools or historical years.
    UPDATE public.matriculas m SET session_id=v_year.id
    FROM public.turmas t
    WHERE t.id=m.turma_id AND t.escola_id=m.escola_id AND m.escola_id=p_escola_id
      AND m.ano_letivo=v_year.ano AND m.session_id IS NULL AND m.ativo IS TRUE
      AND m.status::text IN ('ativa','ativo','active','matriculado')
      AND t.ano_letivo=v_year.ano AND t.ano_letivo_id=v_year.id AND t.session_id=v_year.id
      AND NOT EXISTS(SELECT 1 FROM public.historico_snapshot_locks h WHERE h.escola_id=m.escola_id AND h.matricula_id=m.id);
    GET DIAGNOSTICS v_fixed_matriculas=ROW_COUNT;
    UPDATE public.turmas t SET session_id=v_year.id
    WHERE t.escola_id=p_escola_id AND t.ano_letivo=v_year.ano
      AND t.ano_letivo_id=v_year.id AND t.session_id IS NULL;
    GET DIAGNOSTICS v_fixed_turmas=ROW_COUNT;
    IF v_fixed_turmas<>p_expected_turmas OR v_fixed_matriculas<>p_expected_matriculas
    THEN RAISE EXCEPTION 'ACADEMIC_SUPPORT_PREVIEW_CHANGED' USING ERRCODE='40001'; END IF;
    INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details)
    VALUES(p_escola_id,v_actor,'ACADEMIC_SUPPORT_LINK_REPAIR','anos_letivos',v_year.id::text,'super_admin',
      jsonb_build_object('reason',btrim(p_reason),'fixed_turmas',v_fixed_turmas,'fixed_matriculas',v_fixed_matriculas));
  END IF;

  SELECT count(*)::integer INTO v_missing_turmas FROM public.turmas t WHERE t.escola_id=p_escola_id AND t.session_id IS NULL;
  SELECT count(*)::integer INTO v_missing_matriculas FROM public.matriculas m WHERE m.escola_id=p_escola_id AND m.session_id IS NULL;
  SELECT count(*)::integer INTO v_orphans FROM public.mensalidades ms
    WHERE ms.escola_id=p_escola_id AND NOT EXISTS(SELECT 1 FROM public.matriculas m WHERE m.id=ms.matricula_id AND m.escola_id=ms.escola_id);
  SELECT count(*)::integer INTO v_outside FROM public.mensalidades ms
    WHERE ms.escola_id=p_escola_id AND ms.ano_letivo=v_year.ano::text
      AND (ms.ano_referencia IS NULL OR ms.mes_referencia IS NULL OR ms.mes_referencia NOT BETWEEN 1 AND 12
        OR ms.ano_referencia*100+ms.mes_referencia NOT BETWEEN
          (extract(year FROM v_year.data_inicio)::integer*100+extract(month FROM v_year.data_inicio)::integer)
          AND (extract(year FROM v_year.data_fim)::integer*100+extract(month FROM v_year.data_fim)::integer));
  SELECT count(*)::integer INTO v_closure_failed FROM public.fechamento_academico_jobs j
    WHERE j.escola_id=p_escola_id AND j.estado='FAILED' AND j.created_at>=now()-interval '7 days';
  SELECT count(*)::integer INTO v_documents_failed FROM public.pautas_lote_jobs j
    WHERE j.escola_id=p_escola_id AND j.status='FAILED' AND j.created_at>=now()-interval '7 days';
  RETURN jsonb_build_object('ok',true,'escola_id',p_escola_id,'ano_letivo_id',v_year.id,'ano_letivo',v_year.ano,
    'applied',p_apply,'eligible_turmas',v_turmas,'eligible_matriculas',v_matriculas,
    'fixed_turmas',v_fixed_turmas,'fixed_matriculas',v_fixed_matriculas,
    'missing_turmas',v_missing_turmas,'missing_matriculas',v_missing_matriculas,
    'financial_orphans',v_orphans,'financial_outside_period',v_outside,
    'closure_failures_7d',v_closure_failed,'document_failures_7d',v_documents_failed);
EXCEPTION WHEN no_data_found OR too_many_rows THEN
  RAISE EXCEPTION 'ACADEMIC_SUPPORT_ACTIVE_YEAR_UNAVAILABLE' USING ERRCODE='22023';
END;
$$;
REVOKE ALL ON FUNCTION public.klasse_admin_academic_integrity_v1(uuid,uuid,boolean,text,integer,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_admin_academic_integrity_v1(uuid,uuid,boolean,text,integer,integer) TO authenticated;
COMMIT;
