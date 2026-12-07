# Diff proposto — alternativa rejeitada marcada como personalizada

run_id: 17FA535A-EC79-46CD-9CB6-CECD68AC2744
P0_CHECKLIST.md: verificado, sem itens marcados em FAIL.

O fixture deve verificar que uma marca de personalização não autoriza copiar
a alternativa curricular que a turma não escolheu.

```diff
--- a/supabase/ops/tests/curricular_cohort_template_integration_v1.sql
+++ b/supabase/ops/tests/curricular_cohort_template_integration_v1.sql
@@
-    INSERT INTO public.turma_disciplinas(escola_id,turma_id,curso_matriz_id)
-      SELECT aid(1),a,id FROM public.curso_matriz
+    INSERT INTO public.turma_disciplinas(escola_id,turma_id,curso_matriz_id,personalizada_turma)
+      SELECT aid(1),a,id,true FROM public.curso_matriz
```
