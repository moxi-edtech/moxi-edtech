-- Read-only, reproducible preflight for the provisional language reconciliation.
-- No change to curricula, snapshots, published timetables or school-supplied CRM.
-- Explicit tenant scope: Zinga, Escola KLASSE (test), Curtume (preserve).
WITH scope(escola_id,policy) AS (
 VALUES ('28fd197c-06f7-47a0-a15d-b3a14073697e'::uuid,'zinga_provisional'),
        ('f406f5a7-a077-431c-b118-297224925726'::uuid,'test_provisional'),
        ('3744879f-2e19-4671-8995-78604302d8c5'::uuid,'preserve')
), source AS (
 SELECT s.policy,e.nome escola,t.escola_id,t.id turma_id,t.nome turma,t.turma_codigo,
        t.curso_id,t.classe_id,t.ano_letivo_id,c.nome curso,cl.nome classe,
        cc.id curriculo_id,cc.version curriculo_version,cc.status curriculo_status,
        td.id oferta_id,m.id matriz_id,d.id disciplina_id,d.nome disciplina,d.nome_norm,
        m.grupo_opcao_turma,m.classificacao,m.obrigatoria,m.carga_horaria_semanal,
        td.professor_id IS NOT NULL has_teacher,td.avaliacao_modelo_snapshot IS NOT NULL has_snapshot,
        md5(to_jsonb(m)::text) matriz_hash,md5(to_jsonb(td)::text) oferta_hash,
        CASE WHEN d.nome_norm IN ('lingua inglesa','lingua francesa') THEN 'preserve_explicit'
             WHEN s.policy='preserve' THEN 'preserve_existing'
             WHEN d.nome_norm='lingua estrangeira ii' THEN 'fr_provisional'
             ELSE 'en_provisional' END proposed,
        t.opcoes_curriculares_turma AS current_choices
 FROM scope s JOIN public.escolas e ON e.id=s.escola_id AND e.status='ativa'
 JOIN public.turmas t ON t.escola_id=e.id
 JOIN public.anos_letivos y ON y.id=t.ano_letivo_id AND y.escola_id=t.escola_id AND y.ativo
 JOIN public.cursos c ON c.id=t.curso_id AND c.escola_id=t.escola_id
 JOIN public.classes cl ON cl.id=t.classe_id AND cl.escola_id=t.escola_id
 JOIN public.turma_disciplinas td ON td.turma_id=t.id AND td.escola_id=t.escola_id
 JOIN public.curso_matriz m ON m.id=td.curso_matriz_id AND m.escola_id=td.escola_id
 JOIN public.curso_curriculos cc ON cc.id=m.curso_curriculo_id AND cc.escola_id=m.escola_id
 JOIN public.disciplinas_catalogo d ON d.id=m.disciplina_id AND d.escola_id=m.escola_id
 WHERE t.ano_letivo=2026 AND t.status_validacao='ativo' AND t.status_fecho='ABERTO'
 AND d.nome_norm IN ('lingua estrangeira','lingua estrangeira ii','lingua inglesa','lingua francesa')
), evidence AS (
 SELECT s.*,
  (SELECT count(*) FROM public.avaliacoes a WHERE a.escola_id=s.escola_id AND a.turma_disciplina_id=s.oferta_id) assessments,
  (SELECT count(*) FROM public.notas n JOIN public.avaliacoes a ON a.id=n.avaliacao_id AND a.escola_id=n.escola_id
   WHERE a.escola_id=s.escola_id AND a.turma_disciplina_id=s.oferta_id) grades,
  (SELECT count(*) FROM public.aulas a WHERE a.escola_id=s.escola_id AND a.turma_disciplina_id=s.oferta_id) lessons,
  (SELECT count(*) FROM public.planos_aula a WHERE a.escola_id=s.escola_id AND a.turma_disciplina_id=s.oferta_id) lesson_plans,
  (SELECT count(*) FROM public.provas_pedagogicas p WHERE p.escola_id=s.escola_id AND p.curso_matriz_id=s.matriz_id) exams,
  (SELECT count(*) FROM public.quadro_horarios h JOIN public.horario_versoes v ON v.id=h.versao_id AND v.escola_id=h.escola_id AND v.turma_id=h.turma_id
   WHERE h.escola_id=s.escola_id AND h.turma_id=s.turma_id AND h.disciplina_id=s.disciplina_id AND v.status='publicada') published_slots,
  (SELECT count(*) FROM public.quadro_horarios h JOIN public.horario_versoes v ON v.id=h.versao_id AND v.escola_id=h.escola_id AND v.turma_id=h.turma_id
   WHERE h.escola_id=s.escola_id AND h.turma_id=s.turma_id AND h.disciplina_id=s.disciplina_id AND v.status='arquivada') archived_slots,
  (SELECT count(*) FROM public.quadro_horarios h JOIN public.horario_versoes v ON v.id=h.versao_id AND v.escola_id=h.escola_id AND v.turma_id=h.turma_id
   WHERE h.escola_id=s.escola_id AND h.turma_id=s.turma_id AND h.disciplina_id=s.disciplina_id AND v.status='draft') draft_slots,
  (SELECT count(*) FROM public.curso_curriculos cc WHERE cc.escola_id=s.escola_id AND cc.curso_id=s.curso_id AND cc.classe_id=s.classe_id AND cc.ano_letivo_id=s.ano_letivo_id AND cc.status='draft') pending_drafts
 FROM source s
), classified AS (
 SELECT e.*,array_remove(ARRAY[
  CASE WHEN e.curriculo_status<>'published' THEN 'source_not_published' END,
  CASE WHEN e.pending_drafts>0 THEN 'existing_draft' END,
  CASE WHEN e.has_snapshot THEN 'immutable_assessment_contract' END,
  CASE WHEN e.assessments>0 THEN 'assessment_identity' END,
  CASE WHEN e.grades>0 OR e.lessons>0 OR e.lesson_plans>0 OR e.exams>0 THEN 'academic_evidence' END,
  CASE WHEN e.has_teacher THEN 'teacher_assignment' END,
  CASE WHEN e.published_slots>0 THEN 'published_timetable' END,
  CASE WHEN e.archived_slots>0 THEN 'archived_timetable' END,
  CASE WHEN e.draft_slots>0 THEN 'draft_timetable' END
 ],NULL) blockers
 FROM evidence e
), summary AS (
 SELECT escola,policy,count(DISTINCT turma_id) turmas,count(*) components,
  count(*) FILTER(WHERE proposed='en_provisional') en_provisional,
  count(*) FILTER(WHERE proposed='fr_provisional') fr_provisional,
  count(*) FILTER(WHERE proposed LIKE 'preserve_%') preserved,
  count(*) FILTER(WHERE proposed LIKE '%provisional' AND cardinality(blockers)>0) blocked,
  count(*) FILTER(WHERE proposed LIKE '%provisional' AND cardinality(blockers)=0) unblocked_preflight_only,
  count(*) FILTER(WHERE has_snapshot) snapshots,sum(assessments) assessments,sum(grades) grades,sum(lessons) lessons,
  sum(published_slots) published_slots,sum(archived_slots) archived_slots,sum(draft_slots) draft_slots,
  md5(string_agg(md5(to_jsonb(classified)::text),'' ORDER BY turma_id,oferta_id)) source_fingerprint,
  jsonb_agg(jsonb_build_object('turma',turma,'curso',curso,'disciplina',disciplina,'proposed',proposed,'blockers',blockers,'curriculo_id',curriculo_id,'matriz_id',matriz_id,'oferta_id',oferta_id) ORDER BY curso,classe,turma,disciplina) manifest
 FROM classified GROUP BY escola,policy
)
SELECT * FROM summary ORDER BY escola;
