"use client";

import { useEffect, useState } from "react";
import { AlertCircle, ArrowLeft, ArrowRight, Loader2, RefreshCw, ShieldCheck } from "lucide-react";
import { WorkspaceLink } from "@/components/super-admin/workspace-navigation";

type IntegrityCase = {
 id:string; escola_id:string; left_id:string|null; right_id:string|null;
 left_processo:string|null; right_processo:string|null;
 reason:string; origin:"detected"|"reported"; source:string|null; context_id:string|null;
 occurrences:number|null; checked_at:string;
 evidence?: {kind:string;status:string}[];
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
 const [evidence,setEvidence]=useState<{id:string;kind:string;status:string;response:string|null;document_reference:string|null}[]>([]);
 const [evidenceCase,setEvidenceCase]=useState("");
 const [evidenceBusy,setEvidenceBusy]=useState(false);
 const [evidenceError,setEvidenceError]=useState("");
 async function loadEvidence(id:string,kind?:"identity"|"academic"){
   if(evidenceBusy)return;
   setEvidenceBusy(true);setEvidenceCase(id);setEvidence([]);setEvidenceError("");
   try{
     if(kind){
       const post=await fetch("/api/super-admin/integridade/evidencias",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({caseId:id,kind})});
       const result=await post.json();if(!post.ok||!result.ok)throw new Error(result.error??"Não foi possível enviar.");
     }
     const res=await fetch("/api/super-admin/integridade/evidencias?caseId="+encodeURIComponent(id),{cache:"no-store"});
     const data=await res.json();if(!res.ok||!data.ok||!Array.isArray(data.items))throw new Error(data.error??"Consulta indisponível.");
     setEvidence(data.items);
     setItems(prev=>prev.map(item=>item.id===id?{...item,evidence:data.items.map((e:{kind:string;status:string})=>({kind:e.kind,status:e.status}))}:item));
   }catch(e){setEvidenceError(e instanceof Error?e.message:"Operação indisponível.");}finally{setEvidenceBusy(false);}
 }
 useEffect(()=>{
   const abort=new AbortController();
   setBusy(true);setError(null);setItems([]);setMore(false);setEvidenceCase("");setEvidence([]);setEvidenceError("");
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
     const identityStatus=item.evidence?.find(e=>e.kind==="identity")?.status;
     const academicStatus=item.evidence?.find(e=>e.kind==="academic")?.status;
     return <article key={item.id} className="space-y-2 rounded-xl border border-border bg-card p-4">
       <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="flex items-center gap-2 text-sm font-semibold"><AlertCircle size={16} className="text-amber-600"/>{labels[item.reason]??"Caso técnico"}</h3><WorkspaceLink href={"/super-admin/escolas/"+item.escola_id} className="text-sm underline">Abrir escola</WorkspaceLink></div>
       <p className="text-sm text-muted-foreground">{item.left_processo&&item.right_processo?`Processos ${item.left_processo} · ${item.right_processo}`:item.source?`Origem: ${item.source} · ${item.occurrences??1} ocorrência(s)`:"Processos por diagnosticar"}</p>
       <p className="break-all font-mono text-xs text-muted-foreground">Ref. {item.id}</p>
       {item.context_id&&<p className="break-all font-mono text-xs text-muted-foreground">Contexto: {item.context_id}</p>}
       {request?<div className="flex flex-wrap gap-2">
         {(item.reason==="identity_evidence"||item.reason==="identity_and_academic_evidence")&&(identityStatus?<span className="rounded-full bg-muted px-3 py-2 text-xs">{identityStatus==="received"?"Identidade recebida":"Identidade solicitada"}</span>:<button type="button" className={btn} disabled={evidenceBusy} onClick={()=>void loadEvidence(item.id,"identity")}>Solicitar identidade</button>)}
         {(item.reason==="academic_evidence"||item.reason==="identity_and_academic_evidence")&&(academicStatus?<span className="rounded-full bg-muted px-3 py-2 text-xs">{academicStatus==="received"?"Pauta recebida":"Pauta solicitada"}</span>:<button type="button" className={btn} disabled={evidenceBusy} onClick={()=>void loadEvidence(item.id,"academic")}>Solicitar pauta</button>)}
         {(identityStatus==="received"||academicStatus==="received")&&<button type="button" className={btn} disabled={evidenceBusy} onClick={()=>void loadEvidence(item.id)}>Ver confirmação</button>}
       </div>:<p className="text-sm text-muted-foreground">Tratamento interno KLASSE. Não solicitar intervenção técnica à escola.</p>}
       {evidenceCase===item.id&&<div className="space-y-2 rounded-xl border border-border p-3 text-sm">
         {evidenceBusy?<p role="status">A consultar...</p>:evidenceError?<p role="alert" className="text-red-600">{evidenceError}</p>:evidence.length===0?<p>Nenhum pedido enviado.</p>:evidence.map(e=><div key={e.id} className="space-y-1"><p className="font-semibold">{e.kind==="identity"?"Identidade":"Pauta"} · {e.status==="received"?"Recebida":"Solicitada"}</p>{e.status==="received"&&<><p className="whitespace-pre-wrap">{e.response}</p><p className="text-muted-foreground">Referência: {e.document_reference}</p></>}</div>)}
       </div>}

     </article>;
   })}</div>}
   <div className="flex justify-between"><button type="button" className={btn} disabled={busy||!history.length} onClick={()=>{setCursor(history[history.length-1]??"");setHistory(v=>v.slice(0,-1));}}><ArrowLeft size={16}/> Anterior</button><button type="button" className={btn} disabled={busy||!more} onClick={()=>{const last=items[items.length-1];if(last){setHistory(v=>[...v,cursor]);setCursor(last.id);}}}>Seguinte <ArrowRight size={16}/></button></div>
 </section>;
}
