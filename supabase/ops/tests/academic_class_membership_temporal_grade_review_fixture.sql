-- Reduced synthetic grade schema. Actual same-class map, plans, history,
-- writer and class-organization scope remain exact production definitions.
ALTER TABLE public.notas ADD COLUMN id uuid PRIMARY KEY,ADD COLUMN escola_id uuid,ADD COLUMN avaliacao_id uuid,
 ADD COLUMN valor numeric,ADD COLUMN created_at timestamptz DEFAULT now(),ADD COLUMN updated_at timestamptz DEFAULT now(),
 ADD COLUMN is_isento boolean,ADD COLUMN metadata jsonb,ADD COLUMN updated_by uuid;
CREATE TABLE public.avaliacoes(id uuid PRIMARY KEY,escola_id uuid,turma_disciplina_id uuid,periodo_letivo_id uuid,
 nome text,peso numeric,nota_max numeric,created_at timestamptz DEFAULT now(),ano_letivo int,trimestre smallint,tipo text);
ALTER TABLE public.turma_disciplinas ADD COLUMN avaliacao_modelo_snapshot jsonb;
CREATE TABLE internal.course_transfer_reviews_v1(id uuid PRIMARY KEY,escola_id uuid,matricula_id uuid,source_turma_id uuid,target_turma_id uuid,
 actor_id uuid,motivo text,revision text,created_at timestamptz,source_enrollment jsonb,source_notes jsonb,source_conclusions jsonb,result jsonb);
ALTER TABLE klasse_presence_private.institutional_staff_rollout ADD COLUMN enabled boolean DEFAULT false,
 ADD COLUMN pedagogical_class_organization_enabled boolean DEFAULT false;
INSERT INTO klasse_presence_private.institutional_staff_rollout(school_id,enabled,pedagogical_class_organization_enabled)
 VALUES('00000000-0000-4000-8000-000000000001',true,true)
 ON CONFLICT(school_id) DO UPDATE SET enabled=true,pedagogical_class_organization_enabled=true;
-- Explicit reduced auth doubles: support both source/destination allowed
-- classes and exact student. Do not change real authority or RLS.
CREATE OR REPLACE FUNCTION public.klasse_institutional_membership_authority(s uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT jsonb_build_object('user_id',auth.uid(),'school_id',s,'membership_role',current_setting('qa.role',true),
 'portal','admin','capabilities','["classes.edit","students.read"]'::jsonb) $$;
CREATE OR REPLACE FUNCTION cc_security.allowed_turma(s uuid,t uuid,y int) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT s=public.current_tenant_escola_id() AND t::text IN(current_setting('qa.class',true),current_setting('qa.class2',true)) $$;
CREATE FUNCTION cc_security.allowed_aluno(s uuid,student uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT s=public.current_tenant_escola_id() AND student::text=current_setting('qa.student',true) $$;
SET check_function_bodies=false;
CREATE OR REPLACE FUNCTION public.course_transfer_history_v1(p_escola_id uuid, p_matricula_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE h jsonb;
BEGIN
  IF NOT coalesce(internal.course_transfer_actor_v1(p_escola_id),false)
  THEN RAISE EXCEPTION 'Sem autorização' USING ERRCODE='42501'; END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',r.id,'source_turma_id',r.source_turma_id,
    'target_turma_id',r.target_turma_id,'created_at',r.created_at,'notes',r.source_notes,'reason',r.motivo) ORDER BY r.created_at,r.id),'[]')
    INTO h FROM internal.course_transfer_reviews_v1 r JOIN public.matriculas m
    ON m.id=r.matricula_id AND m.escola_id=p_escola_id
    WHERE r.escola_id=p_escola_id AND r.matricula_id=p_matricula_id AND r.result IS NOT NULL
      AND cc_security.allowed_turma(p_escola_id,r.source_turma_id,m.ano_letivo)
      AND cc_security.allowed_turma(p_escola_id,r.target_turma_id,m.ano_letivo);
  RETURN h;
END $function$;
REVOKE ALL ON FUNCTION public.course_transfer_history_v1(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.course_transfer_history_v1(uuid,uuid) TO authenticated;

CREATE OR REPLACE FUNCTION internal.course_transfer_plan_v1(p_school uuid, p_enrollment uuid, p_destination uuid, p_same_class boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
DECLARE m public.matriculas%ROWTYPE; s public.turmas%ROWTYPE; d public.turmas%ROWTYPE;
  grades jsonb; expected int; completions jsonb; missing_plan jsonb; blockers text[]:='{}';
  dest_count int; finance_count int;
BEGIN
  SELECT * INTO m FROM public.matriculas WHERE escola_id=p_school AND id=p_enrollment;
  IF NOT FOUND OR m.ativo IS DISTINCT FROM true OR m.status IS DISTINCT FROM 'ativo'
    THEN RAISE EXCEPTION 'Matrícula activa não encontrada' USING ERRCODE='P0002'; END IF;
  SELECT * INTO s FROM public.turmas WHERE escola_id=p_school AND id=m.turma_id;
  SELECT * INTO d FROM public.turmas WHERE escola_id=p_school AND id=p_destination;
  IF s.id IS NULL OR d.id IS NULL OR s.id=d.id OR s.curso_id IS NULL OR d.curso_id IS NULL
    OR p_same_class IS DISTINCT FROM true OR s.curso_id IS DISTINCT FROM d.curso_id
    OR s.classe_id IS NULL OR s.classe_id IS DISTINCT FROM d.classe_id OR s.classe_num IS NULL OR s.classe_num IS DISTINCT FROM d.classe_num
    OR m.session_id IS NULL OR s.session_id IS DISTINCT FROM m.session_id
    OR d.session_id IS DISTINCT FROM m.session_id OR s.ano_letivo_id IS DISTINCT FROM m.session_id
    OR d.ano_letivo_id IS DISTINCT FROM m.session_id OR s.ano_letivo IS DISTINCT FROM m.ano_letivo
    OR d.ano_letivo IS DISTINCT FROM m.ano_letivo
    OR s.status_validacao IS DISTINCT FROM 'ativo' OR d.status_validacao IS DISTINCT FROM 'ativo'
    OR s.status_fecho IS DISTINCT FROM 'ABERTO' OR d.status_fecho IS DISTINCT FROM 'ABERTO'
    OR NOT EXISTS (SELECT 1 FROM public.anos_letivos y WHERE y.escola_id=p_school
       AND y.id=m.session_id AND y.ativo AND y.arquivado_em IS NULL AND y.ano=m.ano_letivo)
  THEN RAISE EXCEPTION 'Destino incompatível com o ano e a classe activos' USING ERRCODE='23514'; END IF;
  PERFORM klasse_private.class_organization_assert_scope(p_school,s.id,d.id,m.session_id,m.aluno_id);
  IF NOT EXISTS(SELECT 1 FROM public.turma_disciplinas td JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=p_school AND cm.curso_id=d.curso_id AND cm.classe_id=d.classe_id AND cm.ativo JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=p_school AND cc.ano_letivo_id=m.session_id AND cc.status='published' WHERE td.escola_id=p_school AND td.turma_id=d.id) THEN blockers:=array_append(blockers,'matriz_destino_nao_publicada'); END IF;
  SELECT count(*) INTO dest_count FROM public.matriculas WHERE escola_id=p_school AND turma_id=d.id
    AND session_id=m.session_id AND ativo;
  IF d.capacidade_maxima IS NULL OR dest_count>=d.capacidade_maxima
    THEN blockers:=array_append(blockers,'destino_sem_vagas'); END IF;
  IF internal.class_organization_non_document_evidence_v1(p_school,m.id,s.id,m.aluno_id,m.ano_letivo)
    OR EXISTS(SELECT 1 FROM public.exame_resultados WHERE escola_id=p_school AND matricula_id=m.id)
    OR EXISTS(SELECT 1 FROM public.frequencias WHERE escola_id=p_school AND matricula_id=m.id)
    OR EXISTS(SELECT 1 FROM public.frequencia_status_periodo WHERE escola_id=p_school AND matricula_id=m.id)
    OR EXISTS(SELECT 1 FROM public.presencas WHERE escola_id=p_school AND aluno_id=m.aluno_id AND turma_id=s.id)
    OR EXISTS(SELECT 1 FROM internal.matricula_curricular_opcoes WHERE escola_id=p_school AND matricula_id=m.id)
    THEN blockers:=array_append(blockers,'historico_adicional_requer_revisao'); END IF;
  IF internal.class_organization_document_blocked_v1(p_school,ARRAY[s.id,d.id])
    THEN blockers:=array_append(blockers,'pauta_definitiva_ou_lote_em_processamento_ou_nao_atestado'); END IF;
  IF EXISTS(SELECT 1 FROM public.notas n
    LEFT JOIN public.avaliacoes a ON a.id=n.avaliacao_id AND a.escola_id=p_school
    LEFT JOIN public.turma_disciplinas td ON td.id=a.turma_disciplina_id AND td.escola_id=p_school
    LEFT JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=p_school
    LEFT JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=p_school
    WHERE n.escola_id=p_school AND n.matricula_id=m.id AND
      (td.turma_id IS DISTINCT FROM s.id OR cm.curso_id IS DISTINCT FROM s.curso_id
       OR cm.classe_id IS DISTINCT FROM s.classe_id OR cm.ativo IS DISTINCT FROM TRUE
       OR cc.status IS DISTINCT FROM 'published' OR cc.ano_letivo_id IS DISTINCT FROM m.session_id))
    THEN blockers:=array_append(blockers,'matriz_origem_nao_reconciliada'); END IF;
  SELECT count(*) INTO expected FROM public.notas WHERE escola_id=p_school AND matricula_id=m.id;
  SELECT coalesce(jsonb_agg(to_jsonb(g) ORDER BY g.note_id),'[]'::jsonb) INTO grades
    FROM internal.course_transfer_grade_map_v1(p_school,m.id,d.id) g;
  missing_plan:='[]'::jsonb;
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(grades) g WHERE g->>'disposition'='review_required') THEN
    SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.source_assessment,x.target_offering),'[]'::jsonb) INTO missing_plan
      FROM internal.class_organization_missing_assessments_v1(p_school,m.id,d.id) x;
  END IF;
  -- Unexpected duplicate source components must not converge on one new target.
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(missing_plan) x
       GROUP BY x->>'target_offering',x->>'period_id',x->>'year_number',x->>'term_number',x->>'component' HAVING count(*)<>1)
  THEN blockers:=array_append(blockers,'equivalencias_ambiguas'); END IF;
  IF jsonb_array_length(grades)<>expected
    THEN blockers:=array_append(blockers,'notas_sem_vinculo_ou_sem_evidencia'); END IF;
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(grades) g WHERE g->>'disposition' NOT IN ('history_only','equivalent') AND NOT (g->>'disposition'='review_required' AND EXISTS(SELECT 1 FROM jsonb_array_elements(missing_plan) x WHERE x->>'source_assessment'=g->>'source_assessment')))
    OR EXISTS(SELECT 1 FROM jsonb_array_elements(grades) g WHERE g->>'target_assessment' IS NOT NULL
       GROUP BY g->>'target_assessment' HAVING count(*)>1)
    THEN blockers:=array_append(blockers,'equivalencias_ambiguas'); END IF;
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(grades) g
     LEFT JOIN public.periodos_letivos p ON p.id=(g->>'period_id')::uuid AND p.escola_id=p_school
     WHERE p.id IS NULL OR public.academic_grade_window_state(p.data_inicio,p.data_fim,p.trava_notas_em,now()) IS DISTINCT FROM 'current')
    THEN blockers:=array_append(blockers,'periodo_fechado_ou_invalido'); END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(pc) ORDER BY pc.id),'[]'::jsonb) INTO completions
    FROM public.pauta_conclusoes pc JOIN public.turma_disciplinas td
      ON td.id=pc.turma_disciplina_id AND td.escola_id=p_school
    JOIN public.periodos_letivos pl ON pl.id=pc.periodo_letivo_id AND pl.escola_id=p_school
    WHERE pc.escola_id=p_school AND td.turma_id IN(s.id,d.id) AND pl.ano_letivo_id=m.session_id;
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(grades) g WHERE g->>'disposition' IS DISTINCT FROM 'equivalent' AND NOT (g->>'disposition'='review_required' AND EXISTS(SELECT 1 FROM jsonb_array_elements(missing_plan) x WHERE x->>'source_assessment'=g->>'source_assessment')))
    THEN blockers:=array_append(blockers,'avaliacoes_destino_sem_equivalencia'); END IF;
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(completions) e
    LEFT JOIN public.periodos_letivos pl ON pl.id=(e->>'periodo_letivo_id')::uuid AND pl.escola_id=p_school
    WHERE pl.id IS NULL OR public.academic_grade_window_state(pl.data_inicio,pl.data_fim,pl.trava_notas_em,now()) IS DISTINCT FROM 'current')
    THEN blockers:=array_append(blockers,'conclusao_periodo_fechado'); END IF;
  IF EXISTS(SELECT 1 FROM internal.mensalidade_transfer_holds WHERE escola_id=p_school AND matricula_id=m.id)
    OR EXISTS(SELECT 1 FROM public.mensalidades WHERE escola_id=p_school AND matricula_id=m.id
       AND (status IS NULL OR status NOT IN('pendente','atrasado','pago','isento','cancelado')
         OR (status IN('pendente','atrasado') AND (valor_pago_total IS DISTINCT FROM 0
           OR fiscal_documento_id IS NOT NULL OR turma_id IS DISTINCT FROM s.id))))
    THEN blockers:=array_append(blockers,'revisao_financeira_necessaria'); END IF;
  SELECT count(*) INTO finance_count FROM public.mensalidades WHERE escola_id=p_school AND matricula_id=m.id;
  -- Fingerprint is a revision, not a credential; all data re-read by writer under locks.
  RETURN jsonb_build_object('matricula_id',m.id,'turma_origem_id',s.id,'turma_destino_id',d.id,
    'session_id',m.session_id,'source_count',expected,'grades',grades,
    'equivalent_count',(SELECT count(*) FROM jsonb_array_elements(grades) g WHERE g->>'disposition'='equivalent' OR (g->>'disposition'='review_required' AND EXISTS(SELECT 1 FROM jsonb_array_elements(missing_plan) x WHERE x->>'source_assessment'=g->>'source_assessment'))),
    'missing_assessments',missing_plan,
    'history_only_count',(SELECT count(*) FROM jsonb_array_elements(grades) g WHERE g->>'disposition'='history_only'),
    'conclusions',completions,'dest_occupancy',dest_count,'vagas_restantes',greatest(0,coalesce(d.capacidade_maxima,0)-dest_count),'mudanca_turno',s.turno IS DISTINCT FROM d.turno,'finance_count',finance_count,'blockers',to_jsonb(blockers),
    'revision',md5(jsonb_build_object('enrollment',to_jsonb(m),'source',to_jsonb(s),'destination',to_jsonb(d),
       'grades',grades,'missing_assessments',missing_plan,'source_grades',(SELECT jsonb_agg(to_jsonb(n) ORDER BY n.id) FROM public.notas n WHERE n.escola_id=p_school AND n.matricula_id=m.id),
       'assessment_contracts',(SELECT jsonb_agg(jsonb_build_object('a',to_jsonb(a),'td',to_jsonb(td),'cm',to_jsonb(cm),'cc',to_jsonb(cc)) ORDER BY a.id)
         FROM public.avaliacoes a JOIN public.turma_disciplinas td ON td.id=a.turma_disciplina_id AND td.escola_id=p_school
           JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=p_school
           JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=p_school
         WHERE a.escola_id=p_school AND td.turma_id IN(s.id,d.id) AND a.ano_letivo=m.ano_letivo),
       'conclusions',completions,'fees',(SELECT jsonb_agg(to_jsonb(mn) ORDER BY mn.id) FROM public.mensalidades mn WHERE mn.escola_id=p_school AND mn.matricula_id=m.id))::text));
END $function$;
REVOKE ALL ON FUNCTION internal.course_transfer_plan_v1(uuid,uuid,uuid,boolean) FROM PUBLIC,anon,authenticated,service_role;


CREATE OR REPLACE FUNCTION internal.course_transfer_plan_v1(p_school uuid, p_enrollment uuid, p_destination uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
DECLARE m public.matriculas%ROWTYPE; s public.turmas%ROWTYPE; d public.turmas%ROWTYPE;
  grades jsonb; expected int; completions jsonb; blockers text[]:='{}';
  dest_count int; finance_count int;
BEGIN
  SELECT * INTO m FROM public.matriculas WHERE escola_id=p_school AND id=p_enrollment;
  IF NOT FOUND OR m.ativo IS DISTINCT FROM true OR m.status IS DISTINCT FROM 'ativo'
    THEN RAISE EXCEPTION 'Matrícula activa não encontrada' USING ERRCODE='P0002'; END IF;
  SELECT * INTO s FROM public.turmas WHERE escola_id=p_school AND id=m.turma_id;
  SELECT * INTO d FROM public.turmas WHERE escola_id=p_school AND id=p_destination;
  IF s.id IS NULL OR d.id IS NULL OR s.id=d.id OR s.curso_id IS NULL OR d.curso_id IS NULL
    OR s.curso_id=d.curso_id OR s.classe_num IS NULL OR s.classe_num IS DISTINCT FROM d.classe_num
    OR m.session_id IS NULL OR s.session_id IS DISTINCT FROM m.session_id
    OR d.session_id IS DISTINCT FROM m.session_id OR s.ano_letivo_id IS DISTINCT FROM m.session_id
    OR d.ano_letivo_id IS DISTINCT FROM m.session_id OR s.ano_letivo IS DISTINCT FROM m.ano_letivo
    OR d.ano_letivo IS DISTINCT FROM m.ano_letivo
    OR s.status_validacao IS DISTINCT FROM 'ativo' OR d.status_validacao IS DISTINCT FROM 'ativo'
    OR s.status_fecho IS DISTINCT FROM 'ABERTO' OR d.status_fecho IS DISTINCT FROM 'ABERTO'
    OR NOT EXISTS (SELECT 1 FROM public.anos_letivos y WHERE y.escola_id=p_school
       AND y.id=m.session_id AND y.ativo AND y.arquivado_em IS NULL AND y.ano=m.ano_letivo)
  THEN RAISE EXCEPTION 'Destino incompatível com o ano e a classe activos' USING ERRCODE='23514'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.turma_disciplinas td JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=p_school AND cm.curso_id=d.curso_id AND cm.classe_id=d.classe_id AND cm.ativo JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=p_school AND cc.ano_letivo_id=m.session_id AND cc.status='published' WHERE td.escola_id=p_school AND td.turma_id=d.id) THEN blockers:=array_append(blockers,'matriz_destino_nao_publicada'); END IF;
  SELECT count(*) INTO dest_count FROM public.matriculas WHERE escola_id=p_school AND turma_id=d.id
    AND session_id=m.session_id AND ativo;
  IF d.capacidade_maxima IS NULL OR dest_count>=d.capacidade_maxima
    THEN blockers:=array_append(blockers,'destino_sem_vagas'); END IF;
  IF public.turma_transfer_has_secondary_evidence_v1(p_school,m.id,s.id,m.aluno_id,m.ano_letivo)
    OR EXISTS(SELECT 1 FROM public.exame_resultados WHERE escola_id=p_school AND matricula_id=m.id)
    OR EXISTS(SELECT 1 FROM public.frequencias WHERE escola_id=p_school AND matricula_id=m.id)
    OR EXISTS(SELECT 1 FROM public.frequencia_status_periodo WHERE escola_id=p_school AND matricula_id=m.id)
    OR EXISTS(SELECT 1 FROM public.presencas WHERE escola_id=p_school AND aluno_id=m.aluno_id AND turma_id=s.id)
    OR EXISTS(SELECT 1 FROM internal.matricula_curricular_opcoes WHERE escola_id=p_school AND matricula_id=m.id)
    THEN blockers:=array_append(blockers,'historico_adicional_requer_revisao'); END IF;
  IF EXISTS(SELECT 1 FROM public.pautas_oficiais WHERE escola_id=p_school AND turma_id IN(s.id,d.id))
    OR EXISTS(SELECT 1 FROM public.pautas_lote_itens i JOIN public.pautas_lote_jobs j ON j.id=i.job_id
       WHERE j.escola_id=p_school AND i.turma_id IN(s.id,d.id))
    THEN blockers:=array_append(blockers,'pauta_oficial_ou_lote_existente'); END IF;
  IF EXISTS(SELECT 1 FROM public.notas n
    LEFT JOIN public.avaliacoes a ON a.id=n.avaliacao_id AND a.escola_id=p_school
    LEFT JOIN public.turma_disciplinas td ON td.id=a.turma_disciplina_id AND td.escola_id=p_school
    LEFT JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=p_school
    LEFT JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=p_school
    WHERE n.escola_id=p_school AND n.matricula_id=m.id AND
      (td.turma_id IS DISTINCT FROM s.id OR cm.curso_id IS DISTINCT FROM s.curso_id
       OR cm.classe_id IS DISTINCT FROM s.classe_id OR cm.ativo IS DISTINCT FROM TRUE
       OR cc.status IS DISTINCT FROM 'published' OR cc.ano_letivo_id IS DISTINCT FROM m.session_id))
    THEN blockers:=array_append(blockers,'matriz_origem_nao_reconciliada'); END IF;
  SELECT count(*) INTO expected FROM public.notas WHERE escola_id=p_school AND matricula_id=m.id;
  SELECT coalesce(jsonb_agg(to_jsonb(g) ORDER BY g.note_id),'[]'::jsonb) INTO grades
    FROM internal.course_transfer_grade_map_v1(p_school,m.id,d.id) g;
  IF jsonb_array_length(grades)<>expected OR expected=0
    THEN blockers:=array_append(blockers,'notas_sem_vinculo_ou_sem_evidencia'); END IF;
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(grades) g WHERE g->>'disposition' NOT IN ('history_only','equivalent'))
    OR EXISTS(SELECT 1 FROM jsonb_array_elements(grades) g WHERE g->>'target_assessment' IS NOT NULL
       GROUP BY g->>'target_assessment' HAVING count(*)>1)
    THEN blockers:=array_append(blockers,'equivalencias_ambiguas'); END IF;
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(grades) g
     LEFT JOIN public.periodos_letivos p ON p.id=(g->>'period_id')::uuid AND p.escola_id=p_school
     WHERE p.id IS NULL OR public.academic_grade_window_state(p.data_inicio,p.data_fim,p.trava_notas_em,now()) IS DISTINCT FROM 'current')
    THEN blockers:=array_append(blockers,'periodo_fechado_ou_invalido'); END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(pc) ORDER BY pc.id),'[]'::jsonb) INTO completions
    FROM public.pauta_conclusoes pc JOIN public.turma_disciplinas td
      ON td.id=pc.turma_disciplina_id AND td.escola_id=p_school
    JOIN public.periodos_letivos pl ON pl.id=pc.periodo_letivo_id AND pl.escola_id=p_school
    WHERE pc.escola_id=p_school AND td.turma_id IN(s.id,d.id) AND pl.ano_letivo_id=m.session_id;
  SELECT count(*) INTO finance_count FROM public.mensalidades WHERE escola_id=p_school AND matricula_id=m.id;
  -- Fingerprint is a revision, not a credential; all data re-read by writer under locks.
  RETURN jsonb_build_object('matricula_id',m.id,'turma_origem_id',s.id,'turma_destino_id',d.id,
    'session_id',m.session_id,'source_count',expected,'grades',grades,
    'equivalent_count',(SELECT count(*) FROM jsonb_array_elements(grades) g WHERE g->>'disposition'='equivalent'),
    'history_only_count',(SELECT count(*) FROM jsonb_array_elements(grades) g WHERE g->>'disposition'='history_only'),
    'conclusions',completions,'dest_occupancy',dest_count,'vagas_restantes',greatest(0,coalesce(d.capacidade_maxima,0)-dest_count),'mudanca_turno',s.turno IS DISTINCT FROM d.turno,'finance_count',finance_count,'blockers',to_jsonb(blockers),
    'revision',md5(jsonb_build_object('enrollment',to_jsonb(m),'source',to_jsonb(s),'destination',to_jsonb(d),
       'grades',grades,'source_grades',(SELECT jsonb_agg(to_jsonb(n) ORDER BY n.id) FROM public.notas n WHERE n.escola_id=p_school AND n.matricula_id=m.id),
       'assessment_contracts',(SELECT jsonb_agg(jsonb_build_object('a',to_jsonb(a),'td',to_jsonb(td),'cm',to_jsonb(cm),'cc',to_jsonb(cc)) ORDER BY a.id)
         FROM public.avaliacoes a JOIN public.turma_disciplinas td ON td.id=a.turma_disciplina_id AND td.escola_id=p_school
           JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=p_school
           JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=p_school
         WHERE a.escola_id=p_school AND td.turma_id IN(s.id,d.id) AND a.ano_letivo=m.ano_letivo),
       'conclusions',completions,'occupancy',dest_count,'fees',(SELECT jsonb_agg(to_jsonb(mn) ORDER BY mn.id) FROM public.mensalidades mn WHERE mn.escola_id=p_school AND mn.matricula_id=m.id))::text));
END $function$;
REVOKE ALL ON FUNCTION internal.course_transfer_plan_v1(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;


CREATE OR REPLACE FUNCTION public.klasse_class_organization_history_v1(p_school uuid, p_student uuid, p_year uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_year uuid:=p_year; found_years int; result jsonb;
BEGIN
 IF NOT klasse_private.class_organization_allowed(p_school) OR p_student IS NULL
 OR NOT coalesce(cc_security.allowed_aluno(p_school,p_student),false)
 THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Histórico académico indisponível.'; END IF;
 IF v_year IS NULL THEN
   SELECT count(*),min(id::text)::uuid INTO found_years,v_year FROM public.anos_letivos WHERE escola_id=p_school AND ativo AND arquivado_em IS NULL;
   IF found_years<>1 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Seleccione o ano lectivo.'; END IF;
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.anos_letivos y WHERE y.id=v_year AND y.escola_id=p_school)
 THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Ano lectivo indisponível.'; END IF;
 WITH allowed AS MATERIALIZED (
   SELECT r.id,r.created_at,r.source_turma_id,r.target_turma_id,r.source_notes,
     coalesce(nullif(s.nome,''),nullif(s.turma_codigo,''),'Turma de origem') source_name,
     coalesce(nullif(d.nome,''),nullif(d.turma_codigo,''),'Turma de destino') target_name
   FROM internal.course_transfer_reviews_v1 r
   JOIN public.matriculas m ON m.id=r.matricula_id AND m.escola_id=p_school AND m.aluno_id=p_student AND m.session_id=v_year
   JOIN public.turmas s ON s.id=r.source_turma_id AND s.escola_id=p_school AND s.session_id=v_year
   JOIN public.turmas d ON d.id=r.target_turma_id AND d.escola_id=p_school AND d.session_id=v_year
   WHERE r.escola_id=p_school AND r.result IS NOT NULL
     AND s.curso_id IS NOT NULL AND s.curso_id=d.curso_id AND s.classe_id IS NOT NULL AND s.classe_id=d.classe_id
     AND cc_security.allowed_turma(p_school,s.id,m.ano_letivo) AND cc_security.allowed_turma(p_school,d.id,m.ano_letivo)
   ORDER BY r.created_at DESC,r.id DESC LIMIT 51
 ), items AS (
   SELECT a.id,a.created_at,a.source_name,a.target_name,
      jsonb_array_length(a.source_notes) note_count,
      (SELECT coalesce(jsonb_agg(jsonb_build_object(
        'discipline',n.value->'mapping'->>'discipline_name','component',n.value->'mapping'->>'component',
        'term',n.value->'assessment'->'trimestre','value',n.value->'note'->'valor',
        'exempt',coalesce(n.value->'note'->'is_isento'='true'::jsonb,false))
        ORDER BY n.value->'mapping'->>'discipline_name',n.value->'assessment'->>'trimestre',n.value->'mapping'->>'component',n.ordinality),'[]'::jsonb)
        FROM jsonb_array_elements(a.source_notes) WITH ORDINALITY n(value,ordinality)) notes
   FROM allowed a ORDER BY a.created_at DESC,a.id DESC LIMIT 50
 )
 SELECT jsonb_build_object('ok',true,'items',coalesce(jsonb_agg(to_jsonb(i) ORDER BY i.created_at DESC,i.id DESC),'[]'::jsonb),
    'has_more',(SELECT count(*) FROM allowed)>50) INTO result FROM items i;
 RETURN result;
END $function$;
REVOKE ALL ON FUNCTION public.klasse_class_organization_history_v1(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_class_organization_history_v1(uuid,uuid,uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.reconcile_course_transfer_v1(p_escola_id uuid, p_matricula_id uuid, p_turma_destino_id uuid, p_revision text, p_motivo text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  actor uuid:=auth.uid(); m public.matriculas%ROWTYPE; after_m public.matriculas%ROWTYPE;
  s_id uuid; plan jsonb; entry jsonb; rec record; prev internal.course_transfer_reviews_v1%ROWTYPE;
  archive_id uuid; old_notes jsonb; old_fees jsonb; new_fees jsonb;
  finance_evidence jsonb; v_result jsonb; receipts jsonb:='[]'; note_count int;
  n_equiv int:=0; n_hist int:=0; n_rows int; result_pauta jsonb; errmsg text;
  organization_move boolean:=false; organization_batch boolean:=false; legacy_actor boolean:=false; organization_context boolean:=false;
  reason text:=nullif(btrim(p_motivo),''); course_before uuid; class_before uuid;
BEGIN
  legacy_actor:=coalesce(internal.course_transfer_actor_v1(p_escola_id),false);
  -- Secretary only receives the same-class path through the exact, private
  -- transaction nonce; never extend the ordinary course-change authority.
  organization_context:=klasse_private.class_organization_allowed(p_escola_id)
    AND EXISTS(SELECT 1 FROM klasse_private.class_organization_nonce_v1 n
     WHERE n.tx=txid_current() AND n.actor=auth.uid() AND n.school=p_escola_id
       AND n.target=p_turma_destino_id AND n.kind IN ('individual','batch'));
  IF NOT legacy_actor AND NOT organization_context
  THEN RAISE EXCEPTION 'Sem autorização para conciliar mudança de curso' USING ERRCODE='42501'; END IF;
  IF reason IS NULL OR length(reason) NOT BETWEEN 10 AND 300 OR p_revision IS NULL OR p_revision !~ '^[a-f0-9]{32}$'
  THEN RAISE EXCEPTION 'Confirme a prévia e indique um motivo' USING ERRCODE='23514'; END IF;
  SELECT * INTO m FROM public.matriculas WHERE escola_id=p_escola_id AND id=p_matricula_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Matrícula não encontrada' USING ERRCODE='P0002'; END IF;
  s_id:=m.turma_id;
  organization_move:=EXISTS(SELECT 1 FROM klasse_private.class_organization_nonce_v1 n WHERE n.tx=txid_current() AND n.actor=auth.uid() AND n.school=p_escola_id AND n.source=s_id AND n.target=p_turma_destino_id AND n.kind IN ('individual','batch'));
  organization_batch:=organization_move AND EXISTS(SELECT 1 FROM klasse_private.class_organization_nonce_v1 n WHERE n.tx=txid_current() AND n.actor=auth.uid() AND n.school=p_escola_id AND n.source=s_id AND n.target=p_turma_destino_id AND n.kind='batch');
  IF NOT legacy_actor AND NOT organization_move
  THEN RAISE EXCEPTION 'Sem autorização para conciliar mudança de curso' USING ERRCODE='42501'; END IF;
  IF organization_move THEN PERFORM klasse_private.class_organization_assert_scope(p_escola_id,s_id,p_turma_destino_id,m.session_id,m.aluno_id); END IF;
  SELECT * INTO prev FROM internal.course_transfer_reviews_v1
    WHERE escola_id=p_escola_id AND matricula_id=p_matricula_id AND revision=p_revision;
  IF FOUND THEN
    -- Class organization returns only its academic projection, never the
    -- underlying writer's financial result on a direct replay.
    IF EXISTS(SELECT 1 FROM public.turmas a JOIN public.turmas b ON b.escola_id=a.escola_id AND b.id=prev.target_turma_id
      WHERE a.escola_id=p_escola_id AND a.id=prev.source_turma_id AND a.curso_id=b.curso_id AND a.classe_id=b.classe_id)
    THEN RAISE EXCEPTION 'Revisão de organização já utilizada' USING ERRCODE='PT409'; END IF;
    IF prev.target_turma_id IS DISTINCT FROM p_turma_destino_id OR m.turma_id IS DISTINCT FROM p_turma_destino_id
       OR prev.result IS NULL OR NOT coalesce(cc_security.allowed_turma(p_escola_id,prev.source_turma_id,m.ano_letivo),false)
       OR NOT coalesce(cc_security.allowed_turma(p_escola_id,prev.target_turma_id,m.ano_letivo),false)
    THEN RAISE EXCEPTION 'Revisão já utilizada ou turma não autorizada' USING ERRCODE=CASE WHEN organization_move THEN 'PT409' ELSE '40001' END; END IF;
    RETURN prev.result || jsonb_build_object('replayed',true);
  END IF;
  IF s_id IS NULL OR s_id=p_turma_destino_id
    OR NOT coalesce(cc_security.allowed_turma(p_escola_id,s_id,m.ano_letivo),false)
    OR NOT coalesce(cc_security.allowed_turma(p_escola_id,p_turma_destino_id,m.ano_letivo),false)
  THEN RAISE EXCEPTION 'Turmas não autorizadas' USING ERRCODE='42501'; END IF;

  -- Classes then enrollment: existing transfer and publication order.
  PERFORM 1 FROM public.turmas WHERE escola_id=p_escola_id AND id IN(s_id,p_turma_destino_id)
    ORDER BY id FOR UPDATE;
  GET DIAGNOSTICS n_rows=ROW_COUNT;
  IF n_rows<>2 THEN RAISE EXCEPTION 'Turmas não encontradas' USING ERRCODE='23514'; END IF;
  SELECT * INTO m FROM public.matriculas WHERE escola_id=p_escola_id AND id=p_matricula_id
    AND turma_id=s_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Matrícula alterada; actualize a prévia' USING ERRCODE=CASE WHEN organization_move THEN 'PT409' ELSE '40001' END; END IF;

  -- Lock only relevant active-year curriculum and assessment references.
  PERFORM 1 FROM public.turma_disciplinas td JOIN public.curso_matriz cm
    ON cm.id=td.curso_matriz_id AND cm.escola_id=p_escola_id
    JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=p_escola_id
    WHERE td.escola_id=p_escola_id AND td.turma_id IN(s_id,p_turma_destino_id)
    ORDER BY td.id FOR SHARE OF td,cm,cc NOWAIT;
  PERFORM 1 FROM public.avaliacoes a JOIN public.turma_disciplinas td
    ON td.id=a.turma_disciplina_id AND td.escola_id=p_escola_id
    JOIN public.periodos_letivos pl ON pl.id=a.periodo_letivo_id AND pl.escola_id=p_escola_id
    WHERE a.escola_id=p_escola_id AND td.turma_id IN(s_id,p_turma_destino_id)
    AND a.ano_letivo=m.ano_letivo ORDER BY a.id FOR SHARE OF a,pl NOWAIT;
  PERFORM 1 FROM public.notas WHERE escola_id=p_escola_id AND matricula_id=m.id ORDER BY id FOR UPDATE;
  IF NOT pg_try_advisory_xact_lock(hashtextextended('financeiro:student:'||p_escola_id::text||':'||m.aluno_id::text,0))
  THEN RAISE EXCEPTION 'Pagamento em processamento; tente novamente' USING ERRCODE=CASE WHEN organization_move THEN 'PT409' ELSE '40001' END; END IF;
  PERFORM 1 FROM public.mensalidades WHERE escola_id=p_escola_id AND matricula_id=m.id ORDER BY id FOR UPDATE;
  -- Acquire every canonical completion key for both classes (including
  -- offerings not yet concluded), so a new conclusion cannot race the roster.
  FOR rec IN SELECT td.id turma_disciplina_id,pl.id periodo_letivo_id FROM public.turma_disciplinas td
    JOIN public.periodos_letivos pl ON pl.escola_id=p_escola_id AND pl.ano_letivo_id=m.session_id
      AND pl.tipo::text='TRIMESTRE' AND pl.offering_id IS NULL
    WHERE td.escola_id=p_escola_id AND td.turma_id IN(s_id,p_turma_destino_id)
    ORDER BY td.id,pl.id
  LOOP
    IF NOT pg_try_advisory_xact_lock(hashtextextended(p_escola_id::text||':'||rec.turma_disciplina_id::text||':'||rec.periodo_letivo_id::text,0))
    THEN RAISE EXCEPTION 'Pauta em conclusão; tente novamente' USING ERRCODE=CASE WHEN organization_move THEN 'PT409' ELSE '40001' END; END IF;
  END LOOP;
  -- A completion writer takes its advisory lock before the class: fail rather
  -- than waiting in reverse order. Never touch conclusões of another term/year.
  FOR rec IN SELECT pc.* FROM public.pauta_conclusoes pc JOIN public.turma_disciplinas td
    ON td.id=pc.turma_disciplina_id AND td.escola_id=p_escola_id
    JOIN public.periodos_letivos pl ON pl.id=pc.periodo_letivo_id AND pl.escola_id=p_escola_id
    WHERE pc.escola_id=p_escola_id AND td.turma_id IN(s_id,p_turma_destino_id) AND pl.ano_letivo_id=m.session_id
    ORDER BY pc.turma_disciplina_id,pc.periodo_letivo_id FOR UPDATE OF pc NOWAIT
  LOOP
    IF NOT pg_try_advisory_xact_lock(hashtextextended(p_escola_id::text||':'||rec.turma_disciplina_id::text||':'||rec.periodo_letivo_id::text,0))
    THEN RAISE EXCEPTION 'Pauta em conclusão; tente novamente' USING ERRCODE=CASE WHEN organization_move THEN 'PT409' ELSE '40001' END; END IF;
    IF NOT EXISTS(SELECT 1 FROM public.periodos_letivos p WHERE p.id=rec.periodo_letivo_id AND p.escola_id=p_escola_id
       AND public.academic_grade_window_state(p.data_inicio,p.data_fim,p.trava_notas_em,now())='current')
    THEN RAISE EXCEPTION 'Conclusão em período fechado; solicite reabertura oficial' USING ERRCODE='23514'; END IF;
  END LOOP;

  -- Re-read all evidence under locks, in the same transaction as the write.
  IF organization_move THEN
    plan:=internal.course_transfer_plan_v1(p_escola_id,m.id,p_turma_destino_id,true);
  ELSE
    plan:=internal.course_transfer_plan_v1(p_escola_id,m.id,p_turma_destino_id);
  END IF;
  IF plan->>'revision' IS DISTINCT FROM p_revision
  THEN RAISE EXCEPTION 'Dados alterados; actualize e confirme novamente' USING ERRCODE=CASE WHEN organization_move THEN 'PT409' ELSE '40001' END; END IF;
  IF organization_move AND coalesce(jsonb_array_length(plan->'missing_assessments'),0)<>0 THEN RAISE EXCEPTION 'Avaliações de destino ainda não preparadas' USING ERRCODE='23514'; END IF;
  IF plan->'blockers' IS DISTINCT FROM '[]'::jsonb
  THEN RAISE EXCEPTION 'Reconciliação bloqueada; revise a prévia' USING ERRCODE='23514'; END IF;

  -- This version is deliberately narrow: equal-price, unchanged obligations,
  -- no holds, no repricing or settled payments. More complex moves must have
  -- a separately reviewed financial plan, not a false academic success.
  IF EXISTS(SELECT 1 FROM internal.mensalidade_transfer_holds WHERE escola_id=p_escola_id AND matricula_id=m.id)
    OR EXISTS(SELECT 1 FROM public.mensalidades WHERE escola_id=p_escola_id AND matricula_id=m.id
       AND (CASE WHEN organization_move THEN
          status IS NULL OR status NOT IN('pendente','atrasado','pago','isento','cancelado')
          OR (status IN('pendente','atrasado') AND (valor_pago_total IS DISTINCT FROM 0
            OR fiscal_documento_id IS NOT NULL OR turma_id IS DISTINCT FROM s_id))
        ELSE status NOT IN('pendente','atrasado') OR valor_pago_total IS DISTINCT FROM 0
          OR fiscal_documento_id IS NOT NULL OR turma_id IS DISTINCT FROM s_id END))
  THEN RAISE EXCEPTION 'Existem títulos protegidos; concilie o financeiro primeiro' USING ERRCODE='23514'; END IF;
  SELECT coalesce(jsonb_agg(CASE WHEN organization_move AND mn.status IN('pago','isento','cancelado') THEN to_jsonb(mn) WHEN organization_move THEN to_jsonb(mn)-ARRAY['turma_id','updated_at','updated_by'] ELSE to_jsonb(mn)-ARRAY['turma_id','tabela_id','updated_at','updated_by'] END ORDER BY mn.id),'[]') INTO old_fees
    FROM public.mensalidades mn WHERE escola_id=p_escola_id AND matricula_id=m.id;

  -- All originals and their academic references are captured before any
  -- reassignment. History-only grades are never counted in the new offering.
  SELECT coalesce(jsonb_agg(jsonb_build_object('note',to_jsonb(n),'assessment',to_jsonb(a),
    'mapping',g.value) ORDER BY n.id),'[]') INTO old_notes
    FROM public.notas n JOIN public.avaliacoes a ON a.id=n.avaliacao_id AND a.escola_id=p_escola_id
    JOIN jsonb_array_elements(plan->'grades') g(value) ON (g.value->>'note_id')::uuid=n.id
    WHERE n.escola_id=p_escola_id AND n.matricula_id=m.id;
  IF jsonb_array_length(old_notes)<>(plan->>'source_count')::int
    THEN RAISE EXCEPTION 'Histórico incompleto' USING ERRCODE='23514'; END IF;
  INSERT INTO internal.course_transfer_reviews_v1(escola_id,matricula_id,source_turma_id,target_turma_id,
    actor_id,motivo,revision,source_enrollment,source_notes,source_conclusions)
  VALUES(p_escola_id,m.id,s_id,p_turma_destino_id,actor,reason,p_revision,to_jsonb(m),old_notes,plan->'conclusions')
  RETURNING id INTO archive_id;
  -- Extension of the existing audited retificação context, not a general
  -- permission: one exact enrollment, source, target and actor. All other
  -- enrollment and grade guards remain active and any refusal aborts.
  INSERT INTO public.balcao_pauta_turma_correction_nonce(escola_id,matricula_id,actor_id,turma_origem_id,turma_destino_id)
    VALUES(p_escola_id,m.id,actor,s_id,p_turma_destino_id);
  UPDATE public.matriculas SET turma_id=p_turma_destino_id,updated_at=now(),updated_by=actor
    WHERE escola_id=p_escola_id AND id=m.id AND turma_id=s_id;
  GET DIAGNOSTICS n_rows=ROW_COUNT;
  IF n_rows<>1 THEN RAISE EXCEPTION 'Matrícula não alterada' USING ERRCODE=CASE WHEN organization_move THEN 'PT409' ELSE '40001' END; END IF;
  DELETE FROM public.balcao_pauta_turma_correction_nonce WHERE escola_id=p_escola_id AND matricula_id=m.id
    AND actor_id=actor AND turma_origem_id=s_id AND turma_destino_id=p_turma_destino_id;

  -- Modify only canonical assessment reference, never the grade's value.
  IF organization_move THEN
    UPDATE public.notas n SET avaliacao_id=(g.value->>'target_assessment')::uuid
      FROM jsonb_array_elements(plan->'grades') g(value)
      WHERE n.escola_id=p_escola_id AND n.matricula_id=m.id AND n.id=(g.value->>'note_id')::uuid
        AND n.avaliacao_id=(g.value->>'source_assessment')::uuid AND g.value->>'disposition'='equivalent';
    GET DIAGNOSTICS n_equiv=ROW_COUNT;
  ELSE
  FOR entry IN SELECT value FROM jsonb_array_elements(plan->'grades') ORDER BY value->>'note_id' LOOP
    IF entry->>'disposition'='equivalent' THEN
      UPDATE public.notas SET avaliacao_id=(entry->>'target_assessment')::uuid
        WHERE id=(entry->>'note_id')::uuid AND escola_id=p_escola_id AND matricula_id=m.id
          AND avaliacao_id=(entry->>'source_assessment')::uuid;
      GET DIAGNOSTICS n_rows=ROW_COUNT;
      n_equiv:=n_equiv+1;
    ELSIF entry->>'disposition'='history_only' THEN
      -- Archive was written above in this transaction. Do not leave the
      -- obsolete assessment in the live grade reader's domain.
      DELETE FROM public.notas WHERE id=(entry->>'note_id')::uuid AND escola_id=p_escola_id AND matricula_id=m.id
          AND avaliacao_id=(entry->>'source_assessment')::uuid;
      GET DIAGNOSTICS n_rows=ROW_COUNT;
      n_hist:=n_hist+1;
    ELSE RAISE EXCEPTION 'Equivalência não decidida' USING ERRCODE='23514'; END IF;
    IF n_rows<>1 THEN RAISE EXCEPTION 'Nota alterada durante reconciliação' USING ERRCODE=CASE WHEN organization_move THEN 'PT409' ELSE '40001' END; END IF;
  END LOOP;
  END IF;
  SELECT count(*) INTO note_count FROM public.notas WHERE escola_id=p_escola_id AND matricula_id=m.id;
  IF note_count<>n_equiv OR n_equiv<>(plan->>'equivalent_count')::int OR n_hist<>(plan->>'history_only_count')::int
    OR EXISTS(SELECT 1 FROM jsonb_array_elements(old_notes) e
       LEFT JOIN public.notas n ON n.id=(e->'note'->>'id')::uuid AND n.escola_id=p_escola_id AND n.matricula_id=m.id
       WHERE (e->'mapping'->>'disposition'='equivalent' AND
         (n.id IS NULL OR n.avaliacao_id IS DISTINCT FROM (e->'mapping'->>'target_assessment')::uuid
          OR (to_jsonb(n)-ARRAY['avaliacao_id','updated_at','updated_by']) IS DISTINCT FROM ((e->'note')-ARRAY['avaliacao_id','updated_at','updated_by'])))
       OR (e->'mapping'->>'disposition'='history_only' AND n.id IS NOT NULL))
  THEN RAISE EXCEPTION 'Notas reconciliadas sem paridade' USING ERRCODE='23514'; END IF;

  -- Reuse the canonical completion writer and recompute from the current
  -- eligible roster and required components. Old receipts remain archived;
  -- if genuinely incomplete, leave the current receipt absent, not stale.
  -- In a reviewed whole-class transaction, keep original receipts unchanged
  -- until the last roster mutation; the last call revalidates once, atomically.
  IF NOT organization_batch OR NOT EXISTS(SELECT 1 FROM public.matriculas e WHERE e.escola_id=p_escola_id AND e.turma_id=s_id AND e.session_id=m.session_id AND e.ativo AND e.status='ativo') THEN
  FOR entry IN SELECT value FROM jsonb_array_elements(plan->'conclusions') ORDER BY value->>'id' LOOP
    DELETE FROM public.pauta_conclusoes WHERE escola_id=p_escola_id AND id=(entry->>'id')::uuid
      AND turma_disciplina_id=(entry->>'turma_disciplina_id')::uuid AND periodo_letivo_id=(entry->>'periodo_letivo_id')::uuid;
    GET DIAGNOSTICS n_rows=ROW_COUNT;
    IF n_rows<>1 THEN RAISE EXCEPTION 'Conclusão alterada durante reconciliação' USING ERRCODE=CASE WHEN organization_move THEN 'PT409' ELSE '40001' END; END IF;
    BEGIN
      result_pauta:=public.concluir_pauta_trimestral(p_escola_id,(entry->>'turma_disciplina_id')::uuid,(entry->>'periodo_letivo_id')::uuid);
      IF result_pauta->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Revalidação de pauta falhou'; END IF;
      receipts:=receipts||jsonb_build_array(jsonb_build_object('previous_id',entry->>'id','status','revalidada','result',result_pauta));
    EXCEPTION WHEN SQLSTATE 'P0001' THEN
      GET STACKED DIAGNOSTICS errmsg=MESSAGE_TEXT;
      IF errmsg NOT LIKE 'Ainda faltam % notas/componentes nesta pauta.%' AND errmsg<>'A turma não possui matrículas ativas.'
      THEN RAISE; END IF;
      receipts:=receipts||jsonb_build_array(jsonb_build_object('previous_id',entry->>'id','status','pendente','reason',errmsg));
    END;
  END LOOP;
  END IF;

  SELECT * INTO after_m FROM public.matriculas WHERE escola_id=p_escola_id AND id=m.id;
  IF after_m.turma_id IS DISTINCT FROM p_turma_destino_id
    OR (to_jsonb(after_m)-ARRAY['turma_id','numero_chamada','updated_at','updated_by']) IS DISTINCT FROM
       (to_jsonb(m)-ARRAY['turma_id','numero_chamada','updated_at','updated_by'])
  THEN RAISE EXCEPTION 'Identidade ou contexto financeiro da matrícula alterado' USING ERRCODE='23514'; END IF;
  SELECT coalesce(jsonb_agg(CASE WHEN organization_move AND mn.status IN('pago','isento','cancelado') THEN to_jsonb(mn) WHEN organization_move THEN to_jsonb(mn)-ARRAY['turma_id','updated_at','updated_by'] ELSE to_jsonb(mn)-ARRAY['turma_id','tabela_id','updated_at','updated_by'] END ORDER BY mn.id),'[]') INTO new_fees
    FROM public.mensalidades mn WHERE escola_id=p_escola_id AND matricula_id=m.id;
  SELECT details INTO finance_evidence FROM public.audit_logs WHERE escola_id=p_escola_id AND entity_id=m.id::text
    AND action='MATRICULA_FINANCEIRO_SINCRONIZADO' AND details->>'txid'=txid_current()::text
    AND details->>'turma_origem_id'=s_id::text AND details->>'turma_destino_id'=p_turma_destino_id::text
    ORDER BY id DESC LIMIT 1;
  IF old_fees IS DISTINCT FROM new_fees OR finance_evidence IS NULL
    OR coalesce((finance_evidence->>'pendentes_protegidas')::int,-1)<>0
    OR coalesce((finance_evidence->>'ajuste_total')::numeric,1)<>0
    OR EXISTS(SELECT 1 FROM public.mensalidades WHERE escola_id=p_escola_id AND matricula_id=m.id AND turma_id IS DISTINCT FROM p_turma_destino_id AND (NOT organization_move OR status NOT IN('pago','isento','cancelado')))
  THEN RAISE EXCEPTION 'Financeiro não preservado; operação revertida' USING ERRCODE='23514'; END IF;
  v_result:=jsonb_build_object('ok',true,'id',archive_id,'matricula_id',m.id,'turma_destino_id',p_turma_destino_id,
    'equivalent_count',n_equiv,'history_only_count',n_hist,'original_count',jsonb_array_length(old_notes),
    'monthly_count',jsonb_array_length(old_fees),'conclusions',receipts,'replayed',false);
  UPDATE internal.course_transfer_reviews_v1 SET result=v_result
    WHERE id=archive_id AND escola_id=p_escola_id AND matricula_id=m.id;
  INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details,before,after)
    VALUES(p_escola_id,actor,CASE WHEN organization_move THEN 'MATRICULA_TURMA_RECONCILIADA' ELSE 'MATRICULA_CURSO_RECONCILIADO' END,'matriculas',m.id::text,'secretaria',
      jsonb_build_object('review_id',archive_id,'motivo',reason,'revision',p_revision,'equivalentes',n_equiv,'historico',n_hist,'mensalidades',jsonb_array_length(old_fees)),
      jsonb_build_object('turma_id',s_id),jsonb_build_object('turma_id',p_turma_destino_id));
  RETURN v_result;
END $function$;
REVOKE ALL ON FUNCTION public.reconcile_course_transfer_v1(uuid,uuid,uuid,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.reconcile_course_transfer_v1(uuid,uuid,uuid,text,text) TO authenticated;

CREATE OR REPLACE FUNCTION internal.course_transfer_grade_map_v1(p_school uuid, p_enrollment uuid, p_destination uuid)
 RETURNS TABLE(note_id uuid, source_assessment uuid, target_assessment uuid, discipline_id uuid, discipline_name text, component text, period_id uuid, disposition text)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  WITH src AS (
    SELECT n.id,n.avaliacao_id,a.tipo,a.peso,a.nota_max,a.periodo_letivo_id,
           a.trimestre,a.ano_letivo,td.avaliacao_modelo_snapshot,
           cm.disciplina_id,d.nome,td.turma_id,m.turma_id AS enrolled_turma
    FROM public.notas n
    JOIN public.matriculas m ON m.id=n.matricula_id AND m.escola_id=n.escola_id
    JOIN public.avaliacoes a ON a.id=n.avaliacao_id AND a.escola_id=n.escola_id
    JOIN public.turma_disciplinas td ON td.id=a.turma_disciplina_id AND td.escola_id=n.escola_id
    JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=n.escola_id
    JOIN public.disciplinas_catalogo d ON d.id=cm.disciplina_id AND d.escola_id=n.escola_id
    WHERE n.escola_id=p_school AND n.matricula_id=p_enrollment
  ), dst_curr AS (
    SELECT cm.id, cm.disciplina_id
    FROM public.turmas t
    JOIN public.curso_matriz cm ON cm.escola_id=p_school AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id AND cm.ativo
    JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=p_school
        AND cc.ano_letivo_id=t.session_id AND cc.status='published'
    WHERE t.escola_id=p_school AND t.id=p_destination
  ), dst AS (
    SELECT td.id AS offering_id,cm.disciplina_id,td.avaliacao_modelo_snapshot
    FROM public.turma_disciplinas td
    JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=p_school
    JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=p_school
      AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id AND cm.ativo
    JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id
      AND cc.escola_id=p_school AND cc.ano_letivo_id=t.session_id AND cc.status='published'
    WHERE td.escola_id=p_school AND td.turma_id=p_destination
  )
  SELECT s.id,s.avaliacao_id,
    CASE WHEN s.turma_id=s.enrolled_turma AND x.offers=1 AND x.matches=1 AND (SELECT count(*) FROM dst_curr c WHERE c.disciplina_id=s.disciplina_id)=1 THEN x.target_id END,
    s.disciplina_id,s.nome,s.tipo,s.periodo_letivo_id,
    CASE
      WHEN s.turma_id IS DISTINCT FROM s.enrolled_turma THEN 'invalid_source'
      WHEN x.offers=0 AND NOT EXISTS(SELECT 1 FROM dst_curr c WHERE c.disciplina_id=s.disciplina_id) THEN 'history_only'
      WHEN x.offers=1 AND x.matches=1 AND (SELECT count(*) FROM dst_curr c WHERE c.disciplina_id=s.disciplina_id)=1 THEN 'equivalent'
      ELSE 'review_required'
    END
  FROM src s CROSS JOIN LATERAL (
    SELECT count(DISTINCT dst.offering_id) AS offers,
           count(*) FILTER (WHERE a.id IS NOT NULL) AS matches,
           (array_agg(a.id ORDER BY a.id) FILTER (WHERE a.id IS NOT NULL))[1] AS target_id
    FROM dst LEFT JOIN public.avaliacoes a ON a.turma_disciplina_id=dst.offering_id
       AND a.escola_id=p_school AND a.ano_letivo=s.ano_letivo
       AND a.trimestre=s.trimestre AND a.periodo_letivo_id=s.periodo_letivo_id
       AND upper(trim(a.tipo))=upper(trim(s.tipo))
       AND a.peso IS NOT DISTINCT FROM s.peso AND a.nota_max IS NOT DISTINCT FROM s.nota_max
       AND s.nota_max IS NOT NULL AND s.avaliacao_modelo_snapshot IS NOT NULL
       AND dst.avaliacao_modelo_snapshot=s.avaliacao_modelo_snapshot
    WHERE dst.disciplina_id=s.disciplina_id
  ) x
  ORDER BY s.id
$function$;
REVOKE ALL ON FUNCTION internal.course_transfer_grade_map_v1(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;


CREATE OR REPLACE FUNCTION klasse_private.class_organization_allowed(p_school uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 SELECT coalesce(p_school=public.current_tenant_escola_id()
   AND public.klasse_auth_session_live() IS TRUE
   AND a->>'user_id'=auth.uid()::text AND a->>'school_id'=p_school::text
   AND CASE
     WHEN a->>'membership_role'='diretor_pedagogico' THEN
       klasse_private.has_academic_capability(p_school,'classes.edit')
       AND klasse_private.has_academic_capability(p_school,'students.read')
     WHEN a->>'membership_role'='diretor' THEN a->'capabilities' ? 'classes.edit'
     WHEN a->>'membership_role'='admin_financeiro' THEN a->>'portal'='operacoes'
     WHEN a->>'membership_role' IN ('admin','admin_escola','staff_admin') THEN a->>'portal'='admin'
     WHEN a->>'membership_role' IN ('secretaria','admin_secretaria','admin_secretario','secretaria_financeiro') THEN a->>'portal'='secretaria'
     ELSE false
   END
   AND EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
    WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_class_organization_enabled),false)
 FROM (SELECT public.klasse_institutional_membership_authority(p_school) a) q
$function$;
REVOKE ALL ON FUNCTION klasse_private.class_organization_allowed(uuid) FROM PUBLIC,anon,authenticated,service_role;


CREATE OR REPLACE FUNCTION klasse_private.class_organization_assert_scope(p_school uuid, p_source uuid, p_target uuid, p_year uuid, p_student uuid DEFAULT NULL::uuid)
 RETURNS void
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
 IF NOT klasse_private.class_organization_allowed(p_school)
 OR NOT EXISTS(SELECT 1 FROM public.anos_letivos y WHERE y.id=p_year AND y.escola_id=p_school AND y.ativo AND y.arquivado_em IS NULL)
 OR NOT EXISTS(SELECT 1 FROM public.turmas t WHERE t.id=p_source AND t.escola_id=p_school AND t.session_id=p_year AND t.ano_letivo_id=p_year
   AND cc_security.allowed_turma(p_school,t.id,t.ano_letivo))
 OR (p_target IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.turmas t WHERE t.id=p_target AND t.escola_id=p_school AND t.session_id=p_year AND t.ano_letivo_id=p_year
   AND cc_security.allowed_turma(p_school,t.id,t.ano_letivo)))
 OR (p_student IS NOT NULL AND NOT coalesce(cc_security.allowed_aluno(p_school,p_student),false))
 THEN RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='Sem permissão para esta operação académica.'; END IF;
END $function$;
REVOKE ALL ON FUNCTION klasse_private.class_organization_assert_scope(uuid,uuid,uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

SET check_function_bodies=true;

DO $seed$
DECLARE s uuid:='00000000-0000-4000-8000-000000000001'; y uuid:='00000000-0000-4000-8000-000000000002'; p uuid:='00000000-0000-4000-8000-000000000010';
 src uuid:='00000000-0000-4000-8000-000000000220'; dst uuid:='00000000-0000-4000-8000-000000000221';
 scl uuid:='00000000-0000-4000-8000-000000000222'; dcl uuid:='00000000-0000-4000-8000-000000000223';
 m uuid:='00000000-0000-4000-8000-000000000224'; student uuid:='00000000-0000-4000-8000-000000000225';
 fake_d uuid:='00000000-0000-4000-8000-000000000226'; orphan_m uuid:='00000000-0000-4000-8000-000000000227'; orphan_student uuid:='00000000-0000-4000-8000-000000000228';
 course uuid:='00000000-0000-4000-8000-000000000100'; curriculum uuid:='00000000-0000-4000-8000-000000000098';
 d1 uuid:='00000000-0000-4000-8000-000000000096'; d2 uuid:='00000000-0000-4000-8000-000000000097';
 sm1 uuid:='00000000-0000-4000-8000-000000000229'; sm2 uuid:='00000000-0000-4000-8000-000000000230';
 dm1 uuid:='00000000-0000-4000-8000-000000000231'; dm2 uuid:='00000000-0000-4000-8000-000000000232';
 so1 uuid:='00000000-0000-4000-8000-000000000233'; so2 uuid:='00000000-0000-4000-8000-000000000234';
 do1 uuid:='00000000-0000-4000-8000-000000000235'; do2 uuid:='00000000-0000-4000-8000-000000000236';
 sa1 uuid:='00000000-0000-4000-8000-000000000237'; sa2 uuid:='00000000-0000-4000-8000-000000000238';
 da1 uuid:='00000000-0000-4000-8000-000000000239'; da2 uuid:='00000000-0000-4000-8000-000000000240';
 n1 uuid:='00000000-0000-4000-8000-000000000241'; n2 uuid:='00000000-0000-4000-8000-000000000242'; onote uuid:='00000000-0000-4000-8000-000000000243';
 yr int:=extract(year from (statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date);
 model jsonb:='{"formula":"MAC_NPT","scale":20}';
BEGIN
 INSERT INTO public.turmas(id,escola_id,session_id,ano_letivo_id,ano_letivo,status_validacao,status_fecho,classe_id,curso_id)
 VALUES(src,s,y,y,yr,'ativo','ABERTO',scl,course),(dst,s,y,y,yr,'ativo','ABERTO',dcl,course);
 INSERT INTO public.disciplinas_catalogo VALUES(fake_d,s,'Opcional');
 INSERT INTO public.curso_matriz VALUES(sm1,s,curriculum,d1,true,NULL,true,scl,course),(sm2,s,curriculum,d2,true,NULL,true,scl,course),
 (dm1,s,curriculum,d1,true,NULL,true,dcl,course),(dm2,s,curriculum,fake_d,true,NULL,true,dcl,course);
 INSERT INTO public.turma_disciplinas(id,escola_id,turma_id,curso_matriz_id,avaliacao_modelo_snapshot)
 VALUES(so1,s,src,sm1,model),(so2,s,src,sm2,model),(do1,s,dst,dm1,model),(do2,s,dst,dm2,model);
 INSERT INTO public.avaliacoes(id,escola_id,turma_disciplina_id,periodo_letivo_id,nome,peso,nota_max,ano_letivo,trimestre,tipo)
 VALUES(sa1,s,so1,p,'MAC',1,20,yr,1,'MAC'),(sa2,s,so2,p,'MAC',1,20,yr,1,'MAC'),
 (da1,s,do1,p,'MAC',1,20,yr,1,'MAC'),(da2,s,do2,p,'MAC',1,20,yr,1,'MAC');
 INSERT INTO public.matriculas(id,escola_id,aluno_id,turma_id,session_id,ano_letivo)
 VALUES(m,s,student,src,y,yr),(orphan_m,s,orphan_student,src,y,yr);
 INSERT INTO public.notas(id,escola_id,matricula_id,avaliacao_id,valor,is_isento,metadata) VALUES
 (n1,s,m,sa1,14.25,false,'{"source":"fixture"}'),(n2,s,m,sa2,8,false,'{"source":"fixture"}'),
 (onote,s,orphan_m,gen_random_uuid(),9,false,'{"unresolved":true}');
END $seed$;
