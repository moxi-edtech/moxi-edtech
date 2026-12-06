# Diff proposto — edição durante duplicação

run_id: DE49C1CD-556F-41D1-958E-B872EBFE565A
P0_CHECKLIST.md: verificado, sem itens marcados em FAIL.

Enquanto um pedido de duplicação está em curso, bloquear a edição das linhas
para que os valores mostrados correspondam aos valores enviados.

```diff
--- a/apps/web/src/components/secretaria/TurmasListClient.tsx
+++ b/apps/web/src/components/secretaria/TurmasListClient.tsx
@@
-              <fieldset key={row.origem_id} className="space-y-2 rounded-xl border border-border p-3">
+              <fieldset key={row.origem_id} disabled={duplicateBusy} className="space-y-2 rounded-xl border border-border p-3 disabled:opacity-60">
```
