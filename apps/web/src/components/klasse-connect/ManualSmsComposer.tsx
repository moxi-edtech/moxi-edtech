"use client";
import { useState, useRef, useEffect, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowLeft, Search, Send, Check } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { fieldControlClass,fieldFocusClass } from "@/components/ui/fieldStyles";
import { PORTAL_PAGE_INSET } from "@/lib/layout/portal-page";
import { buildContextualPortalHref } from "@/lib/navigation";
type Kind="student"|"classroom"|"class"|"course";
type Template="notice"|"meeting"|"contact";
export type SmsRecipientItem={id:string;label:string};
type Item=SmsRecipientItem;
type Preview={total:number;remaining:number|null;preview:string;body:string;can_send:boolean};
type Batch={id:string;template_key:string;total:number;created_at:string;accepted:number;pending:number;uncertain:number;not_sent:number};
const templates:Record<string,string>={notice:"Novo comunicado",meeting:"Convocatória de reunião",contact:"Contactar a secretaria"};
const field=fieldControlClass+" "+fieldFocusClass;
export function ManualSmsComposer({school,initialStudent=null,backHref,dialog}:{school:string;initialStudent?:Item|null;backHref?:string;dialog?:{open:boolean;render:(form:ReactNode)=>ReactNode;onQueued:()=>void}}){
 const path=usePathname();
 const [kind,setKind]=useState<Kind>("student");
 const [query,setQuery]=useState("");
 const [items,setItems]=useState<Item[]>([]);
 const [selected,setSelected]=useState<Item|null>(initialStudent);
 const [template,setTemplate]=useState<Template>("notice");
 const [estimate,setEstimate]=useState<{identity:string;value:Preview}|null>(null);
 const [estimateBusy,setEstimateBusy]=useState(false);
 const [estimateError,setEstimateError]=useState("");
 const [revision,setRevision]=useState(0);
 const [pending,setPending]=useState<{key:string;preview:string;kind:Kind;scope:string;template:Template}|null>(null);
 const [busy,setBusy]=useState(false);
 const [message,setMessage]=useState("");
 const [error,setError]=useState("");
 const [history,setHistory]=useState<Batch[]|null>(null);
 const [searched,setSearched]=useState(false);
 const lock=useRef(false);
 const active=useRef<AbortController|null>(null);
 useEffect(()=>()=>{active.current?.abort();},[]);
 const endpoint="/api/escola/"+encodeURIComponent(school)+"/admin/comunicacao/sms/manual";
 const back=backHref??buildContextualPortalHref(school,"/admin/comunicacao",path);
 const visible=dialog?.open??true;
 const scope=selected?.id;
 const identity=JSON.stringify([school,kind,scope,template,revision]);
 const preview=estimate?.identity===identity?estimate.value:null;
 // The estimate is an automatic read, never a send. Discard obsolete responses.
 useEffect(()=>{
  if(pending){setEstimateBusy(false);return;}
  setEstimate(null);setEstimateError("");
  if(!visible||!scope){setEstimateBusy(false);return;}
  const controller=new AbortController();
  setEstimateBusy(true);
  void (async()=>{
   try{
    const response=await fetch(endpoint,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"preview",kind,scope,template}),cache:"no-store",signal:controller.signal});
    const payload=await response.json();
    if(!response.ok||!payload.ok)throw new Error(payload.error??"Não foi possível calcular o consumo.");
    const value=payload.data as Preview;
    if(!value||!Number.isSafeInteger(value.total)||value.total<0||(value.remaining!==null&&(!Number.isSafeInteger(value.remaining)||value.remaining<0))||typeof value.body!=="string"||typeof value.can_send!=="boolean"||typeof value.preview!=="string"||!/^[a-f0-9]{64}$/.test(value.preview))throw new Error("Estimativa indisponível.");
    if(!controller.signal.aborted)setEstimate({identity,value});
   }catch(e){if(!controller.signal.aborted)setEstimateError(e instanceof Error?e.message:"Estimativa indisponível.");}
   finally{if(!controller.signal.aborted)setEstimateBusy(false);}
  })();
  return()=>controller.abort();
 },[endpoint,kind,scope,template,identity,pending,visible]);

 async function run(body:Record<string,unknown>,apply:(data:any)=>void,onRejected?:(status:number)=>void){
  if(lock.current)return;
  lock.current=true;setBusy(true);setError("");setMessage("");
  const controller=new AbortController();active.current=controller;
  try{
   const res=await fetch(endpoint,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body),cache:"no-store",signal:controller.signal});
   const payload=await res.json();if(controller.signal.aborted)return;
   if(!res.ok||!payload.ok){onRejected?.(res.status);throw new Error(payload.error??"Pedido indisponível.");}
   apply(payload.data);
  }catch(e){if(!controller.signal.aborted)setError(e instanceof Error?e.message:"Sem confirmação. Repita o mesmo pedido.");}
  finally{lock.current=false;if(!controller.signal.aborted)setBusy(false);}
 }
 function reset(){setPending(null);setError("");setMessage("");}
 function search(){setItems([]);setSelected(null);setSearched(false);reset();void run({action:"search",kind,search:query.trim()},d=>{setItems(d.items??[]);setSearched(true);});}
 function enqueue(){
  if(lock.current||!selected||(!pending&&!preview?.can_send))return;
  const request=pending??{kind,scope:selected.id,template,key:crypto.randomUUID(),preview:preview!.preview};
  setPending(request);
  void run({action:"enqueue",...request},d=>{reset();setSelected(initialStudent);setItems([]);setSearched(false);setHistory(null);setQuery("");setRevision(v=>v+1);if(dialog){dialog.onQueued();return;}setMessage(d.total+" SMS registado(s) na fila de processamento. Ainda não confirma entrega.");},status=>{
   // 409 is a definitive DB rejection (no transaction committed). For
   // uncertain network/5xx outcomes preserve the exact key and digest.
   if(status===409){setPending(null);setRevision(v=>v+1);}
  });
 }
 const form=<section className={dialog?"space-y-4":"space-y-4 rounded-xl border border-border bg-card p-4 sm:p-5"}>
   <fieldset disabled={busy||pending!==null} className="min-w-0 space-y-3">
    {initialStudent?<div className="rounded-xl border border-border p-3"><p className="text-xs text-muted-foreground">Encarregado do aluno</p><p className="break-words font-medium">{initialStudent.label}</p></div>:<>
    <label className="block text-sm font-medium">Destinatários<select className={field+" mt-1 w-full"} value={kind} onChange={e=>{setKind(e.target.value as Kind);setItems([]);setSelected(null);setSearched(false);setQuery("");reset();}}>
      <option value="student">Encarregado de um aluno</option><option value="classroom">Turma</option><option value="class">Classe</option><option value="course">Curso</option></select></label>
    <form className="flex flex-wrap gap-2" onSubmit={e=>{e.preventDefault();if(query.trim().length>=2)search();}}>
     <input aria-label="Pesquisar destinatários" className={field+" min-w-0 w-full sm:w-auto sm:flex-1"} placeholder="Pesquisar pelo nome" maxLength={80} value={query} onChange={e=>{setQuery(e.target.value);setItems([]);setSelected(null);setSearched(false);reset();}}/>
     <Button className="min-h-11 w-full sm:w-auto" variant="outline" type="submit" disabled={query.trim().length<2||busy}><Search/> Pesquisar</Button>
    </form>
    {items.length>0&&<div className="max-h-60 space-y-1 overflow-y-auto" role="group" aria-label="Resultados">
      {items.map(item=><button key={item.id} type="button" aria-pressed={selected?.id===item.id} onClick={()=>{setSelected(item);reset();}} className={"flex w-full items-center justify-between gap-2 rounded-xl border p-3 text-left text-sm "+(selected?.id===item.id?"border-klasse-gold bg-muted":"border-border")}>{item.label}{selected?.id===item.id&&<Check className="size-4 shrink-0 text-klasse-green"/>}</button>)}
    </div>}
    {searched&&!items.length&&<p role="status" className="text-sm text-muted-foreground">Nenhum destinatário encontrado.</p>}
    {selected&&<p className="text-sm font-medium break-words">Seleccionado: {selected.label}</p>}</>}
    <label className="block text-sm font-medium">Modelo<select className={field+" mt-1 w-full"} value={template} onChange={e=>{setTemplate(e.target.value as Template);reset();}}><option value="notice">Novo comunicado</option><option value="meeting">Convocatória de reunião</option><option value="contact">Contactar a secretaria</option></select></label>
   </fieldset>
   {selected&&<div className="space-y-3 rounded-xl bg-muted p-3" aria-live="polite">
    {preview?<><p className="break-words text-sm">{preview.body}</p>
     <dl className="grid grid-cols-2 gap-3 text-sm"><div><dt className="text-muted-foreground">Consumo previsto</dt><dd className="text-lg font-semibold">{preview.total} SMS</dd></div>{preview.remaining!==null&&<div><dt className="text-muted-foreground">Limite da escola · restante</dt><dd className="text-lg font-semibold">{preview.remaining}</dd></div>}</dl>
     {!preview.can_send&&!pending&&<p role="status" className="text-sm">{preview.total===0?"Sem contactos elegíveis ou já avisados.":"O limite de consumo definido pela escola não permite este envio."}</p>}
    </>:<p className="text-sm text-muted-foreground">{estimateBusy?"A calcular destinatários e consumo…":estimateError||"A calcular consumo…"}</p>}
    {!pending&&!estimateBusy&&(!preview||!preview.can_send)&&<Button type="button" variant="outline" size="sm" disabled={busy} onClick={()=>setRevision(v=>v+1)}>Actualizar disponibilidade</Button>}
   </div>}
   <Button className="min-h-11 w-full sm:w-auto" tone="gold" loading={busy} disabled={!selected||busy||(!pending&&(estimateBusy||!preview?.can_send))} onClick={enqueue}><Send/> {pending?"Repetir pedido":"Enviar SMS"}</Button>
   {message&&<p role="status" className="text-sm">{message}</p>}
   {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
   {pending&&!busy&&<p className="text-xs text-muted-foreground">Sem confirmação do resultado. Repita o mesmo pedido para evitar duplicações.</p>}
  </section>;
 if(dialog)return <>{dialog.render(form)}</>;
 return <main className={PORTAL_PAGE_INSET+" space-y-4"}>
  <Link href={back} className="inline-flex items-center gap-2 text-sm text-muted-foreground"><ArrowLeft className="size-4"/> {initialStudent?"Ficha do aluno":"Comunicações"}</Link>
  <h1 className="text-2xl font-semibold text-klasse-green">Enviar SMS</h1>
  {form}
  <section className="space-y-3 rounded-xl border border-border bg-card p-4">
   <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-semibold">Os meus envios</h2><Button variant="outline" disabled={busy||pending!==null} onClick={()=>void run({action:"history",kind:"student"},d=>setHistory(d.items??[]))}>Consultar histórico</Button></div>
   {history?.length===0&&<p className="text-sm text-muted-foreground">Ainda não existem envios.</p>}
   {history?.map(batch=><div key={batch.id} className="space-y-1 border-t border-border pt-3"><p className="text-sm font-medium">{templates[batch.template_key]??"Comunicação"}</p><p className="text-xs text-muted-foreground">{new Intl.DateTimeFormat("pt-PT",{dateStyle:"short",timeStyle:"short",timeZone:"Africa/Luanda"}).format(new Date(batch.created_at))} · {batch.total} SMS registados</p><p className="text-xs">{batch.accepted} aceites · {batch.pending} pendentes · {batch.uncertain} por confirmar · {batch.not_sent} não enviados</p></div>)}
  </section>

 </main>;
}
