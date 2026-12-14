# PR 678 · P0_CHECKLIST sem falhas · base c6713255

~~~~diff
--- /dev/null
+++ b/apps/web/src/components/institutional-access/TransitionReview.tsx
@@ -0,0 +1,74 @@
+import "server-only";
+import Link from "next/link";
+import { Eye } from "lucide-react";
+import type { SupabaseClient } from "@supabase/supabase-js";
+import type { Database } from "~types/supabase";
+import { academicAlunoListHref, academicAlunoListState } from "@/lib/aluno/academic-list-navigation";
+import { pedagogicalActiveHref } from "@/lib/institutional-access/director-routes";
+
+type Props = {
+  db: SupabaseClient<Database>;
+  school: string;
+  previous: { id: string; ano: number | null };
+  current: string;
+  area: "historicos" | "finalistas" | "pos-virada";
+  page: unknown;
+  finalists: boolean;
+};
+type RecordRow = { id: string; aluno_id: string; matricula_id: string; turma_id: string; tipo?: string };
+const actions = "inline-flex min-h-11 items-center gap-2 rounded-xl border border-border px-3 text-sm font-semibold text-klasse-green hover:bg-muted";
+const titles = {historicos:"Históricos por fechar",finalistas:"Finalistas a aguardar destino","pos-virada":"Pendências académicas pós-virada"};
+
+export default async function TransitionReview({db,school,previous,current,area,page,finalists}:Props) {
+  const index = typeof page==="string" && /^[1-9][0-9]{0,3}$/.test(page) ? Number(page) : 1;
+  const start=(index-1)*25;
+  const base=pedagogicalActiveHref(school,area);
+  const heading=<h1 className="text-xl font-semibold text-klasse-green">{titles[area]}</h1>;
+  const unavailable=<section className="space-y-3">{heading}<p role="alert">Não foi possível confirmar os registos deste ano lectivo.</p></section>;
+  if (!previous.ano || (area==="finalistas" && !finalists)) return unavailable;
+  const result=area==="finalistas"
+    ? await (db as any).from("vw_pedagogical_finalists_pending_v1")
+        .select("id,aluno_id,matricula_id,turma_id,tipo").eq("escola_id",school)
+        .eq("origem_session_id",previous.id).eq("destino_session_id",current)
+        .order("id").range(start,start+25)
+    : await db.from("historico_anos").select("id,aluno_id,matricula_id,turma_id")
+        .eq("escola_id",school).eq("ano_letivo_id",previous.id).eq("ano_letivo",previous.ano)
+        .eq("snapshot_status","aberto").order("id").range(start,start+25);
+  if (result.error || !Array.isArray(result.data)) return unavailable;
+  const rows:RecordRow[]=result.data.slice(0,25);
+  const year=area==="finalistas"?current:previous.id;
+  const [enrolments,classes]=rows.length ? await Promise.all([
+    db.from("matriculas").select("id,aluno_id,numero_matricula").eq("escola_id",school)
+      .eq("session_id",year).in("id",rows.map(row=>row.matricula_id)),
+    db.from("turmas").select("id,nome").eq("escola_id",school).eq("session_id",previous.id)
+      .eq("ano_letivo_id",previous.id).in("id",[...new Set(rows.map(row=>row.turma_id))]),
+  ]) : [null,null];
+  const records=rows.map(row=>{
+    const enrolment=enrolments?.data?.find(item=>item.id===row.matricula_id && item.aluno_id===row.aluno_id);
+    const group=classes?.data?.find(item=>item.id===row.turma_id);
+    if (!enrolment || !group) return null;
+    const state=academicAlunoListState({ano_letivo_id:year});
+    return <li key={row.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
+      <div><p className="font-semibold">{group.nome}</p>
+        <p className="text-muted-foreground">{enrolment.numero_matricula ? "Matrícula "+enrolment.numero_matricula : "Sem número de matrícula"}
+        {row.tipo==="FIM_PRIMARIO"?" · Fim do primário":row.tipo==="FIM_I_CICLO"?" · Fim do I ciclo":row.tipo==="PRE_ESCOLAR"?" · Pré-escolar":""}</p>
+      </div>
+      <Link className={actions} href={academicAlunoListHref(school,state,row.aluno_id)}><Eye size={16} aria-hidden/>Ver percurso</Link>
+    </li>;
+  });
+  if (enrolments?.error || classes?.error || records.some(item=>!item)) return unavailable;
+  return <section className="space-y-4 text-sm">
+    {heading}
+    <p className="text-muted-foreground">Ano de origem {previous.ano}/{previous.ano+1}</p>
+    {area==="pos-virada" && <div className="space-y-3">
+      {finalists && <Link className={actions} href={pedagogicalActiveHref(school,"finalistas")}>{titles.finalistas}</Link>}
+      <h2 className="font-semibold">{titles.historicos}</h2>
+    </div>}
+    {records.length ? <ul className="divide-y divide-border rounded-xl border border-border bg-card">{records}</ul>
+      : <p role="status">Sem registos nesta página.</p>}
+    <nav aria-label="Paginação" className="flex gap-3">
+      {index>1 && <Link className={actions} href={base+"?page="+(index-1)}>Anterior</Link>}
+      {result.data.length>25 && index<9999 && <Link className={actions} href={base+"?page="+(index+1)}>Seguinte</Link>}
+    </nav>
+  </section>;
+}
--- /dev/null
+++ b/apps/web/src/lib/institutional-access/academic-transition.server.ts
@@ -0,0 +1,19 @@
+import "server-only";
+import type { SupabaseClient } from "@supabase/supabase-js";
+import type { Database } from "~types/supabase";
+import { getLuandaDate, isAcademicYearExpired } from "@/lib/operacoes-academicas/academic-year-rollover-gate";
+
+export async function readTransitionYears(db: SupabaseClient<Database>, school: string, previous: boolean) {
+  const today = getLuandaDate();
+  const current = await db.from("anos_letivos").select("id,ano,data_inicio,data_fim")
+    .eq("escola_id",school).eq("ativo",true).is("arquivado_em",null).limit(2).maybeSingle();
+  const year = current.data;
+  if (current.error || !year?.data_inicio || !year.data_fim || year.data_inicio > today ||
+      year.data_fim < year.data_inicio || typeof year.ano !== "number") return null;
+  const expired = isAcademicYearExpired(year.data_fim,today);
+  const last = previous ? await db.from("anos_letivos").select("id,ano")
+    .eq("escola_id",school).eq("ativo",false).lt("ano",year.ano)
+    .lt("data_fim",today).lte("data_fim",year.data_inicio)
+    .order("ano",{ascending:false}).order("id").limit(1).maybeSingle() : null;
+  return { current: year, expired, previous: last?.error ? null : last?.data ?? null };
+}
--- a/apps/web/src/lib/institutional-access/director-routes.ts
+++ b/apps/web/src/lib/institutional-access/director-routes.ts
@@ -12,1 +12,1 @@
-export type DirectorArea = "preparar-turmas" | "visao-academica" | "ocupacao" | "dashboard" | "notas" | "provas" | "docencia" | "turmas" | "classes" | "oferta" | "professores" | "horarios" | "curriculo" | "reaberturas" | "alunos" | "calendario" | "planos" | "frequencia" | "fechos" | "fechos-cockpit" | "fechos-sanidade" | "relatorios" | "documentos" | "avaliacao" | "calendario-avaliacoes" | "configuracao-calendario" | "arquivo";
+export type DirectorArea = "historicos" | "finalistas" | "pos-virada" | "virada" | "declaracoes" | "exportacoes" | "preparar-turmas" | "visao-academica" | "ocupacao" | "dashboard" | "notas" | "provas" | "docencia" | "turmas" | "classes" | "oferta" | "professores" | "horarios" | "curriculo" | "reaberturas" | "alunos" | "calendario" | "planos" | "frequencia" | "fechos" | "fechos-cockpit" | "fechos-sanidade" | "relatorios" | "documentos" | "avaliacao" | "calendario-avaliacoes" | "configuracao-calendario" | "arquivo";
@@ -13,0 +14,6 @@
+  ["/operacoes/academico/reconciliacao-historica", "historicos"],
+  ["/operacoes/academico/reclassificacao-finalistas", "finalistas"],
+  ["/operacoes/academico/pendencias-pos-virada", "pos-virada"],
+  ["/admin/operacoes-academicas/wizard", "virada"],
+  ["/operacoes/documentos", "declaracoes"],
+  ["/operacoes/exportacoes", "exportacoes"],
@@ -46,0 +53,6 @@
+  "historicos": ["students.read","grades.read","classes.read"],
+  "finalistas": ["students.read","grades.read","classes.read"],
+  "pos-virada": ["students.read","grades.read","classes.read"],
+  "virada": ["academic.close","grades.read","attendance.read"],
+  "declaracoes": ["documents.academic.read"],
+  "exportacoes": ["documents.academic.read"],
@@ -114,1 +126,1 @@
-    if (!href.startsWith(prefix + "/")) return null;
+    if (!href.startsWith(prefix + "/") && href !== "/escola/[escolaId]/admin/operacoes-academicas/wizard") return null;
@@ -115,0 +128,1 @@
+    if (area && ["historicos","finalistas","pos-virada","virada","declaracoes","exportacoes"].includes(area) && !availableAreas.has(area)) return null;
@@ -125,1 +138,1 @@
-      return href ? [{ href, label: child.label }] : [];
+      return href ? [{ href, label: child.href === prefix+"/documentos" ? "Declarações com notas" : child.href.endsWith("/wizard") ? "Fecho anual" : child.label }] : [];
@@ -145,0 +159,6 @@
+    case "historicos": return base+"/operacoes/academico/reconciliacao-historica";
+    case "finalistas": return base+"/operacoes/academico/reclassificacao-finalistas";
+    case "pos-virada": return base+"/operacoes/academico/pendencias-pos-virada";
+    case "virada": return base+"/admin/operacoes-academicas/wizard";
+    case "declaracoes": return base+"/operacoes/documentos";
+    case "exportacoes": return base+"/operacoes/exportacoes";
--- a/apps/web/src/app/escola/[id]/direccao/page.tsx
+++ b/apps/web/src/app/escola/[id]/direccao/page.tsx
@@ -0,0 +1,2 @@
+import { readTransitionYears } from "@/lib/institutional-access/academic-transition.server";
+import TransitionReview from "@/components/institutional-access/TransitionReview";
@@ -76,1 +78,19 @@
-  const academicSearch=exactPedagogical&&authority.capabilities.includes("students.read")&&(await readPedagogicalBackendContract(db,escolaId,authority.userId).catch(()=>null))?.students===true;
+  const contract=exactPedagogical && (authority.capabilities.includes("students.read") || authority.capabilities.includes("documents.academic.read"))
+    ? await readPedagogicalBackendContract(db,escolaId,authority.userId).catch(()=>null) : null;
+  const academicSearch=exactPedagogical&&authority.capabilities.includes("students.read")&&contract?.students===true;
+  const reviewAllowed=academicSearch&&canAccessDirectorArea(authority,"historicos");
+  const annualAllowed=canAccessDirectorArea(authority,"virada");
+  const years=reviewAllowed||annualAllowed ? await readTransitionYears(db,escolaId,reviewAllowed) : null;
+  if(annualAllowed && years?.expired)availableAreas.add("virada");
+  if(contract?.privacy && contract.documentJobsYear && canAccessDirectorArea(authority,"documentos")){
+    availableAreas.add("declaracoes");
+    availableAreas.add("exportacoes");
+  }
+  if(reviewAllowed && years?.previous){
+    availableAreas.add("historicos");
+    availableAreas.add("pos-virada");
+    if(process.env.KLASSE_PEDAGOGICAL_FINALISTS_READ_ENABLED==="true")availableAreas.add("finalistas");
+  }
+  const reviewArea=query.area==="historicos"||query.area==="finalistas"||query.area==="pos-virada"?query.area:null;
+  if((reviewArea || query.area==="virada" || query.area==="declaracoes" || query.area==="exportacoes") &&
+     !availableAreas.has(query.area as DirectorArea))notFound();
@@ -207,1 +227,4 @@
-        {query.area==="arquivo"?<AcademicArchiveHub key={authority.userId+":"+escolaId} schoolId={escolaId} academicOnly/>:query.area==="configuracao-calendario"?<CalendarSettingsPage key={authority.userId+":"+escolaId} params={Promise.resolve({id:escolaId})} academicOnly/>:query.area==="preparar-turmas"?<NextYearClassPlan key={escolaId} escolaParam={escolaId}/>:query.area==="visao-academica"?<OperacoesAcademicasPage params={Promise.resolve({id:escolaId})} searchParams={Promise.resolve({periodo:query.periodo,tipo:query.tipo,status:typeof query.status==="string"?query.status:undefined})}/>:query.area==="ocupacao"?<OccupancyPage/>
+        {reviewArea && years?.previous ? <TransitionReview db={db} school={escolaId} previous={years.previous} current={years.current.id} area={reviewArea} page={query.page} finalists={availableAreas.has("finalistas")}/>
+        :query.area==="virada"?<AcademicClosingWorkspace key={escolaId+":annual"} schoolId={escolaId} embedded academicOnly annualOnly/>
+        :query.area==="declaracoes"||query.area==="exportacoes"?<DocumentosOficiaisBatchClient key={escolaId+":"+query.area} schoolId={escolaId} embedded academicOnly declarationsOnly={query.area==="declaracoes"} downloadsOnly={query.area==="exportacoes"} canIssue={query.area==="declaracoes"&&authority.capabilities.includes("documents.academic.issue")}/>
+        :query.area==="arquivo"?<AcademicArchiveHub key={authority.userId+":"+escolaId} schoolId={escolaId} academicOnly/>:query.area==="configuracao-calendario"?<CalendarSettingsPage key={authority.userId+":"+escolaId} params={Promise.resolve({id:escolaId})} academicOnly/>:query.area==="preparar-turmas"?<NextYearClassPlan key={escolaId} escolaParam={escolaId}/>:query.area==="visao-academica"?<OperacoesAcademicasPage params={Promise.resolve({id:escolaId})} searchParams={Promise.resolve({periodo:query.periodo,tipo:query.tipo,status:typeof query.status==="string"?query.status:undefined})}/>:query.area==="ocupacao"?<OccupancyPage/>
--- a/apps/web/src/components/academico/AcademicClosingWorkspace.tsx
+++ b/apps/web/src/components/academico/AcademicClosingWorkspace.tsx
@@ -70,1 +70,1 @@
-export default function AcademicClosingWorkspace(props:{schoolId?:string;embedded?:boolean;academicOnly?:boolean}={}) {
+export default function AcademicClosingWorkspace(props:{schoolId?:string;embedded?:boolean;academicOnly?:boolean;annualOnly?:boolean}={}) {
@@ -83,1 +83,1 @@
-function FechamentoAcademicoContent({schoolId,embedded=false,academicOnly=false}:{schoolId?:string;embedded?:boolean;academicOnly?:boolean}) {
+function FechamentoAcademicoContent({schoolId,embedded=false,academicOnly=false,annualOnly=false}:{schoolId?:string;embedded?:boolean;academicOnly?:boolean;annualOnly?:boolean}) {
@@ -86,1 +86,1 @@
-  const [acao, setAcao] = useState<"fechar_trimestre" | "fechar_ano">("fechar_trimestre");
+  const [acao, setAcao] = useState<"fechar_trimestre" | "fechar_ano">(annualOnly ? "fechar_ano" : "fechar_trimestre");
@@ -121,1 +121,1 @@
-    if (acaoParam === "fechar_trimestre" || acaoParam === "fechar_ano") {
+    if (!academicOnly && (acaoParam === "fechar_trimestre" || acaoParam === "fechar_ano")) {
@@ -124,3 +124,3 @@
-    if (anoParam && !anoLetivoId) setAnoLetivoId(anoParam);
-    if (periodoParam && !periodoLetivoId) setPeriodoLetivoId(periodoParam);
-    if (turmasParam && !turmaIds) setTurmaIds(turmasParam);
+    if (!annualOnly && anoParam && !anoLetivoId) setAnoLetivoId(anoParam);
+    if (!annualOnly && periodoParam && !periodoLetivoId) setPeriodoLetivoId(periodoParam);
+    if (!annualOnly && turmasParam && !turmaIds) setTurmaIds(turmasParam);
@@ -128,2 +128,2 @@
-  }, [searchParams, anoLetivoId, periodoLetivoId, turmaIds, prefillDone]);
-
+  }, [annualOnly, academicOnly, searchParams, anoLetivoId, periodoLetivoId, turmaIds, prefillDone]);
+
@@ -172,1 +172,1 @@
-        if (atual?.id && !periodoLetivoId) {
+        if (acao === "fechar_trimestre" && atual?.id && !periodoLetivoId) {
@@ -175,3 +175,1 @@
-        if (atual?.id && acao !== "fechar_trimestre") {
-          setAcao("fechar_trimestre");
-        }
+
@@ -225,1 +223,1 @@
-      if (periodoLetivoId) params.set("periodo_letivo_id", periodoLetivoId);
+      if (acao === "fechar_trimestre" && periodoLetivoId) params.set("periodo_letivo_id", periodoLetivoId);
@@ -264,1 +262,1 @@
-          periodo_letivo_id: periodoLetivoId || undefined,
+          periodo_letivo_id: acao === "fechar_trimestre" ? periodoLetivoId || undefined : undefined,
@@ -410,3 +408,3 @@
-          <select className="rounded border p-2" value={acao} onChange={(e) => setAcao(e.target.value as any)}>
-            <option value="fechar_trimestre">Fechar trimestre</option>
-            <option value="fechar_ano">Fechar ano</option>
+          <select className="rounded border p-2" disabled={academicOnly} value={acao} onChange={(e) => setAcao(e.target.value as any)}>
+            {!annualOnly && <option value="fechar_trimestre">Fechar trimestre</option>}
+            {(!academicOnly || annualOnly) && <option value="fechar_ano">Fechar ano</option>}
@@ -445,1 +443,1 @@
-          <input
+          {!academicOnly && <input
@@ -450,1 +448,1 @@
-          />
+          />}
--- a/apps/web/src/app/api/secretaria/fechamento-academico/route.ts
+++ b/apps/web/src/app/api/secretaria/fechamento-academico/route.ts
@@ -0,0 +1,1 @@
+import { readTransitionYears } from "@/lib/institutional-access/academic-transition.server";
@@ -176,0 +178,6 @@
+      if (payload.data.acao === "fechar_ano") {
+        const years = await readTransitionYears(supabase, escolaId, false);
+        if (!years?.expired || years.current.id !== payload.data.ano_letivo_id || payload.data.periodo_letivo_id) {
+          return NextResponse.json({ok:false,error:"O fecho anual exige o ano activo terminado e sem trimestre seleccionado."},{status:409});
+        }
+      }
--- a/apps/web/src/components/secretaria/DocumentosOficiaisBatchClient.tsx
+++ b/apps/web/src/components/secretaria/DocumentosOficiaisBatchClient.tsx
@@ -87,1 +87,1 @@
-export default function DocumentosOficiaisBatchClient({schoolId,academicOnly=false,canIssue=true,embedded=false}:{schoolId?:string;academicOnly?:boolean;canIssue?:boolean;embedded?:boolean}={}) {
+export default function DocumentosOficiaisBatchClient({schoolId,academicOnly=false,canIssue=true,embedded=false,downloadsOnly=false,declarationsOnly=false}:{downloadsOnly?:boolean;declarationsOnly?:boolean;schoolId?:string;academicOnly?:boolean;canIssue?:boolean;embedded?:boolean}={}) {
@@ -108,1 +108,2 @@
-  const [tipo, setTipo] = useState<"trimestral" | "anual" | "boletim_trimestral" | "certificado">("trimestral");
+  const [tipo, setTipo] = useState<"trimestral" | "anual" | "boletim_trimestral" | "certificado">(declarationsOnly ? "boletim_trimestral" : "trimestral");
+  const needsPeriod = tipo === "trimestral" || tipo === "boletim_trimestral";
@@ -177,1 +178,1 @@
-    if (!escolaId) return;
+    if (!escolaId || downloadsOnly) return;
@@ -214,2 +215,2 @@
-  }, [escolaId, requestedAcademicYearId]);
-
+  }, [escolaId, requestedAcademicYearId, downloadsOnly]);
+
@@ -267,1 +268,1 @@
-        setJobs((json.items || []).filter((job:JobItem)=>!academicOnly || ["trimestral","anual","boletim_trimestral","certificado"].includes(job.tipo)));
+        setJobs((json.items || []).filter((job:JobItem)=>declarationsOnly ? job.tipo==="boletim_trimestral" : !academicOnly || ["trimestral","anual","boletim_trimestral","certificado"].includes(job.tipo)));
@@ -271,0 +273,1 @@
+      setJobs([]);
@@ -274,2 +276,2 @@
-  }, [escolaId,academicOnly]);
-
+  }, [escolaId,academicOnly,declarationsOnly]);
+
@@ -277,2 +279,4 @@
-    loadTurmas();
-    loadPeriodos();
+    if (!downloadsOnly) {
+      loadTurmas();
+      loadPeriodos();
+    }
@@ -280,2 +284,2 @@
-  }, [loadTurmas, loadPeriodos, loadJobs]);
-
+  }, [downloadsOnly, loadTurmas, loadPeriodos, loadJobs]);
+
@@ -381,1 +385,1 @@
-    if (tipo === "trimestral" && !periodoId) {
+    if (needsPeriod && !periodos.some(periodo => periodo.id === periodoId)) {
@@ -397,1 +401,1 @@
-          periodo_letivo_id: tipo === "trimestral" ? periodoId : null,
+          periodo_letivo_id: needsPeriod ? periodoId : undefined,
@@ -531,0 +536,2 @@
+      {downloadsOnly ? <><h1 className="text-2xl font-bold text-klasse-green">Exportações académicas</h1>
+        {jobsError && <p role="alert">{jobsError}</p>}</> : <>
@@ -560,0 +567,1 @@
+            disabled={declarationsOnly}
@@ -659,1 +666,1 @@
-          disabled={tipo !== "trimestral"}
+          disabled={!needsPeriod}
@@ -679,1 +686,1 @@
-          {isHistoricalYear ? "Selecionar turmas para certificados" : "Selecionar turmas prontas"}
+          {isHistoricalYear ? declarationsOnly ? "Turmas do ano seleccionado" : "Selecionar turmas para certificados" : "Selecionar turmas prontas"}
@@ -806,0 +814,1 @@
+      </>}
@@ -808,2 +816,2 @@
-        <h2 className="text-sm font-bold text-foreground mb-3">{labels.history}</h2>
-        {isHistoricalYear && <p className="mb-3 text-xs text-muted-foreground">Lotes recentes da escola, não filtrados pelo ano letivo selecionado. Para a lista histórica de uma turma, use a ação própria acima.</p>}
+        <h2 className="text-sm font-bold text-foreground mb-3">{downloadsOnly ? "Lotes recentes" : labels.history}</h2>
+        {!downloadsOnly && isHistoricalYear && <p className="mb-3 text-xs text-muted-foreground">Lotes recentes da escola, não filtrados pelo ano letivo selecionado. Para a lista histórica de uma turma, use a ação própria acima.</p>}
@@ -812,1 +820,1 @@
-            <div key={job.id} className="flex items-center justify-between rounded-xl border border-border px-4 py-3 text-xs">
+            <div key={job.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border px-4 py-3 text-xs">
@@ -815,1 +823,1 @@
-                  {job.tipo === "trimestral" ? "Trimestral" : "Anual"} • {new Date(job.created_at).toLocaleString("pt-PT")}
+                  {job.tipo === "boletim_trimestral" ? "Declaração com notas" : job.tipo === "certificado" ? "Certificado" : job.tipo === "trimestral" ? "Trimestral" : "Anual"} • {new Date(job.created_at).toLocaleString("pt-PT")}
--- a/apps/web/src/app/api/secretaria/documentos-oficiais/lote/route.ts
+++ b/apps/web/src/app/api/secretaria/documentos-oficiais/lote/route.ts
@@ -195,1 +195,1 @@
-    if (parsed.data.tipo === "trimestral" && !parsed.data.periodo_letivo_id) {
+    if ((parsed.data.tipo === "trimestral" || (operation.pedagogical && parsed.data.tipo === "boletim_trimestral")) && !parsed.data.periodo_letivo_id) {
--- a/apps/web/tests/unit/pedagogical-canonical-backend.spec.cjs
+++ b/apps/web/tests/unit/pedagogical-canonical-backend.spec.cjs
@@ -256,0 +257,14 @@
+  const transitions=[["historicos","/operacoes/academico/reconciliacao-historica",["students.read","grades.read","classes.read"]],["finalistas","/operacoes/academico/reclassificacao-finalistas",["students.read","grades.read","classes.read"]],["pos-virada","/operacoes/academico/pendencias-pos-virada",["students.read","grades.read","classes.read"]],["virada","/admin/operacoes-academicas/wizard",["academic.close","grades.read","attendance.read"]],["declaracoes","/operacoes/documentos",["documents.academic.read"]],["exportacoes","/operacoes/exportacoes",["documents.academic.read"]]];
+  for (const [area,path,required] of transitions) {
+    const competent={...a,capabilities:[...new Set([...a.capabilities,...required])]};
+    const available=new Set([area]);
+    const visible=(who,areas)=>routes.pedagogicalNavigation(who,school,actor,true,areas)
+      .flatMap(group=>group.children??[]).some(child=>child.href==='/escola/'+school+path);
+    assert.equal(routes.directorRouteAlias(path,'diretor_pedagogico'),area);
+    assert.equal(routes.directorRouteAlias(path+'/extra','diretor_pedagogico'),null);
+    assert.equal(routes.directorRouteAlias(path,'diretor'),null);
+    assert.equal(routes.pedagogicalActiveHref(school,area),'/escola/'+school+path);
+    assert.equal(visible(competent,new Set()),false,area);
+    assert.equal(visible(competent,available),true,area);
+    for(const cap of required)assert.equal(visible({...competent,capabilities:competent.capabilities.filter(c=>c!==cap)},available),false,cap);
+  }
--- a/docs/qa/pedagogical-parity-completion.md
+++ b/docs/qa/pedagogical-parity-completion.md
@@ -74,5 +74,5 @@
-| M04 | /operacoes/academico/reconciliacao-historica | Sem alias DP; distinguir consulta, correcção autorizada e decisão excepcional. Preservar snapshots, resultados oficiais e auditoria. |
-| M05 | /operacoes/academico/reclassificacao-finalistas | Sem alias; critérios MED, comparação antes/depois, guard anual e autorizações. Não recalcular nem sobrepor resultados encerrados sem operação formal. |
-| M06 | /operacoes/academico/pendencias-pos-virada | Sem alias; expor pendências académicas reais quando ano anterior aplicável; resolver através de escritor existente, sem carregar pendências financeiras. |
-| M07 | /admin/operacoes-academicas/wizard | Virada do ano sem alias; mostrar apenas quando elegível, simular/pré-validar e executar cadeia académica autorizada. Etapas administrativas/financeiras ou decisão final reservada, se exigida pelo domínio, separadas e identificadas. |
-| M08 | /operacoes/documentos | Emissão de declarações sem alias DP; separar declarações estritamente académicas de financeiras/contratuais; condições, numeração, PDF e auditoria existentes. Não contornar bloqueio de propinas aplicável nem liberar dados de cobrança. |
+| M04 | /operacoes/academico/reconciliacao-historica | Consulta paginada de históricos abertos do ano anterior com acesso ao dossier. Correcção e ratificação pendentes. |
+| M05 | /operacoes/academico/reclassificacao-finalistas | Consulta de destinos pendentes condicionada à aprovação da vista e à activação da leitura. Decisão e arquivo pendentes. |
+| M06 | /operacoes/academico/pendencias-pos-virada | Históricos abertos e acesso aos finalistas quando disponíveis. Faltam restantes matrículas sem destino e resolução. |
+| M07 | /admin/operacoes-academicas/wizard | Fecho anual académico no editor partilhado apenas depois do fim do ano activo em Luanda. Sem abertura administrativa do ano seguinte. |
+| M08 | /operacoes/documentos | Declarações com notas em lote pelo leitor e emissor de documentos oficiais. Declarações individuais e de frequência pendentes. |
@@ -155,3 +155,3 @@
-| `/operacoes/academico/pendencias-pos-virada` | Misto | M06 |
-| `/operacoes/academico/reconciliacao-historica` | Académico | M04 |
-| `/operacoes/academico/reclassificacao-finalistas` | Académico | M05 |
+| `/operacoes/academico/pendencias-pos-virada` | Misto | pos-virada · parcial |
+| `/operacoes/academico/reconciliacao-historica` | Académico | historicos · parcial |
+| `/operacoes/academico/reclassificacao-finalistas` | Académico | finalistas · parcial |
@@ -163,1 +163,1 @@
-| `/operacoes/documentos` | Misto | M08 |
+| `/operacoes/documentos` | Misto | declaracoes · parcial |
@@ -190,1 +190,1 @@
-| `/operacoes/exportacoes` | Misto | M11 · sem projecção isolada |
+| `/operacoes/exportacoes` | Misto | exportacoes · parcial |
@@ -203,2 +203,2 @@
-| `/admin/operacoes-academicas/wizard` | Misto | M07 · fim do ano |
-
+| `/admin/operacoes-academicas/wizard` | Misto | virada · parcial |
+
@@ -225,0 +226,8 @@
+
+## 8. Transição académica e documentos · base c6713255
+
+A projecção de navegação e a página validam cada área separadamente. A autoridade deriva da sessão. A revisão exige privacidade e consulta de alunos atestadas, classes, notas e ano anterior concluído. O fecho anual valida também o ano no POST. A preparação administrativa, pagamentos e reclassificação definitiva continuam nos fluxos originais.
+
+M11 cobre apenas os lotes académicos recentes disponíveis ao utilizador, com descarga autenticada e sem reprocessamento ou cancelamento nesta vista. Não habilita exportação geral de alunos, importações ou comunicações. M08 usa boletim_trimestral com período explícito. A disponibilidade dos leitores, emissor, fila anual e Storage requer confirmação alojada. M05 mantém KLASSE_PEDAGOGICAL_FINALISTS_READ_ENABLED desligado até aprovação, instalação e validação da vista.
+
+Validar com DG, DP e actor sem vínculo, incluindo tentativa noutra escola e polo, data limite em Luanda, ano futuro, dois anos activos, acesso por URL, trimestre de outro ano e revogação. Meta p95 das listas inferior a 300 ms. Sem instalação ou replay por esta alteração.
--- a/agents/outputs/PENDING_APPROVAL.md
+++ b/agents/outputs/PENDING_APPROVAL.md
@@ -3566,0 +3567,71 @@
+
+
+# Aprovação necessária — Agent 3
+run_id: 9fd6d41b-8c53-438d-b0be-7f37c4d0296d
+timestamp: 2026-12-14T01:55:43.833Z
+
+## Acção proposta
+M05 · Proposta para homologação isolada. Criar uma vista de leitura dos finalistas pendentes com proprietário sem login e sem bypass de RLS. Validar ownership, privilégios efectivos, isolamento dos dois polos, revogação, matrícula e plano de execução antes da activação. Não autoriza resolver, arquivar, matricular ou publicar em produção.
+
+## Diff
+```diff
+--- /dev/null
++++ b/supabase/ops/candidates/pedagogical_finalists_pending.sql
+@@ -0,0 +1,47 @@
++BEGIN;
++SET LOCAL lock_timeout='3s';
++CREATE ROLE klasse_finalists_reader NOLOGIN NOINHERIT NOBYPASSRLS;
++GRANT USAGE ON SCHEMA public TO klasse_finalists_reader;
++GRANT SELECT (id,escola_id,ano,ativo,data_inicio,data_fim,arquivado_em)
++ ON public.anos_letivos TO klasse_finalists_reader;
++GRANT SELECT (id,escola_id,matricula_id,aluno_id,origem_turma_id,destino_turma_id,
++ origem_session_id,destino_session_id,tipo,status)
++ ON public.matricula_reclassificacoes TO klasse_finalists_reader;
++CREATE POLICY finalist_year_scope_v1 ON public.anos_letivos
++ FOR SELECT TO klasse_finalists_reader
++ USING (escola_id=public.current_tenant_escola_id() AND public.klasse_auth_session_live());
++CREATE POLICY finalist_pending_scope_v1 ON public.matricula_reclassificacoes
++ FOR SELECT TO klasse_finalists_reader USING (
++   escola_id=public.current_tenant_escola_id() AND public.klasse_auth_session_live()
++   AND status='aguardando_destino'
++   AND cc_security.allowed_aluno(escola_id,aluno_id)
++   AND public.klasse_institutional_membership_authority(escola_id) @>
++     jsonb_build_object('membership_role','diretor_pedagogico','school_id',escola_id,
++       'user_id',auth.uid(),'capabilities',jsonb_build_array('students.read','classes.read','grades.read'))
++   AND public.klasse_pedagogical_backend_contract_v1(escola_id) @>
++     jsonb_build_object('version',1,'school_id',escola_id,'actor_id',auth.uid(),
++       'worker',false,'privacy',true,'students',true)
++ );
++CREATE VIEW public.vw_pedagogical_finalists_pending_v1 WITH (security_barrier=true) AS
++ SELECT r.id,r.escola_id,r.matricula_id,r.aluno_id,r.origem_turma_id AS turma_id,
++        r.origem_session_id,r.destino_session_id,r.tipo
++ FROM public.matricula_reclassificacoes r
++ JOIN public.anos_letivos y ON y.escola_id=r.escola_id AND y.id=r.destino_session_id
++ JOIN public.anos_letivos p ON p.escola_id=y.escola_id AND p.id=r.origem_session_id
++ WHERE y.ativo AND y.arquivado_em IS NULL AND y.data_inicio <= (now() AT TIME ZONE 'Africa/Luanda')::date
++   AND NOT EXISTS (SELECT FROM public.anos_letivos a WHERE a.escola_id=y.escola_id
++     AND a.ativo AND a.arquivado_em IS NULL AND a.id<>y.id)
++   AND p.id=(SELECT a.id FROM public.anos_letivos a WHERE a.escola_id=y.escola_id
++     AND NOT a.ativo AND a.ano<y.ano AND a.data_fim<=y.data_inicio
++     AND a.data_fim<(now() AT TIME ZONE 'Africa/Luanda')::date
++     ORDER BY a.ano DESC,a.id LIMIT 1)
++   AND r.origem_turma_id IS NOT NULL AND r.destino_turma_id IS NOT NULL
++   AND cc_security.allowed_turma(r.escola_id,r.origem_turma_id,p.ano)
++   AND cc_security.allowed_turma(r.escola_id,r.destino_turma_id,y.ano);
++REVOKE ALL ON public.vw_pedagogical_finalists_pending_v1 FROM PUBLIC,anon,authenticated,service_role;
++GRANT SELECT ON public.vw_pedagogical_finalists_pending_v1 TO authenticated;
++GRANT CREATE ON SCHEMA public TO klasse_finalists_reader;
++ALTER VIEW public.vw_pedagogical_finalists_pending_v1 OWNER TO klasse_finalists_reader;
++REVOKE CREATE ON SCHEMA public FROM klasse_finalists_reader;
++NOTIFY pgrst,'reload schema';
++COMMIT;
+```
+
+## Risco
+Uma política inadequada pode expor vínculos de matrícula de outra escola ou polo. Verificar as políticas existentes, o papel proprietário sem membros operacionais e os privilégios de execução das funções. Não activar se a sessão sem vínculo obtiver linhas ou se a sessão autorizada receber uma lista vazia indevida.
+
+## Como aprovar
+Commit com mensagem `APPROVE: 9fd6d41b-8c53-438d-b0be-7f37c4d0296d`
+
+## Como rejeitar
+Commit com mensagem `REJECT: 9fd6d41b-8c53-438d-b0be-7f37c4d0296d [motivo]`
~~~~
