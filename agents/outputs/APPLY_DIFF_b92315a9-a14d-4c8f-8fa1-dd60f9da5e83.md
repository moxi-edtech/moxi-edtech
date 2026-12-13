# Proposta não aplicada

```diff
diff --git a/supabase/ops/candidates/pedagogical_scoped_grade_reader.sql b/supabase/ops/candidates/pedagogical_scoped_grade_reader.sql
new file mode 100644
--- /dev/null
+++ b/supabase/ops/candidates/pedagogical_scoped_grade_reader.sql
@@ -0,0 +1,128 @@
+-- Proposal: narrow replacement for direct joins used by shared grade screens.
+-- Existing role grants and canonical grade writers remain unchanged.
+BEGIN;
+SET LOCAL lock_timeout='5s';
+SET LOCAL statement_timeout='30s';
+DO $preflight$
+BEGIN
+ IF to_regprocedure('klasse_private.institutional_membership_authority(uuid)') IS NULL
+ OR to_regprocedure('cc_security.allowed_turma(uuid,uuid,integer)') IS NULL
+ OR to_regprocedure('cc_security.allowed_aluno(uuid,uuid)') IS NULL
+ OR to_regprocedure('public.klasse_pedagogical_grade_read_v1(uuid,text,jsonb)') IS NOT NULL
+ THEN RAISE EXCEPTION 'PEDAGOGICAL_GRADE_READER_BASELINE_CHANGED'; END IF;
+END $preflight$;
+
+CREATE FUNCTION public.klasse_pedagogical_grade_read_v1(p_school uuid,p_mode text,p_filters jsonb)
+RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $reader$
+DECLARE
+ a jsonb; v_turma uuid; v_subject uuid; v_assessment uuid; v_term integer;
+ v_offset integer; v_limit integer; v_q text; v_order text; v_dir text;
+ v_items jsonb; v_more boolean; v_year uuid; v_ano integer; v_active boolean;
+ v_result jsonb;
+BEGIN
+ IF p_school IS NULL OR auth.uid() IS NULL OR p_school IS DISTINCT FROM public.current_tenant_escola_id() THEN
+   RAISE EXCEPTION 'PEDAGOGICAL_GRADE_READ_FORBIDDEN' USING ERRCODE='42501'; END IF;
+ a:=klasse_private.institutional_membership_authority(p_school);
+ IF a->>'user_id' IS DISTINCT FROM auth.uid()::text OR a->>'school_id' IS DISTINCT FROM p_school::text
+ OR a->>'membership_role' IS DISTINCT FROM 'diretor_pedagogico'
+ OR NOT coalesce(a->'capabilities' ? 'grades.read',false) THEN
+   RAISE EXCEPTION 'PEDAGOGICAL_GRADE_READ_FORBIDDEN' USING ERRCODE='42501'; END IF;
+ IF p_mode IS NULL OR p_mode NOT IN ('overview','activity','progress')
+ OR jsonb_typeof(p_filters) IS DISTINCT FROM 'object'
+ OR EXISTS(SELECT 1 FROM jsonb_each(p_filters) f
+   WHERE f.key NOT IN ('turma','subject','assessment','term','offset','limit','q','order','dir')
+   OR CASE WHEN f.key IN ('term','offset','limit') THEN jsonb_typeof(f.value)<>'number'
+       ELSE jsonb_typeof(f.value)<>'string' END)
+ THEN RAISE EXCEPTION 'PEDAGOGICAL_GRADE_FILTER_INVALID' USING ERRCODE='22023'; END IF;
+ v_turma:=(p_filters->>'turma')::uuid; v_subject:=(p_filters->>'subject')::uuid;
+ v_assessment:=(p_filters->>'assessment')::uuid; v_term:=(p_filters->>'term')::integer;
+ v_offset:=coalesce((p_filters->>'offset')::integer,0);v_limit:=coalesce((p_filters->>'limit')::integer,50);
+ v_q:=coalesce(p_filters->>'q','');v_order:=coalesce(p_filters->>'order','recentes');v_dir:=coalesce(p_filters->>'dir','desc');
+ IF v_offset NOT BETWEEN 0 AND 10000000 OR v_limit NOT BETWEEN 1 AND 100
+ OR v_term IS NOT NULL AND v_term NOT BETWEEN 1 AND 3 OR length(v_q)>100
+ OR v_order NOT IN ('recentes','nota') OR v_dir NOT IN ('asc','desc')
+ OR (p_mode IN ('activity','progress') AND (v_turma IS NULL OR v_subject IS NOT NULL OR v_q<>'' OR v_order<>'recentes' OR v_dir<>'desc'))
+ OR (p_mode='progress' AND (v_assessment IS NULL OR v_offset<>0))
+ THEN RAISE EXCEPTION 'PEDAGOGICAL_GRADE_FILTER_INVALID' USING ERRCODE='22023'; END IF;
+ IF v_turma IS NOT NULL THEN
+   SELECT y.id,y.ano,y.ativo INTO v_year,v_ano,v_active
+   FROM public.turmas t JOIN public.anos_letivos y ON y.id=t.session_id AND y.escola_id=t.escola_id
+   WHERE t.id=v_turma AND t.escola_id=p_school AND t.ano_letivo_id=y.id AND t.ano_letivo=y.ano
+   AND cc_security.allowed_turma(p_school,t.id,y.ano);
+   IF NOT FOUND THEN RAISE EXCEPTION 'PEDAGOGICAL_GRADE_SCOPE' USING ERRCODE='42501'; END IF;
+ END IF;
+ IF v_assessment IS NOT NULL AND (v_turma IS NULL OR NOT EXISTS(
+   SELECT 1 FROM public.avaliacoes av JOIN public.turma_disciplinas td ON td.id=av.turma_disciplina_id AND td.escola_id=av.escola_id
+   JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
+   WHERE av.id=v_assessment AND av.escola_id=p_school AND td.turma_id=v_turma AND av.ano_letivo=v_ano
+   AND (v_subject IS NULL OR cm.disciplina_id=v_subject) AND (v_term IS NULL OR av.trimestre=v_term)))
+ THEN RAISE EXCEPTION 'PEDAGOGICAL_GRADE_SCOPE' USING ERRCODE='42501'; END IF;
+ -- Progress and selected activity use the same roster semantics as the
+ -- existing screens, including zero, exemption and historical statuses.
+ IF p_mode='progress' OR (p_mode='activity' AND v_assessment IS NOT NULL) THEN
+   IF p_mode='progress' THEN
+     SELECT jsonb_build_object('recorded',count(*) FILTER(WHERE n.valor IS NOT NULL AND NOT coalesce(n.is_isento,false)),
+       'exempt',count(*) FILTER(WHERE n.is_isento IS TRUE),
+       'pending',count(*) FILTER(WHERE n.id IS NULL))
+     INTO v_result
+     FROM public.matriculas m JOIN public.alunos al ON al.id=m.aluno_id AND al.escola_id=m.escola_id
+     LEFT JOIN public.notas n ON n.matricula_id=m.id AND n.escola_id=m.escola_id AND n.avaliacao_id=v_assessment
+     WHERE m.escola_id=p_school AND m.turma_id=v_turma AND m.session_id=v_year AND m.ano_letivo=v_ano
+       AND al.deleted_at IS NULL AND cc_security.allowed_aluno(p_school,al.id)
+       AND CASE WHEN v_active THEN m.ativo IS TRUE ELSE m.status IN ('ativo','ativa','active','concluido','reprovado','encerrada','transferido') END;
+     RETURN v_result;
+   END IF;
+   WITH page_rows AS (
+     SELECT m.id AS key,m.id AS matricula_id,al.nome AS aluno,v_assessment AS avaliacao_id,n.valor,n.is_isento,m.numero_chamada
+     FROM public.matriculas m JOIN public.alunos al ON al.id=m.aluno_id AND al.escola_id=m.escola_id
+     LEFT JOIN public.notas n ON n.matricula_id=m.id AND n.escola_id=m.escola_id AND n.avaliacao_id=v_assessment
+     WHERE m.escola_id=p_school AND m.turma_id=v_turma AND m.session_id=v_year AND m.ano_letivo=v_ano
+       AND al.deleted_at IS NULL AND cc_security.allowed_aluno(p_school,al.id)
+       AND m.status IN ('ativo','ativa','active','concluido','reprovado','encerrada','transferido')
+     ORDER BY m.numero_chamada ASC NULLS LAST,m.id LIMIT v_limit+1 OFFSET v_offset
+   ), numbered AS (SELECT *,row_number() OVER(ORDER BY numero_chamada ASC NULLS LAST,key) rn FROM page_rows)
+   SELECT coalesce(jsonb_agg(to_jsonb(r)-ARRAY['rn','numero_chamada'] ORDER BY rn) FILTER(WHERE rn<=v_limit),'[]'::jsonb),count(*)>v_limit
+   INTO v_items,v_more FROM numbered r;
+ ELSE
+   -- General grade list and older activities. Every join matches the same
+   -- tenant, class and year; no mixed-school identifiers or stale scope.
+   WITH rows AS (
+     SELECT n.id AS key,n.matricula_id,n.avaliacao_id,n.valor,n.is_isento,n.created_at,al.nome AS aluno,
+       t.id AS turma_id,t.nome AS turma_nome,t.turno,
+       av.nome AS avaliacao_nome,av.tipo AS avaliacao_tipo,av.nota_max,av.trimestre,
+       dc.nome AS disciplina
+     FROM public.notas n JOIN public.matriculas m ON m.id=n.matricula_id AND m.escola_id=n.escola_id
+     JOIN public.alunos al ON al.id=m.aluno_id AND al.escola_id=m.escola_id
+     JOIN public.turmas t ON t.id=m.turma_id AND t.escola_id=m.escola_id
+     JOIN public.anos_letivos y ON y.id=m.session_id AND y.escola_id=m.escola_id
+     JOIN public.avaliacoes av ON av.id=n.avaliacao_id AND av.escola_id=n.escola_id
+     JOIN public.turma_disciplinas td ON td.id=av.turma_disciplina_id AND td.escola_id=av.escola_id AND td.turma_id=t.id
+     JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
+     LEFT JOIN public.disciplinas_catalogo dc ON dc.id=cm.disciplina_id AND dc.escola_id=cm.escola_id
+     WHERE n.escola_id=p_school AND al.deleted_at IS NULL AND av.ano_letivo=y.ano AND m.ano_letivo=y.ano
+       AND t.ano_letivo=y.ano AND t.session_id=y.id AND t.ano_letivo_id=y.id
+       AND (v_turma IS NULL OR t.id=v_turma) AND (v_assessment IS NULL OR av.id=v_assessment)
+       AND (v_subject IS NULL OR cm.disciplina_id=v_subject) AND (v_term IS NULL OR av.trimestre=v_term)
+       AND (v_q='' OR strpos(lower(al.nome),lower(v_q))>0)
+       AND cc_security.allowed_turma(p_school,t.id,y.ano) AND cc_security.allowed_aluno(p_school,al.id)
+   ), page_rows AS (
+     SELECT * FROM rows ORDER BY
+       CASE WHEN v_order='nota' AND v_dir='asc' THEN valor END ASC NULLS LAST,
+       CASE WHEN v_order='nota' AND v_dir='desc' THEN valor END DESC NULLS LAST,
+       CASE WHEN v_order='recentes' THEN created_at END DESC NULLS LAST,key
+     LIMIT v_limit+1 OFFSET v_offset
+   ), numbered AS (
+     SELECT *,row_number() OVER(ORDER BY
+       CASE WHEN v_order='nota' AND v_dir='asc' THEN valor END ASC NULLS LAST,
+       CASE WHEN v_order='nota' AND v_dir='desc' THEN valor END DESC NULLS LAST,
+       CASE WHEN v_order='recentes' THEN created_at END DESC NULLS LAST,key) rn FROM page_rows
+   )
+   SELECT coalesce(jsonb_agg(to_jsonb(r)-ARRAY['rn','created_at'] ORDER BY rn) FILTER(WHERE rn<=v_limit),'[]'::jsonb),count(*)>v_limit
+   INTO v_items,v_more FROM numbered r;
+ END IF;
+ RETURN jsonb_build_object('items',v_items,'hasMore',v_more);
+END $reader$;
+REVOKE ALL ON FUNCTION public.klasse_pedagogical_grade_read_v1(uuid,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
+GRANT EXECUTE ON FUNCTION public.klasse_pedagogical_grade_read_v1(uuid,text,jsonb) TO authenticated;
+NOTIFY pgrst,'reload schema';
+COMMIT;
```

# Approval — PR #662

run_id: b92315a9-a14d-4c8f-8fa1-dd60f9da5e83
SHA256: 13d8a55af1d44b5be567d30eb160c65013c08b4832c74be71241073870370e9a
Scope: explicit user approval for homologation only; no activation or production.

```diff
diff --git a/supabase/ops/candidates/pedagogical_scoped_grade_reader.sql b/supabase/ops/candidates/pedagogical_scoped_grade_reader.sql
new file mode 100644
--- /dev/null
+++ b/supabase/ops/candidates/pedagogical_scoped_grade_reader.sql
@@ -0,0 +1,128 @@
+-- Proposal: narrow replacement for direct joins used by shared grade screens.
+-- Existing role grants and canonical grade writers remain unchanged.
+BEGIN;
+SET LOCAL lock_timeout='5s';
+SET LOCAL statement_timeout='30s';
+DO $preflight$
+BEGIN
+ IF to_regprocedure('klasse_private.institutional_membership_authority(uuid)') IS NULL
+ OR to_regprocedure('cc_security.allowed_turma(uuid,uuid,integer)') IS NULL
+ OR to_regprocedure('cc_security.allowed_aluno(uuid,uuid)') IS NULL
+ OR to_regprocedure('public.klasse_pedagogical_grade_read_v1(uuid,text,jsonb)') IS NOT NULL
+ THEN RAISE EXCEPTION 'PEDAGOGICAL_GRADE_READER_BASELINE_CHANGED'; END IF;
+END $preflight$;
+
+CREATE FUNCTION public.klasse_pedagogical_grade_read_v1(p_school uuid,p_mode text,p_filters jsonb)
+RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $reader$
+DECLARE
+ a jsonb; v_turma uuid; v_subject uuid; v_assessment uuid; v_term integer;
+ v_offset integer; v_limit integer; v_q text; v_order text; v_dir text;
+ v_items jsonb; v_more boolean; v_year uuid; v_ano integer; v_active boolean;
+ v_result jsonb;
+BEGIN
+ IF p_school IS NULL OR auth.uid() IS NULL OR p_school IS DISTINCT FROM public.current_tenant_escola_id() THEN
+   RAISE EXCEPTION 'PEDAGOGICAL_GRADE_READ_FORBIDDEN' USING ERRCODE='42501'; END IF;
+ a:=klasse_private.institutional_membership_authority(p_school);
+ IF a->>'user_id' IS DISTINCT FROM auth.uid()::text OR a->>'school_id' IS DISTINCT FROM p_school::text
+ OR a->>'membership_role' IS DISTINCT FROM 'diretor_pedagogico'
+ OR NOT coalesce(a->'capabilities' ? 'grades.read',false) THEN
+   RAISE EXCEPTION 'PEDAGOGICAL_GRADE_READ_FORBIDDEN' USING ERRCODE='42501'; END IF;
+ IF p_mode IS NULL OR p_mode NOT IN ('overview','activity','progress')
+ OR jsonb_typeof(p_filters) IS DISTINCT FROM 'object'
+ OR EXISTS(SELECT 1 FROM jsonb_each(p_filters) f
+   WHERE f.key NOT IN ('turma','subject','assessment','term','offset','limit','q','order','dir')
+   OR CASE WHEN f.key IN ('term','offset','limit') THEN jsonb_typeof(f.value)<>'number'
+       ELSE jsonb_typeof(f.value)<>'string' END)
+ THEN RAISE EXCEPTION 'PEDAGOGICAL_GRADE_FILTER_INVALID' USING ERRCODE='22023'; END IF;
+ v_turma:=(p_filters->>'turma')::uuid; v_subject:=(p_filters->>'subject')::uuid;
+ v_assessment:=(p_filters->>'assessment')::uuid; v_term:=(p_filters->>'term')::integer;
+ v_offset:=coalesce((p_filters->>'offset')::integer,0);v_limit:=coalesce((p_filters->>'limit')::integer,50);
+ v_q:=coalesce(p_filters->>'q','');v_order:=coalesce(p_filters->>'order','recentes');v_dir:=coalesce(p_filters->>'dir','desc');
+ IF v_offset NOT BETWEEN 0 AND 10000000 OR v_limit NOT BETWEEN 1 AND 100
+ OR v_term IS NOT NULL AND v_term NOT BETWEEN 1 AND 3 OR length(v_q)>100
+ OR v_order NOT IN ('recentes','nota') OR v_dir NOT IN ('asc','desc')
+ OR (p_mode IN ('activity','progress') AND (v_turma IS NULL OR v_subject IS NOT NULL OR v_q<>'' OR v_order<>'recentes' OR v_dir<>'desc'))
+ OR (p_mode='progress' AND (v_assessment IS NULL OR v_offset<>0))
+ THEN RAISE EXCEPTION 'PEDAGOGICAL_GRADE_FILTER_INVALID' USING ERRCODE='22023'; END IF;
+ IF v_turma IS NOT NULL THEN
+   SELECT y.id,y.ano,y.ativo INTO v_year,v_ano,v_active
+   FROM public.turmas t JOIN public.anos_letivos y ON y.id=t.session_id AND y.escola_id=t.escola_id
+   WHERE t.id=v_turma AND t.escola_id=p_school AND t.ano_letivo_id=y.id AND t.ano_letivo=y.ano
+   AND cc_security.allowed_turma(p_school,t.id,y.ano);
+   IF NOT FOUND THEN RAISE EXCEPTION 'PEDAGOGICAL_GRADE_SCOPE' USING ERRCODE='42501'; END IF;
+ END IF;
+ IF v_assessment IS NOT NULL AND (v_turma IS NULL OR NOT EXISTS(
+   SELECT 1 FROM public.avaliacoes av JOIN public.turma_disciplinas td ON td.id=av.turma_disciplina_id AND td.escola_id=av.escola_id
+   JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
+   WHERE av.id=v_assessment AND av.escola_id=p_school AND td.turma_id=v_turma AND av.ano_letivo=v_ano
+   AND (v_subject IS NULL OR cm.disciplina_id=v_subject) AND (v_term IS NULL OR av.trimestre=v_term)))
+ THEN RAISE EXCEPTION 'PEDAGOGICAL_GRADE_SCOPE' USING ERRCODE='42501'; END IF;
+ -- Progress and selected activity use the same roster semantics as the
+ -- existing screens, including zero, exemption and historical statuses.
+ IF p_mode='progress' OR (p_mode='activity' AND v_assessment IS NOT NULL) THEN
+   IF p_mode='progress' THEN
+     SELECT jsonb_build_object('recorded',count(*) FILTER(WHERE n.valor IS NOT NULL AND NOT coalesce(n.is_isento,false)),
+       'exempt',count(*) FILTER(WHERE n.is_isento IS TRUE),
+       'pending',count(*) FILTER(WHERE n.id IS NULL))
+     INTO v_result
+     FROM public.matriculas m JOIN public.alunos al ON al.id=m.aluno_id AND al.escola_id=m.escola_id
+     LEFT JOIN public.notas n ON n.matricula_id=m.id AND n.escola_id=m.escola_id AND n.avaliacao_id=v_assessment
+     WHERE m.escola_id=p_school AND m.turma_id=v_turma AND m.session_id=v_year AND m.ano_letivo=v_ano
+       AND al.deleted_at IS NULL AND cc_security.allowed_aluno(p_school,al.id)
+       AND CASE WHEN v_active THEN m.ativo IS TRUE ELSE m.status IN ('ativo','ativa','active','concluido','reprovado','encerrada','transferido') END;
+     RETURN v_result;
+   END IF;
+   WITH page_rows AS (
+     SELECT m.id AS key,m.id AS matricula_id,al.nome AS aluno,v_assessment AS avaliacao_id,n.valor,n.is_isento,m.numero_chamada
+     FROM public.matriculas m JOIN public.alunos al ON al.id=m.aluno_id AND al.escola_id=m.escola_id
+     LEFT JOIN public.notas n ON n.matricula_id=m.id AND n.escola_id=m.escola_id AND n.avaliacao_id=v_assessment
+     WHERE m.escola_id=p_school AND m.turma_id=v_turma AND m.session_id=v_year AND m.ano_letivo=v_ano
+       AND al.deleted_at IS NULL AND cc_security.allowed_aluno(p_school,al.id)
+       AND m.status IN ('ativo','ativa','active','concluido','reprovado','encerrada','transferido')
+     ORDER BY m.numero_chamada ASC NULLS LAST,m.id LIMIT v_limit+1 OFFSET v_offset
+   ), numbered AS (SELECT *,row_number() OVER(ORDER BY numero_chamada ASC NULLS LAST,key) rn FROM page_rows)
+   SELECT coalesce(jsonb_agg(to_jsonb(r)-ARRAY['rn','numero_chamada'] ORDER BY rn) FILTER(WHERE rn<=v_limit),'[]'::jsonb),count(*)>v_limit
+   INTO v_items,v_more FROM numbered r;
+ ELSE
+   -- General grade list and older activities. Every join matches the same
+   -- tenant, class and year; no mixed-school identifiers or stale scope.
+   WITH rows AS (
+     SELECT n.id AS key,n.matricula_id,n.avaliacao_id,n.valor,n.is_isento,n.created_at,al.nome AS aluno,
+       t.id AS turma_id,t.nome AS turma_nome,t.turno,
+       av.nome AS avaliacao_nome,av.tipo AS avaliacao_tipo,av.nota_max,av.trimestre,
+       dc.nome AS disciplina
+     FROM public.notas n JOIN public.matriculas m ON m.id=n.matricula_id AND m.escola_id=n.escola_id
+     JOIN public.alunos al ON al.id=m.aluno_id AND al.escola_id=m.escola_id
+     JOIN public.turmas t ON t.id=m.turma_id AND t.escola_id=m.escola_id
+     JOIN public.anos_letivos y ON y.id=m.session_id AND y.escola_id=m.escola_id
+     JOIN public.avaliacoes av ON av.id=n.avaliacao_id AND av.escola_id=n.escola_id
+     JOIN public.turma_disciplinas td ON td.id=av.turma_disciplina_id AND td.escola_id=av.escola_id AND td.turma_id=t.id
+     JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
+     LEFT JOIN public.disciplinas_catalogo dc ON dc.id=cm.disciplina_id AND dc.escola_id=cm.escola_id
+     WHERE n.escola_id=p_school AND al.deleted_at IS NULL AND av.ano_letivo=y.ano AND m.ano_letivo=y.ano
+       AND t.ano_letivo=y.ano AND t.session_id=y.id AND t.ano_letivo_id=y.id
+       AND (v_turma IS NULL OR t.id=v_turma) AND (v_assessment IS NULL OR av.id=v_assessment)
+       AND (v_subject IS NULL OR cm.disciplina_id=v_subject) AND (v_term IS NULL OR av.trimestre=v_term)
+       AND (v_q='' OR strpos(lower(al.nome),lower(v_q))>0)
+       AND cc_security.allowed_turma(p_school,t.id,y.ano) AND cc_security.allowed_aluno(p_school,al.id)
+   ), page_rows AS (
+     SELECT * FROM rows ORDER BY
+       CASE WHEN v_order='nota' AND v_dir='asc' THEN valor END ASC NULLS LAST,
+       CASE WHEN v_order='nota' AND v_dir='desc' THEN valor END DESC NULLS LAST,
+       CASE WHEN v_order='recentes' THEN created_at END DESC NULLS LAST,key
+     LIMIT v_limit+1 OFFSET v_offset
+   ), numbered AS (
+     SELECT *,row_number() OVER(ORDER BY
+       CASE WHEN v_order='nota' AND v_dir='asc' THEN valor END ASC NULLS LAST,
+       CASE WHEN v_order='nota' AND v_dir='desc' THEN valor END DESC NULLS LAST,
+       CASE WHEN v_order='recentes' THEN created_at END DESC NULLS LAST,key) rn FROM page_rows
+   )
+   SELECT coalesce(jsonb_agg(to_jsonb(r)-ARRAY['rn','created_at'] ORDER BY rn) FILTER(WHERE rn<=v_limit),'[]'::jsonb),count(*)>v_limit
+   INTO v_items,v_more FROM numbered r;
+ END IF;
+ RETURN jsonb_build_object('items',v_items,'hasMore',v_more);
+END $reader$;
+REVOKE ALL ON FUNCTION public.klasse_pedagogical_grade_read_v1(uuid,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
+GRANT EXECUTE ON FUNCTION public.klasse_pedagogical_grade_read_v1(uuid,text,jsonb) TO authenticated;
+NOTIFY pgrst,'reload schema';
+COMMIT;
```
