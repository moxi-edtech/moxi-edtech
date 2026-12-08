# Diff proposto — remapeamento seguro de ofertas

run_id: EB86C1E4-D770-4E0A-BD0E-0E29B2A94F59
P0_CHECKLIST.md: verificado; sem itens marcados em FAIL.

O candidato passa a aceitar uma oferta de versão anterior somente quando existe
uma única linha esperada com a mesma disciplina e os mesmos atributos de matriz,
utilizando o mesmo critério do sincronizador existente. As escolhas divergentes,
ofertas adicionais sem equivalente e ambiguidades continuam bloqueadas.

Complemento antes da aplicação: conferir também a quantidade de ofertas da
origem, para impedir que uma única oferta corresponda a duas matrizes esperadas.

```diff
--- a/supabase/migration_candidates/curricular_cohort_duplication_v1.sql
+++ b/supabase/migration_candidates/curricular_cohort_duplication_v1.sql
@@
   source_actual uuid[];
+  source_count integer;
@@
-    IF cardinality(expected)=0 OR source_actual IS DISTINCT FROM expected THEN
+    SELECT count(*) INTO source_count FROM public.turma_disciplinas td
+      WHERE td.escola_id=p_escola_id AND td.turma_id=source.id;
+    IF cardinality(expected)=0 OR source_count<>cardinality(expected) OR source_actual IS DISTINCT FROM expected THEN
```

```diff
--- a/supabase/migration_candidates/curricular_cohort_duplication_v1.sql
+++ b/supabase/migration_candidates/curricular_cohort_duplication_v1.sql
@@
-    SELECT coalesce(array_agg(td.curso_matriz_id ORDER BY td.curso_matriz_id),'{}'::uuid[]) INTO source_actual
-      FROM public.turma_disciplinas td
+    SELECT coalesce(array_agg(mapped.id ORDER BY mapped.id),'{}'::uuid[]) INTO source_actual
+      FROM public.turma_disciplinas td
+      LEFT JOIN public.curso_matriz oldm ON oldm.id=td.curso_matriz_id AND oldm.escola_id=td.escola_id
+      LEFT JOIN LATERAL (
+        SELECT newm.id FROM public.curso_matriz newm
+        WHERE newm.id=ANY(expected) AND newm.escola_id=td.escola_id
+          AND newm.disciplina_id=oldm.disciplina_id
+          AND (newm.id=oldm.id OR (to_jsonb(oldm)-ARRAY['id','curso_curriculo_id','created_at','ordem'])
+            IS NOT DISTINCT FROM (to_jsonb(newm)-ARRAY['id','curso_curriculo_id','created_at','ordem']))
+      ) mapped ON true
       WHERE td.escola_id=p_escola_id AND td.turma_id=source.id;
@@
-        AND td.curso_matriz_id=ANY(expected) ORDER BY td.id FOR SHARE;
+        ORDER BY td.id FOR SHARE;
@@
-      FROM public.turma_disciplinas a
+      FROM public.turma_disciplinas a
+      JOIN public.curso_matriz oldm ON oldm.id=a.curso_matriz_id AND oldm.escola_id=a.escola_id
+      JOIN public.curso_matriz newm ON newm.escola_id=oldm.escola_id AND newm.disciplina_id=oldm.disciplina_id
+        AND newm.id=ANY(expected)
+        AND (newm.id=oldm.id OR (to_jsonb(oldm)-ARRAY['id','curso_curriculo_id','created_at','ordem'])
+          IS NOT DISTINCT FROM (to_jsonb(newm)-ARRAY['id','curso_curriculo_id','created_at','ordem']))
      WHERE a.escola_id=p_escola_id AND b.escola_id=p_escola_id
        AND a.turma_id=source.id AND b.turma_id=target_id
-       AND a.curso_matriz_id=b.curso_matriz_id AND a.curso_matriz_id=ANY(expected);
+       AND b.curso_matriz_id=newm.id;
@@
-    IF EXISTS(SELECT 1 FROM public.turma_disciplinas a JOIN public.turma_disciplinas b
-      ON b.escola_id=a.escola_id AND b.curso_matriz_id=a.curso_matriz_id AND b.turma_id=target_id
-      WHERE a.escola_id=p_escola_id AND a.turma_id=source.id AND a.curso_matriz_id=ANY(expected)
+    IF EXISTS(SELECT 1 FROM public.turma_disciplinas a
+      JOIN public.curso_matriz oldm ON oldm.id=a.curso_matriz_id AND oldm.escola_id=a.escola_id
+      JOIN public.curso_matriz newm ON newm.escola_id=oldm.escola_id AND newm.disciplina_id=oldm.disciplina_id
+        AND newm.id=ANY(expected)
+        AND (newm.id=oldm.id OR (to_jsonb(oldm)-ARRAY['id','curso_curriculo_id','created_at','ordem'])
+          IS NOT DISTINCT FROM (to_jsonb(newm)-ARRAY['id','curso_curriculo_id','created_at','ordem']))
+      JOIN public.turma_disciplinas b ON b.escola_id=a.escola_id AND b.curso_matriz_id=newm.id AND b.turma_id=target_id
+      WHERE a.escola_id=p_escola_id AND a.turma_id=source.id
```
