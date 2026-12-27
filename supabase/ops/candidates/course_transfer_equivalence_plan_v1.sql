-- Candidate: reviewed transfer of an active enrolment between courses.
-- Read-only plan first; mutation is intentionally not exposed by this increment.
-- Do not apply to production independently of the reviewed writer.
CREATE OR REPLACE FUNCTION internal.course_transfer_grade_map_v1(
  p_school uuid,p_enrollment uuid,p_destination uuid
) RETURNS TABLE(
  note_id uuid, source_assessment uuid, target_assessment uuid,
  discipline_id uuid, discipline_name text, component text,
  period_id uuid, disposition text
)
LANGUAGE sql STABLE SET search_path TO '' AS $$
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
$$;
REVOKE ALL ON FUNCTION internal.course_transfer_grade_map_v1(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION internal.course_transfer_plan_v1(
  p_school uuid,p_enrollment uuid,p_destination uuid
) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path TO '' AS $$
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
END $$;
REVOKE ALL ON FUNCTION internal.course_transfer_plan_v1(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Explicit legacy Director-Geral role, with a live institutional decision.
-- No grant for plain finance/teacher roles; no generic super-admin fallback.
CREATE OR REPLACE FUNCTION internal.course_transfer_actor_v1(p_school uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path TO '' AS $$
  SELECT auth.uid() IS NOT NULL AND public.klasse_auth_session_live() IS TRUE
   AND public.current_tenant_escola_id() IS NOT DISTINCT FROM p_school
   AND coalesce(public.user_has_role_in_school(p_school,ARRAY['diretor','diretor_pedagogico','admin','admin_escola','staff_admin','admin_financeiro']),false)
   AND EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=p_school AND eu.user_id=auth.uid()
      AND (eu.papel IN('diretor','diretor_pedagogico','admin','admin_escola','staff_admin')
        OR (eu.papel='admin_financeiro'
          AND public.klasse_institutional_membership_authority(p_school)->>'membership_role'='admin_financeiro'
          AND public.klasse_institutional_membership_authority(p_school)->>'portal'='operacoes')))
$$;
REVOKE ALL ON FUNCTION internal.course_transfer_actor_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;

-- The public reader derives authority from live institutional school membership.
CREATE OR REPLACE FUNCTION public.preview_course_transfer_v1(p_escola_id uuid,p_matricula_id uuid,p_turma_destino_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $$
DECLARE plan jsonb; origin_id uuid; ano int;
BEGIN
  IF NOT coalesce(internal.course_transfer_actor_v1(p_escola_id),false)
    THEN RAISE EXCEPTION 'Sem autorização para conciliar mudança de curso' USING ERRCODE='42501'; END IF;
  SELECT turma_id,ano_letivo INTO origin_id,ano FROM public.matriculas
    WHERE escola_id=p_escola_id AND id=p_matricula_id;
  IF origin_id IS NULL OR NOT coalesce(cc_security.allowed_turma(p_escola_id,origin_id,ano),false)
    OR NOT coalesce(cc_security.allowed_turma(p_escola_id,p_turma_destino_id,ano),false)
    THEN RAISE EXCEPTION 'Turmas não autorizadas' USING ERRCODE='42501'; END IF;
  plan:=internal.course_transfer_plan_v1(p_escola_id,p_matricula_id,p_turma_destino_id);
  RETURN plan - 'conclusions' || jsonb_build_object('conclusions_count',jsonb_array_length(plan->'conclusions'));
END $$;
REVOKE ALL ON FUNCTION public.preview_course_transfer_v1(uuid,uuid,uuid) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.preview_course_transfer_v1(uuid,uuid,uuid) TO authenticated;
