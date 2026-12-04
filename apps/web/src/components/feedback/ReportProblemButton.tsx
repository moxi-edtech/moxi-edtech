"use client";

import SupportThread from "./SupportThread";
import { useEffect, useRef, useState } from "react";
import { MessageSquare, Loader2, Plus, RefreshCw, ArrowLeft, Eye } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { schoolParamFromPath, supportLabels, supportCategories, supportCategoryLabels, supportStatusLabels, reportSchema, type SupportCategory, type ReportContext, type SupportReportSummary } from "@/lib/support/report-contract";

const endpoint = "/api/support/reports";
const action = "inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-border bg-card px-3 py-2 text-sm font-medium text-foreground hover:bg-muted disabled:opacity-50";
const primary = "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-klasse-gold px-4 text-sm font-semibold text-klasse-gold-900 disabled:opacity-50";
const field = "w-full rounded-xl border border-input bg-background p-3 text-sm focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20";
type View = "list" | "new" | "detail";
type Draft = ReportContext & { reportId: string; schoolParam?: string };

export function ReportProblemButton({ context, schoolParam, notifications = false }: { context: ReportContext; schoolParam?: string; notifications?: boolean }) {
  const [unread, setUnread] = useState(0);
  const [opened, setOpened] = useState(false);
  const [scope, setScope] = useState<string>();
  const [view, setView] = useState<View>("list");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [category, setCategory] = useState<SupportCategory>("outro");
  const [subject, setSubject] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  const [notice, setNotice] = useState("");
  const [items, setItems] = useState<SupportReportSummary[]>([]);
  const [selected, setSelected] = useState<SupportReportSummary | null>(null);
  const [page, setPage] = useState(0);
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [listFailed, setListFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const locked = useRef(false);
  const openDraft = (operation: ReportContext, school?: string) => {
    setDraft({ ...operation, reportId: crypto.randomUUID(), schoolParam: school });
    setCategory("outro"); setSubject(""); setNote(""); setFailure(""); setNotice(""); setView("new");
  };
  const open = () => {
    const school = schoolParam ?? schoolParamFromPath(window.location.pathname);
    setScope(school); setItems([]); setSelected(null); setPage(0); setMore(false); setNotice(""); setFailure("");
    setOpened(true);
    if (context.operation === "manual") { setDraft(null); setView("list"); }
    else openDraft(context, school);
  };
  useEffect(() => {
    if (!opened || view !== "list") return;
    const controller = new AbortController();
    const params = new URLSearchParams({ page: String(page) });
    if (scope) params.set("school", scope);
    setLoading(true); setListFailed(false); setItems([]); setMore(false);
    fetch(endpoint + "?" + params, { cache: "no-store", signal: controller.signal })
      .then(async response => {
        const result = await response.json();
        if (!response.ok || result.ok !== true || !Array.isArray(result.items)) throw Error();
        if (!controller.signal.aborted) { setItems(result.items); setMore(result.more === true); }
      }).catch(() => { if (!controller.signal.aborted) setListFailed(true); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [opened, view, page, scope, reload]);
  useEffect(() => {
    if(!notifications || !schoolParam)return;
    const controller=new AbortController();
    const refresh=()=>{if(document.hidden)return;fetch(endpoint+"?"+new URLSearchParams({school:schoolParam,unread:"1"}),{cache:"no-store",signal:controller.signal}).then(r=>r.ok?r.json():null).then(data=>{if(!controller.signal.aborted&&data?.ok)setUnread(data.unread??0);}).catch(()=>{});};
    refresh();const timer=window.setInterval(refresh,60000);
    window.addEventListener("focus",refresh);window.addEventListener("klasse:support-updated",refresh);
    return()=>{controller.abort();window.clearInterval(timer);window.removeEventListener("focus",refresh);window.removeEventListener("klasse:support-updated",refresh);};
  },[notifications,schoolParam]);
  // A mounted entry must never retain another school's draft/history.
  useEffect(() => {
    if (!opened || !schoolParam || schoolParam === scope) return;
    setOpened(false); setDraft(null); setItems([]); setSelected(null);
  }, [opened, schoolParam, scope]);
  const back = () => { if (!locked.current) { setView("list"); setDraft(null); setSelected(null); setFailure(""); } };
  const manual = draft?.operation === "manual";
  const payload = draft ? reportSchema.safeParse({ ...draft, note: note.trim() || undefined, ...(manual ? { category, subject: subject.trim() } : {}) }) : null;
  async function submit() {
    if (!payload?.success || locked.current) return;
    locked.current = true; setBusy(true); setFailure("");
    try {
      const response = await fetch(endpoint, {
        method: "POST", credentials: "same-origin", cache: "no-store",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload.data),
      });
      if (response.status === 429) { setFailure("Já enviou vários pedidos. Tente novamente dentro de alguns minutos."); return; }
      const result = await response.json();
      if (!response.ok || result.ok !== true || result.reportId !== payload.data.reportId) throw Error();
      setNotice("Pedido enviado à equipa KLASSE."); setDraft(null); setPage(0); setView("list"); setReload(v => v + 1);
    } catch { setFailure("Não foi possível enviar. Tente novamente."); }
    finally { locked.current = false; setBusy(false); }
  }
  return <>
    <button type="button" onClick={open} className={action}><MessageSquare size={16} aria-hidden />{context.operation === "manual" ? "Suporte" : "Reportar problema"}{notifications&&unread>0&&<span aria-label={unread+" pedidos com novidades"} className="rounded-full bg-klasse-gold px-2 text-xs text-klasse-gold-900">{unread}</span>}</button>
    <Dialog open={opened} onOpenChange={value => { if (!value && !locked.current) { setOpened(false); setDraft(null); setItems([]); setSelected(null); } }}>
      <DialogContent className="z-[110] max-h-[85dvh] max-w-lg overflow-y-auto rounded-xl bg-card text-foreground" overlayClassName="z-[110]">
        <DialogHeader>
          <DialogTitle className="font-sora text-klasse-green">Suporte KLASSE</DialogTitle>
          <DialogDescription>{view === "list" ? "Meus pedidos" : view === "detail" ? "Detalhes do pedido" : manual ? "Novo pedido" : draft && supportLabels[draft.operation]}</DialogDescription>
        </DialogHeader>
        {view === "list" && <>
          {notice && <p role="status" className="text-sm text-klasse-green">{notice}</p>}
          <div className="flex flex-wrap gap-2"><button type="button" className={primary} onClick={() => openDraft({ operation: "manual" }, scope)}><Plus size={16}/>Novo pedido</button><button type="button" className={action} onClick={() => setReload(v => v + 1)} disabled={loading}><RefreshCw size={16}/>Actualizar</button></div>
          {loading ? <p role="status" className="text-sm">A carregar…</p> : listFailed ? <p role="alert" className="text-sm text-destructive">Não foi possível consultar os pedidos.</p> : !items.length ? <p className="rounded-xl border border-border p-6 text-center text-sm text-muted-foreground">Ainda não tem pedidos.</p> : <div className="divide-y divide-border rounded-xl border border-border">{items.map(item => <button type="button" key={item.id} className="flex w-full items-center gap-2 p-3 text-left hover:bg-muted" onClick={() => { setSelected(item); setView("detail"); }}><div className="min-w-0 flex-1"><p className="break-words text-sm font-medium">{item.subject ?? supportLabels[item.operation]}</p><p className="text-xs text-muted-foreground">{item.operation === "manual" ? "Manual" : "Contextual"} · {new Date(item.created_at).toLocaleString("pt-AO", { timeZone: "Africa/Luanda" })}</p></div><span className="rounded-full bg-muted px-2 py-1 text-xs">{supportStatusLabels[item.status]}</span>{item.school_unread&&<span className="rounded-full bg-klasse-gold/15 px-2 py-1 text-xs font-medium">Novo</span>}<Eye size={16} aria-hidden/></button>)}</div>}
          <div className="flex gap-2"><button type="button" className={action} disabled={page===0||loading} onClick={()=>setPage(p=>p-1)}>Anterior</button><button type="button" className={action} disabled={!more||loading} onClick={()=>setPage(p=>p+1)}>Seguinte</button></div>
        </>}
        {view === "new" && draft && <>
          <button type="button" className={action} disabled={busy} onClick={back}><ArrowLeft size={16}/>Meus pedidos</button>
          {manual ? <>
            <label className="grid gap-1 text-sm font-medium">Categoria<select className={field} value={category} disabled={busy} onChange={e=>setCategory(e.target.value as SupportCategory)}>{supportCategories.map(c=><option key={c} value={c}>{supportCategoryLabels[c]}</option>)}</select></label>
            <label className="grid gap-1 text-sm font-medium">Assunto<input className={field} maxLength={120} value={subject} disabled={busy} onChange={e=>setSubject(e.target.value)} placeholder="Ex.: Aluno duplicado"/></label>
          </> : <div className="rounded-xl border border-border p-3 text-sm"><p className="font-medium">{supportLabels[draft.operation]}</p>{draft.correlationId && <p className="break-all font-mono text-xs text-muted-foreground">Referência: {draft.correlationId}</p>}{draft.status && <p className="text-xs text-muted-foreground">HTTP {draft.status}</p>}</div>}
          <label className="grid gap-1 text-sm font-medium">{manual ? "Descrição" : "Observação (opcional)"}<textarea className={field} rows={4} maxLength={1000} value={note} disabled={busy} onChange={e=>setNote(e.target.value)} placeholder={manual ? "Descreva o problema" : "Acrescente algum detalhe, se necessário"}/></label>
          {failure && <p role="alert" className="text-sm text-destructive">{failure}</p>}
          <button type="button" className={primary} disabled={busy || !payload?.success} onClick={()=>void submit()}>{busy && <Loader2 size={16} className="animate-spin"/>}Enviar pedido</button>
        </>}
        {view === "detail" && selected && <>
          <button type="button" className={action} onClick={back}><ArrowLeft size={16}/>Meus pedidos</button>
          <div className="space-y-3 rounded-xl border border-border p-4 text-sm"><p className="break-words font-semibold">{selected.subject ?? supportLabels[selected.operation]}</p><p>{supportStatusLabels[selected.status]} · {selected.operation === "manual" ? "Manual" : "Contextual"}</p>{selected.category && <p>{supportCategoryLabels[selected.category]}</p>}<p className="break-all font-mono text-xs">Pedido: {selected.id}</p>{selected.note && <p className="whitespace-pre-wrap break-words">{selected.note}</p>}{selected.correlation_id && <p className="break-all font-mono text-xs text-muted-foreground">Referência: {selected.correlation_id}</p>}<p className="text-xs text-muted-foreground">{new Date(selected.created_at).toLocaleString("pt-AO",{timeZone:"Africa/Luanda"})}</p></div>
          <SupportThread key={selected.id} side="school" school={scope} report={selected.id} onTicket={ticket=>setSelected(previous=>previous?{...previous,...ticket}:null)}/>
        </>}
      </DialogContent>
    </Dialog>
  </>;
}
