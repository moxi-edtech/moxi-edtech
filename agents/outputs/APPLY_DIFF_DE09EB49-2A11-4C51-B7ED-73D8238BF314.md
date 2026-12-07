# Diff proposto — turmas arquivadas na publicação curricular

run_id: DE09EB49-2A11-4C51-B7ED-73D8238BF314
P0_CHECKLIST.md: verificado, sem itens marcados em FAIL.

Alinhar as turmas apresentadas e validadas pela API com o predicado já aplicado
pela sincronização curricular: turmas activas e abertas do ano lectivo.

```diff
--- a/apps/web/src/app/api/escolas/[id]/turmas/[turmaId]/curriculo/classe/route.ts
+++ b/apps/web/src/app/api/escolas/[id]/turmas/[turmaId]/curriculo/classe/route.ts
@@
-    .eq("ano_letivo_id", scope.anoLetivoId).order("nome", { ascending: true });
+    .eq("ano_letivo_id", scope.anoLetivoId).eq("status_validacao", "ativo").eq("status_fecho", "ABERTO")
+    .order("nome", { ascending: true });
```
