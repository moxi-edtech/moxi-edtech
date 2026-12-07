# Diff proposto — avaliações de ofertas personalizadas

run_id: 270EAB3A-12D1-4E66-B775-E5A7E79D19BE
P0_CHECKLIST.md: verificado, sem itens marcados em FAIL.

Base: raa_offering_model_inheritance_v1, verificada contra a função em homologação; preserva filtro do snapshot/modelo e acrescenta a validação canónica em duas leituras.

```diff
--- /dev/null
+++ b/supabase/migration_candidates/curricular_turma_personalizada_avaliacoes_v1.sql
@@
+-- Candidate only; depends on curricular_turma_personalizada_v1 and the assessment model contract.
+BEGIN;
+CREATE OR REPLACE FUNCTION public.curriculo_create_avaliacoes_for_turmas(p_escola_id uuid, p_curso_id uuid, p_ano_letivo_id uuid, p_classe_id uuid DEFAULT NULL::uuid)
+ RETURNS integer
+ LANGUAGE plpgsql
+ SET search_path TO 'pg_catalog', 'public', 'extensions'
+AS $function$
+DECLARE v_school uuid:=public.current_tenant_escola_id(); v_rows integer;
+BEGIN
+  IF v_school IS NULL OR p_escola_id IS DISTINCT FROM v_school OR NOT coalesce(
+    public.user_has_role_in_school(v_school,ARRAY['admin_escola','admin','admin_financeiro','admin_secretaria','diretor','super_admin','global_admin']),false)
+  THEN RAISE EXCEPTION 'ACADEMIC_CONTEXT_FORBIDDEN' USING ERRCODE='42501'; END IF;
+  IF NOT EXISTS(SELECT 1 FROM public.anos_letivos y WHERE y.id=p_ano_letivo_id AND y.escola_id=v_school)
+  THEN RAISE EXCEPTION 'ASSESSMENT_ACADEMIC_CONTEXT_INVALID' USING ERRCODE='23514'; END IF;
+  IF EXISTS(
+    SELECT 1 FROM public.turma_disciplinas td
+    JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id
+    JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id AND cm.ativo
+    JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id AND (cc.status='published' OR internal.curricular_oferta_personalizada_valida_v1(t.escola_id,t.id,td.id))
+      AND cc.ano_letivo_id=p_ano_letivo_id
+    WHERE t.escola_id=v_school AND t.curso_id=p_curso_id AND t.ano_letivo_id=p_ano_letivo_id
+      AND (p_classe_id IS NULL OR t.classe_id=p_classe_id)
+    GROUP BY td.turma_id,cm.disciplina_id HAVING count(*)>1
+  ) THEN RAISE EXCEPTION 'ASSESSMENT_OFFERING_AMBIGUOUS' USING ERRCODE='23514'; END IF;
+  WITH base AS (
+    SELECT td.id AS turma_disciplina_id,y.ano,unnest(coalesce(td.periodos_ativos,ARRAY[1,2,3])) AS trimestre
+    FROM public.turma_disciplinas td
+    JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id AND t.session_id=t.ano_letivo_id
+    JOIN public.anos_letivos y ON y.id=t.ano_letivo_id AND y.escola_id=t.escola_id AND y.ano=t.ano_letivo
+    JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
+      AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id AND cm.ativo
+    JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=td.escola_id AND cc.curso_id=t.curso_id
+      AND (cc.classe_id IS NULL OR cc.classe_id=t.classe_id) AND cc.ano_letivo_id=y.id AND (cc.status='published' OR internal.curricular_oferta_personalizada_valida_v1(t.escola_id,t.id,td.id))
+    WHERE td.escola_id=v_school AND t.curso_id=p_curso_id AND y.id=p_ano_letivo_id
+      AND (p_classe_id IS NULL OR t.classe_id=p_classe_id)
+      AND CASE WHEN td.avaliacao_modelo_snapshot IS NOT NULL THEN td.avaliacao_modelo_snapshot->>'tipo'='trimestral'
+        ELSE internal.raa_offering_assessment_type_v1(v_school,cm.id)='trimestral' END
+  ), periodos AS (
+    SELECT id,numero FROM public.periodos_letivos WHERE escola_id=v_school AND ano_letivo_id=p_ano_letivo_id AND tipo='TRIMESTRE'
+  ), tipos AS (SELECT unnest(ARRAY['MAC','NPP','NPT']) tipo)
+  INSERT INTO public.avaliacoes(escola_id,turma_disciplina_id,periodo_letivo_id,ano_letivo,trimestre,nome,tipo,peso,nota_max)
+  SELECT v_school,base.turma_disciplina_id,p.id,base.ano,base.trimestre,k.tipo,k.tipo,1,20
+  FROM base JOIN periodos p ON p.numero=base.trimestre CROSS JOIN tipos k
+  ON CONFLICT(escola_id,turma_disciplina_id,ano_letivo,trimestre,tipo) DO NOTHING;
+  GET DIAGNOSTICS v_rows=ROW_COUNT;
+  RETURN v_rows;
+END $function$
+;
+COMMIT;
```

