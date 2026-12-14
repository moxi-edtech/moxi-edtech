# PR 678 · P0_CHECKLIST sem falhas · base 7e75c40c

~~~~diff
--- a/apps/web/src/components/secretaria/DocumentosOficiaisBatchClient.tsx
+++ b/apps/web/src/components/secretaria/DocumentosOficiaisBatchClient.tsx
@@ -757,1 +757,1 @@
-                      {isHistoricalYear ? (
+                      {isHistoricalYear && academicOnly ? <span>Consulta</span> : isHistoricalYear ? (
@@ -778,1 +778,1 @@
-                      <button
+                      {!academicOnly && <button
@@ -784,2 +784,2 @@
-                      </button>
-                      <button
+                      </button>}
+                      {tipo!=="boletim_trimestral" && tipo!=="certificado" && <><button
@@ -798,1 +798,1 @@
-                      </button>
+                      </button></>}
@@ -918,1 +918,1 @@
-              <button
+              {!academicOnly && <button
@@ -928,2 +928,2 @@
-              </button>
-              <button
+              </button>}
+              {tipo!=="boletim_trimestral" && tipo!=="certificado" && <><button
@@ -942,1 +942,1 @@
-              </button>
+              </button></>}
@@ -971,1 +971,1 @@
-                            <button
+                            {!academicOnly && <button
@@ -973,1 +972,0 @@
-                              disabled={academicOnly}
@@ -982,1 +981,1 @@
-                            </button>
+                            </button>}
--- a/apps/web/src/components/academico/AcademicClosingWorkspace.tsx
+++ b/apps/web/src/components/academico/AcademicClosingWorkspace.tsx
@@ -249,0 +250,3 @@
+  const closingLock = useRef(false);
+  const [starting, setStarting] = useState(false);
+  const [reason, setReason] = useState("");
@@ -250,0 +254,3 @@
+    if (closingLock.current || (annualOnly && !reason.trim())) return;
+    closingLock.current = true;
+    setStarting(true);
@@ -264,0 +271,1 @@
+          ...(annualOnly ? { motivo: reason.trim() } : {}),
@@ -270,0 +278,1 @@
+      if (!json.run_id) throw new Error("Não foi possível confirmar o pedido de fecho.");
@@ -275,0 +284,3 @@
+    } finally {
+      closingLock.current = false;
+      setStarting(false);
@@ -498,1 +509,5 @@
-        <div className="mb-6 flex justify-end">
+        <div className="mb-6 flex flex-wrap items-end justify-end gap-3">
+          {annualOnly && <label className="flex min-w-0 flex-1 flex-col gap-2 text-sm">
+            Motivo do fecho anual
+            <input className="min-h-11 rounded-xl border border-border bg-card px-3 focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20" maxLength={500} required value={reason} disabled={starting} onChange={event=>setReason(event.target.value)} />
+          </label>}
@@ -499,0 +515,1 @@
+            disabled={starting || (annualOnly && !reason.trim())}
@@ -504,1 +520,1 @@
-            Iniciar fecho
+            {starting ? "A iniciar…" : annualOnly ? "Iniciar fecho anual" : "Iniciar fecho"}
--- a/apps/web/src/app/api/secretaria/fechamento-academico/route.ts
+++ b/apps/web/src/app/api/secretaria/fechamento-academico/route.ts
@@ -178,0 +179,1 @@
+        if (!payload.data.motivo?.trim()) return NextResponse.json({ok:false,error:"Indique o motivo do fecho anual."},{status:400});
--- a/apps/web/src/components/institutional-access/TransitionReview.tsx
+++ b/apps/web/src/components/institutional-access/TransitionReview.tsx
@@ -33,0 +34,5 @@
+    : area==="pos-virada"
+    ? await db.from("matriculas").select("id,aluno_id,matricula_id:id,turma_id")
+        .eq("escola_id",school).eq("session_id",previous.id).eq("ano_letivo",previous.ano)
+        .eq("ativo",false).eq("status","pendente").not("turma_id","is",null)
+        .order("created_at").order("id").range(start,start+25)
@@ -63,1 +68,3 @@
-    {area==="pos-virada" && <div className="space-y-3">
+    {area==="historicos" && <Link className={actions} href={pedagogicalActiveHref(school,"pos-virada")}>Decisões pendentes</Link>}
+    {area==="pos-virada" && <div className="flex flex-wrap gap-3">
+      <Link className={actions} href={pedagogicalActiveHref(school,"historicos")}>{titles.historicos}</Link>
@@ -65,1 +72,1 @@
-      <h2 className="font-semibold">{titles.historicos}</h2>
+      <h2 className="w-full font-semibold">Matrículas inactivas com decisão pendente</h2>
--- a/docs/qa/pedagogical-parity-completion.md
+++ b/docs/qa/pedagogical-parity-completion.md
@@ -76,1 +76,1 @@
-| M06 | /operacoes/academico/pendencias-pos-virada | Históricos abertos e acesso aos finalistas quando disponíveis. Faltam restantes matrículas sem destino e resolução. |
+| M06 | /operacoes/academico/pendencias-pos-virada | Matrículas inactivas pendentes do ano anterior com turma, históricos abertos e acesso aos finalistas quando disponíveis. Faltam restantes matrículas sem destino e resolução. |
@@ -233,0 +234,2 @@
+
+Em 7e75c40c6, o CI validou os contratos dirigidos e PostgreSQL 17 em ambiente descartável. O incremento seguinte separa a lista de decisões pendentes dos históricos em aberto. A decisão de matrícula não é inferida de dívida ou de ausência de informação. O fecho anual passa a exigir motivo no formulário e no POST pedagógico. Antes de activar D12, reconciliar também a janela anual no escritor SQL e na repetição do pedido. Rascunhos de pautas não se aplicam a declarações nem a certificados.
~~~~
