-- Read-only reconciliation plan. Run with psql -v escola_id=... -v ano_id=...
-- No snapshot, assessment, note or closure is modified. The proposed model
-- is NOT an installed contract: Annex III and all readers must be certified.
WITH params AS (
  SELECT :'escola_id'::uuid AS escola_id, :'ano_id'::uuid AS ano_id
), scope AS MATERIALIZED (
  SELECT td.id,td.escola_id,td.turma_id,td.curso_matriz_id,
    t.ano_letivo_id,y.ano,y.ativo,t.status_fecho,t.status_validacao,
    cl.numero,c.curriculum_key,c.tipo AS curso_tipo,
    public.resolve_regime_academico(t.id) AS regime,
    td.avaliacao_modelo_snapshot AS old_snapshot,td.modelo_avaliacao_id,
    coalesce(td.periodos_ativos,ARRAY[1,2,3]) AS periodos_ativos
  FROM params p
  JOIN public.anos_letivos y ON y.id=p.ano_id AND y.escola_id=p.escola_id
  JOIN public.turmas t ON t.ano_letivo_id=y.id AND t.escola_id=y.escola_id
  JOIN public.turma_disciplinas td ON td.turma_id=t.id AND td.escola_id=t.escola_id
  JOIN public.cursos c ON c.id=t.curso_id AND c.escola_id=t.escola_id
  JOIN public.classes cl ON cl.id=t.classe_id AND cl.escola_id=t.escola_id
), evidence AS MATERIALIZED (
  SELECT s.*,
    EXISTS(SELECT 1 FROM public.avaliacoes a
      WHERE a.escola_id=s.escola_id AND a.turma_disciplina_id=s.id
      AND (EXISTS(SELECT 1 FROM public.notas n WHERE n.avaliacao_id=a.id AND n.escola_id=s.escola_id)
        OR EXISTS(SELECT 1 FROM public.lancamentos l WHERE l.avaliacao_id=a.id AND l.escola_id=s.escola_id)
        OR EXISTS(SELECT 1 FROM public.notas_avaliacoes n WHERE n.avaliacao_id=a.id))) AS grade_evidence,
    EXISTS(SELECT 1 FROM public.pauta_conclusoes p WHERE p.escola_id=s.escola_id AND p.turma_disciplina_id=s.id) AS concluded,
    EXISTS(SELECT 1 FROM public.exame_resultados x WHERE x.escola_id=s.escola_id AND x.turma_disciplina_id=s.id) AS exam_evidence,
    EXISTS(SELECT 1 FROM public.pautas_oficiais p WHERE p.escola_id=s.escola_id AND p.turma_id=s.turma_id) AS official_sheet,
    EXISTS(SELECT 1 FROM public.historico_anos h WHERE h.escola_id=s.escola_id AND h.turma_id=s.turma_id AND h.ano_letivo_id=s.ano_letivo_id) AS historic_evidence,
    EXISTS(SELECT 1 FROM public.matriculas m JOIN public.historico_snapshot_locks h
      ON h.matricula_id=m.id AND h.escola_id=m.escola_id AND h.ano_letivo_id=s.ano_letivo_id
      WHERE m.escola_id=s.escola_id AND m.turma_id=s.turma_id) AS historic_lock,
    EXISTS(SELECT 1 FROM public.periodos_letivos p WHERE p.escola_id=s.escola_id
      AND p.ano_letivo_id=s.ano_letivo_id AND p.tipo='TRIMESTRE'
      AND (p.offering_id IS NULL OR EXISTS(SELECT 1 FROM public.school_education_offerings seo JOIN public.turmas t ON t.curso_id=seo.course_id AND t.escola_id=seo.escola_id WHERE seo.id=p.offering_id AND seo.escola_id=s.escola_id AND t.id=s.turma_id))
      AND public.academic_grade_window_state(p.data_inicio,p.data_fim,p.trava_notas_em,now()) NOT IN ('current','future')) AS grade_window_locked
  FROM scope s
), classified AS (
  SELECT e.*, CASE
    WHEN regime->>'subsistema'='tecnico_profissional'
      OR lower(coalesce(curso_tipo,'')) IN ('tecnico','tecnico_ind','tecnico_saude')
      OR left(lower(coalesce(curriculum_key,'')),4)='tec_' THEN 'excluded_technical'
    WHEN regime->>'nivel_ensino' NOT IN ('primario','secundario')
      OR regime->>'escala' NOT IN ('quantitativa_primario','quantitativa_secundario')
      OR regime->>'classe_num' IS DISTINCT FROM numero::text
      OR regime->>'nivel_ensino' IS NULL OR regime->>'escala' IS NULL
      OR numero NOT BETWEEN 5 AND 12 THEN 'excluded_other_or_unknown_regime'
    WHEN regime->>'codigo_regime'='transicao' AND regime->>'eh_classe_exame'='false'
      AND numero IN (5,7,8,10,11) THEN 'transition'
    WHEN regime->>'eh_classe_exame'='true' AND numero IN (6,9,12)
      AND regime->>'codigo_regime'=numero::text||'_classe' THEN 'exam_class'
    ELSE 'excluded_other_or_unknown_regime'
  END AS profile FROM evidence e
), planned AS (
  SELECT c.*, CASE
    WHEN profile LIKE 'excluded_%' THEN profile
    WHEN ativo IS DISTINCT FROM true OR status_fecho IS DISTINCT FROM 'ABERTO'
      OR status_validacao IS DISTINCT FROM 'ativo' THEN 'preserve_closed_or_inactive'
    WHEN grade_evidence OR concluded OR exam_evidence OR official_sheet OR historic_evidence OR historic_lock
      THEN 'preserve_academic_evidence'
    WHEN grade_window_locked THEN 'preserve_locked_period'
    WHEN modelo_avaliacao_id IS NOT NULL OR
      (old_snapshot IS NOT NULL AND (old_snapshot->>'estado' IS DISTINCT FROM 'configuracao_legada'
        OR old_snapshot->>'tipo' IS DISTINCT FROM 'trimestral')) THEN 'review_explicit_contract'
    WHEN periodos_ativos IS DISTINCT FROM ARRAY[1,2,3] THEN 'review_nonstandard_periods'
    ELSE 'candidate_pending_annex'
  END AS decision FROM classified c
)
SELECT id AS turma_disciplina_id,escola_id,turma_id,curso_matriz_id,ano_letivo_id,
  numero AS classe,profile,decision,old_snapshot,
  md5(coalesce(old_snapshot::text,'null')) AS old_snapshot_digest,
  grade_evidence,concluded,exam_evidence,official_sheet,historic_evidence,historic_lock,grade_window_locked,
  CASE WHEN decision='candidate_pending_annex' THEN jsonb_build_object(
    'legal_basis','DE 106/26 arts 14,20,22; Annex III pending primary verification',
    'status','proposal_not_authorized_for_publication',
    'profile',profile,
    'period_components',CASE WHEN profile='exam_class'
      THEN '{"1":["MAC","NPT"],"2":["MAC","NPT"],"3":["MAC"]}'::jsonb
      ELSE '{"1":["MAC","NPT"],"2":["MAC","NPT"],"3":["MAC","NPT"]}'::jsonb END,
    'official_rounding_decimals',0,
    'proposed_quarter_weights','{"MAC":50,"NPT":50}'::jsonb,
    'proposed_mt3',CASE WHEN profile='exam_class' THEN '(MT1 + MT2 + MAC3) / 3' ELSE '(MAC3 + NPT3) / 2' END,
    'proposed_mfd',CASE WHEN profile='exam_class' THEN regime->'formula_mfd'
      ELSE '{"tipo":"transicao","mfd":"(MT1 + MT2 + MT3) / 3"}'::jsonb END,
    'exam_target','resolve per discipline from existing official exam session; never infer from class alone'
  ) END AS proposed_contract
FROM planned
