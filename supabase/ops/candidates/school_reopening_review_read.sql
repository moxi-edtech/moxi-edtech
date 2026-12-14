-- Read-only evidence for the existing reopening request. No new decision writer.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $guard$
BEGIN
 IF to_regprocedure('public.school_reopening_review_v1(uuid,uuid,integer)') IS NOT NULL
 OR to_regprocedure('klasse_private.school_reopening_review_v1(uuid,uuid,integer)') IS NOT NULL
 OR to_regprocedure('internal.matricula_curricular_eligible_v1(uuid,uuid,uuid)') IS NULL
 OR to_regprocedure('klasse_private.pedagogical_grade_allowed(uuid,text)') IS NULL
 OR to_regprocedure('cc_security.allowed_turma(uuid,uuid,integer)') IS NULL
 OR to_regprocedure('cc_security.allowed_aluno(uuid,uuid)') IS NULL
 OR NOT EXISTS(SELECT 1 FROM pg_class WHERE oid=to_regclass('public.excecoes_pauta') AND relrowsecurity)
 THEN RAISE EXCEPTION 'SCHOOL_REOPENING_REVIEW_BASELINE_CHANGED'; END IF;
END $guard$;

-- Narrow private projection: raw grade/student fences remain unchanged. Request
-- ID is the only selector of academic scope; no caller-supplied turma/subject.
CREATE FUNCTION klasse_private.school_reopening_review_v1(p_school uuid,p_request uuid,p_offset integer)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $review$
DECLARE a jsonb; r public.excecoes_pauta%ROWTYPE; ctx record; role_name text; period_id uuid; offering_id uuid; result jsonb; assignment_valid boolean; assessments_reconciled boolean;
BEGIN
 IF auth.uid() IS NULL OR public.klasse_auth_session_live() IS DISTINCT FROM true
 OR p_school IS DISTINCT FROM public.current_tenant_escola_id() OR p_request IS NULL
 THEN RAISE EXCEPTION 'REOPENING_REVIEW_DENIED' USING ERRCODE='42501'; END IF;
 a:=public.klasse_institutional_membership_authority(p_school); role_name:=a->>'membership_role';
 IF a->>'user_id' IS DISTINCT FROM auth.uid()::text OR a->>'school_id' IS DISTINCT FROM p_school::text
 OR NOT coalesce(CASE WHEN role_name='diretor_pedagogico' THEN a->'capabilities' ?& ARRAY['grades.read','grades.reopen']
  AND klasse_private.pedagogical_grade_allowed(p_school,'grades.read') AND klasse_private.pedagogical_grade_allowed(p_school,'grades.reopen')
 ELSE role_name IN ('secretaria','admin_secretaria','admin_escola','admin','staff_admin','admin_financeiro','diretor') END,false)
 THEN RAISE EXCEPTION 'REOPENING_REVIEW_DENIED' USING ERRCODE='42501'; END IF;
 IF p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 100000 THEN RAISE EXCEPTION 'REOPENING_REVIEW_OFFSET_INVALID' USING ERRCODE='22023'; END IF;
 SELECT * INTO r FROM public.excecoes_pauta e WHERE e.id=p_request AND e.escola_id=p_school;
 IF NOT FOUND THEN RAISE EXCEPTION 'REOPENING_REVIEW_DENIED' USING ERRCODE='42501'; END IF;
 SELECT t.id,t.nome,t.turno,t.curso_id,t.classe_id,t.ano_letivo,y.ativo,y.arquivado_em
 INTO ctx FROM public.turmas t JOIN public.anos_letivos y ON y.id=t.session_id AND y.id=t.ano_letivo_id AND y.escola_id=t.escola_id AND y.ano=t.ano_letivo
 WHERE t.id=r.turma_id AND t.escola_id=p_school AND y.id=r.ano_letivo_id AND cc_security.allowed_turma(p_school,t.id,y.ano);
 IF NOT FOUND THEN RAISE EXCEPTION 'REOPENING_REVIEW_DENIED' USING ERRCODE='42501'; END IF;
 -- Ambiguous/legacy subjects cannot be silently resolved to another offering.
 SELECT (array_agg(td.id))[1] INTO offering_id
 FROM public.turma_disciplinas td JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
 JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id
 WHERE td.escola_id=p_school AND td.turma_id=r.turma_id AND td.avaliacao_disciplina_id=r.disciplina_id
 AND cm.disciplina_id=r.disciplina_catalogo_id AND coalesce(cm.avaliacao_disciplina_id,cm.disciplina_id)=r.disciplina_id
 AND cm.curso_id=ctx.curso_id AND cm.classe_id=ctx.classe_id AND cm.ativo AND cc.ano_letivo_id=r.ano_letivo_id AND cc.status='published'
 AND (coalesce(array_length(td.periodos_ativos,1),0)=0 OR r.trimestre=ANY(td.periodos_ativos))
 AND NOT EXISTS(SELECT 1 FROM public.turma_disciplinas other WHERE other.escola_id=p_school AND other.turma_id=r.turma_id AND other.id<>td.id AND other.avaliacao_disciplina_id=r.disciplina_id)
 HAVING count(*)=1;
 SELECT (array_agg(pl.id))[1] INTO period_id FROM public.periodos_letivos pl
 WHERE pl.escola_id=p_school AND pl.ano_letivo_id=r.ano_letivo_id AND pl.tipo::text='TRIMESTRE' AND pl.offering_id IS NULL AND pl.numero=r.trimestre
 HAVING count(*)=1;
 IF offering_id IS NULL OR period_id IS NULL THEN
  RETURN jsonb_build_object('ok',true,'request_id',r.id,'available',false,'reason','Disciplina ou trimestre por reconciliar.','can_approve',false,'items','[]'::jsonb,'assessments','[]'::jsonb,'total',0);
 END IF;
 SELECT EXISTS(SELECT 1 FROM public.professores pr JOIN public.turma_disciplinas td ON td.id=offering_id AND td.escola_id=pr.escola_id
 WHERE pr.escola_id=p_school AND pr.profile_id=r.user_id AND td.professor_id=pr.id
 AND EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=p_school AND eu.user_id=r.user_id AND eu.papel='professor'))
 INTO assignment_valid;
 SELECT NOT EXISTS(SELECT 1 FROM public.avaliacoes av WHERE av.escola_id=p_school AND av.turma_disciplina_id=offering_id
  AND av.trimestre=r.trimestre AND (av.ano_letivo IS DISTINCT FROM ctx.ano_letivo OR av.periodo_letivo_id IS DISTINCT FROM period_id)) INTO assessments_reconciled;
 WITH assessments AS MATERIALIZED (
  SELECT av.id,av.nome,av.tipo,av.nota_max FROM public.avaliacoes av
  WHERE av.escola_id=p_school AND av.turma_disciplina_id=offering_id AND av.ano_letivo=ctx.ano_letivo AND av.periodo_letivo_id=period_id AND av.trimestre=r.trimestre
 ), roster AS MATERIALIZED (
  -- Include existing recorded evidence for former learners, without treating
  -- their current enrolment as historical eligibility.
  SELECT m.id,coalesce(nullif(al.nome_completo,''),al.nome) AS nome,m.numero_chamada,
   (ctx.ativo AND ctx.arquivado_em IS NULL AND m.ativo IS TRUE AND internal.matricula_curricular_eligible_v1(p_school,m.id,offering_id)) AS elegivel_actual,
   cc_security.allowed_aluno(p_school,al.id) IS TRUE AS visible
  FROM public.matriculas m JOIN public.alunos al ON al.id=m.aluno_id AND al.escola_id=m.escola_id
  WHERE m.escola_id=p_school AND m.turma_id=r.turma_id AND m.session_id=r.ano_letivo_id AND m.ano_letivo=ctx.ano_letivo AND al.deleted_at IS NULL
  AND ((ctx.ativo AND ctx.arquivado_em IS NULL AND m.ativo IS TRUE AND internal.matricula_curricular_eligible_v1(p_school,m.id,offering_id))
   OR EXISTS(SELECT 1 FROM public.notas n JOIN assessments av ON av.id=n.avaliacao_id WHERE n.escola_id=p_school AND n.matricula_id=m.id))
 ), marks AS MATERIALIZED (
  SELECT n.id,n.matricula_id,n.avaliacao_id,n.valor,n.is_isento FROM public.notas n JOIN assessments av ON av.id=n.avaliacao_id
  JOIN roster m ON m.id=n.matricula_id AND m.visible
  WHERE n.escola_id=p_school
 ), marks_by_student AS MATERIALIZED (
  SELECT n.matricula_id,jsonb_agg(to_jsonb(n)-'matricula_id' ORDER BY n.avaliacao_id,n.id) AS notas FROM marks n GROUP BY n.matricula_id
 ), rows AS MATERIALIZED (
  SELECT m.id AS matricula_id,m.nome,m.numero_chamada,m.elegivel_actual,coalesce(n.notas,'[]'::jsonb) AS notas
  FROM roster m LEFT JOIN marks_by_student n ON n.matricula_id=m.id WHERE m.visible
 ), page AS (
  SELECT * FROM rows ORDER BY numero_chamada NULLS LAST,nome,matricula_id LIMIT 50 OFFSET p_offset
 ), evidence AS (
  SELECT md5(jsonb_build_object('request',to_jsonb(r),'offering',offering_id,'period',period_id,'assignment',assignment_valid,'assessments_reconciled',assessments_reconciled,
   'assessments',coalesce((SELECT jsonb_agg(to_jsonb(av) ORDER BY av.id) FROM assessments av),'[]'::jsonb),
   'roster',coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.matricula_id) FROM rows x),'[]'::jsonb))::text) AS revision
 )
 SELECT jsonb_build_object('ok',true,'request_id',r.id,'available',true,'ano',ctx.ano_letivo,'periodo_id',period_id,'turma_disciplina_id',offering_id,
  'can_approve',r.status='PENDENTE' AND r.expira_em>statement_timestamp() AND r.user_id IS DISTINCT FROM auth.uid() AND r.solicitado_por=r.user_id
    AND ctx.ativo AND ctx.arquivado_em IS NULL AND assignment_valid AND assessments_reconciled AND NOT EXISTS(SELECT 1 FROM roster WHERE NOT visible),
  'assessments_reconciled',assessments_reconciled,'scope_complete',NOT EXISTS(SELECT 1 FROM roster WHERE NOT visible),
  'revision',(SELECT revision FROM evidence),
  'assessments',coalesce((SELECT jsonb_agg(to_jsonb(av) ORDER BY av.tipo,av.nome,av.id) FROM assessments av),'[]'::jsonb),
  'total',(SELECT count(*) FROM rows),
  'items',coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.numero_chamada NULLS LAST,p.nome,p.matricula_id) FROM page p),'[]'::jsonb))
 INTO result;
 RETURN result;
END $review$;
REVOKE ALL ON FUNCTION klasse_private.school_reopening_review_v1(uuid,uuid,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_private.school_reopening_review_v1(uuid,uuid,integer) TO authenticated;
CREATE FUNCTION public.school_reopening_review_v1(p_school uuid,p_request uuid,p_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.excecoes_pauta e WHERE e.escola_id=p_school AND e.id=p_request) THEN
  RAISE EXCEPTION 'REOPENING_REVIEW_DENIED' USING ERRCODE='42501'; END IF;
 RETURN klasse_private.school_reopening_review_v1(p_school,p_request,p_offset);
END $$;
REVOKE ALL ON FUNCTION public.school_reopening_review_v1(uuid,uuid,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.school_reopening_review_v1(uuid,uuid,integer) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
