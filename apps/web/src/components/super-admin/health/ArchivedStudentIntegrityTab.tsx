"use client";
import { useEffect, useState } from "react";
import { AlertTriangle, ArrowRight, ArrowLeft, Loader2, RefreshCw } from "lucide-react";
import { WorkspaceLink } from "@/components/super-admin/workspace-navigation";

type Case = {id:string;escola_id:string;numero_processo:string|null;deleted_at:string;candidates:number;has_grades:boolean;has_payments:boolean};
const button="inline-flex min-h-10 items-center gap-2 rounded-xl border border-border bg-card px-3 text-sm disabled:opacity-50";
export function ArchivedStudentIntegrityTab(){
 const [items,setItems]=useState<Case[]>([]);
 const [cursor,setCursor]=useState<string|null>(null);
 const [previous,setPrevious]=useState<(string|null)[]>([]);
 const [more,setMore]=useState(false);
 const [busy,setBusy]=useState(true);
 const [error,setError]=useState(false);
 const [revision,setRevision]=useState(0);
 useEffect(()=>{
  const ctrl=new AbortController();
  setBusy(true);setError(false);setItems([]);setMore(false);
  void(async()=>{
   try{
    const r=await fetch("/api/super-admin/integridade/arquivados"+(cursor?"?after="+encodeURIComponent(cursor):""),{cache:"no-store",signal:ctrl.signal});
    const d=await r.json();if(!r.ok||d.ok!==true||!Array.isArray(d.items))throw Error("unavailable");
    if(!ctrl.signal.aborted){setItems(d.items);setMore(d.hasMore===true);}
   }catch{if(!ctrl.signal.aborted)setError(true);}
   finally{if(!ctrl.signal.aborted)setBusy(false);}
  })();
  return()=>ctrl.abort();
 },[cursor,revision]);
 return <section className="space-y-3">
  <div className="flex flex-wrap items-center justify-between gap-2">
   <h2 className="text-sm font-semibold">Identidades arquivadas em conflito</h2>
   <button className={button} disabled={busy} onClick={()=>{setCursor(null);setPrevious([]);setRevision(v=>v+1);}}><RefreshCw size={16}/> Actualizar</button>
  </div>
  {busy?<div role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 size={16} className="animate-spin"/> A carregar</div>:error?<p role="alert" className="text-sm text-muted-foreground">Diagnóstico indisponível.</p>:items.length===0?<p className="text-sm text-muted-foreground">Nenhum conflito nesta página.</p>:items.map(item=><article key={item.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-3">
   <div className="min-w-0 space-y-1"><h3 className="flex items-center gap-2 text-sm font-semibold"><AlertTriangle size={16}/> Processo {item.numero_processo??"sem número"}</h3><p className="text-xs text-muted-foreground">{item.candidates} candidato(s){item.has_grades?" · Histórico académico":""}{item.has_payments?" · Pagamentos registados":""}</p><p className="break-all font-mono text-xs text-muted-foreground">Ref. {item.id}</p></div>
   <WorkspaceLink href={"/super-admin/escolas/"+item.escola_id} className="text-sm underline">Abrir escola</WorkspaceLink>
  </article>)}
  <div className="flex justify-between"><button className={button} disabled={busy||previous.length===0} onClick={()=>{setCursor(previous[previous.length-1]??null);setPrevious(p=>p.slice(0,-1));}}><ArrowLeft size={16}/> Anterior</button><button className={button} disabled={busy||!more} onClick={()=>{const last=items[items.length-1];if(last){setPrevious(p=>[...p,cursor]);setCursor(last.id);}}}>Seguinte <ArrowRight size={16}/></button></div>
 </section>;
}
