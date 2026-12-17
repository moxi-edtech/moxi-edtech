-- Narrow the existing individual entry projection. Do not alter writers or privileges.
BEGIN;
SET LOCAL lock_timeout='3s';
DO $preflight$ BEGIN
 IF md5(pg_get_functiondef('klasse_private.pedagogical_grade_entry_read(uuid,text,jsonb)'::regprocedure))
 IS DISTINCT FROM 'e3fea22b5a722ef768afc10a59831034'
 THEN RAISE EXCEPTION 'GRADE_ENTRY_BASELINE_DRIFT'; END IF;
END $preflight$;
CREATE OR REPLACE FUNCTION klasse_private.pedagogical_grade_entry_read(p_school uuid, p_mode text, p_filters jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE v_matricula uuid; v_year uuid; v_turma uuid; v_subject uuid; v_offering uuid; v_term integer; v_offset integer; v_ctx jsonb; v_items jsonb; v_periods jsonb; v_more boolean;
BEGIN
 IF NOT klasse_private.has_academic_capability(p_school,'grades.write') THEN RAISE EXCEPTION 'PEDAGOGICAL_GRADE_WRITE_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF jsonb_typeof(p_filters) IS DISTINCT FROM 'object' OR EXISTS(SELECT 1 FROM jsonb_each(p_filters) f WHERE f.key NOT IN ('year','turma','subject','offering','term','offset','matricula') OR CASE WHEN f.key IN ('term','offset') THEN jsonb_typeof(f.value)<>'number' ELSE jsonb_typeof(f.value)<>'string' END)
 THEN RAISE EXCEPTION 'PEDAGOGICAL_GRADE_FILTER_INVALID' USING ERRCODE='22023'; END IF;
 v_year:=(p_filters->>'year')::uuid;v_turma:=(p_filters->>'turma')::uuid;v_subject:=(p_filters->>'subject')::uuid;v_offering:=(p_filters->>'offering')::uuid;
 v_term:=(p_filters->>'term')::integer;v_offset:=coalesce((p_filters->>'offset')::integer,0);
 v_matricula:=(p_filters->>'matricula')::uuid;
 IF v_matricula IS NOT NULL AND (p_mode IS DISTINCT FROM 'entry_roster' OR v_offset<>0)
 THEN RAISE EXCEPTION 'PEDAGOGICAL_GRADE_FILTER_INVALID' USING ERRCODE='22023'; END IF;
 IF v_offset NOT BETWEEN 0 AND 10000 OR NOT EXISTS(SELECT 1 FROM public.anos_letivos y WHERE y.escola_id=p_school AND y.id=v_year AND y.ativo AND y.arquivado_em IS NULL)
 THEN RAISE EXCEPTION 'PEDAGOGICAL_GRADE_SCOPE' USING ERRCODE='42501'; END IF;
 IF p_mode='entry_classes' THEN
  WITH r AS (SELECT t.id,t.nome,t.turno,row_number() OVER(ORDER BY t.nome,t.id) rn FROM public.turmas t JOIN public.anos_letivos y ON y.id=t.session_id AND y.escola_id=t.escola_id WHERE t.escola_id=p_school AND t.session_id=v_year AND t.ano_letivo_id=y.id AND t.ano_letivo=y.ano AND t.status_validacao='ativo' AND cc_security.allowed_turma(p_school,t.id,t.ano_letivo) ORDER BY t.nome,t.id LIMIT 101 OFFSET v_offset)
  SELECT coalesce(jsonb_agg(to_jsonb(r)-'rn' ORDER BY rn) FILTER(WHERE rn<=v_offset+100),'[]'::jsonb),count(*)>100 INTO v_items,v_more FROM r;
  RETURN jsonb_build_object('items',v_items,'has_more',v_more,'ano_letivo_id',v_year);
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.turmas t JOIN public.anos_letivos y ON y.id=t.session_id AND y.escola_id=t.escola_id WHERE t.escola_id=p_school AND t.id=v_turma AND t.session_id=v_year AND t.ano_letivo_id=y.id AND t.ano_letivo=y.ano AND t.status_validacao='ativo' AND cc_security.allowed_turma(p_school,t.id,t.ano_letivo))
 THEN RAISE EXCEPTION 'PEDAGOGICAL_GRADE_SCOPE' USING ERRCODE='42501'; END IF;
 IF p_mode='entry_subjects' THEN
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',td.id,'disciplina',jsonb_build_object('id',d.id,'nome',d.nome),'meta',jsonb_build_object('periodos_ativos',td.periodos_ativos)) ORDER BY d.nome,td.id),'[]'::jsonb) INTO v_items
  FROM public.turmas t JOIN public.turma_disciplinas td ON td.turma_id=t.id AND td.escola_id=t.escola_id
   JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id AND cm.ativo AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id
   JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id AND cc.ano_letivo_id=v_year AND cc.status='published'
   JOIN public.disciplinas_catalogo d ON d.id=cm.disciplina_id AND d.escola_id=cm.escola_id
  WHERE t.id=v_turma AND t.escola_id=p_school AND t.session_id=v_year;
  IF jsonb_array_length(v_items)>200 OR EXISTS(SELECT 1 FROM jsonb_array_elements(v_items) e GROUP BY e->'disciplina'->>'id' HAVING count(*)>1) THEN RAISE EXCEPTION 'GRADE_DISCIPLINE_AMBIGUOUS' USING ERRCODE='23514'; END IF;
  SELECT jsonb_agg(jsonb_build_object('id',p.id,'numero',p.numero) ORDER BY p.numero) INTO v_periods FROM public.periodos_letivos p WHERE p.escola_id=p_school AND p.ano_letivo_id=v_year AND p.tipo='TRIMESTRE' AND p.offering_id IS NULL;
  IF jsonb_array_length(v_periods) IS DISTINCT FROM 3 THEN RAISE EXCEPTION 'GRADE_PERIOD_UNRESOLVED' USING ERRCODE='23514'; END IF;
  RETURN jsonb_build_object('items',v_items,'periodos',v_periods);
 END IF;
 IF p_mode IS DISTINCT FROM 'entry_roster' THEN RAISE EXCEPTION 'PEDAGOGICAL_GRADE_FILTER_INVALID' USING ERRCODE='22023'; END IF;
 v_ctx:=klasse_private.pedagogical_grade_entry_context(p_school,v_year,v_turma,v_subject,v_offering,v_term,false);
 IF EXISTS(SELECT 1 FROM public.matriculas m WHERE m.escola_id=p_school AND m.turma_id=v_turma AND m.session_id=v_year AND m.ativo GROUP BY m.aluno_id HAVING count(*)>1) THEN RAISE EXCEPTION 'GRADE_ENROLLMENT_AMBIGUOUS' USING ERRCODE='23514'; END IF;
 WITH roster AS (
  SELECT m.id,m.aluno_id,al.nome,m.numero_chamada
  FROM public.matriculas m JOIN public.alunos al ON al.id=m.aluno_id AND al.escola_id=m.escola_id
  WHERE m.escola_id=p_school AND m.turma_id=v_turma AND m.session_id=v_year AND m.ativo IS TRUE AND al.deleted_at IS NULL
    AND (v_matricula IS NULL OR m.id=v_matricula)
    AND cc_security.allowed_aluno(p_school,al.id) AND internal.matricula_curricular_eligible_v1(p_school,m.id,v_offering)
  ORDER BY m.numero_chamada NULLS LAST,m.id LIMIT 51 OFFSET v_offset
 ), projected AS (
  SELECT r.*,row_number() OVER(ORDER BY r.numero_chamada NULLS LAST,r.id) rn,
   marks.versions,coalesce(marks.is_isento,false) is_isento
  FROM roster r CROSS JOIN LATERAL (
   SELECT jsonb_object_agg(c.key,CASE WHEN n.id IS NULL THEN 'null'::jsonb ELSE jsonb_build_object('id',n.id,'updated_at',n.updated_at,'valor',n.valor,'is_isento',n.is_isento) END) versions,
    bool_or(n.is_isento) is_isento
   FROM jsonb_each_text(v_ctx->'codes') c
   LEFT JOIN public.avaliacoes av ON av.escola_id=p_school AND av.turma_disciplina_id=v_offering AND av.ano_letivo=(v_ctx->>'ano')::integer AND av.trimestre=v_term AND av.tipo=c.value
   LEFT JOIN public.notas n ON n.escola_id=p_school AND n.matricula_id=r.id AND n.avaliacao_id=av.id
  ) marks
 )
 SELECT coalesce(jsonb_agg(jsonb_build_object('aluno_id',r.aluno_id,'matricula_id',r.id,'nome',r.nome,'numero_chamada',r.numero_chamada,
 'mac',r.versions->'MAC'->'valor','npp',r.versions->'NPP'->'valor','npt',r.versions->'NPT'->'valor','is_isento',r.is_isento,'versions',r.versions) ORDER BY rn) FILTER(WHERE rn<=50),'[]'::jsonb),count(*)>50 INTO v_items,v_more FROM projected r;
 RETURN jsonb_build_object('items',v_items,'has_more',v_more,'meta',v_ctx-ARRAY['ano','period']);
END $function$;
COMMIT;
