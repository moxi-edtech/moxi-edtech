"use client";

import { useEffect, useState } from "react";
import { AlertCircle, ArrowLeft, ArrowRight, ClipboardCopy, Loader2, RefreshCw, ShieldCheck } from "lucide-react";
import { WorkspaceLink } from "@/components/super-admin/workspace-navigation";

type IntegrityCase = {
 id:string; escola_id:string; left_id:string|null; right_id:string|null;
 left_processo:string|null; right_processo:string|null;
 reason:string; origin:"detected"|"reported"; source:string|null; context_id:string|null;
 occurrences:number|null; checked_at:string;
};
const labels:Record<string,string> = {
 identity_evidence:"Identidade por confirmar",academic_evidence:"Pauta por confirmar",
 identity_and_academic_evidence:"Identidade e pauta por confirmar",
 technical_dependencies:"Vínculos por reconciliar",multiple_candidates:"Grupo de identidades ambíguo",
 restored_by_admin:"Restauro protegido",technical_failure:"Falha no motor",operation_report:"Operação bloqueada (reportada)"
};
const btn="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-border bg-card px-3 py-2 text-sm font-medium text-foreground hover:bg-muted disabled:opacity-50";
function evidenceRequest(item:IntegrityCase) {
 const a=item.left_processo,b=item.right_processo;
 if(!a||!b) return null;
 const identity=item.reason==="identity_evidence"||item.reason==="identity_and_academic_evidence";
 const academic=item.reason==="academic_evidence"||item.reason==="identity_and_academic_evidence";
 if(!identity&&!academic) return null;
 return [
   `Para confirmar os dados dos processos ${a} e ${b}, precisamos apenas de:`,
   ...(identity?["Confirmação, com base no documento oficial, de se os processos correspondem à mesma pessoa e de qual é o número de identificação correcto."]:[]),
   ...(academic?["Confirmação da pauta original homologada das avaliações em que existem notas diferentes."]:[]),
   "O KLASSE tratará dos ajustes técnicos e preservará o histórico."
 ].join("\n");
}
export function StudentIntegrityTab(){
 const [items,setItems]=useState<IntegrityCase[]>([]);
 const [cursor,setCursor]=useState("");
 const [history,setHistory]=useState<string[]>([]);
 const [more,setMore]=useState(false);
 const [busy,setBusy]=useState(true);
 const [error,setError]=useState<string|null>(null);
 const [revision,setRevision]=useState(0);
 const [draft,setDraft]=useState<{id:string;text:string}|null>(null);
 const [copied,setCopied]=useState(false);
 useEffect(()=>{
   const abort=new AbortController();
   setBusy(true);setError(null);setItems([]);setMore(false);setDraft(null);setCopied(false);
   void(async()=>{
     try{
       const res=await fetch("/api/super-admin/integridade/alunos"+(cursor?"?after="+encodeURIComponent(cursor):""),{cache:"no-store",signal:abort.signal});
       const data=await res.json();
       if(!res.ok||!data.ok||!Array.isArray(data.items))throw new Error(data.error??"Não foi possível carregar.");
       if(!abort.signal.aborted){setItems(data.items);setMore(data.hasMore===true);}
     }catch(err){if(!abort.signal.aborted)setError(err instanceof Error?err.message:"Falha de ligação.");}
     finally{if(!abort.signal.aborted)setBusy(false);}
   })();
   return()=>abort.abort();
 },[cursor,revision]);
 return <section className="space-y-4">
   <div className="flex flex-wrap items-center justify-between gap-2">
     <h2 className="text-lg font-semibold text-klasse-green">Integridade de alunos</h2>
     <button type="button" className={btn} onClick={()=>{setCursor("");setHistory([]);setRevision(v=>v+1);}} disabled={busy}><RefreshCw size={16}/> Actualizar</button>
   </div>
   {busy?<div role="status" className="flex justify-center py-6"><Loader2 size={20} className="animate-spin"/></div>:error?<p role="alert" className="text-sm text-muted-foreground">{error}</p>:items.length===0?<div className="flex items-center gap-2 rounded-xl border border-border p-4 text-sm"><ShieldCheck size={18}/> Nenhum caso aberto ou reportado nesta página.</div>:
   <div className="space-y-2">{items.map(item=>{
     const request=evidenceRequest(item);
     return <article key={item.id} className="space-y-2 rounded-xl border border-border bg-card p-4">
       <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="flex items-center gap-2 text-sm font-semibold"><AlertCircle size={16} className="text-amber-600"/>{labels[item.reason]??"Caso técnico"}</h3><WorkspaceLink href={"/super-admin/escolas/"+item.escola_id} className="text-sm underline">Abrir escola</WorkspaceLink></div>
       <p className="text-sm text-muted-foreground">{item.left_processo&&item.right_processo?`Processos ${item.left_processo} · ${item.right_processo}`:item.source?`Origem: ${item.source} · ${item.occurrences??1} ocorrência(s)`:"Processos por diagnosticar"}</p>
       <p className="break-all font-mono text-xs text-muted-foreground">Ref. {item.id}</p>
       {item.context_id&&<p className="break-all font-mono text-xs text-muted-foreground">Contexto: {item.context_id}</p>}
       {request?<button className={btn} type="button" onClick={()=>{setDraft({id:item.id,text:request});setCopied(false);}}>Preparar pedido de confirmação</button>:<p className="text-sm text-muted-foreground">Tratamento interno KLASSE. Não solicitar intervenção técnica à escola.</p>}
       {draft?.id===item.id&&<div className="space-y-2 rounded-xl border border-border p-3"><p className="whitespace-pre-wrap text-sm">{draft.text}</p><button type="button" className={btn} onClick={async()=>{try{await navigator.clipboard.writeText(draft.text);setCopied(true);}catch{setCopied(false);}}}><ClipboardCopy size={16}/>{copied?"Copiado":"Copiar pedido"}</button></div>}
     </article>;
   })}</div>}
   <div className="flex justify-between"><button type="button" className={btn} disabled={busy||!history.length} onClick={()=>{setCursor(history[history.length-1]??"");setHistory(v=>v.slice(0,-1));}}><ArrowLeft size={16}/> Anterior</button><button type="button" className={btn} disabled={busy||!more} onClick={()=>{const last=items[items.length-1];if(last){setHistory(v=>[...v,cursor]);setCursor(last.id);}}}>Seguinte <ArrowRight size={16}/></button></div>
 </section>;
}
