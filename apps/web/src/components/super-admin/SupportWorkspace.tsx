"use client";
import SupportThread from "@/components/feedback/SupportThread";
import { useEffect, useState } from "react";
import { RefreshCw, MessageSquare, Eye } from "lucide-react";
import { ModalShell } from "@/components/ui/ModalShell";
import { supportLabels, supportCategoryLabels, type SupportCategory, type SupportOperation } from "@/lib/support/report-contract";
type Status = "new" | "in_progress" | "resolved";
type Item = { id: string; escola_id: string; reporter_id: string; school_name: string; operation: SupportOperation; subject: string | null; category: SupportCategory | null; correlation_id: string | null; http_status: number | null; note: string | null; created_at: string; status: Status; revision: number; operator_unread: boolean; incident: { http_status: number; duration_ms: number; created_at: string } | null };
const labels: Record<Status,string> = { new: "Novo", in_progress: "Em resolução", resolved: "Resolvido" };
const endpoint = "/api/super-admin/support/reports";
export default function SupportWorkspace() {
  const [items,setItems] = useState<Item[]>([]);
  const [filter,setFilter] = useState<Status | "all">("all");
  const [page,setPage] = useState(0);
  const [more,setMore] = useState(false);
  const [reload,setReload] = useState(0);
  const [loading,setLoading] = useState(true);
  const [error,setError] = useState(false);
  const [selected,setSelected] = useState<Item | null>(null);
  const [busy,setBusy] = useState(false);
  const [actionError,setActionError] = useState(false);
  useEffect(() => {
    const controller = new AbortController(); setLoading(true); setError(false); setItems([]);
    fetch(endpoint+"?"+new URLSearchParams({status:filter,page:String(page)}),{cache:"no-store",signal:controller.signal})
      .then(async r => { const data=await r.json(); if (!r.ok || !data.ok) throw Error(); if (!controller.signal.aborted) {setItems(data.items);setMore(data.more);} })
      .catch(()=>{if(!controller.signal.aborted)setError(true);}).finally(()=>{if(!controller.signal.aborted)setLoading(false);});
    return ()=>controller.abort();
  },[filter,page,reload]);
  async function change(status: Status) {
    if(!selected || busy) return;
    setBusy(true);setActionError(false);
    try {
      const r=await fetch(endpoint,{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({id:selected.id,school:selected.escola_id,reporter:selected.reporter_id,revision:selected.revision,status})});
      if(!r.ok) throw Error();
      setSelected(null);setReload(v=>v+1);
    } catch {setActionError(true);} finally {setBusy(false);}
  }
  return <section className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3"><div><h1 className="font-sora text-xl font-semibold text-klasse-green">Central de suporte</h1><p className="text-sm text-muted-foreground">Pedidos das escolas</p></div><button onClick={()=>setReload(v=>v+1)} className="inline-flex items-center gap-2 rounded-xl border border-border px-3 py-2 text-sm"><RefreshCw size={16}/> Actualizar</button></div>
    <div className="flex flex-wrap gap-2">{(["all","new","in_progress","resolved"] as const).map(s=><button key={s} onClick={()=>{setFilter(s);setPage(0);}} aria-pressed={filter===s} className={"rounded-xl border px-3 py-2 text-sm "+(filter===s?"border-klasse-gold bg-klasse-gold/10":"border-border")}>{s==="all"?"Todos":labels[s]}</button>)}</div>
    {loading?<p role="status" className="text-sm">A carregar…</p>:error?<p role="alert" className="text-sm text-destructive">Não foi possível consultar os pedidos.</p>:items.length===0?<div className="rounded-xl border border-border bg-card p-8 text-center text-sm text-muted-foreground"><MessageSquare className="mx-auto mb-2" size={24}/>Sem pedidos</div>:<div className="divide-y divide-border rounded-xl border border-border bg-card">{items.map(item=><div key={item.escola_id+item.reporter_id+item.id} className="flex flex-wrap items-center gap-3 p-4"><div className="min-w-0 flex-1"><p className="font-medium">{item.subject ?? supportLabels[item.operation]}</p><p className="text-xs text-muted-foreground">{item.school_name} · {item.operation === "manual" ? "Manual" : "Contextual"} · {new Date(item.created_at).toLocaleString("pt-AO",{timeZone:"Africa/Luanda"})}</p></div><span className="rounded-full bg-muted px-3 py-1 text-xs">{labels[item.status]}</span>{item.operator_unread&&<span className="rounded-full bg-klasse-gold/15 px-2 py-1 text-xs font-medium">Novo</span>}<button className="inline-flex gap-2 rounded-xl border border-border p-2 text-sm" onClick={()=>{setSelected(item);setActionError(false);}}><Eye size={16}/>Ver pedido</button></div>)}</div>}
    <div className="flex gap-2"><button disabled={page===0||loading} className="rounded-xl border border-border px-3 py-2 text-sm disabled:opacity-40" onClick={()=>setPage(p=>p-1)}>Anterior</button><button disabled={!more||loading} className="rounded-xl border border-border px-3 py-2 text-sm disabled:opacity-40" onClick={()=>setPage(p=>p+1)}>Seguinte</button></div>
    <ModalShell open={!!selected} title="Pedido de suporte" size="wide" onClose={()=>{if(!busy){setSelected(null);setReload(v=>v+1);}}}>
      {selected&&<div className="space-y-3 text-sm"><p className="font-semibold">{selected.subject ?? supportLabels[selected.operation]}</p><p>{selected.school_name} · {labels[selected.status]} · {selected.operation === "manual" ? "Manual" : "Contextual"}</p>{selected.category && <p>{supportCategoryLabels[selected.category]}</p>}<p className="break-all font-mono text-xs">Pedido: {selected.id}</p><p className="break-all font-mono text-xs">Referência: {selected.correlation_id??"—"}</p>{selected.operation !== "manual" && <p>{selected.incident?"Incidente confirmado no servidor · HTTP "+selected.incident.http_status+" · "+selected.incident.duration_ms+" ms":"Sem correspondência confirmada nos logs"}</p>}{selected.note&&<p className="whitespace-pre-wrap break-words rounded-xl bg-muted p-3">{selected.note}</p>}{actionError&&<p role="alert" className="text-destructive">Não foi possível actualizar. Feche e actualize a lista.</p>}<div className="flex flex-wrap gap-2">{selected.status!=="in_progress"&&<button disabled={busy} onClick={()=>void change("in_progress")} className="rounded-xl border border-border px-3 py-2 font-medium">Em resolução</button>}{selected.status==="in_progress"&&<button disabled={busy} onClick={()=>void change("resolved")} className="rounded-xl bg-klasse-gold px-3 py-2 font-semibold text-klasse-gold-900">Resolver</button>}</div><SupportThread key={selected.escola_id+selected.reporter_id+selected.id} side="operator" school={selected.escola_id} reporter={selected.reporter_id} report={selected.id} onTicket={ticket=>setSelected(previous=>previous?{...previous,...ticket}:null)}/></div>}
    </ModalShell>
  </section>;
}
