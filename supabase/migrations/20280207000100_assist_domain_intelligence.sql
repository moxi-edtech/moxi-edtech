-- Uninstalled candidate from feat/assist-domain-intelligence, narrowed to the
-- exact price rule. Depends on the guarded canonical tuition row projection.
-- No second classifier or competing writer; import reporting uses the existing ledger.
DO $guard$
BEGIN
  IF to_regprocedure('klasse_private.school_tuition_readiness_rows(uuid,integer)') IS NULL THEN
    RAISE EXCEPTION 'DOMAIN_IMPACT_SOURCE_MISSING';
  END IF;
END $guard$;

CREATE FUNCTION public.get_school_price_rule_impact(
  p_escola_id uuid, p_session_id uuid, p_rule_id uuid, p_expected_updated_at timestamptz
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $fn$
DECLARE
  y integer;
  result jsonb;
BEGIN
  -- Same live tenant and pedagogical fences as the canonical reader, narrowed
  -- to the existing price-writer roles. No service-role or anon entry point.
  IF p_escola_id IS NULL OR p_session_id IS NULL OR p_rule_id IS NULL OR auth.uid() IS NULL
    OR NOT coalesce(public.klasse_auth_session_live(),false)
    OR p_escola_id IS DISTINCT FROM public.current_tenant_escola_id()
    OR NOT coalesce(public.user_has_role_in_school(p_escola_id,ARRAY['admin','admin_escola','staff_admin','admin_financeiro','financeiro']),false)
    OR coalesce(klasse_private.pedagogical_domain_restricted(p_escola_id),false)
  THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;

  SELECT a.ano INTO y FROM public.anos_letivos a
    WHERE a.escola_id=p_escola_id AND a.id=p_session_id AND a.ativo IS TRUE;
  IF y IS NULL OR (SELECT count(*) FROM public.anos_letivos a WHERE a.escola_id=p_escola_id AND a.ano=y)<>1
  THEN RAISE EXCEPTION 'ACADEMIC_YEAR_UNAVAILABLE' USING ERRCODE='22023'; END IF;

  IF NOT EXISTS (SELECT 1 FROM public.financeiro_tabelas f
      WHERE f.id=p_rule_id AND f.escola_id=p_escola_id AND f.ano_letivo=y
        AND (f.session_id IS NULL OR f.session_id=p_session_id)
        AND f.updated_at IS NOT DISTINCT FROM p_expected_updated_at)
  THEN RAISE EXCEPTION 'STALE_PRICE_RULE' USING ERRCODE='40001'; END IF;

  -- The canonical resolver is annual. Fail closed if the year contains
  -- contradictory explicit session links; legacy NULL links are accepted
  -- only because the annual session has already been proven unique.
  IF EXISTS (SELECT 1 FROM public.turmas t WHERE t.escola_id=p_escola_id AND t.ano_letivo=y
      AND ((t.session_id IS NOT NULL AND t.session_id<>p_session_id)
        OR (t.ano_letivo_id IS NOT NULL AND t.ano_letivo_id<>p_session_id)))
    OR EXISTS (SELECT 1 FROM public.matriculas m WHERE m.escola_id=p_escola_id AND m.ano_letivo=y AND m.ativo IS TRUE
      AND m.session_id IS NOT NULL AND m.session_id<>p_session_id)
  THEN RAISE EXCEPTION 'ACADEMIC_SCOPE_INCONSISTENT' USING ERRCODE='22023'; END IF;

  WITH covered AS MATERIALIZED (
    SELECT DISTINCT r.offer_course,r.offer_class
    FROM klasse_private.school_tuition_readiness_rows(p_escola_id,y) r
    WHERE r.id=p_rule_id
  ), population AS (
    SELECT count(*) AS active_enrollments
    FROM public.matriculas m
    JOIN public.turmas t ON t.id=m.turma_id AND t.escola_id=m.escola_id AND t.ano_letivo=y
    WHERE m.escola_id=p_escola_id AND m.ano_letivo=y AND m.ativo IS TRUE
      AND EXISTS (SELECT 1 FROM covered c WHERE c.offer_course IS NOT DISTINCT FROM t.curso_id
        AND c.offer_class IS NOT DISTINCT FROM t.classe_id)
  )
  SELECT jsonb_build_object(
    'ok',true,'escola_id',p_escola_id,'session_id',p_session_id,'ano_letivo',y,'rule_id',p_rule_id,
    'covered_pairs',(SELECT count(*) FROM covered),
    'covered_classes',(SELECT count(DISTINCT offer_class) FROM covered),
    'active_enrollments',population.active_enrollments
  ) INTO result FROM population
  WHERE EXISTS (SELECT 1 FROM covered) AND NOT EXISTS (SELECT 1 FROM covered WHERE offer_class IS NULL);
  IF result IS NULL THEN RAISE EXCEPTION 'PRICE_RULE_SCOPE_UNAVAILABLE' USING ERRCODE='40001'; END IF;
  RETURN result;
END
$fn$;
REVOKE ALL ON FUNCTION public.get_school_price_rule_impact(uuid,uuid,uuid,timestamptz) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.get_school_price_rule_impact(uuid,uuid,uuid,timestamptz) TO authenticated;

-- Import diagnostics belong to the existing locked canonical writer.
DO $guard$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='klasse_private.execute_student_staging(uuid,uuid,uuid,text,date)'::regprocedure)
       IS DISTINCT FROM 'e5ea155927bc5fa2929ed99da2a9facf'
     OR (SELECT md5(prosrc) FROM pg_proc WHERE oid='public.importar_alunos_v4(uuid,uuid,text,date)'::regprocedure)
       IS DISTINCT FROM '457b3df508e2e7ec2cafc5be95ed2ad5'
  THEN RAISE EXCEPTION 'IMPORT_WRITER_SOURCE_DRIFT'; END IF;
END $guard$;

ALTER TABLE public.import_migrations ADD COLUMN finance_report jsonb;
CREATE POLICY import_finance_report_server_insert ON public.import_migrations AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (finance_report IS NULL);
REVOKE UPDATE (finance_report) ON public.import_migrations FROM PUBLIC,anon,authenticated;
REVOKE INSERT,UPDATE,DELETE,TRUNCATE ON public.import_financeiro_pendencias FROM PUBLIC,anon,authenticated;
ALTER POLICY import_financeiro_pendencias_staff_read ON public.import_financeiro_pendencias
  USING (EXISTS (SELECT 1 FROM public.import_migrations m WHERE m.id=import_id
    AND m.escola_id=import_financeiro_pendencias.escola_id AND public.is_staff_escola(m.escola_id)));

CREATE FUNCTION klasse_private.refresh_student_import_finance_report(p_import_id uuid,p_escola_id uuid,p_revision uuid,p_imported integer)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path TO ''
AS $fn$
DECLARE
  batch public.import_migrations%ROWTYPE;
  y integer; session_uuid uuid; n integer; unique_n integer; year_count integer;
  pending jsonb; active_count integer;
BEGIN
  SELECT * INTO batch FROM public.import_migrations WHERE id=p_import_id AND escola_id=p_escola_id FOR UPDATE;
  IF NOT FOUND OR batch.crm_source_upload_id IS NOT NULL OR batch.staging_revision IS DISTINCT FROM p_revision
     OR batch.processed_at IS NULL OR batch.imported_rows IS DISTINCT FROM p_imported OR p_imported<1
  THEN RAISE EXCEPTION 'IMPORT_FINANCE_REPORT_SCOPE' USING ERRCODE='40001'; END IF;
  SELECT count(*)::int,count(DISTINCT s.resolved_aluno_id)::int,count(DISTINCT s.ano_letivo)::int,min(s.ano_letivo)
    INTO n,unique_n,year_count,y
    FROM public.staging_alunos s JOIN public.alunos a ON a.id=s.resolved_aluno_id AND a.escola_id=s.escola_id AND a.deleted_at IS NULL
    WHERE s.import_id=p_import_id AND s.escola_id=p_escola_id AND s.ano_letivo IS NOT NULL;
  IF n<>p_imported OR unique_n<>n OR year_count<>1
     OR (SELECT count(*) FROM public.staging_alunos WHERE import_id=p_import_id AND resolved_aluno_id IS NOT NULL)<>n
  THEN RAISE EXCEPTION 'IMPORT_FINANCE_BATCH_INCOMPLETE' USING ERRCODE='40001'; END IF;
  SELECT a.id INTO session_uuid FROM public.anos_letivos a WHERE a.escola_id=p_escola_id AND a.ano=y AND a.ativo;
  IF session_uuid IS NULL OR (SELECT count(*) FROM public.anos_letivos a WHERE a.escola_id=p_escola_id AND a.ano=y)<>1
  THEN RAISE EXCEPTION 'IMPORT_FINANCE_YEAR_UNAVAILABLE' USING ERRCODE='40001'; END IF;
  WITH population AS MATERIALIZED (
    SELECT s.resolved_aluno_id AS aluno_id,m.id AS matricula_id,m.turma_id,t.id AS turma_found,t.turma_codigo,
      t.curso_id,t.classe_id,t.status_validacao,m.ativo,m.status
    FROM public.staging_alunos s
    LEFT JOIN public.matriculas m ON m.escola_id=s.escola_id AND m.aluno_id=s.resolved_aluno_id AND m.ano_letivo=y
    LEFT JOIN public.turmas t ON t.id=m.turma_id AND t.escola_id=m.escola_id AND t.ano_letivo=y
      AND t.session_id=session_uuid AND t.ano_letivo_id=session_uuid AND m.session_id=session_uuid
    WHERE s.escola_id=p_escola_id AND s.import_id=p_import_id AND s.resolved_aluno_id IS NOT NULL
  ), pricing AS MATERIALIZED (
    SELECT r.offer_course,r.offer_class,r.reason FROM klasse_private.school_tuition_readiness_rows(p_escola_id,y) r
  ), classified AS (
    SELECT p.aluno_id,p.matricula_id,p.turma_id,p.turma_codigo,
      CASE WHEN p.matricula_id IS NULL THEN 'matricula_pendente'
      WHEN p.turma_found IS NULL THEN 'turma_nao_encontrada'
      WHEN p.status_validacao IS DISTINCT FROM 'ativo' THEN 'turma_inativa'
      WHEN p.ativo IS NOT TRUE OR p.status IS NULL OR lower(p.status) NOT IN ('ativo','ativa') THEN 'matricula_pendente'
      WHEN p.curso_id IS NULL OR p.classe_id IS NULL OR r.offer_class IS NULL OR r.reason IS NOT NULL THEN 'pricing_ausente'
      ELSE NULL END AS codigo
    FROM population p LEFT JOIN pricing r ON r.offer_course IS NOT DISTINCT FROM p.curso_id AND r.offer_class IS NOT DISTINCT FROM p.classe_id
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('aluno_id',aluno_id,'matricula_id',matricula_id,'turma_id',turma_id,
      'turma_codigo',turma_codigo,'codigo',codigo) ORDER BY aluno_id) FILTER(WHERE codigo IS NOT NULL),'[]'::jsonb),
      count(*) FILTER (WHERE codigo IS NULL)::int INTO pending,active_count FROM classified;
  IF active_count+jsonb_array_length(pending)<>p_imported THEN RAISE EXCEPTION 'IMPORT_FINANCE_BATCH_INCOMPLETE' USING ERRCODE='40001'; END IF;

  UPDATE public.import_financeiro_pendencias p SET resolvido=true,resolved_at=now(),resolved_by=auth.uid()
  WHERE p.escola_id=p_escola_id AND p.import_id=p_import_id AND p.resolvido IS NOT TRUE
    AND NOT EXISTS (
      SELECT 1 FROM jsonb_to_recordset(pending) q(aluno_id uuid,matricula_id uuid,turma_id uuid,codigo text)
      WHERE q.aluno_id=p.aluno_id AND q.matricula_id IS NOT DISTINCT FROM p.matricula_id
        AND q.turma_id IS NOT DISTINCT FROM p.turma_id AND q.codigo=p.detalhes->>'codigo'
    );
  INSERT INTO public.import_financeiro_pendencias(escola_id,import_id,aluno_id,matricula_id,turma_id,motivo,mensagem,detalhes)
  SELECT p_escola_id,p_import_id,q.aluno_id,q.matricula_id,q.turma_id,
    CASE q.codigo WHEN 'matricula_pendente' THEN 'Matrícula pendente' WHEN 'turma_nao_encontrada' THEN 'Turma não encontrada'
      WHEN 'turma_inativa' THEN 'Turma não ativa' ELSE 'Preço não configurado' END,
    CASE q.codigo WHEN 'matricula_pendente' THEN 'Confirme a matrícula.' WHEN 'turma_nao_encontrada' THEN 'Confirme a turma.'
      WHEN 'turma_inativa' THEN 'Regularize a turma.' ELSE 'Complete o preçário da classe.' END,
    jsonb_build_object('codigo',q.codigo,'turma_codigo',q.turma_codigo)
  FROM jsonb_to_recordset(pending) q(aluno_id uuid,matricula_id uuid,turma_id uuid,codigo text,turma_codigo text)
  WHERE NOT EXISTS (SELECT 1 FROM public.import_financeiro_pendencias p WHERE p.escola_id=p_escola_id AND p.import_id=p_import_id
    AND p.resolvido IS NOT TRUE AND p.aluno_id=q.aluno_id AND p.matricula_id IS NOT DISTINCT FROM q.matricula_id
    AND p.turma_id IS NOT DISTINCT FROM q.turma_id AND p.detalhes->>'codigo'=q.codigo);
  IF (SELECT count(*) FROM public.import_financeiro_pendencias p WHERE p.escola_id=p_escola_id AND p.import_id=p_import_id
      AND p.resolvido IS NOT TRUE)<>jsonb_array_length(pending)
  THEN RAISE EXCEPTION 'IMPORT_FINANCE_REPORT_INCONSISTENT' USING ERRCODE='40001'; END IF;
  UPDATE public.import_migrations SET finance_report=jsonb_build_object(
    'revision',p_revision,'version',gen_random_uuid(),'year',y,'imported',p_imported,'active',active_count,'pending',jsonb_array_length(pending))
    WHERE id=p_import_id AND escola_id=p_escola_id;
END
$fn$;
REVOKE ALL ON FUNCTION klasse_private.refresh_student_import_finance_report(uuid,uuid,uuid,integer) FROM PUBLIC,anon,authenticated,service_role;

DO $patch$
DECLARE d text; old_anchor text; new_anchor text;
BEGIN
  SELECT pg_get_functiondef(oid) INTO STRICT d FROM pg_proc WHERE oid='klasse_private.execute_student_staging(uuid,uuid,uuid,text,date)'::regprocedure;
  old_anchor:=' IF m.crm_source_upload_id IS NOT NULL OR m.status IS DISTINCT FROM ''validado''';
  IF strpos(d,old_anchor)=0 THEN RAISE EXCEPTION 'IMPORT_WRITER_ANCHOR_DRIFT'; END IF;
  new_anchor:=$branch$
 IF NOT coalesce(public.klasse_auth_session_live(),false) OR p_escola_id IS DISTINCT FROM public.current_tenant_escola_id()
 THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501'; END IF;
 IF p_modo IN ('reconcile_finance','adopt_finance') THEN
   IF m.crm_source_upload_id IS NOT NULL OR m.processed_at IS NULL OR m.status NOT IN ('imported','error')
      OR m.staging_revision IS NULL OR m.staging_revision IS DISTINCT FROM p_expected_revision
      OR (m.finance_report IS NOT NULL AND m.finance_report->>'revision' IS DISTINCT FROM p_expected_revision::text)
      OR (p_modo='reconcile_finance' AND m.finance_report IS NULL) OR p_data_inicio_financeiro IS NOT NULL
   THEN RAISE EXCEPTION 'IMPORT_FINANCE_REPORT_SCOPE' USING ERRCODE='40001'; END IF;
   -- Historical adoption is explicit and proves the batch's original migration
   -- identity from persisted staging and enrolment links. No replay or repair.
   IF m.finance_report IS NULL AND p_modo='adopt_finance' THEN
     IF m.imported_rows IS NULL OR m.imported_rows<1 OR
       (SELECT count(*) FROM public.staging_alunos s JOIN public.matriculas mt
        ON mt.escola_id=s.escola_id AND mt.aluno_id=s.resolved_aluno_id
        AND mt.ano_letivo=s.ano_letivo AND mt.import_id=s.import_id
        WHERE s.escola_id=p_escola_id AND s.import_id=p_import_id AND s.resolved_aluno_id IS NOT NULL)<>m.imported_rows
       OR EXISTS(SELECT 1 FROM public.staging_alunos s WHERE s.escola_id=p_escola_id AND s.import_id=p_import_id
         AND s.resolved_aluno_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.matriculas mt WHERE mt.escola_id=s.escola_id
           AND mt.aluno_id=s.resolved_aluno_id AND mt.ano_letivo=s.ano_letivo AND mt.import_id=s.import_id))
     THEN RAISE EXCEPTION 'HISTORIC_IMPORT_PROVENANCE_UNAVAILABLE' USING ERRCODE='40001'; END IF;
   END IF;
   PERFORM klasse_private.refresh_student_import_finance_report(p_import_id,p_escola_id,p_expected_revision,m.imported_rows);
   RETURN QUERY SELECT true,m.imported_rows,0,0,m.error_rows;
   RETURN;
 END IF;
 IF m.crm_source_upload_id IS NOT NULL OR m.status IS DISTINCT FROM 'validado'$branch$;
  d:=replace(d,old_anchor,new_anchor);
  old_anchor:=' SELECT * INTO STRICT r FROM public.importar_alunos_v4(p_import_id,p_escola_id,p_modo,p_data_inicio_financeiro);';
  IF strpos(d,old_anchor)=0 THEN RAISE EXCEPTION 'IMPORT_WRITER_ANCHOR_DRIFT'; END IF;
  d:=replace(d,old_anchor,$pre$
 IF m.finance_report IS NOT NULL OR EXISTS(SELECT 1 FROM public.import_financeiro_pendencias WHERE import_id=p_import_id)
    OR EXISTS(SELECT 1 FROM public.staging_alunos WHERE import_id=p_import_id AND resolved_aluno_id IS NOT NULL)
 THEN RAISE EXCEPTION 'IMPORT_FINANCE_REPORT_SCOPE' USING ERRCODE='40001'; END IF;
$pre$||old_anchor);
  old_anchor:=' RETURN QUERY SELECT r.ok,r.imported,r.turmas_created,r.matriculas_pendentes,r.errors;';
  IF strpos(d,old_anchor)=0 THEN RAISE EXCEPTION 'IMPORT_WRITER_ANCHOR_DRIFT'; END IF;
  d:=replace(d,old_anchor,$post$
 IF p_modo='migracao' AND r.ok AND r.imported>0 THEN
   PERFORM klasse_private.refresh_student_import_finance_report(p_import_id,p_escola_id,p_expected_revision,r.imported);
 END IF;
$post$||old_anchor);
  EXECUTE d;
END $patch$;

-- Prospective scope: use canonical resolved rows and the exact installed
-- specificity order (guarded by the preceding migration). No hypothetical
-- write, no payments and no second monetary/readiness classifier.
CREATE FUNCTION public.get_school_new_price_rule_impact(p_escola_id uuid,p_session_id uuid,p_curso_id uuid,p_classe_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=''
AS $fn$
DECLARE y integer; rank_new integer; result jsonb;
BEGIN
 IF p_escola_id IS NULL OR p_session_id IS NULL OR auth.uid() IS NULL
   OR public.klasse_auth_session_live() IS DISTINCT FROM true
   OR p_escola_id IS DISTINCT FROM public.current_tenant_escola_id()
   OR NOT coalesce(public.user_has_role_in_school(p_escola_id,ARRAY['admin','admin_escola','staff_admin','admin_financeiro','financeiro']),false)
   OR coalesce(klasse_private.pedagogical_domain_restricted(p_escola_id),false)
 THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
 SELECT a.ano INTO y FROM public.anos_letivos a WHERE a.id=p_session_id AND a.escola_id=p_escola_id AND a.ativo;
 IF y IS NULL OR (SELECT count(*) FROM public.anos_letivos a WHERE a.escola_id=p_escola_id AND a.ano=y)<>1
 THEN RAISE EXCEPTION 'ACADEMIC_YEAR_UNAVAILABLE' USING ERRCODE='22023'; END IF;
 IF (p_curso_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.cursos c WHERE c.id=p_curso_id AND c.escola_id=p_escola_id))
 OR (p_classe_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.classes c WHERE c.id=p_classe_id AND c.escola_id=p_escola_id
       AND (p_curso_id IS NULL OR c.curso_id=p_curso_id) AND (c.ano_letivo_id IS NULL OR c.ano_letivo_id=p_session_id)))
 THEN RAISE EXCEPTION 'PRICE_SCOPE_INVALID' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT 1 FROM public.financeiro_tabelas f WHERE f.escola_id=p_escola_id AND f.ano_letivo=y
    AND f.curso_id IS NOT DISTINCT FROM p_curso_id AND f.classe_id IS NOT DISTINCT FROM p_classe_id)
 THEN RAISE EXCEPTION 'PRICE_RULE_ALREADY_EXISTS' USING ERRCODE='40001'; END IF;
 IF EXISTS(SELECT 1 FROM public.turmas t WHERE t.escola_id=p_escola_id AND t.ano_letivo=y
    AND (t.classe_id IS NULL OR (t.session_id IS NOT NULL AND t.session_id<>p_session_id)
      OR (t.ano_letivo_id IS NOT NULL AND t.ano_letivo_id<>p_session_id)))
 OR EXISTS(SELECT 1 FROM public.matriculas m WHERE m.escola_id=p_escola_id AND m.ano_letivo=y AND m.ativo
    AND m.session_id IS NOT NULL AND m.session_id<>p_session_id)
 THEN RAISE EXCEPTION 'ACADEMIC_SCOPE_INCONSISTENT' USING ERRCODE='22023'; END IF;
 rank_new:=CASE WHEN p_curso_id IS NOT NULL AND p_classe_id IS NOT NULL THEN 1 WHEN p_classe_id IS NOT NULL THEN 2 WHEN p_curso_id IS NOT NULL THEN 3 ELSE 4 END;
 WITH covered AS MATERIALIZED (
   SELECT DISTINCT r.offer_course,r.offer_class
   FROM klasse_private.school_tuition_readiness_rows(p_escola_id,y) r
   JOIN public.classes cl ON cl.id=r.offer_class AND cl.escola_id=p_escola_id
      AND (cl.ano_letivo_id IS NULL OR cl.ano_letivo_id=p_session_id)
      AND (r.offer_course IS NULL OR cl.curso_id=r.offer_course)
   WHERE (p_curso_id IS NULL OR r.offer_course=p_curso_id) AND (p_classe_id IS NULL OR r.offer_class=p_classe_id)
    AND (r.id IS NULL OR rank_new < CASE WHEN r.curso_id IS NOT NULL AND r.classe_id IS NOT NULL THEN 1 WHEN r.classe_id IS NOT NULL THEN 2 WHEN r.curso_id IS NOT NULL THEN 3 ELSE 4 END)
 ), population AS (
   SELECT count(*) AS n FROM public.matriculas m JOIN public.turmas t ON t.id=m.turma_id AND t.escola_id=m.escola_id AND t.ano_letivo=y
   WHERE m.escola_id=p_escola_id AND m.ano_letivo=y AND m.ativo
     AND EXISTS(SELECT 1 FROM covered c WHERE c.offer_course IS NOT DISTINCT FROM t.curso_id AND c.offer_class IS NOT DISTINCT FROM t.classe_id)
 )
 SELECT jsonb_build_object('ok',true,'escola_id',p_escola_id,'session_id',p_session_id,'ano_letivo',y,'curso_id',p_curso_id,'classe_id',p_classe_id,
   'covered_pairs',(SELECT count(*) FROM covered),'covered_classes',(SELECT count(DISTINCT offer_class) FROM covered),'active_enrollments',population.n)
 INTO result FROM population;
 RETURN result;
END
$fn$;
REVOKE ALL ON FUNCTION public.get_school_new_price_rule_impact(uuid,uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.get_school_new_price_rule_impact(uuid,uuid,uuid,uuid) TO authenticated;
