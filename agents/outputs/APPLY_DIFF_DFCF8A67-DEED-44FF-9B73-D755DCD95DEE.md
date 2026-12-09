# Diff antes de aplicação — identificação de oferta personalizada

run_id: DFCF8A67-DEED-44FF-9B73-D755DCD95DEE
P0_CHECKLIST.md: verificado, sem itens marcados em FAIL.
Aprovação: commit `060eda241`.

```diff
--- /dev/null
+++ b/supabase/migration_candidates/curricular_turma_personalizada_v1.sql
@@
+-- Candidate only. Apply only with the coordinated consumer changes.
+BEGIN;
+ALTER TABLE public.turma_disciplinas
+  ADD COLUMN personalizada_turma boolean NOT NULL DEFAULT false;
+COMMIT;
```
