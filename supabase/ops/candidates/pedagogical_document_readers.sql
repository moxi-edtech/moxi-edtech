-- Purpose-bound projections for the canonical document selection and pending drawer.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $preflight$ BEGIN
 IF to_regprocedure('klasse_private.pedagogical_document_turma_scope(uuid,uuid,uuid,text,boolean)') IS NULL
 OR to_regprocedure('public.klasse_pedagogical_document_classes_v1(uuid,uuid,integer)') IS NOT NULL
 THEN RAISE EXCEPTION 'PEDAGOGICAL_DOCUMENT_READ_BASELINE_CHANGED'; END IF;
END $preflight$;
CREATE FUNCTION public.klasse_pedagogical_document_classes_v1(p_school uuid,p_year uuid,p_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $reader$
DECLARE result jsonb; more boolean; a jsonb; y public.anos_letivos%ROWTYPE;
BEGIN
 a:=public.klasse_institutional_membership_authority(p_school);
 SELECT * INTO y FROM public.anos_letivos WHERE id=p_year AND escola_id=p_school;
 IF NOT FOUND OR p_school IS DISTINCT FROM public.current_tenant_escola_id()
 OR a->>'membership_role' IS DISTINCT FROM 'diretor_pedagogico'
 OR a->>'school_id' IS DISTINCT FROM p_school::text OR a->>'user_id' IS DISTINCT FROM auth.uid()::text
 OR NOT coalesce(a->'capabilities' ? 'documents.academic.read',false)
 THEN RAISE EXCEPTION 'PEDAGOGICAL_DOCUMENT_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_offset IS NULL OR p_offset<0 OR p_offset>100000 THEN
 RAISE EXCEPTION 'PEDAGOGICAL_DOCUMENT_PAGE_INVALID' USING ERRCODE='22023'; END IF;
 WITH page AS (
 SELECT t.* FROM public.turmas t WHERE t.escola_id=p_school AND t.session_id=p_year
 AND klasse_private.pedagogical_document_turma_scope(p_school,p_year,t.id,'documents.academic.read',false)
 ORDER BY t.nome,t.id LIMIT 51 OFFSET p_offset
 ), numbered AS (SELECT *,row_number() OVER(ORDER BY nome,id) rn FROM page),
 rows AS (
 SELECT t.rn,jsonb_build_object('id',t.id,'nome',coalesce(t.nome,'Turma'),
 'turma_codigo',coalesce(t.turma_codigo,t.turma_code),'curso',coalesce(c.nome,'—'),
 'turno',coalesce(t.turno,'—'),'ano_letivo',t.ano_letivo,'classe',coalesce(cl.nome,'—'),
 'status_validacao',t.status_validacao,'status_fecho',coalesce(t.status_fecho,'ABERTO'),
 'alunos',(SELECT count(*) FROM public.matriculas m WHERE m.escola_id=p_school AND m.turma_id=t.id
  AND m.ano_letivo=y.ano AND m.session_id=p_year
  AND lower(btrim(coalesce(m.status,'')))=ANY(CASE WHEN y.ativo AND y.arquivado_em IS NULL
   THEN ARRAY['ativo','ativa','active'] ELSE ARRAY['ativo','ativa','active','concluido','concluida','transferido','transferida','trancado','trancada','desistente'] END)),
 'pendencias',CASE WHEN y.ativo AND y.arquivado_em IS NULL THEN
  (SELECT count(*) FROM public.vw_professor_pendencias p WHERE p.escola_id=p_school AND p.turma_id=t.id
   AND p.total_alunos>0 AND (p.avaliacao_id IS NULL OR p.pendentes>0)) ELSE 0 END) item
 FROM numbered t LEFT JOIN public.cursos c ON c.id=t.curso_id AND c.escola_id=p_school
 LEFT JOIN public.classes cl ON cl.id=t.classe_id AND cl.escola_id=p_school WHERE rn<=50
 )
 SELECT coalesce((SELECT jsonb_agg(item ORDER BY rn) FROM rows),'[]'::jsonb),
 EXISTS(SELECT 1 FROM numbered WHERE rn>50) INTO result,more;
 RETURN jsonb_build_object('items',result,'nextOffset',CASE WHEN more THEN p_offset+50 END,'year_id',p_year);
END $reader$;
CREATE FUNCTION public.klasse_pedagogical_document_pending_v1(p_school uuid,p_year uuid,p_turma uuid,p_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $pending$
DECLARE result jsonb; more boolean;
BEGIN
 IF NOT klasse_private.pedagogical_document_turma_scope(p_school,p_year,p_turma,'documents.academic.read',false) THEN
 RAISE EXCEPTION 'PEDAGOGICAL_DOCUMENT_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_offset IS NULL OR p_offset<0 OR p_offset>100000 THEN RAISE EXCEPTION 'PEDAGOGICAL_DOCUMENT_PAGE_INVALID' USING ERRCODE='22023'; END IF;
 WITH page AS (
 SELECT turma_disciplina_id,disciplina_id,coalesce(disciplina_nome,'—') disciplina_nome,coalesce(tipo,'—') tipo,
 trimestre,avaliacao_id,coalesce(total_alunos,0) total_alunos,coalesce(notas_lancadas,0) notas_lancadas,coalesce(pendentes,0) pendentes,
 CASE WHEN avaliacao_id IS NULL THEN 'SEM_AVALIACAO' ELSE 'NOTAS_PENDENTES' END status,true has_pending
 FROM public.vw_professor_pendencias WHERE escola_id=p_school AND turma_id=p_turma
 AND total_alunos>0 AND (avaliacao_id IS NULL OR pendentes>0)
 ORDER BY disciplina_nome,trimestre,turma_disciplina_id,tipo,avaliacao_id LIMIT 51 OFFSET p_offset
 ), n AS(SELECT *,row_number() OVER(ORDER BY disciplina_nome,trimestre,turma_disciplina_id,tipo,avaliacao_id) rn FROM page)
 SELECT coalesce(jsonb_agg(to_jsonb(n)-'rn' ORDER BY rn) FILTER(WHERE rn<=50),'[]'::jsonb),count(*)>50 INTO result,more FROM n;
 RETURN jsonb_build_object('items',result,'nextOffset',CASE WHEN more THEN p_offset+50 END,'year_id',p_year);
END $pending$;
REVOKE ALL ON FUNCTION public.klasse_pedagogical_document_classes_v1(uuid,uuid,integer),public.klasse_pedagogical_document_pending_v1(uuid,uuid,uuid,integer) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_pedagogical_document_classes_v1(uuid,uuid,integer),public.klasse_pedagogical_document_pending_v1(uuid,uuid,uuid,integer) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
