# Diff proposto — confirmação contextual de oferta

run_id: 759F99EC-B590-4F80-A184-61A4AD22AAE9
P0_CHECKLIST.md: verificado, sem itens FAIL.

A rota existente expõe confirmação autenticada da oferta da própria turma;
autorização de escola, polo, curso, ano, validação e auditoria estão na RPC.

```diff
--- a/apps/web/src/app/api/escolas/[id]/turmas/[turmaId]/curriculo/classe/route.ts
+++ b/apps/web/src/app/api/escolas/[id]/turmas/[turmaId]/curriculo/classe/route.ts
@@
 const syncChoicesSchema = z.object({ action: z.literal("sync_choices") });
+const confirmCustomSchema = z.object({ action: z.literal("confirm_custom_offering"), oferta_id: z.string().uuid() }).strict();
@@
     const body = await req.json().catch(() => null);
+    const confirmCustom = confirmCustomSchema.safeParse(body);
+    if (confirmCustom.success) {
+      const { data, error } = await (c.supabase as any).rpc("confirmar_oferta_personalizada_v1", {
+        p_escola_id: c.escolaId, p_turma_id: c.turmaId, p_oferta_id: confirmCustom.data.oferta_id,
+      });
+      if (error?.code === "23514") return NextResponse.json({ ok: false, error: "Esta disciplina não pode ser confirmada para a turma. Verifique o currículo e as escolhas." }, { status: 409 });
+      if (error) return cohortErrorResponse(error);
+      if (!data?.ok || data.oferta_id !== confirmCustom.data.oferta_id) return NextResponse.json({ ok: false, error: "Não foi possível confirmar a disciplina." }, { status: 503 });
+      return NextResponse.json({ ok: true, oferta_id: data?.oferta_id, reused: Boolean(data?.reused) });
+    }
```
