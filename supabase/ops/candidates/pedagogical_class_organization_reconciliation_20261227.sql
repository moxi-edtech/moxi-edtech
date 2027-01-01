-- Candidate: deploy only after #946 and #948, with exact predecessor checks.
-- Same-class individual and atomic whole-class note reconciliation; other historical domains stay guarded.
BEGIN;
DO $preflight$ BEGIN
 IF md5(pg_get_functiondef('internal.course_transfer_plan_v1(uuid,uuid,uuid)'::regprocedure)) IS DISTINCT FROM '5f4b3dfe0448c81493a992fc26fe256c'
 OR md5(pg_get_functiondef('public.reconcile_course_transfer_v1(uuid,uuid,uuid,text,text)'::regprocedure)) IS DISTINCT FROM '92e31e052e0a1c6a7d6835394ed2c059'
 OR md5(pg_get_functiondef('internal.course_transfer_grade_map_v1(uuid,uuid,uuid)'::regprocedure)) IS DISTINCT FROM '14219f48bc53ef5f22a8342ef31865e0'
 OR md5(pg_get_functiondef('public.concluir_pauta_trimestral(uuid,uuid,uuid)'::regprocedure)) IS DISTINCT FROM '9ae2412498ef970c0fb9b2896a5b4be4'

 OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.turma_transfer_has_secondary_evidence_v1(uuid,uuid,uuid,uuid,integer)')) IS DISTINCT FROM 'bdf488b6532d3989ec1d898a3f455bba'
 OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('internal.pauta_lote_scope_v1(uuid,uuid,uuid,uuid,text,uuid,boolean)')) IS DISTINCT FROM '8a917f0673819d76a2aa3a506491732f'
 OR md5(pg_get_functiondef('internal.curriculum_assessment_scale_v1(jsonb,integer)'::regprocedure)) IS DISTINCT FROM 'b0048df64285e233e46ef145a07889da'
 OR md5(pg_get_functiondef('internal.raa_general_period_components_v1(jsonb,integer)'::regprocedure)) IS DISTINCT FROM 'a4173e49fc102671cf1d999be0ef41db'
 OR md5(pg_get_functiondef('internal.raa_quarterly_instrument_codes_v1(jsonb)'::regprocedure)) IS DISTINCT FROM '0f4ca20ab22b080538413cefc80397c4'
 OR md5(pg_get_functiondef('internal.med_class_profile_id(uuid,uuid,uuid,uuid)'::regprocedure)) IS DISTINCT FROM '4ea7f66245336afeb3f3ecaf263f8163'
 OR md5(pg_get_functiondef('public.academic_grade_deadline(date,timestamp with time zone)'::regprocedure)) IS DISTINCT FROM '691f1db4566a3c254d6d1b2f0a0caf00'
 OR md5(pg_get_functiondef('public.academic_grade_window_state(date,date,timestamp with time zone,timestamp with time zone)'::regprocedure)) IS DISTINCT FROM 'b6a889c86300977faceed41430585210'
 OR to_regclass('klasse_private.class_organization_nonce_v1') IS NULL THEN RAISE EXCEPTION 'CLASS_ORGANIZATION_RECONCILIATION_BASELINE_CHANGED'; END IF;
END $preflight$;
-- Same-class organization alone may retain an already attested partial
-- snapshot. The legacy evidence guard remains unchanged for all other moves.
-- Begin exact isolated-test helper.
CREATE FUNCTION internal.class_organization_document_blocked_v1(p_school uuid,p_turmas uuid[])
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $document_gate$
 SELECT EXISTS (
   SELECT 1 FROM public.pautas_oficiais p
   WHERE p.escola_id=p_school AND p.turma_id=ANY(p_turmas)
     AND NOT coalesce(p.status IN ('PENDING','FAILED') AND coalesce(p.pdf_path,'')='' AND p.generated_at IS NULL,false)
 ) OR EXISTS (
   SELECT 1 FROM public.pautas_lote_itens i JOIN public.pautas_lote_jobs j ON j.id=i.job_id
   WHERE j.escola_id=p_school AND i.turma_id=ANY(p_turmas)
     AND NOT coalesce(
       -- Failed batch and item with no published bytes are historical, not a
       -- reason to prevent every future transfer in that class.
       (j.status='FAILED' AND i.status='FAILED' AND coalesce(i.pdf_path,'')='' AND coalesce(i.checksum_sha256,'')='')
       OR
       -- Match the immutable ledger and deterministic path used by #952.
       (j.status='SUCCESS' AND j.cancel_requested_at IS NULL AND j.tipo='trimestral'
          AND i.status='SUCCESS' AND i.checksum_sha256 ~ '^[0-9a-f]{64}$'
          AND EXISTS(SELECT 1 FROM public.balcao_academic_operacoes o
           WHERE o.chave=i.id AND o.actor_id=j.created_by AND o.escola_id=j.escola_id
             AND o.acao='preparar_publicacao'
             AND o.payload=jsonb_build_object('job_id',j.id,'turma_id',i.turma_id,'periodo_id',j.periodo_letivo_id,'tipo',j.tipo)
             AND o.resultado->>'status'='SUCCESS' AND o.resultado->>'partial'='true'
             AND o.resultado->>'pdf_path'=i.pdf_path
             AND i.pdf_path=j.escola_id::text||'/'||i.turma_id::text||'/'||j.periodo_letivo_id::text||'/balcao/'||i.id::text||'/'||(o.resultado->>'token')||'.pdf')),
       false)
 )
$document_gate$;
REVOKE ALL ON FUNCTION internal.class_organization_document_blocked_v1(uuid,uuid[]) FROM PUBLIC,anon,authenticated,service_role;
-- End exact isolated-test helper.
-- All non-document clauses of the exact installed legacy helper, deliberately
-- repeated only for the scoped writer; the baseline check rejects drift.
CREATE FUNCTION internal.class_organization_non_document_evidence_v1(p_school uuid,p_matricula uuid,p_turma uuid,p_aluno uuid,p_ano integer)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $non_doc$
 SELECT EXISTS(SELECT 1 FROM public.notas_avaliacoes WHERE matricula_id=p_matricula)
 OR EXISTS(SELECT 1 FROM public.lancamentos WHERE matricula_id=p_matricula AND escola_id=p_school)
 OR EXISTS(SELECT 1 FROM public.historico_snapshot_locks WHERE matricula_id=p_matricula AND escola_id=p_school)
 OR EXISTS(SELECT 1 FROM public.historico_anos h WHERE h.escola_id=p_school AND
    (h.matricula_id=p_matricula OR (h.matricula_id IS NULL AND h.aluno_id=p_aluno AND h.turma_id=p_turma AND h.ano_letivo=p_ano)))
 OR EXISTS(SELECT 1 FROM public.reapreciacao_pedidos WHERE matricula_id=p_matricula AND escola_id=p_school)
 OR EXISTS(SELECT 1 FROM public.raa_indisciplina_eventos WHERE matricula_id=p_matricula AND escola_id=p_school)
 OR EXISTS(SELECT 1 FROM public.aluno_falta_justificacoes WHERE matricula_id=p_matricula AND escola_id=p_school)
 OR EXISTS(SELECT 1 FROM public.melhoria_nota_pedidos WHERE matricula_id=p_matricula AND escola_id=p_school)
 OR EXISTS(SELECT 1 FROM public.dependencias_academicas_transicao d WHERE d.escola_id=p_school AND (d.matricula_origem_id=p_matricula OR d.matricula_destino_id=p_matricula))
 OR EXISTS(SELECT 1 FROM public.promocoes_com_pendencias d WHERE d.escola_id=p_school AND (d.matricula_origem_id=p_matricula OR d.matricula_destino_id=p_matricula))
 OR EXISTS(SELECT 1 FROM public.excecoes_pauta WHERE turma_id=p_turma AND escola_id=p_school)
 OR EXISTS(SELECT 1 FROM public.presencas_deprecated WHERE aluno_id=p_aluno AND turma_id=p_turma AND escola_id=p_school)
$non_doc$;
REVOKE ALL ON FUNCTION internal.class_organization_non_document_evidence_v1(uuid,uuid,uuid,uuid,integer) FROM PUBLIC,anon,authenticated,service_role;
-- Begin isolated assessment preparation planner.
-- Same-class only, current common term and exactly matching frozen model.
-- Reuse the installed curriculum scale and component resolvers; never infer a
-- component or an assessment from its display name. This function is read-only.
CREATE FUNCTION internal.class_organization_missing_assessments_v1(p_school uuid,p_enrollment uuid,p_destination uuid)
RETURNS TABLE(source_assessment uuid,target_offering uuid,period_id uuid,year_number integer,term_number smallint,component text,scale numeric,contract_digest text)
LANGUAGE sql STABLE SET search_path='' AS $missing$
 SELECT DISTINCT a.id,td.id,p.id,a.ano_letivo,a.trimestre,k.tipo,a.nota_max,
    md5(jsonb_build_array(to_jsonb(a),to_jsonb(st),to_jsonb(sm),to_jsonb(sc),to_jsonb(td),to_jsonb(dm),to_jsonb(dc),to_jsonb(p),to_jsonb(cl),internal.med_class_profile_id(p_school,d.id,m.session_id,p.id))::text)
 FROM public.matriculas m
 JOIN public.turmas s ON s.id=m.turma_id AND s.escola_id=p_school AND s.session_id=m.session_id
 JOIN public.turmas d ON d.id=p_destination AND d.escola_id=p_school AND d.session_id=m.session_id
    AND d.curso_id=s.curso_id AND d.classe_id=s.classe_id AND d.id<>s.id AND d.ano_letivo_id=m.session_id
    AND d.status_validacao='ativo' AND d.status_fecho='ABERTO'
 JOIN public.classes cl ON cl.id=d.classe_id AND cl.escola_id=p_school
 JOIN public.notas n ON n.matricula_id=m.id AND n.escola_id=p_school
 JOIN public.avaliacoes a ON a.id=n.avaliacao_id AND a.escola_id=p_school AND a.ano_letivo=m.ano_letivo
 JOIN public.turma_disciplinas st ON st.id=a.turma_disciplina_id AND st.escola_id=p_school AND st.turma_id=s.id
 JOIN public.curso_matriz sm ON sm.id=st.curso_matriz_id AND sm.escola_id=p_school AND sm.ativo AND sm.curso_id=s.curso_id AND sm.classe_id=s.classe_id
 JOIN public.curso_curriculos sc ON sc.id=sm.curso_curriculo_id AND sc.escola_id=p_school AND sc.status='published' AND sc.ano_letivo_id=m.session_id
 JOIN public.curso_matriz dm ON dm.disciplina_id=sm.disciplina_id AND dm.escola_id=p_school AND dm.ativo AND dm.curso_id=d.curso_id AND dm.classe_id=d.classe_id
 JOIN public.curso_curriculos dc ON dc.id=dm.curso_curriculo_id AND dc.escola_id=p_school AND dc.status='published' AND dc.ano_letivo_id=m.session_id
 JOIN public.turma_disciplinas td ON td.curso_matriz_id=dm.id AND td.escola_id=p_school AND td.turma_id=d.id
 JOIN public.periodos_letivos p ON p.id=a.periodo_letivo_id AND p.escola_id=p_school AND p.ano_letivo_id=m.session_id
    AND p.tipo::text='TRIMESTRE' AND p.numero=a.trimestre AND p.offering_id IS NULL
 CROSS JOIN LATERAL (
   SELECT unnest(internal.raa_general_period_components_v1(td.avaliacao_modelo_snapshot,a.trimestre)) AS tipo
   WHERE td.avaliacao_modelo_snapshot->'formula' ? 'raa_106_26_periods'
   UNION ALL
   SELECT x.tipo FROM internal.raa_quarterly_instrument_codes_v1(td.avaliacao_modelo_snapshot) AS x(tipo)
   WHERE NOT coalesce(td.avaliacao_modelo_snapshot->'formula' ? 'raa_106_26_periods',false)
 ) k
 WHERE m.id=p_enrollment AND m.escola_id=p_school AND m.ativo AND m.status='ativo'
   AND s.status_validacao='ativo' AND s.status_fecho='ABERTO' AND s.ano_letivo_id=m.session_id
   AND s.ano_letivo=m.ano_letivo AND d.ano_letivo=m.ano_letivo
   AND st.avaliacao_modelo_snapshot IS NOT NULL AND td.avaliacao_modelo_snapshot=st.avaliacao_modelo_snapshot
   AND td.avaliacao_modelo_snapshot->>'tipo'='trimestral' AND td.avaliacao_modelo_snapshot->>'estado'='resolvido'
   AND td.avaliacao_modelo_snapshot->>'version'='1'
   AND (a.ano_letivo<2026 OR internal.med_class_profile_id(p_school,d.id,m.session_id,p.id) IS NOT NULL)
   AND (SELECT count(*) FROM public.periodos_letivos v WHERE v.escola_id=p_school AND v.ano_letivo_id=m.session_id AND v.tipo::text='TRIMESTRE' AND v.numero=a.trimestre AND v.offering_id IS NULL)=1
   AND a.trimestre=ANY(coalesce(td.periodos_ativos,ARRAY[1,2,3]))
   AND a.tipo=k.tipo AND a.peso=1 AND a.nota_max=internal.curriculum_assessment_scale_v1(td.avaliacao_modelo_snapshot,cl.numero)
   AND public.academic_grade_window_state(p.data_inicio,p.data_fim,p.trava_notas_em,now())='current'
   AND (SELECT count(*) FROM public.curso_matriz cm JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=p_school AND cc.ano_letivo_id=m.session_id AND cc.status='published'
      WHERE cm.escola_id=p_school AND cm.curso_id=d.curso_id AND cm.classe_id=d.classe_id AND cm.ativo AND cm.disciplina_id=sm.disciplina_id)=1
   AND (SELECT count(*) FROM public.turma_disciplinas x JOIN public.curso_matriz cm ON cm.id=x.curso_matriz_id AND cm.escola_id=p_school
      JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=p_school AND cc.ano_letivo_id=m.session_id AND cc.status='published'
      WHERE x.escola_id=p_school AND x.turma_id=d.id AND cm.curso_id=d.curso_id AND cm.classe_id=d.classe_id AND cm.ativo AND cm.disciplina_id=sm.disciplina_id)=1
   AND NOT EXISTS(SELECT 1 FROM public.avaliacoes prev WHERE prev.escola_id=p_school AND prev.turma_disciplina_id=td.id
      AND prev.ano_letivo=a.ano_letivo AND prev.trimestre=a.trimestre AND upper(btrim(prev.tipo))=upper(btrim(k.tipo)))
$missing$;
REVOKE ALL ON FUNCTION internal.class_organization_missing_assessments_v1(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
-- End isolated assessment preparation planner.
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
END $function$
;
REVOKE ALL ON FUNCTION internal.course_transfer_plan_v1(uuid,uuid,uuid,boolean) FROM PUBLIC,anon,authenticated,service_role;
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
END $function$
;
CREATE FUNCTION klasse_private.class_organization_preview_plan_v1(p_school uuid,p_year uuid,p_student uuid,p_source uuid,p_target uuid,p_kind text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $$
DECLARE y public.anos_letivos%ROWTYPE; src public.turmas%ROWTYPE; dst public.turmas%ROWTYPE; m public.matriculas%ROWTYPE;
 v_items jsonb; academic_plan jsonb; member_plan jsonb; member record; batch_revisions jsonb:='[]'; planned_assessments jsonb:='[]'; notes_total integer:=0; v_revision text; v_n integer; v_count integer; v_occupied integer; v_evidence boolean:=false; v_blockers text[]:='{}'; v_year uuid:=p_year; v_plan_blockers jsonb:='[]'::jsonb;
BEGIN
 IF NOT klasse_private.class_organization_allowed(p_school) THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Operação académica indisponível.'; END IF;
 IF p_kind IS NULL OR p_kind NOT IN ('individual','class','batch') OR (p_student IS NULL)=(p_source IS NULL)
    OR (p_kind='batch') IS DISTINCT FROM (p_source IS NOT NULL)
 THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Contexto inválido.'; END IF;
 IF v_year IS NULL THEN
   SELECT count(*),min(id::text)::uuid INTO v_n,v_year FROM public.anos_letivos WHERE escola_id=p_school AND ativo AND arquivado_em IS NULL;
   IF v_n<>1 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Confirme o ano lectivo activo.'; END IF;
 END IF;
 SELECT * INTO y FROM public.anos_letivos WHERE id=v_year AND escola_id=p_school AND ativo AND arquivado_em IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Seleccione o ano lectivo activo para alterar a matrícula.'; END IF;
 IF p_student IS NOT NULL THEN
   IF NOT coalesce(cc_security.allowed_aluno(p_school,p_student),false) THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Aluno indisponível.'; END IF;
   SELECT count(*) INTO v_n FROM public.matriculas WHERE escola_id=p_school AND aluno_id=p_student AND session_id=y.id AND ativo AND status='ativo';
   IF v_n<>1 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='O aluno não tem uma única matrícula activa neste ano lectivo.'; END IF;
   SELECT * INTO m FROM public.matriculas WHERE escola_id=p_school AND aluno_id=p_student AND session_id=y.id AND ativo AND status='ativo';
 END IF;
 SELECT * INTO src FROM public.turmas WHERE id=coalesce(p_source,m.turma_id) AND escola_id=p_school AND session_id=y.id;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Turma indisponível.'; END IF;
 PERFORM klasse_private.class_organization_assert_scope(p_school,src.id,p_target,y.id,p_student);
 IF src.status_validacao IS DISTINCT FROM 'ativo' OR src.status_fecho IS DISTINCT FROM 'ABERTO'
 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='A turma de origem deve estar activa e aberta.'; END IF;
 SELECT count(*) INTO v_count FROM public.matriculas e WHERE e.escola_id=p_school AND e.turma_id=src.id AND e.session_id=y.id AND e.ativo AND e.status='ativo';
 IF p_kind='batch' AND EXISTS(SELECT 1 FROM public.matriculas e WHERE e.escola_id=p_school AND e.turma_id=src.id AND e.session_id=y.id AND e.ativo AND e.status='ativo' AND NOT coalesce(cc_security.allowed_aluno(p_school,e.aluno_id),false))
 THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Turma fora do âmbito de operação.'; END IF;
 SELECT count(*),coalesce(jsonb_agg(jsonb_build_object('id',t.id,'nome',t.nome,'turma_codigo',t.turma_codigo,
   'curso_id',t.curso_id,'classe_id',t.classe_id,'classe_nome',c.nome,'turno',t.turno,'ano_letivo',t.ano_letivo) ORDER BY t.nome,t.id),'[]'::jsonb)
 INTO v_n,v_items
 FROM (SELECT * FROM public.turmas t WHERE t.escola_id=p_school AND t.session_id=y.id AND t.ano_letivo_id=y.id
   AND t.curso_id=src.curso_id AND t.status_validacao='ativo' AND t.status_fecho='ABERTO'
   AND (t.id=src.id OR (CASE WHEN p_kind='class' THEN t.classe_id IS DISTINCT FROM src.classe_id ELSE t.classe_id=src.classe_id END))
   AND cc_security.allowed_turma(p_school,t.id,t.ano_letivo) ORDER BY t.nome,t.id LIMIT 201) t
 LEFT JOIN public.classes c ON c.id=t.classe_id AND c.escola_id=p_school;
 IF v_n>200 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Há demasiadas turmas para esta operação. Refine a organização da oferta.'; END IF;
 SELECT md5(coalesce(string_agg(e.id::text||':'||coalesce(extract(epoch FROM e.updated_at)::text,''),',' ORDER BY e.id),'')||':'||src.id::text||':'||coalesce(p_target::text,'')||':'||y.id::text||':'||p_kind)
 INTO v_revision FROM public.matriculas e WHERE e.escola_id=p_school AND e.turma_id=src.id AND e.session_id=y.id AND e.ativo AND e.status='ativo' AND (p_kind='batch' OR e.id=m.id);
 IF p_target IS NULL THEN
   RETURN jsonb_build_object('ok',true,'items',v_items,'turma_atual_id',src.id,'matricula_id',m.id,'ano_letivo_id',y.id,'ano_letivo',y.ano,'total',v_count);
 END IF;
 SELECT * INTO dst FROM public.turmas WHERE id=p_target AND escola_id=p_school AND session_id=y.id AND ano_letivo_id=y.id;
 IF NOT FOUND OR dst.id=src.id OR dst.status_validacao IS DISTINCT FROM 'ativo' OR dst.status_fecho IS DISTINCT FROM 'ABERTO'
 OR dst.curso_id IS DISTINCT FROM src.curso_id OR (CASE WHEN p_kind='class' THEN dst.classe_id IS NOT DISTINCT FROM src.classe_id ELSE dst.classe_id IS DISTINCT FROM src.classe_id END)
 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Destino incompatível.'; END IF;
 SELECT count(*) INTO v_occupied FROM public.matriculas e WHERE e.escola_id=p_school AND e.session_id=y.id AND e.turma_id=dst.id AND e.ativo AND e.status='ativo';
 IF p_kind='batch' THEN
   IF v_count>200 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Turma acima do limite seguro para a transferência em lote.'; END IF;
   SELECT EXISTS(SELECT 1 FROM public.matriculas e WHERE e.escola_id=p_school AND e.session_id=y.id AND e.turma_id=src.id AND e.ativo AND e.status='ativo'
     AND coalesce((public.turma_transfer_academic_evidence_v1(e.id)->>'has_evidence')::boolean,true)) INTO v_evidence;
 ELSE v_evidence:=coalesce((public.turma_transfer_academic_evidence_v1(m.id)->>'has_evidence')::boolean,true);
 END IF;
 -- Even if the source student has no notes, a document in either class
 -- must be considered by the scoped plan instead of the plain legacy move.
 IF p_kind IN ('individual','batch') AND (
   EXISTS(SELECT 1 FROM public.pautas_oficiais WHERE escola_id=p_school AND turma_id IN(src.id,dst.id))
   OR EXISTS(SELECT 1 FROM public.pautas_lote_itens i JOIN public.pautas_lote_jobs j ON j.id=i.job_id
     WHERE j.escola_id=p_school AND i.turma_id IN(src.id,dst.id))
 ) THEN v_evidence:=true; END IF;
 IF v_evidence AND p_kind='batch' THEN
   FOR member IN SELECT e.id FROM public.matriculas e WHERE e.escola_id=p_school AND e.session_id=y.id AND e.turma_id=src.id AND e.ativo AND e.status='ativo' ORDER BY e.id LOOP
     member_plan:=internal.course_transfer_plan_v1(p_school,member.id,dst.id,true);
     batch_revisions:=batch_revisions||jsonb_build_array(jsonb_build_object('id',member.id,'revision',member_plan->>'revision'));
     planned_assessments:=planned_assessments||coalesce(member_plan->'missing_assessments','[]'::jsonb);
     notes_total:=notes_total+(member_plan->>'equivalent_count')::int;
     IF v_count>80 OR notes_total>1600 THEN
       v_blockers:=array_append(v_blockers,'Este lote excede o limite de 80 alunos ou 1.600 notas. Pode transferir alunos individualmente e voltar a rever o lote.');
       EXIT;
     END IF;
     IF member_plan->'blockers' IS DISTINCT FROM '[]'::jsonb THEN
       v_plan_blockers:=member_plan->'blockers';
       v_blockers:=array_append(v_blockers,'Pelo menos um aluno exige revisão antes da transferência integral.');
       EXIT;
     END IF;
   END LOOP;
   IF jsonb_array_length(batch_revisions)=v_count AND cardinality(v_blockers)=0 THEN
     academic_plan:=jsonb_build_object('revision',md5(batch_revisions::text),'equivalent_count',notes_total,'conclusions',member_plan->'conclusions','missing_assessments',(SELECT coalesce(jsonb_agg(DISTINCT x),'[]'::jsonb) FROM jsonb_array_elements(planned_assessments) x));
     v_revision:=md5(v_revision||(academic_plan->>'revision')||':'||v_occupied::text);
     v_evidence:=false;
   END IF;
 END IF;
 IF v_evidence AND p_kind='individual' THEN
   academic_plan:=internal.course_transfer_plan_v1(p_school,m.id,dst.id,true);
   v_revision:=md5(v_revision||(academic_plan->>'revision')||':'||v_occupied::text);
   IF academic_plan->'blockers'='[]'::jsonb THEN v_evidence:=false;
   ELSE v_plan_blockers:=academic_plan->'blockers'; END IF;
 END IF;
 IF jsonb_array_length(v_plan_blockers)>0 THEN
   v_blockers:=v_blockers||ARRAY(SELECT DISTINCT CASE x
      WHEN 'matriz_destino_nao_publicada' THEN 'Publique a matriz curricular da turma de destino.'
      WHEN 'destino_sem_vagas' THEN 'A turma de destino não tem vagas suficientes.'
      WHEN 'historico_adicional_requer_revisao' THEN 'Há frequência, exames ou outros registos académicos que precisam de ser preservados antes da transferência.'
      WHEN 'pauta_definitiva_ou_lote_em_processamento_ou_nao_atestado' THEN 'Existe uma pauta definitiva, uma emissão em curso ou um documento por confirmar numa das turmas.'
      WHEN 'matriz_origem_nao_reconciliada' THEN 'Os vínculos curriculares das notas de origem precisam de revisão.'
      WHEN 'equivalencias_ambiguas' THEN 'Existem avaliações sem correspondência inequívoca na turma de destino.'
      WHEN 'notas_sem_vinculo_ou_sem_evidencia' THEN 'Não foi possível validar a origem de todas as notas.'
      WHEN 'periodo_fechado_ou_invalido' THEN 'O período de avaliação está fechado ou não é válido.'
      WHEN 'avaliacoes_destino_sem_equivalencia' THEN 'As avaliações da turma de destino não correspondem às notas existentes.'
      WHEN 'conclusao_periodo_fechado' THEN 'Existe uma mini-pauta concluída num período fechado.'
      WHEN 'revisao_financeira_necessaria' THEN 'Há mensalidades protegidas ou em regularização. Reveja a situação financeira sem alterar os pagamentos existentes.'
      ELSE 'A transferência exige revisão dos registos existentes.'
   END FROM jsonb_array_elements_text(v_plan_blockers) x);
 END IF;
 IF v_evidence AND cardinality(v_blockers)=0 THEN
   v_blockers:=array_append(v_blockers,'Há notas, exames, frequência ou pautas a conciliar antes da alteração de classe.');
 END IF;
 IF p_kind='batch' AND v_count=0 THEN v_blockers:=array_append(v_blockers,'Não há matrículas activas a transferir.'); END IF;
 IF dst.capacidade_maxima IS NULL OR dst.capacidade_maxima<=0 OR v_occupied+(CASE WHEN p_kind='batch' THEN v_count ELSE 1 END)>dst.capacidade_maxima
 THEN v_blockers:=array_append(v_blockers,'A turma de destino não tem vagas suficientes.'); END IF;
 SELECT ARRAY(SELECT DISTINCT x FROM unnest(v_blockers) x ORDER BY x) INTO v_blockers;
 RETURN jsonb_build_object('ok',true,'allow',cardinality(v_blockers)=0,'blockers',to_jsonb(v_blockers),
   'requer_conciliacao_academica',v_evidence,'lotada',coalesce(dst.capacidade_maxima,0)<v_occupied+(CASE WHEN p_kind='batch' THEN v_count ELSE 1 END),
   'vagas_restantes',greatest(0,coalesce(dst.capacidade_maxima,0)-v_occupied),'mudanca_turno',src.turno IS DISTINCT FROM dst.turno,
   'academic_reconciliation',CASE WHEN academic_plan IS NOT NULL AND NOT v_evidence THEN jsonb_build_object('equivalent_count',(academic_plan->>'equivalent_count')::int,'conclusions_count',jsonb_array_length(academic_plan->'conclusions')) ELSE NULL END,
   'reconciliation_revision',CASE WHEN academic_plan IS NOT NULL AND NOT v_evidence THEN academic_plan->>'revision' ELSE NULL END,
   'member_revisions',batch_revisions,
   'assessment_preparation',coalesce(academic_plan->'missing_assessments','[]'::jsonb),
   'requer_confirmacao_historico',p_kind='class' OR (academic_plan IS NOT NULL AND NOT v_evidence),'avisos',CASE WHEN academic_plan IS NOT NULL AND NOT v_evidence THEN jsonb_build_array('As notas equivalentes serão mantidas, com revalidação das mini-pautas e preservação do histórico.') || CASE WHEN jsonb_array_length(coalesce(academic_plan->'missing_assessments','[]'::jsonb))>0 THEN jsonb_build_array('Serão preparadas as avaliações em falta na turma de destino, conforme a matriz publicada, antes de transferir as notas.') ELSE '[]'::jsonb END WHEN p_kind='class' THEN jsonb_build_array('A correcção preserva os registos anteriores; a sincronização de propinas segue as regras existentes.') ELSE '[]'::jsonb END,
   'revision',v_revision,'total',CASE WHEN p_kind='batch' THEN v_count ELSE 1 END,'matricula_id',m.id,'turma_atual_id',src.id,'ano_letivo_id',y.id,'ano_letivo',y.ano);
END $$;

REVOKE ALL ON FUNCTION klasse_private.class_organization_preview_plan_v1(uuid,uuid,uuid,uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION public.klasse_class_organization_preview_v1(p_school uuid,p_year uuid,p_student uuid,p_source uuid,p_target uuid,p_kind text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
 SELECT result-'member_revisions'-'assessment_preparation'||jsonb_build_object('assessments_to_prepare',jsonb_array_length(coalesce(result->'assessment_preparation','[]'::jsonb))) FROM klasse_private.class_organization_preview_plan_v1(p_school,p_year,p_student,p_source,p_target,p_kind) result
$$;

CREATE OR REPLACE FUNCTION public.klasse_class_organization_apply_v1(p_school uuid,p_year uuid,p_student uuid,p_source uuid,p_target uuid,p_kind text,p_revision text,p_reason text,p_confirm boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' SET statement_timeout TO '25s' SET lock_timeout TO '3s' AS $$
-- A stale review or occupied business lock is an HTTP conflict, not a
-- PostgreSQL serialization failure that may be automatically retried.
DECLARE plan jsonb; n integer; ret uuid; expected uuid; result jsonb; member record; member_plan jsonb; prepared jsonb; moved int:=0;
BEGIN
 IF p_kind IS NULL OR p_kind NOT IN ('individual','class','batch') OR p_target IS NULL OR p_target=p_source
 OR p_revision IS NULL OR p_revision !~ '^[0-9a-f]{32}$' OR length(coalesce(btrim(p_reason),'')) NOT BETWEEN 10 AND 300
 OR (p_kind='class' AND p_confirm IS DISTINCT FROM true)
 THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Confirme a operação e indique o motivo.'; END IF;
 PERFORM klasse_private.class_organization_assert_scope(p_school,p_source,p_target,p_year,p_student);
 PERFORM 1 FROM public.turmas WHERE escola_id=p_school AND id IN(p_source,p_target) ORDER BY id FOR UPDATE;
 GET DIAGNOSTICS n=ROW_COUNT;
 IF n<>2 THEN RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='Turmas indisponíveis.'; END IF;
 PERFORM 1 FROM public.matriculas e WHERE e.escola_id=p_school AND e.session_id=p_year AND e.turma_id=p_source AND e.ativo AND e.status='ativo'
  AND (p_kind='batch' OR e.aluno_id=p_student) ORDER BY e.id FOR UPDATE;
 -- Batch confirmation fingerprints each member under the same locks used by
 -- the canonical writer; no silent refresh of external modifications.
 IF p_kind IN ('batch','individual') THEN
   PERFORM 1 FROM public.turma_disciplinas td JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=p_school
     JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=p_school
     WHERE td.escola_id=p_school AND td.turma_id IN(p_source,p_target) ORDER BY td.id FOR SHARE OF td,cm,cc NOWAIT;
   PERFORM 1 FROM public.avaliacoes a JOIN public.turma_disciplinas td ON td.id=a.turma_disciplina_id AND td.escola_id=p_school
     JOIN public.periodos_letivos pl ON pl.id=a.periodo_letivo_id AND pl.escola_id=p_school WHERE a.escola_id=p_school AND td.turma_id IN(p_source,p_target)
     AND pl.ano_letivo_id=p_year ORDER BY a.id FOR SHARE OF a,pl NOWAIT;
   PERFORM 1 FROM public.notas n JOIN public.matriculas e ON e.id=n.matricula_id AND e.escola_id=p_school
     WHERE n.escola_id=p_school AND e.turma_id=p_source AND e.session_id=p_year AND e.ativo AND e.status='ativo' AND (p_kind='batch' OR e.aluno_id=p_student) ORDER BY n.id FOR UPDATE OF n NOWAIT;
   FOR member IN SELECT e.aluno_id FROM public.matriculas e WHERE e.escola_id=p_school AND e.turma_id=p_source AND e.session_id=p_year AND e.ativo AND e.status='ativo' AND (p_kind='batch' OR e.aluno_id=p_student) ORDER BY e.aluno_id LOOP
     IF NOT pg_try_advisory_xact_lock(hashtextextended('financeiro:student:'||p_school::text||':'||member.aluno_id::text,0)) THEN RAISE EXCEPTION USING ERRCODE='PT409',MESSAGE='Pagamento em processamento.'; END IF;
   END LOOP;
   PERFORM 1 FROM public.mensalidades mn JOIN public.matriculas e ON e.id=mn.matricula_id AND e.escola_id=p_school
     WHERE mn.escola_id=p_school AND e.turma_id=p_source AND e.session_id=p_year AND e.ativo AND e.status='ativo' AND (p_kind='batch' OR e.aluno_id=p_student) ORDER BY mn.id FOR UPDATE OF mn NOWAIT;
   FOR member IN SELECT td.id turma_disciplina_id,pl.id periodo_letivo_id FROM public.turma_disciplinas td JOIN public.periodos_letivos pl ON pl.escola_id=p_school AND pl.ano_letivo_id=p_year AND pl.tipo::text='TRIMESTRE' AND pl.offering_id IS NULL
     WHERE td.escola_id=p_school AND td.turma_id IN(p_source,p_target) ORDER BY td.id,pl.id LOOP
     IF NOT pg_try_advisory_xact_lock(hashtextextended(p_school::text||':'||member.turma_disciplina_id::text||':'||member.periodo_letivo_id::text,0)) THEN RAISE EXCEPTION USING ERRCODE='PT409',MESSAGE='Pauta em conclusão.'; END IF;
   END LOOP;
   PERFORM 1 FROM public.pauta_conclusoes pc JOIN public.turma_disciplinas td ON td.id=pc.turma_disciplina_id AND td.escola_id=p_school
     JOIN public.periodos_letivos pl ON pl.id=pc.periodo_letivo_id AND pl.escola_id=p_school WHERE pc.escola_id=p_school AND td.turma_id IN(p_source,p_target) AND pl.ano_letivo_id=p_year
     ORDER BY pc.turma_disciplina_id,pc.periodo_letivo_id FOR UPDATE OF pc NOWAIT;
 END IF;
 plan:=klasse_private.class_organization_preview_plan_v1(p_school,p_year,p_student,CASE WHEN p_kind='batch' THEN p_source ELSE NULL END,p_target,p_kind);
 IF plan->>'turma_atual_id' IS DISTINCT FROM p_source::text OR plan->>'revision' IS DISTINCT FROM p_revision
 THEN RAISE EXCEPTION USING ERRCODE='PT409',MESSAGE='A turma ou matrícula mudou. Reveja a transferência.'; END IF;
 IF plan->>'allow' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='A operação não é elegível. Reveja a prévia.'; END IF;
 IF plan->>'requer_confirmacao_historico'='true' AND p_confirm IS DISTINCT FROM true THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Confirme o tratamento do histórico.'; END IF;
 -- After confirmed, locked preview only. Insert solely the canonical missing
 -- components named by that preview, not all periods or other classes.
 -- A conflicting concurrent insertion aborts; no stale confirmation is reused.
 IF jsonb_array_length(coalesce(plan->'assessment_preparation','[]'::jsonb))>0 THEN
   prepared:=plan->'assessment_preparation';
   IF p_kind NOT IN ('individual','batch') OR p_confirm IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'Confirme o tratamento das avaliações.' USING ERRCODE='22023'; END IF;
   IF EXISTS(SELECT 1 FROM jsonb_array_elements(prepared) x
      GROUP BY x->>'target_offering',x->>'period_id',x->>'year_number',x->>'term_number',x->>'component' HAVING count(*)<>1)
   THEN RAISE EXCEPTION 'Avaliações de destino ambíguas.' USING ERRCODE='23514'; END IF;
   BEGIN
     INSERT INTO public.avaliacoes(escola_id,turma_disciplina_id,periodo_letivo_id,ano_letivo,trimestre,nome,tipo,peso,nota_max)
     SELECT p_school,(x->>'target_offering')::uuid,(x->>'period_id')::uuid,(x->>'year_number')::integer,(x->>'term_number')::smallint,
        x->>'component',x->>'component',1,(x->>'scale')::numeric FROM jsonb_array_elements(prepared) x;
     GET DIAGNOSTICS n=ROW_COUNT;
     IF n<>jsonb_array_length(prepared) THEN RAISE EXCEPTION 'Preparação de avaliações incompleta.' USING ERRCODE='23514'; END IF;
   EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'Avaliações alteradas. Reveja a transferência.' USING ERRCODE='PT409'; END;
   plan:=klasse_private.class_organization_preview_plan_v1(p_school,p_year,p_student,CASE WHEN p_kind='batch' THEN p_source ELSE NULL END,p_target,p_kind);
   IF plan->>'allow' IS DISTINCT FROM 'true' OR jsonb_array_length(coalesce(plan->'assessment_preparation','[]'::jsonb))<>0
      OR plan->>'reconciliation_revision' IS NULL
   THEN RAISE EXCEPTION 'Avaliações de destino não reconciliadas.' USING ERRCODE='23514'; END IF;
   -- Link the original confirmed revision to the post-preparation revision.
   -- Audit only the count and canonical digest, not private note/recipe data.
   INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details)
   VALUES(p_school,auth.uid(),'CLASS_ORGANIZATION_ASSESSMENTS_PREPARED','turmas',p_target::text,'secretaria',
     jsonb_build_object('source_turma_id',p_source,'target_turma_id',p_target,'kind',p_kind,
       'confirmed_revision',p_revision,'reconciliation_revision',plan->>'reconciliation_revision',
       'assessment_count',jsonb_array_length(prepared),
       'recipe_digest',(SELECT md5(jsonb_agg(x ORDER BY x::text)::text) FROM jsonb_array_elements(prepared) x)));
 END IF;
 INSERT INTO klasse_private.class_organization_nonce_v1(tx,actor,school,source,target,kind)
 VALUES(txid_current(),auth.uid(),p_school,p_source,p_target,p_kind);
 IF p_kind='batch' THEN
   IF plan->>'reconciliation_revision' IS NOT NULL THEN
     FOR member IN SELECT e.id FROM public.matriculas e WHERE e.escola_id=p_school AND e.session_id=p_year AND e.turma_id=p_source AND e.ativo AND e.status='ativo' ORDER BY e.id LOOP
       -- Occupancy changes only through our own preceding writes; all other
       -- confirmed inputs stay locked. A failure aborts the entire transaction.
       SELECT value INTO STRICT member_plan FROM jsonb_array_elements(plan->'member_revisions') WHERE value->>'id'=member.id::text;
       result:=public.reconcile_course_transfer_v1(p_school,member.id,p_target,member_plan->>'revision',p_reason);
       IF result->>'ok' IS DISTINCT FROM 'true' OR result->>'matricula_id' IS DISTINCT FROM member.id::text OR result->>'turma_destino_id' IS DISTINCT FROM p_target::text THEN RAISE EXCEPTION 'CLASS_ORGANIZATION_INVALID_BATCH_RECONCILIATION'; END IF;
       moved:=moved+1;
     END LOOP;
     IF moved<>(plan->>'total')::int OR EXISTS(SELECT 1 FROM public.matriculas e WHERE e.escola_id=p_school AND e.turma_id=p_source AND e.session_id=p_year AND e.ativo AND e.status='ativo') THEN RAISE EXCEPTION 'CLASS_ORGANIZATION_INCOMPLETE_BATCH'; END IF;
     result:=jsonb_build_object('transferred',moved,'target_turma_id',p_target);
   ELSE
     result:=public.transferir_turma_em_lote(p_source,p_target,p_year,p_reason);
   END IF;
 ELSE
   expected:=(plan->>'matricula_id')::uuid;
   IF plan->>'reconciliation_revision' IS NOT NULL THEN
     result:=public.reconcile_course_transfer_v1(p_school,expected,p_target,plan->>'reconciliation_revision',p_reason);
     IF result->>'ok' IS DISTINCT FROM 'true' OR result->>'matricula_id' IS DISTINCT FROM expected::text OR result->>'turma_destino_id' IS DISTINCT FROM p_target::text THEN RAISE EXCEPTION 'CLASS_ORGANIZATION_INVALID_RECONCILIATION'; END IF;
     ret:=expected;
   ELSIF p_kind='class' THEN ret:=public.retificar_classe_matricula(expected,p_target,p_reason,p_confirm);
   ELSE ret:=public.transferir_aluno_turma(expected,p_target,p_reason); END IF;
   IF ret IS DISTINCT FROM expected THEN RAISE EXCEPTION 'CLASS_ORGANIZATION_INVALID_WRITE_RESULT'; END IF;
   result:=jsonb_build_object('matricula_id',ret,'transferred',1,'target_turma_id',p_target);
 END IF;
 DELETE FROM klasse_private.class_organization_nonce_v1 WHERE tx=txid_current() AND actor=auth.uid();
 RETURN result;
END $$;

-- Private, academic-only projection of reviewed same-class history.
-- The existing course-transfer history RPC is deliberately unchanged.
CREATE FUNCTION public.klasse_class_organization_history_v1(p_school uuid,p_student uuid,p_year uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $history$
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
END $history$;
REVOKE ALL ON FUNCTION public.klasse_class_organization_history_v1(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_class_organization_history_v1(uuid,uuid,uuid) TO authenticated;

COMMIT;
