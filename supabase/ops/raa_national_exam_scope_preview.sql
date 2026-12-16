-- Read-only national exam scope preview. Never changes snapshots, grades,
-- sessions or examination results. The reference is for 2025/2026 only.
-- For 2026/2027 these are candidate classifications, not legal certification.
WITH reference(academic_year,grade,subject,exam_code,duration_minutes,max_grade) AS (
 VALUES
 (2025,6,'Língua Portuguesa','61',90,10),(2025,6,'Matemática','62',90,10),
 (2025,9,'Língua Portuguesa','91',120,20),(2025,9,'Matemática','92',120,20),
 (2025,12,'Língua Portuguesa','121',120,20),(2025,12,'Matemática','122',120,20),
 (2025,12,'Física','123',120,20),(2025,12,'Geografia','124',120,20),
 (2025,12,'História','125',120,20),(2025,12,'Biologia','126',120,20),
 (2025,12,'Química','127',120,20),(2025,12,'Inglês','128',120,20),
 (2025,12,'Francês','129',120,20),(2025,12,'Filosofia','130',120,20),
 (2025,12,'Introdução ao Direito','131',120,20),(2025,12,'Introdução à Economia','132',120,20),
 (2025,12,'História das Artes','133',120,20),(2025,12,'Teoria e Prática do Design','134',120,20)
), scope AS (
 SELECT td.id AS offering_id,td.escola_id,t.ano_letivo_id,y.ano AS academic_year,
 cl.numero AS grade,c.curriculum_key,dc.id AS evaluation_subject_id,dc.nome AS subject,cm.preset_subject_id,cm.grupo_opcao_turma,
 t.opcoes_curriculares_turma AS selected_options,
 td.avaliacao_modelo_snapshot AS snapshot
 FROM public.turma_disciplinas td
 JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id AND t.session_id=t.ano_letivo_id
 JOIN public.anos_letivos y ON y.id=t.ano_letivo_id AND y.escola_id=t.escola_id AND y.ano=t.ano_letivo
 JOIN public.classes cl ON cl.id=t.classe_id AND cl.escola_id=t.escola_id
 JOIN public.cursos c ON c.id=t.curso_id AND c.escola_id=t.escola_id
 JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
 LEFT JOIN public.disciplinas_catalogo dc ON dc.id=coalesce(td.avaliacao_disciplina_id,cm.avaliacao_disciplina_id,cm.disciplina_id) AND dc.escola_id=td.escola_id
 WHERE y.ano=2026 AND y.ativo AND y.arquivado_em IS NULL AND t.status_validacao='ativo' AND t.status_fecho='ABERTO'
 AND td.avaliacao_modelo_snapshot->'regras'->>'raa_profile'='exam_class'
 AND td.avaliacao_modelo_snapshot->'regras'->>'raa_exam_target'='pending'
), classified AS (
 SELECT s.*,r.exam_code,r.duration_minutes,r.max_grade,
 CASE WHEN s.evaluation_subject_id IS NULL OR s.subject IS NULL THEN 'review_identity'
 WHEN r.exam_code IS NOT NULL THEN 'reference_required'
 WHEN s.grade=12 AND s.subject IN ('Língua Estrangeira','Língua Estrangeira II','Opção') THEN 'review_identity'
 ELSE 'reference_not_listed' END AS reference_status
 FROM scope s LEFT JOIN reference r ON r.grade=s.grade AND r.subject=CASE s.subject WHEN 'Língua Inglesa' THEN 'Inglês' WHEN 'Língua Francesa' THEN 'Francês' ELSE s.subject END
)
SELECT offering_id,escola_id,ano_letivo_id,academic_year,grade,curriculum_key,evaluation_subject_id,subject,reference_status,
 preset_subject_id,grupo_opcao_turma,selected_options,exam_code,duration_minutes,max_grade,2025 AS reference_year,'DE 81/26, Anexo I' AS reference_source,
 'pending_2026_2027_official_scope' AS activation_status,md5(snapshot::text) AS snapshot_digest
FROM classified;
