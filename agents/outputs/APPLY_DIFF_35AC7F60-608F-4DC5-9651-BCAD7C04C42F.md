# Diff proposto — evitar disciplina duplicada na turma

run_id: 35AC7F60-608F-4DC5-9651-BCAD7C04C42F
P0_CHECKLIST.md: verificado, sem itens FAIL.

O validador não aceita uma personalização se a turma já possui outra oferta
para a mesma disciplina; evita cópias ambíguas e dupla avaliação.

```diff
--- a/supabase/migration_candidates/curricular_turma_personalizada_v1.sql
+++ b/supabase/migration_candidates/curricular_turma_personalizada_v1.sql
@@
      AND (cc.classe_id IS NULL OR cc.classe_id=t.classe_id) AND cc.status='archived'
+     AND NOT EXISTS (
+       SELECT 1 FROM public.turma_disciplinas other
+       JOIN public.curso_matriz otherm ON otherm.id=other.curso_matriz_id AND otherm.escola_id=other.escola_id
+       WHERE other.escola_id=td.escola_id AND other.turma_id=td.turma_id
+         AND other.id<>td.id AND otherm.disciplina_id=cm.disciplina_id
+     )
      AND NOT EXISTS (
```
