-- Narrow cross-course planner guard. Same-course overload, writers, RLS and ACL untouched.
BEGIN;
DO $$ BEGIN
 IF md5(pg_get_functiondef('internal.course_transfer_plan_v1(uuid,uuid,uuid)'::regprocedure)) IS DISTINCT FROM '5f4b3dfe0448c81493a992fc26fe256c'
 THEN RAISE EXCEPTION 'COURSE_DEPENDENCY_CONTRACT_CHANGED'; END IF;
END $$;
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
  -- Both published grade offerings must be structurally complete. Optional
  -- curriculum choices are not invented; existing individualized choices
  -- already trigger the secondary-evidence guard.
  IF EXISTS(
     SELECT 1 FROM public.turmas t JOIN public.curso_matriz cm
       ON cm.escola_id=p_school AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id AND cm.ativo
     JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=p_school
       AND cc.ano_letivo_id=m.session_id AND cc.status='published'
     WHERE t.escola_id=p_school AND t.id IN(s.id,d.id) AND cm.obrigatoria AND cm.grupo_opcao_turma IS NULL
       AND NOT EXISTS(SELECT 1 FROM public.turma_disciplinas td WHERE td.escola_id=p_school AND td.turma_id=t.id AND td.curso_matriz_id=cm.id))
   OR EXISTS(SELECT 1 FROM public.turma_disciplinas td JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=p_school
      LEFT JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=p_school
      LEFT JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=p_school
      WHERE td.escola_id=p_school AND td.turma_id IN(s.id,d.id)
       AND (cm.curso_id IS DISTINCT FROM t.curso_id OR cm.classe_id IS DISTINCT FROM t.classe_id OR cm.ativo IS DISTINCT FROM TRUE
            OR cc.ano_letivo_id IS DISTINCT FROM m.session_id OR cc.status IS DISTINCT FROM 'published'))
   OR EXISTS(SELECT 1 FROM public.turma_disciplinas td WHERE td.escola_id=p_school AND td.turma_id IN(s.id,d.id)
      GROUP BY td.turma_id,td.curso_matriz_id HAVING count(*)>1)
   THEN blockers:=array_append(blockers,'ofertas_curriculares_incompletas'); END IF;
    -- Explicit cross-course dependencies not covered by the older secondary-evidence guard.
  -- Do not retarget a different kind of academic record without its own reviewed mapping.
  IF EXISTS(SELECT 1 FROM public.matriculas_cursos WHERE escola_id=p_school AND matricula_id=m.id)
    OR EXISTS(SELECT 1 FROM public.exame_sessoes WHERE escola_id=p_school AND pap_matricula_id=m.id)
    OR EXISTS(SELECT 1 FROM public.raa_eja_avaliacoes_oficiais WHERE escola_id=p_school AND matricula_id=m.id)
    OR EXISTS(SELECT 1 FROM public.raa_eja_frequencias_oficiais WHERE escola_id=p_school AND matricula_id=m.id)
    OR EXISTS(SELECT 1 FROM public.atividade_entregas e JOIN public.atividades_pedagogicas a
        ON a.id=e.atividade_id AND a.escola_id=p_school
        WHERE e.escola_id=p_school AND e.aluno_id=m.aluno_id AND a.turma_id IN(s.id,d.id)
          AND a.ano_letivo_id=m.session_id)
    OR EXISTS(SELECT 1 FROM public.assessment_decisions a WHERE a.school_id=p_school AND a.student_id=m.aluno_id
        AND (a.academic_year=m.ano_letivo::text OR a.academic_year LIKE m.ano_letivo::text||'/%'
          OR a.academic_year LIKE m.ano_letivo::text||'-%' OR a.academic_year=m.session_id::text))
    THEN blockers:=array_append(blockers,'outros_vinculos_academicos'); END IF;
  IF EXISTS(SELECT 1 FROM public.academic_transition_cohort_members e JOIN public.academic_transition_cohorts c
        ON c.id=e.cohort_id AND c.escola_id=p_school
        WHERE e.escola_id=p_school AND e.matricula_origem_id=m.id AND c.ativo
          AND e.status IN('elegivel','revisao_necessaria'))
    OR EXISTS(SELECT 1 FROM public.matricula_desistencia_sinalizacoes WHERE escola_id=p_school AND matricula_id=m.id AND status='pendente')
    OR EXISTS(SELECT 1 FROM public.intervencoes_pedagogicas WHERE escola_id=p_school AND aluno_id=m.aluno_id
        AND turma_id IN(s.id,d.id) AND status IN('pendente','em_tratamento'))
    OR EXISTS(SELECT 1 FROM public.candidaturas WHERE escola_id=p_school AND ano_letivo=m.ano_letivo
        AND (matricula_id=m.id OR aluno_id=m.aluno_id) AND status NOT IN('matriculado','arquivada','rejeitada'))
    THEN blockers:=array_append(blockers,'processo_academico_em_curso'); END IF;
  IF EXISTS(SELECT 1 FROM public.fechamento_academico_jobs j WHERE j.escola_id=p_school AND j.ano_letivo_id=m.session_id
        AND j.estado NOT IN('DONE','FAILED') AND (m.id=ANY(j.matricula_ids) OR s.id=ANY(j.turma_ids)
          OR d.id=ANY(j.turma_ids) OR (coalesce(cardinality(j.matricula_ids),0)=0 AND coalesce(cardinality(j.turma_ids),0)=0)))
    THEN blockers:=array_append(blockers,'fecho_academico_em_curso'); END IF;
  IF EXISTS(SELECT 1 FROM public.import_financeiro_pendencias i WHERE i.escola_id=p_school AND i.resolvido IS NOT TRUE
        AND (i.matricula_id=m.id OR (i.aluno_id=m.aluno_id AND i.turma_id IN(s.id,d.id))))
    OR EXISTS(SELECT 1 FROM public.servico_pedidos p WHERE p.escola_id=p_school AND p.matricula_id=m.id AND p.status='pending_payment')
    THEN blockers:=array_append(blockers,'processo_financeiro_em_curso'); END IF;
  -- Issued proofs and receipts are immutable history; official current
  -- academic attestations are not silently invalidated or rewritten.
  IF EXISTS(SELECT 1 FROM public.documentos_emitidos e
      WHERE e.escola_id=p_school AND e.aluno_id=m.aluno_id AND e.revoked_at IS NULL
       AND e.tipo::text IN('boletim_trimestral','declaracao_notas','certificado','declaracao_frequencia')
       AND (e.dados_snapshot->>'matricula_id'=m.id::text
         OR (e.dados_snapshot->>'turma_id' IN(s.id::text,d.id::text)
           AND (e.dados_snapshot->>'ano_letivo'=m.ano_letivo::text OR e.dados_snapshot->>'ano_letivo' LIKE m.ano_letivo::text||'/%'
             OR e.dados_snapshot->>'ano_letivo' LIKE m.ano_letivo::text||'-%'))))
    THEN blockers:=array_append(blockers,'documento_academico_emitido'); END IF;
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
  IF jsonb_array_length(grades)<>expected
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
  -- The preview must not offer a confirmation that the existing writer will
  -- necessarily refuse for protected financial evidence. No amounts or raw
  -- obligations are exposed; the writer still checks everything under locks.
  IF EXISTS(SELECT 1 FROM internal.mensalidade_transfer_holds h WHERE h.escola_id=p_school AND h.matricula_id=m.id)
    OR EXISTS(SELECT 1 FROM public.mensalidades mn
      WHERE mn.escola_id=p_school AND mn.matricula_id=m.id AND (
        mn.status IS NULL OR mn.status NOT IN('pendente','atrasado')
        OR mn.valor_pago_total IS DISTINCT FROM 0 OR mn.fiscal_documento_id IS NOT NULL
        OR mn.turma_id IS DISTINCT FROM s.id OR coalesce(mn.status_fiscal,'pending')<>'pending'
        OR EXISTS(SELECT 1 FROM public.pagamentos pp WHERE pp.escola_id=p_school AND pp.mensalidade_id=mn.id)
        OR EXISTS(SELECT 1 FROM public.financeiro_pagamento_alocacoes pp WHERE pp.escola_id=p_school AND pp.mensalidade_id=mn.id)
        OR EXISTS(SELECT 1 FROM public.documentos_emitidos dd WHERE dd.escola_id=p_school AND dd.mensalidade_id=mn.id)
        OR EXISTS(SELECT 1 FROM public.financeiro_cobrancas c WHERE c.escola_id=p_school AND c.mensalidade_id=mn.id)
        OR EXISTS(SELECT 1 FROM public.pagamento_intents pi WHERE pi.escola_id=p_school AND pi.aluno_id=m.aluno_id
          AND (pi.meta->>'mensalidade_id'=mn.id::text OR coalesce(pi.status,'') NOT IN ('settled','canceled','cancelado','cancelled','failed','expired')))))
    THEN blockers:=array_append(blockers,'historico_financeiro_protegido'); END IF;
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
       'conclusions',completions,'occupancy',dest_count,'blockers',to_jsonb(blockers),'fees',(SELECT jsonb_agg(to_jsonb(mn) ORDER BY mn.id) FROM public.mensalidades mn WHERE mn.escola_id=p_school AND mn.matricula_id=m.id))::text));
END $function$;
COMMIT;
