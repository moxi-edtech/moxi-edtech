"use client";

import {useEffect,useRef,useState,useCallback} from "react";
import {Check,ChevronLeft,ChevronRight,Download,Eye,FileText,RefreshCw} from "lucide-react";
import {documentPending} from "@/lib/crm/document-preview";
import {documentCategories,stepLabel} from "@/lib/crm/school-tracking";
import {useCrmVisibleRefresh} from "./useCrmVisibleRefresh";
import {useWorkspaceGuard} from "./workspace-navigation";

type Doc={id:string;step_code:string;original_name:string|null;intake_category:string|null;status:string;rejection_reason:string|null;created_by:string;created_at:string|null;updated_at:string|null;preview:"media"|"sheet"|null};
type Payload={requestId:string;status:string;archived:boolean;documents:Doc[];total:number};
type Sheet={sheets:string[];rows:string[][];truncated:boolean};
const secondary="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-border bg-card px-3 py-2 text-sm font-medium disabled:opacity-50";
const primary="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-klasse-gold px-3 py-2 text-sm font-semibold text-klasse-gold-900 disabled:opacity-50";
const label=(d:Doc)=>d.step_code==="planilhas"?(documentCategories.find(c=>c.id===d.intake_category)?.label??(d.intake_category==="pagamentos"?"Histórico de pagamentos":"Documento")):stepLabel(d.step_code);
const date=(value:string|null)=>value&&Number.isFinite(Date.parse(value))?new Date(value).toLocaleString("pt-AO",{timeZone:"Africa/Luanda"}):"Data indisponível";
const url=(id:string)=>"/api/super-admin/onboarding/uploads/"+encodeURIComponent(id);
function Status({status}:{status:string}){
 const approved=status==="aprovado",correction=["rejeitado","pendencia_cliente"].includes(status);
 return <span className={"inline-flex rounded-full px-2.5 py-1 text-xs font-semibold "+(approved?"bg-emerald-500/10 text-emerald-700 dark:text-emerald-300":correction?"bg-rose-500/10 text-rose-700 dark:text-rose-300":"bg-klasse-gold/10 text-foreground")}>{approved?"Validado":correction?"A corrigir":documentPending(status)?"Por validar":status}</span>;
}
function SheetPreview({doc}:{doc:Doc}){
 const [data,setData]=useState<Sheet|null>(null),[sheet,setSheet]=useState(0),[error,setError]=useState("");
 useEffect(()=>{const ctrl=new AbortController();setData(null);setError("");void fetch(url(doc.id)+"/preview?sheet="+sheet,{cache:"no-store",signal:ctrl.signal}).then(async r=>{const p=await r.json();if(!r.ok)throw Error(p.error||"Não foi possível abrir.");if(!ctrl.signal.aborted)setData(p);}).catch(e=>{if(!ctrl.signal.aborted)setError(e.message||"Não foi possível abrir.");});return()=>ctrl.abort();},[doc.id,sheet]);
 return <div className="min-w-0 space-y-2 rounded-xl border border-border p-3">{error?<p role="alert" className="text-sm text-rose-700 dark:text-rose-300">{error}</p>:!data?<p role="status" className="text-sm">A carregar pré-visualização…</p>:<><label className="text-sm">Folha<select value={sheet} onChange={e=>setSheet(Number(e.target.value))} className="mt-1 block w-full rounded-xl border border-border bg-background p-2">{data.sheets.map((s,i)=><option key={i} value={i}>{s}</option>)}</select></label><div className="max-h-80 overflow-auto rounded-xl border border-border" role="region" aria-label="Pré-visualização da folha" tabIndex={0}><table className="text-left text-xs"><tbody>{data.rows.map((row,i)=><tr key={i} className="border-b border-border"><th scope="row" className="sticky left-0 bg-muted p-2">{i+1}</th>{row.map((cell,j)=><td key={j} className="min-w-24 max-w-48 break-words border-l border-border p-2">{cell}</td>)}</tr>)}</tbody></table></div><p className="text-xs text-muted-foreground">{data.truncated?"Pré-visualização parcial (80 linhas, 30 colunas).":"Pré-visualização da folha."}</p></>}</div>;
}
export default function CommercialDocuments({leadId,onChanged,onEditing,onBusy}:{leadId:string;onChanged:()=>void;onEditing:(v:boolean)=>void;onBusy:(v:boolean)=>void}){
 const [page,setPage]=useState(0),[data,setData]=useState<Payload|null>(null),[loading,setLoading]=useState(true),[error,setError]=useState("");
 const [correction,setCorrection]=useState<string|null>(null),[reason,setReason]=useState(""),[preview,setPreview]=useState<string|null>(null),[busy,setBusy]=useState(false),[notice,setNotice]=useState("");
 const root=useRef<HTMLElement>(null),lock=useRef(false),draft=useRef(false),generation=useRef(0),refreshing=useRef(false);
 useWorkspaceGuard("crm-documents",busy,!!reason.trim());
 const endpoint="/api/super-admin/crm/leads/"+encodeURIComponent(leadId)+"/documents";
 const readController=useRef<AbortController|null>(null);
 const load=useCallback(async(silent=false,committed=false)=>{
  if(silent&&!committed&&(lock.current||draft.current||refreshing.current))return;
  readController.current?.abort();const ctrl=new AbortController();readController.current=ctrl;
  const g=++generation.current;refreshing.current=true;if(!silent)setLoading(true);
  try{const r=await fetch(endpoint+"?page="+page,{cache:"no-store",signal:ctrl.signal});const p=await r.json();if(g!==generation.current)return;
   if(!r.ok){if(!silent||[401,403,404].includes(r.status))setData(null);throw Error(p.error||"Não foi possível carregar.");}
   setData(p);setError("");
  }catch(e){if(g===generation.current)setError(e instanceof Error?e.message:"Não foi possível carregar.");}
  finally{if(g===generation.current){refreshing.current=false;if(!silent)setLoading(false);}}
 },[endpoint,page]);
 useEffect(()=>{setPreview(null);void load();return()=>{readController.current?.abort();generation.current++;refreshing.current=false;};},[load]);
 useCrmVisibleRefresh(root,()=>void load(true));
 useEffect(()=>()=>{onEditing(false);onBusy(false);},[onEditing,onBusy]);
 function clearDraft(){draft.current=false;setCorrection(null);setReason("");onEditing(false);}
 async function review(doc:Doc,status:"aprovado"|"rejeitado"){
  if(!data||data.archived||data.status==="cancelado"||lock.current)return;
  if(status==="rejeitado"&&(data.status==="activo"||reason.trim().length<2))return;
  if(status==="aprovado"&&!window.confirm("Validar este documento?"))return;
  lock.current=true;readController.current?.abort();++generation.current;refreshing.current=false;setBusy(true);onBusy(true);setError("");setNotice("");
  try{
   const r=await fetch(url(doc.id)+"/review",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({status,onboarding_id:data.requestId,updated_at:doc.updated_at,...(status==="rejeitado"?{rejection_reason:reason.trim()}: {})})});
   const p=await r.json();if(!r.ok||!p.ok)throw Error(p.error||"Não foi possível rever.");
   clearDraft();setNotice(status==="aprovado"?"Documento validado.":"Correcção solicitada à escola.");await load(true,true);onChanged();
  }catch(e){setError(e instanceof Error?e.message:"Não foi possível rever.");}
  finally{lock.current=false;setBusy(false);onBusy(false);}
 }
 return <section ref={root} className="min-w-0 space-y-3 rounded-xl border border-border bg-card p-4 text-sm" aria-label="Documentos recebidos">
  <div className="flex flex-wrap items-center justify-between gap-2"><div><h3 className="font-semibold text-foreground">Documentos recebidos</h3><p className="text-xs text-muted-foreground">{data?data.total+" envios · mais recentes primeiro":"Histórico de envios"}</p></div><button type="button" className={secondary} disabled={busy||!!correction} onClick={()=>void load(!!data)}><RefreshCw size={16}/> Actualizar</button></div>
  {error&&<p role="alert" className="break-words text-sm text-rose-700 dark:text-rose-300">{error}</p>}{notice&&<p role="status" className="text-sm text-klasse-green">{notice}</p>}
  {loading?<p role="status">A carregar documentos…</p>:data&&!data.documents.length?<p className="text-muted-foreground">Ainda não há ficheiros enviados.</p>:data?.documents.map(doc=>{
   const canReview=!data.archived&&data.status!=="cancelado"&&(documentPending(doc.status)||doc.status==="pendencia_cliente");
   return <article key={doc.id} className="min-w-0 space-y-3 rounded-xl border border-border p-3">
    <div className="flex items-start gap-3"><div className="rounded-xl bg-muted p-2"><FileText size={20} className="text-muted-foreground"/></div><div className="min-w-0 flex-1"><p className="font-semibold">{label(doc)}</p><p className="break-all text-sm">{doc.original_name||"Documento sem nome"}</p><p className="text-xs text-muted-foreground">{date(doc.created_at)} · {doc.created_by==="escola"?"Escola":"Parceiro"}</p></div><Status status={doc.status}/></div>
    {doc.rejection_reason&&["rejeitado","pendencia_cliente"].includes(doc.status)&&<p className="whitespace-pre-wrap break-words rounded-xl border border-rose-500/30 p-3 text-sm">{doc.rejection_reason}</p>}
    <div className="flex flex-wrap gap-2">
     {doc.preview==="media"&&<a className={secondary} href={url(doc.id)+"/preview"} target="_blank" rel="noopener noreferrer"><Eye size={16}/> Visualizar</a>}
     {doc.preview==="sheet"&&<button type="button" className={secondary} onClick={()=>setPreview(v=>v===doc.id?null:doc.id)}><Eye size={16}/> {preview===doc.id?"Fechar pré-visualização":"Visualizar"}</button>}
     <a className={secondary} href={url(doc.id)+"/download"}><Download size={16}/> Descarregar</a>
     {canReview&&<><button type="button" className={primary} disabled={busy||!!correction} onClick={()=>void review(doc,"aprovado")}><Check size={16}/> Validar</button>{data.status!=="activo"&&<button type="button" className={secondary} disabled={busy||!!correction} onClick={()=>{setNotice("");setCorrection(doc.id);draft.current=true;onEditing(true);}}>Pedir correcção</button>}</>}
    </div>
    {preview===doc.id&&<SheetPreview key={doc.id} doc={doc}/>}
    {correction===doc.id&&<div className="space-y-2 rounded-xl border border-border p-3"><label className="block">Motivo da correcção<textarea value={reason} maxLength={500} disabled={busy} onChange={e=>setReason(e.target.value)} className="mt-1 block w-full rounded-xl border border-border bg-background p-3" rows={3}/></label><div className="flex flex-wrap gap-2"><button type="button" className={primary} disabled={busy||reason.trim().length<2} onClick={()=>void review(doc,"rejeitado")}>Enviar pedido de correcção</button><button type="button" className={secondary} disabled={busy} onClick={clearDraft}>Cancelar</button></div></div>}
   </article>;
  })}
  {data&&data.total>25&&<div className="flex items-center justify-between gap-2"><button className={secondary} disabled={page===0||busy||!!correction||loading} onClick={()=>setPage(v=>v-1)}><ChevronLeft size={16}/> Anterior</button><span className="text-xs">Página {page+1} de {Math.ceil(data.total/25)}</span><button className={secondary} disabled={(page+1)*25>=data.total||busy||!!correction||loading} onClick={()=>setPage(v=>v+1)}>Seguinte <ChevronRight size={16}/></button></div>}
 </section>;
}
