# Diff proposto — duplicação de ofertas personalizadas

run_id: 641DF919-B7E0-4A39-9CBB-D42EF90C1791
P0_CHECKLIST.md: verificado, sem itens marcados em FAIL.

As ofertas marcadas são validadas pela função canónica, copiadas sem professor,
notas ou identidades operacionais e verificadas dentro da mesma transacção.

```diff
--- a/supabase/migration_candidates/curricular_cohort_duplication_v1.sql
+++ b/supabase/migration_candidates/curricular_cohort_duplication_v1.sql
@@
   source_count integer;
+  custom_count integer;
+  copied_count integer;
@@
+    PERFORM 1 FROM public.turma_disciplinas td
+      WHERE td.escola_id=p_escola_id AND td.turma_id=source.id ORDER BY td.id FOR SHARE;
+    IF EXISTS(SELECT 1 FROM public.turma_disciplinas td
+      WHERE td.escola_id=p_escola_id AND td.turma_id=source.id AND td.personalizada_turma
+        AND NOT internal.curricular_oferta_personalizada_valida_v1(p_escola_id,source.id,td.id))
+    THEN RAISE EXCEPTION 'Reveja as disciplinas da turma original antes de duplicar.' USING ERRCODE='23514'; END IF;
     expected:=internal.curricular_cohort_matrix_ids_v1(p_escola_id,source.id,NULL);
@@
-      WHERE td.escola_id=p_escola_id AND td.turma_id=source.id;
+      WHERE td.escola_id=p_escola_id AND td.turma_id=source.id AND NOT td.personalizada_turma;
@@
-      WHERE td.escola_id=p_escola_id AND td.turma_id=source.id;
+      WHERE td.escola_id=p_escola_id AND td.turma_id=source.id AND NOT td.personalizada_turma;
@@
-    PERFORM 1 FROM public.turma_disciplinas td
-      WHERE td.escola_id=p_escola_id AND td.turma_id=source.id
-        ORDER BY td.id FOR SHARE;
@@
+    SELECT count(*) INTO custom_count FROM public.turma_disciplinas td
+      WHERE td.escola_id=p_escola_id AND td.turma_id=source.id AND td.personalizada_turma;
+    INSERT INTO public.turma_disciplinas(escola_id,turma_id,curso_matriz_id,professor_id,
+      carga_horaria_semanal,classificacao,periodos_ativos,entra_no_horario,conta_para_media_med,personalizada_turma)
+    SELECT td.escola_id,target_id,td.curso_matriz_id,NULL,td.carga_horaria_semanal,td.classificacao,
+      td.periodos_ativos,td.entra_no_horario,td.conta_para_media_med,true
+      FROM public.turma_disciplinas td
+      WHERE td.escola_id=p_escola_id AND td.turma_id=source.id AND td.personalizada_turma
+        AND internal.curricular_oferta_personalizada_valida_v1(p_escola_id,source.id,td.id);
+    GET DIAGNOSTICS copied_count=ROW_COUNT;
+    IF copied_count<>custom_count OR EXISTS(SELECT 1 FROM public.turma_disciplinas td
+      WHERE td.escola_id=p_escola_id AND td.turma_id=target_id AND td.personalizada_turma
+        AND NOT internal.curricular_oferta_personalizada_valida_v1(p_escola_id,target_id,td.id))
+    THEN RAISE EXCEPTION 'Não foi possível preservar as disciplinas personalizadas.' USING ERRCODE='23514'; END IF;
```
